'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const GAS_FILES = ['KazOsInbox.js', 'KazOsInboxAnswer.js'];
const SOURCES = { projects: 'projects', work_items: 'tasks', calendar: 'calendar' };
const WORK_DECISIONS = ['today_focus', 'daily_estimate'];
const sha256 = value => createHash('sha256').update(value).digest('hex');
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const plain = value => JSON.parse(JSON.stringify(value));
const find = (inbox, kind) => inbox.inbox_items.find(item => item.kind === kind);
const identity = question => [question.id, question.question_revision];

function inboxWithRevision(sample, source, target) {
  const inbox = structuredClone(sample);
  if (source === 'target_work') {
    const revision = '2026-09-15T00:00:00.000Z';
    const question = find(inbox, target);
    question.entity_revision = revision;
    const work = inbox.work_items.find(item => item.id === question.entity_ref);
    work.source_revision = work.revision = revision;
  } else if (source === 'target_project') {
    inbox.projects[0].source_revision = '2026-09-15T00:00:00.000Z';
  } else {
    const revision = 'observation-sha256:' + 'd'.repeat(64);
    inbox.sources[SOURCES[source]].source_revision = revision;
    inbox.inbox_items.forEach(item => { item.source_revision_references[source] = revision; });
    if (source === 'calendar') {
      inbox.sources.resolution.source_revision = revision;
      inbox.calendar_events.forEach(event => { event.source_revision = revision; });
    }
  }
  return inbox;
}

function loadGas(gasDir, at) {
  const time = Date.parse(at);
  assert.ok(Number.isFinite(time));
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [time])); }
    static now() { return time; }
  }
  const gas = vm.createContext({
    Date: FixedDate,
    Utilities: { DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF-8' },
      computeDigest: (algorithm, text, charset) => {
        assert.equal(algorithm, 'SHA_256');
        assert.equal(charset, 'UTF-8');
        return [...createHash('sha256').update(text, 'utf8').digest()];
      } },
    homeMembershipError_: code => new Error(code),
    // This helper lives in KazOsWork.js. The sample has no quarantine fields.
    kazOsWorkQuarantineFields_: () => ({}),
  });
  for (const name of GAS_FILES) vm.runInContext(read(path.join(gasDir, name)), gas, { filename: name });
  gas.isKazOsInboxAnswerEnabled_ = () => true;
  return gas;
}

function ledgerRow(gas, question, selected, at) {
  const answer = { answer_id: 'synthetic-answer', decision_id: question.id,
    question_revision: question.question_revision, answered_at: at,
    source_revision_references: question.source_revision_references,
    persistence_status: 'LOCAL_PERSISTED', selected_option: selected };
  return { answer, proposal: gas.buildKazOsControlledProposal_(question, answer, 'synthetic-proposal') };
}

function register({ gasDir, samplePath, tablePath, checkLock, produce }) {
  const fixture = JSON.parse(read(samplePath));
  const sample = produce ? produce() : fixture;
  const table = JSON.parse(read(tablePath));
  const gas = loadGas(gasDir, fixture.as_of);
  const sanitize = data => plain(gas.sanitizeKazOsInbox_(data));
  const revisions = new Map();
  const revised = (source, target) => {
    const key = `${source}/${target || ''}`;
    if (!revisions.has(key)) {
      revisions.set(key, produce ? produce(source, target) : inboxWithRevision(sample, source, target));
    }
    return sanitize(revisions.get(key));
  };

  test('INBOX contract lock matches files', checkLock);
  test('accepts producer INBOX and preserves decisions and Calendar fields', () => {
    let accepted;
    assert.doesNotThrow(() => { accepted = sanitize(sample); }, 'producer INBOX rejected by GAS');
    assert.deepEqual(sample, fixture, 'Regenerate the checked-in INBOX sample');
    assert.deepEqual(accepted.calendar_events, sample.calendar_events);
    assert.deepEqual(accepted.work_items, sample.work_items);
    assert.deepEqual(accepted.projects, sample.projects);
    assert.deepEqual(accepted.inbox_items.map(item => item.kind).sort(),
      ['calendar_event_impact', 'daily_estimate', 'today_focus']);
    assert.ok(accepted.calendar_events.some(event => event.all_day && /^\d{4}-\d{2}-\d{2}$/.test(event.start)));
    for (const item of accepted.inbox_items) {
      const sent = find(sample, item.kind);
      for (const field of ['entity_ref', 'entity_revision', 'source_revision_references', 'decision_date', 'title']) {
        assert.deepEqual(item[field], sent[field], field);
      }
      assert.deepEqual(item.answer_contract.choices, sent.answer_contract.choices);
      assert.equal(item.answer_contract.inbox_item_id, item.id);
      assert.equal(item.answer_contract.question_revision, item.question_revision);
    }
    const calendar = find(accepted, 'calendar_event_impact');
    const sent = find(sample, calendar.kind);
    assert.deepEqual(identity(calendar), identity(sent));
    assert.deepEqual(calendar.calendar_event, sent.calendar_event);
    assert.equal(calendar.calendar_event.all_day, false);
    assert.deepEqual(find(accepted, 'daily_estimate').input_contract, find(sample, 'daily_estimate').input_contract);
  });

  const invalidCases = {
    'legacy kind': value => { find(value, 'calendar_event_impact').kind = 'calendar_impact_triage'; },
    'missing all_day': value => { delete value.calendar_events.find(event => event.all_day).all_day; },
    'missing calendar_event': value => { delete find(value, 'calendar_event_impact').calendar_event; },
    'legacy schema_version': value => { value.schema_version = 'kaz-secretary-inbox-0.0'; },
    'five choices': value => { find(value, 'calendar_event_impact').answer_contract.choices
      .push({ value: 'extra', label: 'Extra', effect: 'Synthetic fifth choice' }); },
  };
  for (const [label, mutate] of Object.entries(invalidCases)) {
    test(`sanitizer rejects ${label}`, () => {
      const invalid = structuredClone(sample);
      mutate(invalid);
      assert.throws(() => sanitize(invalid), { message: 'KAZ_SOURCE_FAILED' });
    });
  }

  test('GAS source revalidation follows the decision dependency table', () => {
    const kinds = ['calendar_event_impact', 'calendar_partial_window', 'daily_estimate', 'stale_state_confirmation', 'today_focus'];
    assert.deepEqual(Object.keys(table).sort(), kinds);
    const refs = gas.currentSourceRevisions_(sanitize(sample));
    for (const kind of kinds) {
      assert.equal(gas.sameKazOsQuestionSourceRevisions_({ kind }, refs, refs), true);
      for (const key of Object.keys(SOURCES)) {
        assert.equal(gas.sameKazOsQuestionSourceRevisions_({ kind }, refs, { ...refs, [key]: 'changed' }),
          !table[kind].consumer_snapshot_revalidation.includes(key), `consumer dependency mismatch: ${kind}/${key}`);
      }
    }
  });

  test('GAS Work decision identity follows the target Work revision', () => {
    const before = sanitize(sample);
    const variants = [...Object.keys(SOURCES), 'target_project'].map(source => [source]);
    variants.push(...WORK_DECISIONS.map(kind => ['target_work', kind]));
    for (const [source, target] of variants) {
      const after = revised(source, target);
      for (const kind of WORK_DECISIONS) {
        const changes = table[kind].consumer_identity.includes(source) && (!target || target === kind);
        const row = ledgerRow(gas, find(before, kind), kind === 'today_focus' ? 'today' :
          { preference: 'today', estimate_min: 25 }, before.as_of);
        const next = find(after, kind);
        assert.ok(next, kind);
        identity(next).forEach((value, index) => {
          assert.equal(value !== identity(find(before, kind))[index], changes, `${kind}/${source}`);
        });
        assert.equal(gas.sameKazOsLedgerSourceRevisions_(row, after), !changes, `${kind}/${source} ledger`);
      }
    }
  });

  test('Calendar classification stays answered across unrelated updates', () => {
    const before = sanitize(sample);
    const question = find(before, 'calendar_event_impact');
    gas.readKazOsDecisionLedger_ = () => [ledgerRow(gas, question, 'none', before.as_of)];
    for (const source of Object.keys(SOURCES)) {
      const after = revised(source);
      const pending = gas.applyKazOsDecisionLedger_(after);
      assert.equal(Boolean(find(pending, question.kind)), table[question.kind].consumer_identity.includes(source),
        `Calendar ledger suppression mismatch: ${source}`);
    }
  });

  test('Calendar partial follow-up survives loss of its parent question', () => {
    const before = sanitize(sample);
    const parent = find(before, 'calendar_event_impact');
    const row = ledgerRow(gas, parent, 'partial', before.as_of);
    const original = gas.buildKazOsCalendarFollowup_(row, before);
    gas.readKazOsDecisionLedger_ = () => [row];
    for (const source of Object.keys(SOURCES)) {
      const after = revised(source);
      after.inbox_items = after.inbox_items.filter(item => item.kind !== parent.kind);
      const followup = gas.buildKazOsCalendarFollowup_(row, after);
      const changes = table.calendar_partial_window.consumer_identity.includes(source);
      identity(followup).forEach((value, index) => {
        assert.equal(value !== identity(original)[index], changes, `follow-up identity mismatch: ${source}`);
      });
      assert.deepEqual(plain(followup.source_revision_references), plain(gas.currentSourceRevisions_(after)));
      assert.equal(followup.calendar_event.ref, parent.calendar_event.ref);
      assert.equal(followup.input_contract.type, 'time_range');
      const pending = gas.applyKazOsDecisionLedger_(after);
      assert.equal(Boolean(find(pending, 'calendar_partial_window')), !changes, `follow-up ledger: ${source}`);
    }
  });
}

module.exports = { register, read, sha256, GAS_FILES };

if (require.main === module) {
  const gasDir = path.join(__dirname, '..', 'gas');
  const contracts = path.join(__dirname, 'contracts');
  const samplePath = path.join(contracts, 'kaz-inbox-producer-sample.json');
  const tablePath = path.join(contracts, 'decision-dependencies.json');
  register({ gasDir, samplePath, tablePath, checkLock() {
    const lock = JSON.parse(read(path.join(contracts, 'contract-lock.json')));
    const files = [samplePath, tablePath, ...GAS_FILES.map(name => path.join(gasDir, name))];
    assert.deepEqual(Object.keys(lock.sha256).sort(), files.map(file => path.basename(file)).sort());
    for (const file of files) {
      assert.equal(sha256(read(file)), lock.sha256[path.basename(file)],
        `${path.basename(file)}: lock が古いです。両repoの見本と表を揃え、kaz-context の contract-gates/consumer も更新する。`);
    }
  } });
}

(function (root) {
  'use strict';
  // kaz-context#659: three questions a day for one learner; graded and stored by the server.
  // Study data stays in memory only: never browser storage, Service Worker cache or logs.
  // Every payload string is rendered through textContent.
  const KINDS = ['term', 'formula', 'number', 'order'];
  const HINT = Object.freeze({
    term: '漢字でもひらがなでも大丈夫。', formula: '半角の英数字で。大文字と小文字は区別します（例：H2O）。',
    number: '数字だけで大丈夫（例：0.5）。', order: '正しい順にタップしてください。もう一度タップすると外せます。',
  });
  const isText = v => typeof v === 'string';

  const isBadges = b => b === null || b === undefined || (typeof b === 'object' && [b.yen, b.ready].every(Number.isInteger)
    && Array.isArray(b.requests) && b.requests.every(r => r && [r.number, r.count, r.yen].every(Number.isInteger) && ['open', 'paid', 'cancelled'].includes(r.state) && isText(r.at))
    && Array.isArray(b.badges) && b.badges.every(x => x && isText(x.kind) && isText(x.label) && [x.now, x.goal].every(Number.isInteger) && (x.day === null || isText(x.day))));
  function validate(data) {
    const ok = data && ['ready', 'preparing'].includes(data.status) && /^\d{4}-\d{2}-\d{2}$/.test(data.day) && Array.isArray(data.questions) && isBadges(data.badges)
      && data.questions.every(q => q && Number.isInteger(q.slot) && isText(q.subject) && isText(q.unit) && KINDS.includes(q.kind) && isText(q.prompt)
        && isText(q.unit_label) && Array.isArray(q.items) && q.items.every(isText)
        && (q.result === null || (typeof q.result.correct === 'boolean' && isText(q.result.answer) && isText(q.result.explanation) && isText(q.result.given))));
    if (!ok) throw Object.assign(new Error('DAILY_STUDY_INVALID_RESPONSE'), { code: 'DAILY_STUDY_INVALID_RESPONSE' });
    return data;
  }
  function counts(questions) {
    const answered = questions.filter(q => q.result);
    return { total: questions.length, answered: answered.length, correct: answered.filter(q => q.result.correct).length };
  }
  const shortDay = day => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
  // One study day runs from 20:00 to 20:00, so the period is always written out.
  function period(day) {
    const next = new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    return `${shortDay(day)} 20:00 〜 ${shortDay(next)} 20:00`;
  }
  function dayText(row) {
    if (!row.opened_at) return '未開封';
    return row.results.map(r => `${r.subject} ${r.correct === null ? '未回答' : r.correct ? '正解' : r.note ? `不正解（${r.note}）` : '不正解'}${r.reported ? '・問題に指摘あり' : ''}`).join('、');
  }

  const KIND = { streak: ['連続で学習', '日'], solved: ['正解した問題', '問'], cured: ['まちがいを克服', '問'] };
  const badgeName = badge => badge.kind === 'unit' ? `${badge.label} 全問正解` : `${KIND[badge.kind][0]} ${badge.goal}${KIND[badge.kind][1]}`;
  // One row per counter with its next goal, then one row per unit: [name, now, state, earned].
  function badgeRows(badges) {
    const rows = Object.entries(KIND).map(([kind, [name, unit]]) => {
      const mine = badges.filter(b => b.kind === kind), got = mine.filter(b => b.day).length, next = mine.find(b => !b.day);
      return [name, `${Math.max(0, ...mine.map(b => b.now))}${unit}`, [got ? `獲得 ${got}枚` : '', next ? `次は ${next.goal}${unit}` : ''].filter(Boolean).join('・'), got > 0];
    });
    return [...rows, ...badges.filter(b => b.kind === 'unit').map(b => [b.label, `${b.now}/${b.goal}問`, b.day ? '獲得' : 'まだ', Boolean(b.day)])];
  }
  const money = request => `${request.count}枚・${request.yen}円`;

  root.PALURUDailyStudy = Object.freeze({ validate, counts, period, dayText, badgeRows, badgeName });
  if (typeof document === 'undefined') return;
  const host = document.getElementById('dailyStudyPanel');
  const status = document.getElementById('dailyStudyStatus');
  const content = document.getElementById('dailyStudyContent');
  const reload = document.getElementById('dailyStudyReload');
  if (!host || !status || !content || !reload) return;

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = String(text);
    return el;
  }
  function action(label, className, run) {
    const el = make('button', className, label); el.type = 'button';
    el.addEventListener('click', run);
    return el;
  }
  function panel(title, side, ...body) {
    const section = make('section', 'ds-panel'), head = make('h2', 'ds-panel-head', title), inner = make('div', 'ds-panel-body');
    if (side) head.append(make('span', '', side));
    inner.append(...body); section.append(head, inner);
    return section;
  }

  // Transport problems are never described as a login or permission problem.
  const messages = {
    FORBIDDEN: 'このページを使える人が決まっています。', UNAUTHENTICATED: 'ログインし直してから開いてください。', AUTH_TOKEN_INVALID: 'ログインし直してから開いてください。',
    DAILY_STUDY_TIMEOUT: '時間がかかっています。', DAILY_STUDY_INVALID_RESPONSE: '受け取ったデータの形を確認できませんでした。',
    STUDY_ANSWER_NOT_NUMBER: '数字として読めませんでした。0.5 のように、数字だけで入れてください。',
    STUDY_ANSWER_INVALID: '答えを入れてから押してください（80文字まで）。',
  };
  const messageFor = error => messages[error?.code] || '通信できませんでした。';
  const DENIED = ['FORBIDDEN', 'UNAUTHENTICATED', 'AUTH_TOKEN_INVALID'];

  let call = null, isAdmin = false, last = null, record = null, busy = false, sequence = 0;
  let drafts = new Map(), errors = new Map();
  const clock = at => new Date(at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  function orderInput(question) {
    const box = make('div', 'ds-order'), picked = drafts.get(question.slot) || [];
    question.items.forEach((item, index) => {
      const place = picked.indexOf(index), button = action('', '', () => {
        drafts.set(question.slot, place < 0 ? [...picked, index] : picked.filter(i => i !== index));
        errors.delete(question.slot); render();
        content.querySelector(`[data-slot="${question.slot}"] .ds-order button:nth-child(${index + 1})`)?.focus({ preventScroll: true });
      });
      button.append(make('b', '', place < 0 ? '・' : place + 1), make('span', '', item));
      button.setAttribute('aria-pressed', String(place >= 0)); button.disabled = busy;
      box.append(button);
    });
    return box;
  }

  function answerForm(question, isNext, report) {
    const form = make('form', 'ds-field'), id = `dailyStudyAnswer${question.slot}`, hint = make('p', 'ds-sub', HINT[question.kind]);
    hint.id = id + 'Hint'; form.noValidate = true;
    if (question.kind === 'order') form.append(hint, orderInput(question));
    else {
      const label = make('label', '', 'あなたの答え'), input = make('input'), line = make('div', 'ds-line');
      label.htmlFor = input.id = id; input.type = 'text'; input.maxLength = 80; input.autocomplete = 'off'; input.value = drafts.get(question.slot) || '';
      input.setAttribute('autocapitalize', 'off'); input.setAttribute('autocorrect', 'off'); input.spellcheck = false;
      if (question.kind === 'number') input.inputMode = 'decimal';
      input.setAttribute('aria-describedby', `${id}Hint ${id}Error`); input.disabled = busy;
      input.addEventListener('input', () => drafts.set(question.slot, input.value));
      line.append(input); if (question.unit_label) line.append(make('span', 'ds-unit', question.unit_label));
      form.append(label, line, hint);
    }
    const error = make('p', 'ds-error', errors.get(question.slot) || ''); error.id = id + 'Error'; error.setAttribute('role', 'alert');
    const submit = make('button', isNext ? 'is-main' : '', '答える'); submit.type = 'submit'; submit.disabled = busy;
    const buttons = make('div', 'ds-buttons'); buttons.append(submit, report);
    form.append(error, buttons);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const value = drafts.get(question.slot);
      const empty = question.kind === 'order' ? (value || []).length !== question.items.length : !String(value || '').trim();
      if (empty) { errors.set(question.slot, question.kind === 'order' ? '全部の順番を選んでから押してください。' : messages.STUDY_ANSWER_INVALID); render(); return; }
      void send(question.slot, { action: 'answer', day: last.data.day, slot: question.slot, value });
    });
    return form;
  }

  function resultBox(question) {
    const { result } = question, box = make('div', 'ds-result'), facts = make('dl', 'ds-facts');
    box.append(make('p', `ds-mark ${result.correct ? 'is-ok' : 'is-ng'}`, result.correct ? '○ 正解' : `× 不正解${result.note ? `（${result.note}）` : ''}`));
    const unit = question.kind === 'number' && question.unit_label && !result.given.endsWith(question.unit_label) ? ` ${question.unit_label}` : '';
    facts.append(make('dt', '', 'あなたの答え'), make('dd', '', result.given + unit), make('dt', '', '正しい答え'), make('dd', '', result.answer));
    box.append(facts, make('p', 'ds-explain', result.explanation));
    if (!result.correct) box.append(make('p', 'ds-sub', 'この問題は、また後の日に出ます。'));
    return box;
  }

  function questionPanel(question, isNext) {
    const state = question.reported ? '指摘ずみ' : question.result ? '回答ずみ' : '未回答';
    const body = [make('p', 'ds-sub', question.unit + (question.review ? '・前に出た問題の復習' : '')), make('p', 'ds-prompt', question.prompt)];
    const report = action('この問題おかしい', '', () => {
      if (root.confirm('この問題を「おかしい」と知らせます。今後は出なくなります。')) void send(question.slot, { action: 'report', day: last.data.day, slot: question.slot });
    });
    report.disabled = busy;
    if (question.result) body.push(resultBox(question));
    else if (!question.reported) body.push(answerForm(question, isNext, report));
    if (question.reported) body.push(make('p', 'ds-sub', '問題がおかしいと受け付けました。この問題は、もう出ません。'));
    else if (question.result) {
      if (errors.get(question.slot)) body.push(make('p', 'ds-error', errors.get(question.slot)));
      const buttons = make('div', 'ds-buttons'); buttons.append(report); body.push(buttons);
    }
    const section = panel(`${question.slot}. ${question.subject}`, state, ...body);
    section.setAttribute('data-slot', question.slot);
    return section;
  }

  function table(names, rows) {
    const el = make('table', 'ds-table'), thead = make('thead'), head = make('tr'), body = make('tbody');
    for (const name of names) { const th = make('th', '', name); th.scope = 'col'; head.append(th); }
    thead.append(head); body.append(...rows); el.append(thead, body);
    return el;
  }
  function badgeTable(badges) {
    return table(['バッジ', 'いま', '状態'], badgeRows(badges.badges).map(([name, now, state, earned]) => {
      const tr = make('tr'), th = make('th', 'is-wrap', name); th.scope = 'row';
      tr.append(th, make('td', '', now), make('td', earned ? 'is-ok' : 'ds-stale', state));
      return tr;
    }));
  }
  function requestList(badges) {
    const closed = badges.requests.filter(r => r.state !== 'open').slice(0, 5);
    return closed.length ? [make('p', 'ds-sub', `これまでの換金：${closed.map(r => `${clock(r.at)} ${money(r)}（${r.state === 'paid' ? '受け渡しずみ' : '取り消し'}）`).join('、')}`)] : [];
  }
  function badgeError() { return errors.get('badges') ? [make('p', 'ds-error', errors.get('badges'))] : []; }

  function badgePanel(data, isMain) {
    const badges = data.badges, open = badges.requests.find(r => r.state === 'open'), line = make('p', 'ds-progress'), number = make('span'), body = [line];
    number.append(make('strong', '', badges.ready), document.createTextNode(` 枚 = ${badges.ready * badges.yen}円`));
    line.append(number, make('span', '', `1枚 ${badges.yen}円`));
    if (open) body.push(make('p', 'ds-note', `換金を申請中です：${money(open)}（${clock(open.at)}）。受け取ると、次の申請ができます。`));
    else if (badges.ready) {
      const button = action('換金する', isMain ? 'is-main' : '', () => {
        if (root.confirm(`バッジ${badges.ready}枚を${badges.ready * badges.yen}円に換金します。Kazに知らせます。`)) void send('badges', { action: 'redeem', day: data.day, count: badges.ready, number: badges.requests.length + 1 });
      }), buttons = make('div', 'ds-buttons');
      button.disabled = busy; buttons.append(button); body.push(buttons);
    }
    const section = panel('バッジ', open ? '申請中' : badges.ready ? '換金できます' : '', ...body, ...badgeError(), badgeTable(badges), ...requestList(badges));
    section.setAttribute('data-slot', 'badges');
    return section;
  }

  function moneyPanel(badges) {
    const open = badges.requests.find(r => r.state === 'open'), body = [];
    if (open) {
      const settle = (label, className, result, question) => {
        const button = action(label, className, () => { if (root.confirm(question)) void send('badges', { action: 'settle', number: open.number, result }); });
        button.disabled = busy; return button;
      };
      const buttons = make('div', 'ds-buttons');
      buttons.append(settle('渡した', 'is-main', 'paid', `${open.yen}円を渡したと記録します。あとから変えられません。`),
        settle('取り消す', 'is-danger', 'cancelled', `この申請を取り消します。バッジ${open.count}枚は本人に戻ります。`));
      body.push(make('p', 'ds-note', `換金の申請：${money(open)}（${clock(open.at)}）`), buttons);
    }
    body.push(make('p', '', `まだ換金していないバッジ：${badges.ready}枚・${badges.ready * badges.yen}円（1枚 ${badges.yen}円）`));
    const section = panel('本人のバッジ', open ? '申請あり' : '', ...body, ...badgeError(), badgeTable(badges), ...requestList(badges));
    section.setAttribute('data-slot', 'badges');
    return section;
  }

  function recordPanel() {
    if (record.error) return panel('本人の記録', '', make('p', 'ds-error', `${record.error}再読み込みで、もう一度確かめられます。`));
    const days = record.data.days.map(row => {
      const tr = make('tr'), th = make('th', '', shortDay(row.day)); th.scope = 'row';
      tr.append(th, make('td', row.opened_at ? '' : 'ds-stale', dayText(row)));
      return tr;
    });
    return panel('本人の記録（14日分）', record.data.released ? '公開中' : '公開前', make('p', 'ds-sub', record.data.released
      ? `問題バンク ${record.data.bank_total}問。日付は、問題が出た日です。` : `問題バンク ${record.data.bank_total}問。内容の確認が終わるまで、本人には「準備中」と出ます。`), table(['日', '結果'], days));
  }

  function render() {
    const { data, receivedAt } = last, nodes = [], theirs = record?.data?.badges, asked = Boolean(theirs?.requests.some(r => r.state === 'open'));
    if (asked) nodes.push(moneyPanel(theirs)); // the owner arrives here from the LINE notice
    if (data.trial) nodes.push(make('p', 'ds-note', '管理者の試し解きです。本人の記録には入りません。'));
    if (data.status === 'preparing') nodes.push(panel('今日の学習', '準備中', make('p', '', '問題を準備しています。今日の学習は、LINEの「学習チャットを開く」から進めてください。')));
    else {
      const count = counts(data.questions), next = data.questions.find(q => !q.result && !q.reported), line = make('p', 'ds-progress'), number = make('span');
      number.append(make('strong', '', `${count.answered}/${count.total}`), document.createTextNode(' 問 回答ずみ'));
      line.append(number, make('span', '', count.answered ? `正解 ${count.correct}問` : 'まだ答えていません'));
      const summary = [line, make('p', 'ds-sub', `この3問の期間：${period(data.day)}`)];
      const fresh = data.trial || !data.badges ? [] : data.badges.badges.filter(b => b.day === data.day);
      if (fresh.length) summary.push(make('p', 'ds-new', `今日もらったバッジ：${fresh.map(badgeName).join('、')}`));
      if (!next) summary.push(make('p', '', '今日の分は終わりです。おつかれさま。'));
      nodes.push(panel('今日の3問', next ? '' : '完了', ...summary), ...data.questions.map(q => questionPanel(q, q === next && !asked)));
      if (data.badges && !data.trial) nodes.push(badgePanel(data, !next));
    }
    const chat = make('a', 'ds-link', 'ChatGPTを開く'); chat.href = 'https://chatgpt.com/'; chat.target = '_blank'; chat.rel = 'noopener noreferrer';
    nodes.push(panel('英検の2問', 'ChatGPT', make('p', '', '英検は、いつもの学習チャットで解きます。'), chat));
    if (theirs && !asked) nodes.push(moneyPanel(theirs));
    if (record) nodes.push(recordPanel());
    nodes.push(make('p', 'ds-sub', `最後に読み込んだ時刻：${clock(receivedAt)}`));
    content.replaceChildren(...nodes);
  }

  function reset() {
    sequence++; last = record = null; busy = false; drafts = new Map(); errors = new Map();
    content.replaceChildren(); status.textContent = ''; reload.disabled = false; host.setAttribute('aria-busy', 'false');
  }
  function setBusy(value) { busy = value; reload.disabled = value; host.setAttribute('aria-busy', String(value)); }
  function accept(data) {
    if (last && last.data.day !== data.day) { drafts = new Map(); errors = new Map(); }
    last = { data, receivedAt: Date.now() };
  }

  async function load() {
    if (!call) { content.replaceChildren(); status.textContent = messages.FORBIDDEN; return; }
    if (busy) return;
    const current = ++sequence;
    setBusy(true); status.textContent = '読み込み中…';
    try {
      const [today, days] = await Promise.all([call({ action: 'today' }).then(validate),
        isAdmin ? call({ action: 'status' }).then(data => ({ data }), error => ({ error: messageFor(error) })) : null]);
      if (current !== sequence) return;
      accept(today); record = days; status.textContent = '';
    } catch (error) {
      if (current !== sequence) return;
      if (DENIED.includes(error?.code)) { last = null; content.replaceChildren(); status.textContent = messageFor(error); }
      else status.textContent = `${messageFor(error)}再読み込みを押してください。${last ? `下は ${clock(last.receivedAt)} の内容です。` : ''}`;
    } finally {
      if (current === sequence) { setBusy(false); if (last) render(); }
    }
  }

  async function send(slot, payload) {
    if (!call || busy) return;
    const current = ++sequence;
    errors.delete(slot); setBusy(true); status.textContent = '保存中…'; render();
    let changed = '';
    try {
      const data = await call(payload);
      if (payload.action !== 'settle') validate(data);
      if (current !== sequence) return;
      if (payload.action === 'settle') record = { data };
      else accept(data);
      drafts.delete(slot); status.textContent = '';
    } catch (error) {
      if (current !== sequence) return;
      status.textContent = '';
      if (error?.code === 'STUDY_DAY_CHANGED') changed = '20時を過ぎたので、新しい問題に変わりました。';
      else if (error?.code === 'STUDY_BADGES_CHANGED') changed = 'バッジの枚数が変わりました。確かめてから、もう一度押してください。';
      else if (DENIED.includes(error?.code)) { reset(); status.textContent = messageFor(error); return; }
      // The first stored answer always wins, so pressing again is safe.
      else errors.set(slot, messageFor(error) + (/^STUDY_ANSWER_/.test(error?.code || '') ? '' : 'もう一度押してください。二重に記録されることはありません。'));
    } finally {
      if (current === sequence) { setBusy(false); if (last) render(); }
    }
    if (changed) { await load(); status.textContent = changed; }
    else content.querySelector(`[data-slot="${slot}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }

  reload.addEventListener('click', () => { void load(); });
  document.getElementById('dailyStudyBack')?.addEventListener('click', () => document.dispatchEvent(new CustomEvent('paruru:view-request', { detail: { viewName: 'home' } })));
  // A token refresh re-sends this event: keep what is already on screen.
  document.addEventListener('paruru:authenticated', event => {
    const detail = event.detail || {}, role = detail.context?.role;
    isAdmin = role === 'admin';
    call = ['admin', 'self_record'].includes(role) && typeof detail.dailyStudyApi === 'function' ? detail.dailyStudyApi : null;
    if (!call) reset();
  });
  document.addEventListener('daily-study:opened', event => { const pending = load(); event.detail?.waitUntil?.(pending); });
  document.addEventListener('kaz-os:locked', () => { call = null; reset(); });
})(globalThis);

(function(root, doc) {
  'use strict';

  const view = doc.getElementById('memberAccess');
  if (!view) return;
  const membersNode = view.querySelector('[data-access-members]');
  const groups = view.querySelector('[data-access-features]');
  const status = view.querySelector('[data-access-status]');
  const retry = view.querySelector('[data-access-retry]');
  const result = view.querySelector('[data-access-result]');
  const bar = view.querySelector('[data-access-save-bar]');
  const count = bar.querySelector('[data-access-count]');
  const save = bar.querySelector('[data-access-save]');
  const reset = bar.querySelector('[data-access-reset]');
  const changes = new Map();
  const accessGroups = {
    enforced: { heading: '使える機能', resultHeading: '利用権限の変更', on: '使える', off: '使えない' },
    entry: { heading: 'リンクの表示（権限ではありません）', resultHeading: 'リンク表示の変更', on: '表示する', off: '表示しない' },
  };
  let members = [];
  let selectedId = '';
  let adminId = '';
  let api;
  let busy = false;
  let generation = 0;

  function element(tag, text, className) {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function setStatus(message, canRetry = false) {
    status.textContent = message;
    status.hidden = !message;
    retry.hidden = !canRetry;
  }

  function selected() {
    return members.find(member => member.memberUserId === selectedId);
  }

  function accessWord(kind, value) {
    const { on, off } = accessGroups[kind];
    return value ? on : off;
  }

  function changeText(kind, before, after) {
    return `${accessWord(kind, before)} → ${accessWord(kind, after)}`;
  }

  function renderMembers() {
    membersNode.replaceChildren();
    members.forEach(member => {
      const button = element('button', '', 'secondary-button member-access-person');
      button.type = 'button';
      button.disabled = busy;
      button.setAttribute('aria-pressed', String(member.memberUserId === selectedId));
      button.append(element('span', member.displayName));
      if (member.locked) button.append(element('small', '管理者・変更できません'));
      button.addEventListener('click', () => {
        if (member.memberUserId === selectedId) return;
        if (changes.size && !root.confirm('保存していない変更があります。変更を取り消して、別の人を選びますか？')) return;
        selectedId = member.memberUserId;
        changes.clear();
        clearResult();
        setStatus('');
        render();
        Array.from(membersNode.children).find(node => node.getAttribute('aria-pressed') === 'true')?.focus();
      });
      membersNode.append(button);
    });
  }

  function renderRow(feature) {
    const row = element('li', '', 'member-access-row');
    const name = element('span', feature.label, 'member-access-name');
    const note = element('p', '', 'member-access-note');
    const toggle = element('button', '', 'secondary-button member-access-switch');
    toggle.type = 'button';
    toggle.disabled = busy || !feature.changeable;
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', feature.label);
    const track = element('span', '', 'member-access-track');
    track.setAttribute('aria-hidden', 'true');
    const word = element('span');
    toggle.append(track, word);

    function update() {
      const allowed = changes.get(feature.id) ?? feature.allowed;
      toggle.setAttribute('aria-checked', String(allowed));
      word.textContent = accessWord(feature.kind, allowed);
      note.textContent = feature.changeable
        ? changes.has(feature.id) ? `今 ${changeText(feature.kind, feature.allowed, allowed)}` : ''
        : feature.reason;
      note.hidden = !note.textContent;
    }

    toggle.addEventListener('click', () => {
      if (changes.has(feature.id)) changes.delete(feature.id);
      else changes.set(feature.id, !feature.allowed);
      update();
      renderBar();
    });
    update();
    row.append(name, toggle, note);
    return row;
  }

  function renderFeatures() {
    groups.replaceChildren();
    const member = selected();
    if (!member) return;
    for (const [kind, { heading }] of Object.entries(accessGroups)) {
      const section = element('section', '', 'member-access-group');
      section.append(element('h2', heading, 'member-access-band'));
      if (kind === 'entry') section.append(element('p', 'メニューとホームに出すかどうかだけを選びます。表示しなくても、URLを知っていれば開けます。', 'member-access-explainer'));
      const list = element('ul', '', 'member-access-list');
      member.features.filter(feature => feature.kind === kind).forEach(feature => list.append(renderRow(feature)));
      section.append(list);
      groups.append(section);
    }
  }

  function renderBar() {
    bar.hidden = changes.size === 0;
    count.textContent = `${changes.size}件を変更`;
    save.textContent = busy ? '保存中…' : '保存';
    save.disabled = busy;
    reset.disabled = busy;
  }

  function render() {
    renderMembers();
    renderFeatures();
    renderBar();
  }

  function clearResult() {
    result.hidden = true;
    result.replaceChildren();
  }

  function showResult(before, after) {
    const title = element('h2', '保存しました');
    title.tabIndex = -1;
    const time = new Date();
    const timestamp = element('time', time.toLocaleString('ja-JP', {
      timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
    }));
    timestamp.dateTime = time.toISOString();
    const summaries = [];
    for (const [kind, { resultHeading }] of Object.entries(accessGroups)) {
      const list = element('ul');
      after.features.filter(feature => feature.kind === kind).forEach(feature => {
        const previous = before.features.find(item => item.id === feature.id);
        if (previous && previous.allowed !== feature.allowed) {
          list.append(element('li', `${feature.label}　${changeText(kind, previous.allowed, feature.allowed)}`));
        }
      });
      if (list.childElementCount) summaries.push({ heading: resultHeading, list });
    }
    result.replaceChildren(title, timestamp);
    for (const { heading, list } of summaries) {
      if (summaries.length > 1) result.append(element('h3', heading));
      result.append(list);
    }
    result.append(element('p', '相手の画面には次に開いたときに反映されます'));
    result.hidden = false;
    title.focus({ preventScroll: true });
    result.scrollIntoView({ block: 'center', behavior: 'instant' });
  }

  function updateMembers(next, preferred) {
    if (!Array.isArray(next)) throw new Error();
    members = next;
    selectedId = members.find(member => member.memberUserId === preferred)?.memberUserId
      || members.find(member => !member.locked)?.memberUserId || members[0]?.memberUserId || '';
  }

  async function load() {
    if (!api || busy || changes.size) return;
    const expected = generation;
    busy = true;
    setStatus('読み込み中…');
    render();
    try {
      const data = await api('members.access.list');
      if (expected !== generation) return;
      updateMembers(data.members, selectedId);
      setStatus(members.length ? '' : '設定できる家族が見つかりませんでした。');
    } catch (error) {
      if (expected !== generation) return;
      setStatus(error?.code === 'FORBIDDEN' ? '管理者のアカウントで開き直してください。'
        : '家族の利用権限を読み込めませんでした。通信を確認して、もう一度読み込んでください。', error?.code !== 'FORBIDDEN');
    } finally {
      if (expected === generation) {
        busy = false;
        render();
      }
    }
  }

  async function saveChanges() {
    const before = selected();
    if (!api || busy || !changes.size || !before || before.locked) return;
    const expected = generation;
    const request = { targetMemberUserId: selectedId, revision: before.revision, changes: Object.fromEntries(changes) };
    busy = true;
    clearResult();
    setStatus('');
    render();
    try {
      const saved = await api('members.access.save', request);
      if (expected !== generation) return;
      if (saved.memberUserId !== before.memberUserId || !Array.isArray(saved.features)) throw new Error();
      members = members.map(member => member === before ? saved : member);
      changes.clear();
      showResult(before, saved);
    } catch (error) {
      if (expected !== generation) return;
      if (error?.code === 'ACCESS_CONFLICT') {
        try {
          const data = await api('members.access.list');
          if (expected !== generation) return;
          updateMembers(data.members, before.memberUserId);
          changes.clear();
          setStatus('別の画面で変更されました。最新の設定を表示したので、内容を確認してから選び直してください。');
        } catch (_) {
          if (expected === generation) setStatus('最新の設定を読み込めませんでした。通信を確認してから、もう一度保存を押してください。');
        }
      } else {
        const message = {
          ADMIN_LOCKED: 'この方は管理者になったため、変更できません。画面を開き直してください。',
          INVALID_INPUT: '設定が変わった可能性があります。画面を開き直して選び直してください。',
          FORBIDDEN: '管理者のアカウントで開き直してください。',
        }[error?.code];
        setStatus(message || '保存結果を確認できませんでした。通信を確認してから、もう一度保存を押してください。');
      }
    } finally {
      if (expected === generation) {
        busy = false;
        render();
        if (!status.hidden) {
          status.focus({ preventScroll: true });
          status.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
      }
    }
  }

  function clear() {
    generation += 1;
    api = null;
    adminId = '';
    busy = false;
    members = [];
    selectedId = '';
    changes.clear();
    clearResult();
    setStatus('');
    render();
  }

  doc.addEventListener('paruru:authenticated', event => {
    const detail = event.detail;
    if (detail.context.role !== 'admin' || adminId !== detail.context.memberUserId) clear();
    if (detail.context.role !== 'admin') return;
    adminId = detail.context.memberUserId;
    api = detail.memberAccessApi;
  });
  doc.addEventListener('kaz-os:locked', clear);
  doc.addEventListener('paruru:membership-refreshed', event => {
    if (event.detail.context.role !== 'admin' && adminId) clear();
  });
  doc.addEventListener('paruru:member-access-opened', () => { void load(); });
  doc.getElementById('memberAccessSettings')?.addEventListener('click', () => {
    doc.dispatchEvent(new CustomEvent('paruru:view-request', { detail: { viewName: 'member-access' } }));
  });
  retry.addEventListener('click', () => { void load(); });
  save.addEventListener('click', () => { void saveChanges(); });
  reset.addEventListener('click', () => {
    changes.clear();
    setStatus('');
    render();
    groups.querySelector('button:not(:disabled)')?.focus();
  });
})(globalThis, document);

(function(root, doc) {
  'use strict';

  // kaz-context#802: every AI's registered recurring work, read only.
  const GROUPS = [
    ['毎日', ['daily']], ['毎週', ['weekly']], ['毎月・数か月ごと', ['monthly', 'quarterly']],
    ['毎年', ['yearly']],
    ['くり返し・随時', ['interval', 'event']],
  ];
  const FREQUENCIES = GROUPS.flatMap(group => group[1]);
  const STOPPED = { paused: '停止中', unset: '未設定', retired: '終了' };
  const DAY = 86400000;
  const CONFIRM_DAYS = 35;
  const CLIENTS = { muse: 'ぷるる側', chatgpt: 'ちぃ兄側', claude: '蔵人', kurando: '蔵人', codeo: 'コデオ' };
  const REFUSED = ['FORBIDDEN', 'AUTHENTICATION_REQUIRED'];

  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const text = value => typeof value === 'string';
  const time = value => text(value) && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
  const texts = value => Array.isArray(value) && value.every(text);

  function validRoutine(row) {
    return object(row) && text(row.id) && text(row.title) && row.title.trim() !== ''
      && ['purpose', 'when', 'notify', 'runs_on'].every(key => text(row[key]))
      && FREQUENCIES.includes(row.frequency) && ['request', 'background'].includes(row.kind)
      && text(row.state) && (row.state === 'active' || Object.hasOwn(STOPPED, row.state))
      && (row.time === null || text(row.time) && /^([01]\d|2[0-3]):[0-5]\d$/.test(row.time))
      && (row.source === null || text(row.source)) && time(row.confirmed_at)
      && text(row.confirmed_by) && typeof row.proxy === 'boolean';
  }

  function validate(value) {
    const ok = object(value) && value.schema_version === 'kaz-ai-routines-v1' && time(value.fetched_at)
      && Array.isArray(value.owners) && value.owners.length > 0
      && value.owners.every(owner => object(owner) && text(owner.owner) && owner.owner !== '')
      && new Set(value.owners.map(owner => owner.owner)).size === value.owners.length
      && value.owners.every(owner => text(owner.label) && typeof owner.broken === 'boolean'
        && (owner.updated_at === null || time(owner.updated_at))
        && (owner.declared === null || (Number.isSafeInteger(owner.declared) && owner.declared >= 0))
        && Array.isArray(owner.routines) && owner.routines.every(validRoutine))
      && (value.drift === null || (object(value.drift) && time(value.drift.checked_at)
        && texts(value.drift.unregistered) && texts(value.drift.unchecked)
        && Array.isArray(value.drift.missing) && value.drift.missing.every(row => object(row) && text(row.id) && text(row.title)
          && text(row.owner))));
    if (!ok) throw Object.assign(new Error('ROUTINES_CONTRACT_INVALID'),
      { code: 'ROUTINES_CONTRACT_INVALID', transportClassification: 'parse' });
    return value;
  }

  const live = owner => owner.routines.filter(row => row.state !== 'retired');
  const fold = value => value.normalize('NFKC').toLowerCase();
  const flatten = data => data.owners.flatMap(owner => owner.routines.map(row => ({ ...row, ai: owner.label, owner: owner.owner })));
  const byTime = (a, b) => (a.time || '99').localeCompare(b.time || '99') || a.title.localeCompare(b.title, 'ja');

  // "win:Task" → "Task（家のPC）"
  function place(name) {
    const [, kind, rest] = /^(win|gcs|codex):(.+)$/.exec(name) || [];
    return kind ? `${rest}（${{ win: '家のPC', gcs: 'クラウド', codex: 'コデオ' }[kind]}）` : name;
  }

  function search(data, query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    return flatten(data).filter(row => {
      const all = fold([row.title, row.purpose, row.when, row.notify, row.runs_on, row.ai].join('\n'));
      return words.every(word => all.includes(word));
    }).sort(byTime);
  }

  const shortfall = owner => owner.broken || !live(owner).length
    || (owner.declared !== null && live(owner).length < owner.declared);

  // Each line: what to check, and the names behind it.
  function checks(data, now) {
    const missing = data.owners.filter(owner => !owner.broken && owner.declared === null && !live(owner).length);
    const lines = data.owners.filter(owner => shortfall(owner) && !missing.includes(owner)).map(owner => ({ names: [],
      text: owner.broken ? `${owner.label} 登録を読めません` : `${owner.label} 登録 ${live(owner).length}/${owner.declared}件` }));
    if (missing.length) lines.push({ text: `未登録：${missing.map(owner => owner.label).join('、')}`, names: [] });
    const rows = flatten(data);
    const named = list => list.map(row => `${row.title}（${row.ai}）`);
    const unset = rows.filter(row => row.state === 'unset');
    if (unset.length) lines.push({ text: `必要だが未設定 ${unset.length}件`, names: named(unset) });
    const old = rows.filter(row => row.state === 'active' && now - Date.parse(row.confirmed_at) > CONFIRM_DAYS * DAY);
    if (old.length) lines.push({ text: `1か月以上、確認していない ${old.length}件`, names: named(old) });
    const drift = data.drift;
    if (drift?.unregistered.length) lines.push({ text: `動いているのに未登録 ${drift.unregistered.length}件`, names: drift.unregistered.map(place) });
    if (drift?.missing.length) lines.push({ text: `登録にあるのに見つからない ${drift.missing.length}件`, names: drift.missing.map(row => row.title) });
    return lines;
  }

  function sourceUrl(source) {
    const short = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(source || '');
    if (short) return `https://github.com/${short[1]}/issues/${short[2]}`;
    return /^https:\/\/github\.com\/[\w.\-/#?=]+$/.test(source || '') ? source : null;
  }

  function stamp(iso, now) {
    const parts = value => Object.fromEntries(new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo',
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(value).map(part => [part.type, part.value]));
    const at = parts(new Date(iso));
    const today = parts(new Date(now));
    const day = `${at.month}/${at.day}`;
    return { day, clock: (day === `${today.month}/${today.day}` ? '' : day + ' ') + `${at.hour}:${at.minute}` };
  }

  root.PALURUAiRoutines = Object.freeze({ validate, search, checks, sourceUrl, stamp });

  const view = doc?.getElementById('aiRoutinesView');
  if (!view) return;
  const part = name => view.querySelector(`[data-routines-${name}]`);
  const status = part('status');
  const retry = part('retry');
  const refresh = part('refresh');
  const input = part('search');
  const body = part('body');
  const side = part('side');
  const list = part('list');
  const foot = part('foot');
  let api = null;
  let member = '';
  let data = null;
  let failed = false;
  let busy = false;
  let chosen = '';
  let generation = 0;
  let opened = new Set();
  let backgroundOpen = false;

  function put(parent, tag, value = '', className = '') {
    const node = doc.createElement(tag);
    if (value) node.textContent = value;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  const band = (parent, label) => put(parent, 'h2', label, 'ai-routines-band');

  function renderStatus() {
    const now = Date.now();
    refresh.disabled = busy;
    retry.hidden = busy || Boolean(data) || !failed;
    status.classList.toggle('is-old', Boolean(data) && (failed || now - Date.parse(data.fetched_at) > 3600000));
    if (!data) {
      status.textContent = busy ? '読み込んでいます…' : failed ? '一覧を読み込めませんでした。' : '';
      return;
    }
    const at = stamp(data.fetched_at, now).clock;
    status.textContent = status.classList.contains('is-old') ? `更新できていません。${at} の内容です` : `${at} に取得${busy ? '（更新中）' : ''}`;
  }

  function renderChecks() {
    const lines = checks(data, Date.now());
    if (!lines.length) return;
    const section = put(side, 'section', '', 'ai-routines-checks');
    band(section, '確認が必要');
    const ul = put(section, 'ul');
    for (const line of lines) {
      const li = put(ul, 'li');
      if (!line.names.length) { li.textContent = line.text; continue; }
      const details = put(li, 'details');
      put(details, 'summary', line.text);
      const names = put(details, 'ul');
      line.names.forEach(name => put(names, 'li', name));
    }
  }

  function renderFilter() {
    const section = put(side, 'section', '', 'ai-routines-filter');
    band(section, 'AIで絞る');
    const buttons = put(section, 'div', '', 'ai-routines-owners');
    const add = (id, label, count) => {
      const button = put(buttons, 'button', label, 'ai-routines-button');
      button.type = 'button';
      button.dataset.routinesOwner = id;
      button.setAttribute('aria-pressed', String(chosen === id));
      put(button, 'small', count);
      button.addEventListener('click', () => {
        chosen = id;
        render();
        side.querySelector(`[data-routines-owner="${id}"]`)?.focus();
      });
    };
    add('', 'すべて', `${data.owners.reduce((sum, owner) => sum + live(owner).length, 0)}件`);
    for (const owner of data.owners) {
      add(owner.owner, owner.label, owner.broken ? '読めません' : live(owner).length ? `${live(owner).length}件` : '未登録');
    }
  }

  function renderRow(parent, row) {
    const key = `${row.owner}/${row.id}`;
    const details = put(put(parent, 'li'), 'details', '', 'ai-routines-row');
    details.open = opened.has(key);
    details.addEventListener('toggle', () => { details.open ? opened.add(key) : opened.delete(key); });
    const summary = put(details, 'summary');
    put(summary, 'strong', row.title);
    const line = put(summary, 'span', '', 'ai-routines-line');
    put(line, 'span', row.ai, 'ai-routines-ai');
    put(line, 'span', row.when + (STOPPED[row.state] ? `（${STOPPED[row.state]}）` : ''), 'ai-routines-when');
    put(line, 'span', row.notify || '通知なし', 'ai-routines-notify');
    const dl = put(details, 'dl');
    const fact = (label, value) => {
      if (!value) return null;
      put(dl, 'dt', label);
      return put(dl, 'dd', value);
    };
    fact('目的', row.purpose);
    fact('知らせる先', row.notify || '通知なし');
    fact('動く場所', row.runs_on);
    fact('最終確認', `${stamp(row.confirmed_at, Date.now()).day} ${CLIENTS[row.confirmed_by] || row.confirmed_by}${row.proxy ? '（代理）' : ''}`);
    const url = sourceUrl(row.source);
    if (url) {
      const link = put(fact('出どころ', ' '), 'a', 'GitHubで開く');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
  }

  function renderRows(parent, rows) {
    const ul = put(parent, 'ul', '', 'ai-routines-rows');
    rows.forEach(row => renderRow(ul, row));
  }

  function renderSearch(query) {
    const hits = search(data, query);
    band(list, `さがした結果 ${hits.length}件`);
    if (hits.length) { renderRows(list, hits); return; }
    put(list, 'p', '登録がありません', 'ai-routines-none');
    const open = data.owners.filter(shortfall).map(owner => owner.label);
    if (open.length) put(list, 'p', `仕組みが無いとは限りません。登録がそろっていないAI：${open.join('、')}`, 'ai-routines-note');
  }

  function renderList() {
    const rows = flatten(data).filter(row => !chosen || row.owner === chosen).sort(byTime);
    const requested = rows.filter(row => row.kind === 'request');
    for (const [label, frequencies] of GROUPS) {
      const found = requested.filter(row => row.state === 'active' && frequencies.includes(row.frequency));
      if (!found.length) continue;
      band(list, `${label} ${found.length}件`);
      renderRows(list, found);
    }
    const stopped = requested.filter(row => row.state !== 'active');
    if (stopped.length) {
      band(list, `止めているもの ${stopped.length}件`);
      renderRows(list, stopped);
    }
    if (!requested.length) put(list, 'p', '頼まれて続けている仕事の登録はまだありません', 'ai-routines-none');
    const background = rows.filter(row => row.kind === 'background');
    if (!background.length) return;
    const details = put(list, 'details', '', 'ai-routines-background');
    details.open = backgroundOpen;
    details.addEventListener('toggle', () => { backgroundOpen = details.open; });
    put(details, 'summary', `裏方の仕組み ${background.length}件`);
    renderRows(details, background);
  }

  function renderResults() {
    list.replaceChildren();
    const query = input.value.trim();
    side.classList.toggle('is-searching', Boolean(query));
    query ? renderSearch(query) : renderList();
  }

  function render() {
    renderStatus();
    body.hidden = !data;
    side.replaceChildren();
    if (!data) { list.replaceChildren(); return; }
    renderChecks();
    renderFilter();
    renderResults();
    foot.textContent = '登録された内容です。実際に動いたことの証明ではありません。'
      + (data.drift ? `${stamp(data.drift.checked_at, Date.now()).day} に、実際の予定と照合しました。` : '');
  }

  async function load() {
    if (!api || busy) return;
    const current = generation;
    busy = true;
    renderStatus();
    try {
      const value = validate(await api());
      if (current !== generation) return;
      data = value;
      failed = false;
    } catch (error) {
      if (current !== generation) return;
      failed = true;
      if (REFUSED.includes(error?.code)) data = null;
    }
    busy = false;
    render();
  }

  function clear() {
    generation += 1;
    api = null;
    member = '';
    data = null;
    failed = false;
    busy = false;
    chosen = '';
    backgroundOpen = false;
    opened = new Set();
    input.value = '';
    render();
  }

  doc.addEventListener('paruru:authenticated', event => {
    const { context, aiRoutinesApi } = event.detail;
    if (context.role !== 'admin' || member !== context.memberUserId) clear();
    if (context.role !== 'admin') return;
    member = context.memberUserId;
    api = aiRoutinesApi;
  });
  doc.addEventListener('kaz-os:locked', clear);
  doc.addEventListener('paruru:membership-refreshed', event => {
    if (event.detail.context.role !== 'admin' && member) clear();
  });
  doc.addEventListener('paruru:ai-routines-opened', () => { void load(); });
  refresh.addEventListener('click', () => { void load(); });
  retry.addEventListener('click', () => { void load(); });
  input.addEventListener('input', () => { if (data) renderResults(); });
  root.setInterval(() => { if (data) renderStatus(); }, 60000);
})(typeof globalThis !== 'undefined' ? globalThis : this, typeof document !== 'undefined' ? document : null);

(function (root) {
  'use strict';
  // kaz-context#659: daily quests for one learner; graded and stored by the server.
  // Study data stays in memory only: never browser storage, Service Worker cache or logs.
  // Every payload string is rendered through textContent.
  const KINDS = ['term', 'formula', 'number', 'order', 'choice'];
  const SESSION_IDS = ['am', 'pm'];
  const STUDY_HASH = '#daily-study';
  const DISPLAY_CODE = 'DAILY_STUDY_DISPLAY';
  const DISPLAY_LOCATION = Symbol();
  const RELOAD_LABEL = '画面を読み直す';
  const MAX_SUBJECTS = 3, MAX_ROUNDS_PER_SUBJECT = 3;
  const HINT = Object.freeze({
    term: '漢字でもひらがなでも大丈夫。', formula: '半角の英数字で。大文字と小文字は区別します（例：H2O）。',
    number: '数字だけで大丈夫（例：0.5）。', order: '正しい順にタップしてください。もう一度タップすると外せます。',
    choice: 'いちばん合うものを1つ選んでください。',
  });
  const isText = v => typeof v === 'string';

  function validInstant(value) {
    if (!isText(value) || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      || !Number.isFinite(Date.parse(value))) return false;
    const day = value.slice(0, 10), midnight = new Date(`${day}T00:00:00Z`);
    return Number.isFinite(midnight.getTime()) && midnight.toISOString().slice(0, 10) === day;
  }

  function validSchedule(schedule, questions) {
    if (!Array.isArray(schedule?.sessions) || schedule.sessions.length !== 2
      || !validInstant(schedule.next_at) || !validInstant(schedule.closes_at)) return false;
    const sessions = new Map(), released = new Map(questions.map(q => [q.slot, q]));
    if (released.size !== questions.length) return false;
    for (const session of schedule.sessions) {
      if (!session || !SESSION_IDS.includes(session.id) || sessions.has(session.id)
        || !validInstant(session.at) || typeof session.released !== 'boolean' || !Array.isArray(session.slots)) return false;
      if (!Number.isInteger(session.count) || session.count < 0 || session.count > MAX_SUBJECTS * MAX_ROUNDS_PER_SUBJECT) return false;
      // A write after release can see the evening before Today freezes its slots.
      const pendingEvening = session.id === 'pm' && session.slots.length === 0;
      if (!pendingEvening && session.slots.length !== (session.released ? session.count : 0)) return false;
      const subjects = new Map();
      for (const slot of session.slots) {
        const q = released.get(slot);
        if (!Number.isInteger(slot) || slot < 1 || !q) return false;
        released.delete(slot);
        const rounds = (subjects.get(q.subject) ?? 0) + 1;
        subjects.set(q.subject, rounds);
        if (subjects.size > MAX_SUBJECTS || rounds > MAX_ROUNDS_PER_SUBJECT) return false;
      }
      sessions.set(session.id, session);
    }
    const am = sessions.get('am'), pm = sessions.get('pm');
    const nextAt = Date.parse(schedule.next_at), closesAt = Date.parse(schedule.closes_at);
    return released.size === 0 && am.released && Date.parse(am.at) < Date.parse(pm.at) && Date.parse(pm.at) < closesAt
      && (!pm.released || Math.max(...am.slots) < Math.min(...pm.slots))
      && (pm.released ? schedule.next === 'day' && nextAt >= closesAt : schedule.next === 'session' && nextAt === Date.parse(pm.at));
  }

  const isBadges = b => b === null || b === undefined || (typeof b === 'object' && [b.yen, b.ready].every(Number.isInteger)
    && Array.isArray(b.requests) && b.requests.every(r => r && [r.number, r.count, r.yen].every(Number.isInteger) && ['open', 'paid', 'cancelled'].includes(r.state) && isText(r.at))
    && Array.isArray(b.badges) && b.badges.every(x => x && isText(x.id) && ['streak', 'solved', 'cured', 'unit'].includes(x.kind)
      && isText(x.label) && [x.now, x.goal].every(Number.isInteger) && (x.day === null || isText(x.day))));
  const FEVER_STATES = { waiting: '順番待ち', active: '開催中', ended: '終了', excluded: '対象外' };
  const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
  const feverBonus = value => nonnegative(value) && value <= 50;
  const driveFolder = value => isText(value) && /^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]+$/.test(value);
  const jstInstant = value => validInstant(value) && value.endsWith('+09:00');
  const feverDates = row => jstInstant(row.started_at) && jstInstant(row.ends_at)
    && Date.parse(row.started_at) < Date.parse(row.ends_at);
  const noFeverDates = row => row.started_at === null && row.ends_at === null;

  function validFever(fever) {
    if (!fever || !['active', 'idle'].includes(fever.state) || !driveFolder(fever.upload_url)
      || ![fever.checked, fever.good, fever.queued].every(value => typeof value === 'boolean')
      || !nonnegative(fever.correct) || !feverBonus(fever.bonus) || ![0, 1, 2].includes(fever.week_left)) return false;
    if (fever.state === 'idle') return noFeverDates(fever) && fever.next === null;
    const step = fever.next;
    return feverDates(fever) && (step === null || (step && fever.correct < step.correct
      && ((step.correct === 5 && step.bonus === 20) || (step.correct === 10 && step.bonus === 40))));
  }

  function validFeverRows(rows) {
    return Array.isArray(rows) && rows.every(row => row && isText(row.state) && Object.hasOwn(FEVER_STATES, row.state)
      && Number.isSafeInteger(row.number) && row.number > 0 && nonnegative(row.photos)
      && nonnegative(row.correct) && feverBonus(row.bonus) && typeof row.good === 'boolean'
      && (feverDates(row) || (['waiting', 'excluded'].includes(row.state) && noFeverDates(row))))
      && new Set(rows.map(row => row.number)).size === rows.length;
  }

  function withValidatedBonus(data, adminStatus = false) {
    if (!data.badges) return data;
    const { fever, fevers, bonus, ...badges } = data.badges;
    if (!adminStatus && !Object.hasOwn(data.badges, 'fever') && !Object.hasOwn(data.badges, 'fevers')
      && !Object.hasOwn(data.badges, 'bonus') && !badges.requests.some(r => Object.hasOwn(r, 'bonus'))) return data;
    const validLearnerFever = validFever(fever) && nonnegative(bonus)
      && Number.isSafeInteger(badges.yen * badges.ready + bonus);
    const validAdminFever = adminStatus && validFeverRows(fevers);
    if (validLearnerFever) badges.fever = fever;
    if (validAdminFever) badges.fevers = fevers;
    if ((validLearnerFever || validAdminFever) && nonnegative(bonus)
      && Number.isSafeInteger(badges.yen * badges.ready + bonus)) badges.bonus = bonus;
    badges.requests = badges.requests.map(request => {
      if (!Object.hasOwn(request, 'bonus') || ((validLearnerFever || validAdminFever)
        && nonnegative(request.bonus) && request.bonus <= request.yen)) return request;
      const { bonus: discardedBonus, ...remaining } = request;
      return remaining;
    });
    return { ...data, badges };
  }

  function validate(data) {
    const ok = data && ['ready', 'preparing'].includes(data.status) && /^\d{4}-\d{2}-\d{2}$/.test(data.day) && Array.isArray(data.questions) && isBadges(data.badges)
      && data.questions.every(q => q && Number.isInteger(q.slot) && isText(q.subject) && isText(q.unit) && KINDS.includes(q.kind) && isText(q.prompt)
        && isText(q.unit_label) && Array.isArray(q.items) && q.items.every(isText)
        && (q.kind !== 'choice' || (q.items.length === 4 && q.items.every(item => item.trim()) && new Set(q.items).size === 4))
        && (q.result === null || (typeof q.result?.correct === 'boolean' && isText(q.result.answer) && isText(q.result.explanation) && isText(q.result.given))))
      && (!Object.hasOwn(data, 'schedule') || validSchedule(data.schedule, data.questions));
    if (!ok) throw invalidResponse();
    return withValidatedBonus(data);
  }
  function counts(questions) {
    const answered = questions.filter(q => q.result);
    return { total: questions.length, answered: answered.length, correct: answered.filter(q => q.result.correct).length };
  }
  const shortDay = day => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
  // Legacy study days use a 20:00 cutoff.
  function period(day) {
    const next = new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    return `${shortDay(day)} 20:00 〜 ${shortDay(next)} 20:00`;
  }
  function dayText(row) {
    if (!row.opened_at) return '未開封';
    return row.results.map(recordResult).join('、');
  }
  const recordResult = r => `${r.subject} ${r.correct === null ? '未回答' : r.correct ? '正解' : r.note ? `不正解（${r.note}）` : '不正解'}${r.reported ? '・問題に指摘あり' : ''}`;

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
  const yenWithBonus = (base, bonus) => `${base}円 ＋ フィーバー ${bonus}円 = ${base + bonus}円`;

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
  function photoFolderLink(label, className, url) {
    const link = make('a', className, label);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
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
    DAILY_STUDY_NETWORK: '塔から返事が来ません。（N1）',
    DAILY_STUDY_UNREADABLE: '塔からの返事を読み取れませんでした。（R1）',
    STUDY_UNAVAILABLE: '今は塔を利用できません。（S1）',
    STUDY_ANSWER_NOT_NUMBER: '数字として読めませんでした。0.5 のように、数字だけで入れてください。',
    STUDY_ANSWER_INVALID: '答えを入れてから押してください（80文字まで）。',
    STUDY_DAY_CHANGED: '新しいクエストの時間になりました。',
    STUDY_BADGES_CHANGED: 'バッジの枚数が変わりました。確かめてから、もう一度押してください。',
  };
  const messageFor = error => error?.code === DISPLAY_CODE
    ? `画面を表示できませんでした。（D1${error[DISPLAY_LOCATION] ? '・' + error[DISPLAY_LOCATION] : ''}）`
    : Object.hasOwn(messages, error?.code) ? messages[error.code] : '通信できませんでした。（U1）';
  const denied = error => ['FORBIDDEN', 'UNAUTHENTICATED', 'AUTH_TOKEN_INVALID'].includes(error?.code);
  const invalidResponse = () => Object.assign(new Error('DAILY_STUDY_INVALID_RESPONSE'), { code: 'DAILY_STUDY_INVALID_RESPONSE' });
  function displayLocation(cause) {
    try {
      const stack = cause?.stack;
      if (typeof stack !== 'string') return '';
      const scripts = new URL('./features/daily-study/', document.baseURI).href;
      for (const frame of stack.split('\n')) {
        // Chrome: "at function (URL:line:column)". Safari: "function@URL:line:column".
        const match = frame.trim().match(/^(?:at (?:.*? \()?|[^@]*@)(https?:\/\/[^\s()]+?\.js(?:\?v=[\w.-]+)?):([1-9]\d{0,6})(?::\d+)?\)?$/);
        if (!match) continue;
        const [, url, line] = match;
        const script = url.split('?')[0];
        for (const file of ['game.js', 'page.js']) {
          if (script === scripts + file) return `${file}:${line}`;
        }
      }
    } catch (_) {
      // Some thrown values do not expose a readable stack.
    }
    return '';
  }
  function displayError(cause) {
    const location = displayLocation(cause);
    try {
      const diagnostics = root.PALURUTransportDiagnostics;
      diagnostics?.record(diagnostics.start('study', 'study.render'), {
        errorCode: location ? `D1_${location.toUpperCase().replace(/[.:]/g, '_')}` : 'D1',
        classification: 'unknown',
        outcome: 'unresolved',
      });
    } catch (_) {
      // Diagnostics must never interrupt the recovery screen.
    }
    return { code: DISPLAY_CODE, [DISPLAY_LOCATION]: location };
  }
  function reloadStudyPage() {
    if (root.location.hash !== STUDY_HASH) root.history.replaceState(root.history.state, '', STUDY_HASH);
    root.location.reload();
  }
  const retryMessage = error => messageFor(error) + (/^STUDY_ANSWER_/.test(error?.code || '') ? '' : 'もう一度押してください。二重に記録されることはありません。');
  const answerError = (question, value) => {
    if (question.kind === 'order') return value?.length === question.items.length ? '' : '全部の順番を選んでから押してください。';
    if (question.kind === 'choice') return Number.isInteger(value) && value >= 0 && value < question.items.length ? '' : '1つ選んでから押してください。';
    return typeof value === 'string' && value.trim() && value.length <= 80 ? '' : messages.STUDY_ANSWER_INVALID;
  };
  const clock = at => new Date(at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const goHome = () => document.dispatchEvent(new CustomEvent('paruru:view-request', { detail: { viewName: 'home' } }));

  root.PALURUDailyStudy = Object.freeze({
    validate, validInstant, counts, period, dayText, badgeRows, badgeName, make, action, clock, money, yenWithBonus, photoFolderLink, goHome,
    messageFor, denied, invalidResponse, displayError, reloadStudyPage, retryMessage, answerError, hints: HINT, request,
  });
  if (typeof document === 'undefined') return;
  const admin = document.getElementById('dailyStudyAdmin');
  const host = document.getElementById('dailyStudyPanel');
  const status = document.getElementById('dailyStudyStatus');
  const content = document.getElementById('dailyStudyContent');
  const reload = document.getElementById('dailyStudyReload');
  if (!admin || !host || !status || !content || !reload) return;
  const recordReloadLabel = reload.textContent;

  let call = null, role = '', member, epoch = 0, inFlight = null;
  let record = null, receivedAt = null, recordError = null, busy = false;
  let recordDisplayFailed = false;
  const game = () => root.PALURUStudyGame;
  const adminActions = ['status', 'settle', 'fever_mark'];

  async function request(payload) {
    const current = epoch;
    // A new session may open while the preceding transport is winding down.
    while (inFlight) await inFlight.catch(() => {});
    if (current !== epoch) return null;
    const adminAction = adminActions.includes(payload.action);
    if (!call || (role === 'viewer' ? payload.action !== 'status' : adminAction && role !== 'admin')) {
      throw Object.assign(new Error('FORBIDDEN'), { code: 'FORBIDDEN' });
    }
    const transport = call;
    // A reminder acknowledgement has no screen state to apply. It starts after
    // foreground work, but never owns the slot that an answer needs.
    if (payload.action === 'nudge_seen') {
      if (role === 'self_record') await transport(payload);
      return null;
    }
    const pending = Promise.resolve().then(() => current === epoch ? transport(payload) : null);
    inFlight = pending;
    try {
      const data = await pending;
      if (current !== epoch) return null;
      if (adminAction) {
        if (!Array.isArray(data?.days) || !isBadges(data.badges)) throw invalidResponse();
        const status = withValidatedBonus(data, true);
        if (payload.action === 'fever_mark') {
          const marked = status.badges?.fevers?.find(row => row.number === payload.number);
          if (!marked || (payload.result === 'good' ? !marked.good || marked.state === 'excluded' : marked.state !== 'excluded')) {
            throw invalidResponse();
          }
        }
        return status;
      }
      if (Boolean(data?.trial) !== (role === 'admin')) throw invalidResponse();
      return validate(data);
    } catch (error) {
      if (current === epoch) throw error;
      return null;
    } finally {
      inFlight = null;
    }
  }

  function renderRecord() {
    const nodes = [];
    if (role === 'viewer') nodes.push(make('p', 'ds-sub', '見るだけの画面です。'));
    if (record?.data?.badges) nodes.push(moneyPanel(record.data.badges));
    if (record?.data?.badges?.fevers) nodes.push(feverPanel(record.data.badges));
    if (record) nodes.push(recordPanel());
    if (role === 'admin') {
      const trial = action('本人の画面を試す', '', () => { if (role === 'admin' && !busy) void game()?.open(); });
      trial.disabled = busy;
      nodes.push(trial);
    }
    if (receivedAt) nodes.push(make('p', 'ds-sub', `最後に読み込んだ時刻：${clock(receivedAt)}`));
    content.replaceChildren(...nodes);
  }

  function renderRecordSafely() {
    try {
      renderRecord();
      return true;
    } catch (cause) {
      recordDisplayFailed = true;
      status.textContent = messageFor(displayError(cause));
      content.replaceChildren();
      reload.textContent = RELOAD_LABEL;
      return false;
    }
  }

  function setBusy(value) {
    busy = value;
    reload.disabled = value;
    host.setAttribute('aria-busy', String(value));
  }

  function reset() {
    epoch++;
    record = receivedAt = null;
    recordError = null;
    recordDisplayFailed = false;
    reload.textContent = recordReloadLabel;
    admin.hidden = true;
    setBusy(false);
    content.replaceChildren();
    status.textContent = '';
    game()?.reset();
  }

  async function loadRecord(payload = { action: 'status' }) {
    if (busy || recordDisplayFailed || (role !== 'admin' && role !== 'viewer')) return;
    const current = epoch;
    const saving = payload.action !== 'status';
    recordError = null;
    setBusy(true);
    status.textContent = saving ? '保存中…' : '読み込み中…';
    if (!renderRecordSafely()) {
      setBusy(false);
      return;
    }
    let data;
    try {
      data = await request(payload);
    } catch (error) {
      if (current !== epoch) return;
      if (denied(error)) {
        record = receivedAt = null;
        status.textContent = messageFor(error);
      } else if (saving) {
        recordError = { action: payload.action, message: retryMessage(error) };
        status.textContent = '';
      } else {
        if (!record?.data) record = { error: messageFor(error) };
        status.textContent = receivedAt
          ? `${messageFor(error)}再読み込みを押してください。下は ${clock(receivedAt)} の内容です。` : '';
      }
    } finally {
      if (current === epoch) setBusy(false);
    }
    if (current !== epoch) return;
    if (data) {
      record = { data };
      receivedAt = Date.now();
      status.textContent = payload.action === 'fever_mark'
        ? (payload.result === 'good' ? 'いい点（+10円）を記録しました。' : '対象外として記録しました。') : '';
    }
    renderRecordSafely();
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
  function badgeError(action) {
    return recordError?.action === action ? [make('p', 'ds-error', recordError.message)] : [];
  }

  function recordAction(label, className, payload, question) {
    const button = action(label, className, () => {
      if (!busy && root.confirm(question)) void loadRecord(payload);
    });
    button.disabled = busy;
    return button;
  }

  function recordAmount(label, count, total, bonus, context, className = '') {
    if (!bonus) return make('p', className, `${label}${money({ count, yen: total })}${context}`);
    const line = make('p', `ds-amount ${className}`.trim());
    line.append(make('span', '', label), make('strong', '', money({ count, yen: total })), make('span', '', context));
    const breakdown = make('span', 'ds-amount-parts');
    breakdown.append(make('span', '', `内訳 ${total - bonus}円 ＋`), make('span', '', `フィーバー ${bonus}円`));
    line.append(breakdown);
    return line;
  }

  function moneyPanel(badges) {
    const open = badges.requests.find(r => r.state === 'open'), body = [];
    if (open) {
      body.push(recordAmount('換金の申請：', open.count, open.yen, open.bonus, `（${clock(open.at)}）`, 'ds-note'));
      if (role === 'admin') {
        const settle = (label, className, result, question) => recordAction(label, className,
          { action: 'settle', number: open.number, result }, question);
        const buttons = make('div', 'ds-buttons');
        buttons.append(settle('渡した', 'is-main', 'paid', `${open.yen}円を渡したと記録します。あとから変えられません。`),
          settle('取り消す', 'is-danger', 'cancelled', `この申請を取り消します。バッジ${open.count}枚は本人に戻ります。`));
        body.push(buttons);
      }
    }
    const base = badges.ready * badges.yen;
    const bonus = badges.bonus ?? 0;
    body.push(recordAmount('まだ換金していないバッジ：', badges.ready, base + bonus, bonus, `（1枚 ${badges.yen}円）`));
    const section = panel('本人のバッジ', open ? '申請あり' : '', ...body, ...badgeError('settle'), badgeTable(badges), ...requestList(badges));
    section.setAttribute('data-slot', 'badges');
    return section;
  }

  function feverPanel(badges) {
    const body = [], list = make('ul', 'ds-fever-list');
    if (role === 'admin') {
      if (badges.fever) body.push(photoFolderLink('写真フォルダを開く', 'ds-folder-link', badges.fever.upload_url));
      body.push(make('p', 'ds-sub', 'いい点の目安は6割以上。'), ...badgeError('fever_mark'));
    }
    for (const fever of badges.fevers) {
      const item = make('li', 'ds-fever-row');
      const start = fever.started_at ? `開始 ${clock(fever.started_at)}` : '開始前';
      item.append(make('p', 'ds-fever-start', `${start}・${FEVER_STATES[fever.state]}`));
      const stats = make('p', 'ds-fever-stats');
      stats.append(make('span', '', `写真 ${fever.photos}枚`), make('span', '', `正解 ${fever.correct}問`),
        make('span', '', `ボーナス ${fever.bonus}円`));
      item.append(stats);
      if (fever.good) item.append(make('p', 'ds-sub', 'いい点（+10円）を記録済み'));
      if (role === 'admin' && fever.state !== 'excluded' && !fever.good) {
        const buttons = make('div', 'ds-buttons');
        const mark = (label, className, result, message) => recordAction(label, className,
          { action: 'fever_mark', number: fever.number, result }, `${start}のフィーバーを${message}あとから変えられません。`);
        buttons.append(mark('いい点（+10円）', '', 'good', 'いい点（+10円）として記録します。'),
          mark('対象外にする', 'is-danger', 'excluded', '対象外にします。'));
        item.append(buttons);
      }
      list.append(item);
    }
    body.push(badges.fevers.length ? list : make('p', '', 'フィーバーの記録はまだありません。'));
    return panel('小テストのフィーバー', '', ...body);
  }

  function recordPanel() {
    if (record.error) return panel('本人の記録', '', make('p', 'ds-error', `${record.error}再読み込みで、もう一度確かめられます。`));
    const days = record.data.days.map(row => {
      const tr = make('tr'), th = make('th', '', shortDay(row.day)); th.scope = 'row';
      const result = make('td', row.opened_at ? '' : 'ds-stale');
      if (row.opened_at && row.results.length > 3) {
        const list = make('ul', 'ds-day-results');
        list.append(...row.results.map(item => make('li', '', recordResult(item))));
        result.append(list);
      } else result.textContent = dayText(row);
      tr.append(th, result);
      return tr;
    });
    return panel('本人の記録（14日分）', record.data.released ? '公開中' : '公開前', make('p', 'ds-sub', record.data.released
      ? `問題バンク ${record.data.bank_total}問。日付は、問題が出た日です。` : `問題バンク ${record.data.bank_total}問。内容の確認が終わるまで、本人には「準備中」と出ます。`), table(['日', '結果'], days));
  }

  reload.addEventListener('click', () => {
    if (recordDisplayFailed) reloadStudyPage();
    else void loadRecord();
  });
  document.getElementById('dailyStudyBack')?.addEventListener('click', goHome);
  document.addEventListener('paruru:authenticated', event => {
    const detail = event.detail || {}, context = detail.context, nextMember = context?.memberUserId;
    const viewer = context?.role !== 'admin' && nextMember !== 'second_son' && context?.features?.['daily-study'] === true;
    const nextRole = viewer ? 'viewer' : context?.role;
    const nextCall = (viewer || ['admin', 'self_record'].includes(nextRole)) && typeof detail.dailyStudyApi === 'function' ? detail.dailyStudyApi : null;
    if (!nextCall || nextRole !== role || nextMember !== member) reset();
    role = nextCall ? nextRole : '';
    member = nextCall ? nextMember : undefined;
    call = nextCall;
  });
  document.addEventListener('daily-study:opened', event => {
    admin.hidden = role !== 'admin' && role !== 'viewer';
    const pending = admin.hidden ? game()?.open() : loadRecord();
    if (pending) event.detail?.waitUntil?.(pending);
  });
  document.addEventListener('paruru:view-request', event => {
    if (event.detail?.viewName && event.detail.viewName !== 'daily-study') game()?.hide();
  });
  document.addEventListener('visibilitychange', () => game()?.visibility());
  root.visualViewport?.addEventListener('resize', () => game()?.resize());
  root.visualViewport?.addEventListener('scroll', () => game()?.resize());
  document.addEventListener('kaz-os:locked', () => { call = null; role = ''; member = undefined; reset(); });
})(globalThis);

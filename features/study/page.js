(function(root) {
  'use strict';
  // Child study data: in-memory only. Never persist it to browser storage or the
  // Service Worker cache. Render with textContent only.
  const RATE_CARDS = Object.freeze([
    ['studyDayRate', '学習日数率'],
    ['accuracyRate', '総合正答率'],
    ['firstTryAccuracyRate', '初回正答率'],
    ['unitMasteryRate', '単元定着率'],
  ]);
  const COUNT_ROWS = Object.freeze([
    ['streakDays', '連続学習日数（最新）', '日'],
    ['completedLessons', '累計完了レッスン', ''],
    ['answers', '累計回答数', '問'],
    ['retryLessons', '解き直しレッスン数', ''],
    ['retryPerfectLessons', '解き直し全問正解レッスン数', ''],
    ['attemptedUnits', '挑戦済み単元数', ''],
    ['masteredUnits', '定着・到達単元数', ''],
    ['badges', '獲得バッジ数', '個'],
  ]);
  const AFFIRMATIVE = new Set(['○', '◯', '✓', '✔', '済', 'あり', '学習あり', 'yes', 'true', '1']);
  const CACHE_MILLIS = 60000;

  const isInt = value => Number.isInteger(value) && value >= 0;
  // null/absent stays "—"; zero is shown as 0.
  function value(v, suffix = '') { return isInt(v) ? `${v}${suffix}` : '—'; }
  function isoDates(text) { return typeof text === 'string' ? (text.match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g) || []).map(normalizeDate).filter(Boolean) : []; }
  function normalizeDate(text) {
    const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(String(text || '').trim());
    if (!match) return null;
    const iso = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
    const parsed = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
  }
  // The final day of the source period may still be counting.
  function referenceDate(data) {
    const fromPeriod = isoDates(data?.period).concat(isoDates(data?.metrics?.periodLabel));
    return fromPeriod.length ? fromPeriod.sort().at(-1) : null;
  }
  // Existing 日別判定: one answered question makes it a learning day.
  function dayStatus(row, reference) {
    const studiedText = String(row?.studied || '').trim().toLowerCase();
    if ((isInt(row?.questions) && row.questions >= 1) || AFFIRMATIVE.has(studiedText)) return { kind: 'studied', label: '学習あり' };
    const pending = !reference || row.date >= reference;
    if (pending) return { kind: 'pending', label: '集計待ち' };
    if (row.questions === 0) return { kind: 'none', label: '学習なし' };
    return { kind: 'unknown', label: '記録不明' };
  }
  function validate(data) {
    const bad = () => { throw Object.assign(new Error('STUDY_SAPURI_INVALID_RESPONSE'), { code: 'STUDY_SAPURI_INVALID_RESPONSE' }); };
    if (!data || typeof data !== 'object' || !data.metrics || typeof data.metrics !== 'object') bad();
    for (const key of ['daily', 'units', 'badges', 'strengths', 'weaknesses']) if (!Array.isArray(data[key]) || data[key].length > 500) bad();
    if (data.daily.some(row => !row || typeof row.date !== 'string' || !normalizeDate(row.date))) bad();
    if (data.units.some(row => !row || typeof row.unit !== 'string')) bad();
    return data;
  }
  function dateLabel(iso) {
    if (!iso) return '日付不明';
    return new Date(iso + 'T12:00:00+09:00').toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', weekday: 'short' });
  }
  function minutes(sec) { return isInt(sec) ? `${Math.round(sec / 60)}分` : '—'; }

  function render(container, data, make) {
    const section = (title, className) => { const s = make('section'); s.className = `study-sapuri-section ${className || ''}`.trim(); s.append(make('h2', title)); return s; };
    const nodes = [];
    const source = make('dl'); source.className = 'study-sapuri-source';
    const pair = (term, detail) => source.append(make('dt', term), make('dd', detail));
    pair('対象期間', data.period || data.metrics.periodLabel || '記載なし');
    if (data.metrics.periodLabel && data.period && data.metrics.periodLabel !== data.period) pair('集計期間（指標）', data.metrics.periodLabel);
    pair('生成時刻', data.generatedAt ? new Date(data.generatedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) : 'スナップショットに記録なし');
    nodes.push(source);

    const rates = make('div'); rates.className = 'study-sapuri-rates';
    for (const [key, label] of RATE_CARDS) {
      const card = make('article'); card.className = 'study-sapuri-rate'; card.dataset.metric = key;
      const v = data.metrics[key];
      const number = make('p', value(v, '%')); number.className = 'study-sapuri-rate-value';
      if (!isInt(v)) number.dataset.empty = 'true';
      card.append(make('h3', label), number);
      if (key === 'studyDayRate') card.append(make('p', `${value(data.metrics.studyDays, '日')} / ${value(data.metrics.elapsedDays, '日')}`));
      if (key === 'unitMasteryRate') card.append(make('p', `${value(data.metrics.masteredUnits)} / ${value(data.metrics.attemptedUnits)} 単元`));
      rates.append(card);
    }
    nodes.push(rates);

    const counts = make('dl'); counts.className = 'study-sapuri-counts';
    for (const [key, label, suffix] of COUNT_ROWS) {
      const item = make('div'); item.append(make('dt', label), make('dd', value(data.metrics[key], suffix))); counts.append(item);
    }
    const countSection = section('累計', 'study-sapuri-totals'); countSection.append(counts); nodes.push(countSection);

    // Without a snapshot date, only the newest row is treated as possibly still counting.
    const reference = referenceDate(data) || data.daily[0]?.date || null;
    const daily = section('最近の学習', 'study-sapuri-daily');
    daily.append(make('p', '判定: 1問でも回答した日を学習日とします'));
    if (data.dailyTotal > data.daily.length) daily.append(make('p', `最新${data.daily.length}日分を表示（全${data.dailyTotal}日）`));
    const dayList = make('ol'); dayList.className = 'study-sapuri-days';
    for (const row of data.daily) {
      const status = dayStatus(row, reference);
      const li = make('li'); li.dataset.status = status.kind;
      const head = make('div'); head.className = 'study-sapuri-day-head';
      const badge = make('span', status.label); badge.className = 'study-sapuri-chip';
      head.append(make('strong', dateLabel(row.date)), badge);
      const pct = isInt(row.pct) ? `（${row.pct}%）` : '';
      li.append(head, make('p', `レッスン ${value(row.lessons)} · 回答 ${value(row.questions)} · 正解 ${value(row.correct)}${pct} · 解き直し ${value(row.retries)} · ${minutes(row.durationSec)}`));
      dayList.append(li);
    }
    if (!data.daily.length) daily.append(make('p', '日別の記録はまだありません。'));
    else daily.append(dayList);
    nodes.push(daily);

    const sw = make('div'); sw.className = 'study-sapuri-pair';
    for (const [key, title] of [['strengths', '得意'], ['weaknesses', '苦手']]) {
      const s = section(title, `study-sapuri-${key}`);
      if (data[key].length) { const ul = make('ul'); data[key].forEach(text => ul.append(make('li', text))); s.append(ul); }
      else s.append(make('p', '記録なし'));
      sw.append(s);
    }
    nodes.push(sw);

    const units = section(`単元（${data.unitTotal ?? data.units.length}件）`, 'study-sapuri-units');
    if (data.unitTotal > data.units.length) units.append(make('p', `新しい順に${data.units.length}件を表示`));
    const unitList = make('ul');
    for (const row of data.units) {
      const li = make('li');
      const head = make('div'); head.className = 'study-sapuri-day-head';
      head.append(make('strong', row.unit));
      for (const chip of [row.className, row.state].filter(Boolean)) { const c = make('span', chip); c.className = 'study-sapuri-chip'; head.append(c); }
      const first = isInt(row.firstCorrect) || isInt(row.firstTotal) ? `初回 ${value(row.firstCorrect)}/${value(row.firstTotal)}${isInt(row.firstPct) ? `（${row.firstPct}%）` : ''}` : '初回 —';
      const retry = `解き直し ${row.retried || '—'}${row.retryCleared ? ` · 全問正解 ${row.retryCleared}` : ''}`;
      const period = row.firstDate || row.lastDate ? `${row.firstDate || '—'}〜${row.lastDate || '—'}` : '期間不明';
      li.append(head, make('p', `${first} · レッスン ${value(row.lessons)} · ${retry}`), make('p', period));
      unitList.append(li);
    }
    if (data.units.length) units.append(unitList); else units.append(make('p', '単元の記録はまだありません。'));
    nodes.push(units);

    const badges = section(`バッジ（${data.badgeTotal ?? data.badges.length}個）`, 'study-sapuri-badges');
    if (data.badges.length) {
      const ul = make('ul'); data.badges.forEach(row => ul.append(make('li', `${row.date ? dateLabel(row.date) + ' · ' : ''}${row.badge}`))); badges.append(ul);
    } else badges.append(make('p', 'バッジの記録はまだありません。'));
    nodes.push(badges);
    container.replaceChildren(...nodes);
  }

  const api = Object.freeze({ dayStatus, referenceDate, validate, render, value });
  root.PALURUStudySapuri = api;
  if (typeof document === 'undefined') return;
  const panel = document.getElementById('studySapuriPanel');
  const status = document.getElementById('studySapuriStatus');
  const content = document.getElementById('studySapuriContent');
  const reload = document.getElementById('studySapuriReload');
  if (!panel || !status || !content || !reload) return;
  const make = (tag, text) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = String(text); return el; };
  let read = null, last = null, sequence = 0, loading = null;
  const messages = {
    FORBIDDEN: 'この記録を表示する権限がありません。',
    UNAUTHENTICATED: 'ログインし直してから開いてください。',
    AUTHENTICATION_REQUIRED: 'ログインし直してから開いてください。',
    NOT_CONFIGURED: '学習データの読み込み設定がまだ完了していません。',
    INVALID_SNAPSHOT: '学習データの形式を確認できませんでした。',
    STUDY_SAPURI_INVALID_RESPONSE: '学習データの形式を確認できませんでした。',
    STUDY_SAPURI_TIMEOUT: '読み込みに時間がかかっています。再読み込みしてください。',
  };
  // The reward tab lists the badges held before the start; it never requests this data itself.
  function share(state, badges = []) { document.dispatchEvent(new CustomEvent('study-sapuri:data', { detail: { state, badges } })); }
  function clear() { share('idle'); sequence++; last = null; loading = null; content.replaceChildren(); reload.disabled = false; panel.setAttribute('aria-busy', 'false'); status.textContent = ''; }
  async function load(force) {
    if (!read) { content.replaceChildren(); status.textContent = messages.FORBIDDEN; return; }
    if (!force && last && Date.now() - last.receivedAt < CACHE_MILLIS) { render(content, last.data, make); return; }
    if (loading) return loading;
    const current = ++sequence;
    reload.disabled = true; panel.setAttribute('aria-busy', 'true'); status.textContent = '学習データを読み込み中…';
    loading = (async () => {
      try {
        const data = validate(await read());
        if (current !== sequence) return;
        last = { data, receivedAt: Date.now() };
        render(content, data, make);
        share('ready', data.badges);
        status.textContent = '';
      } catch (error) {
        if (current !== sequence) return;
        last = null; content.replaceChildren(); share('failed');
        status.textContent = messages[error?.code] || '学習データを取得できませんでした。再読み込みしてください。';
      } finally {
        if (current === sequence) { loading = null; reload.disabled = false; panel.setAttribute('aria-busy', 'false'); }
      }
    })();
    return loading;
  }
  reload.addEventListener('click', () => { void load(true); });
  document.getElementById('studySapuriBack')?.addEventListener('click', () => document.dispatchEvent(new CustomEvent('paruru:view-request', { detail: { viewName: 'home' } })));
  document.addEventListener('paruru:authenticated', event => {
    const detail = event.detail || {}, context = detail.context;
    clear();
    read = context?.role === 'admin' && typeof detail.studySapuriApi === 'function' ? detail.studySapuriApi : null;
  });
  document.addEventListener('study-sapuri:opened', event => { event.detail?.waitUntil?.(load(false)); });
  document.addEventListener('kaz-os:locked', () => { read = null; clear(); });
})(globalThis);

(function (root) {
  'use strict';
  // kaz-context#633: family medicines and lab results, read-only.
  // Health data stays in memory only: never browser storage, Service Worker cache or logs.
  // Every payload string is rendered through textContent.
  const CACHE_MILLIS = 5 * 60000;
  const HISTORY_STEP = 12;
  const ATTENTION_STEP = 6;
  const OLD_RESULT_DAYS = 730;      // a result older than this is not "current"
  const STALE_MONTHS = 4;           // notices normally arrive 2-3 months late
  const SVG_NS = 'http://www.w3.org/2000/svg';
  // Sheet categories -> 12 family-readable groups; an unknown category gets its own group.
  const GROUPS = Object.freeze([
    ['からだの大きさ', ['身体計測']], ['血圧・心臓', ['血圧', '循環器系', '心機能']], ['血糖', ['血糖']],
    ['コレステロール・脂質', ['血中脂質']], ['肝臓・すい臓', ['肝機能', '肝', '膵機能', '肝炎']], ['腎臓・尿', ['腎機能', '尿']],
    ['血液', ['血算', '血液']], ['たんぱく・電解質', ['蛋白', '電解質']], ['アレルギー・免疫', ['アレルギー', '免疫系']],
    ['目', ['視力', '眼圧', '眼底']], ['耳', ['聴力']], ['肺・胃腸', ['呼吸器系', '消化器系']],
  ]);
  const OTHER_GROUP = 'その他';
  const HIDDEN_ITEMS = Object.freeze(['年齢', '健康診断実施施設']); // context, not results
  // Japan moved ALP to the IFCC method from April 2020; older values use another scale.
  const ALP_CHANGE_DATE = '2021-01-01';
  // Lab abbreviations in words the family can read; the abbreviation stays for lookup.
  const READABLE = Object.freeze({ BS: '血糖（空腹時）', HbA1c: '血糖の平均', 'T-Cho': '総コレステロール', TG: '中性脂肪', HDL: '善玉コレステロール', LDL: '悪玉コレステロール',
    'GOT(AST)': '肝臓の酵素', 'GPT(ALT)': '肝臓の酵素', 'γ-GTP': '肝臓の酵素', Cr: 'クレアチニン', eGFR: '腎臓のはたらき', UA: '尿酸', BUN: '尿素窒素',
    WBC: '白血球', RBC: '赤血球', Hb: 'ヘモグロビン', Hct: 'ヘマトクリット' });
  const JUDGE = Object.freeze({ high: '基準より高い', low: '基準より低い', in: '基準の範囲内' });

  const isText = v => typeof v === 'string';
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const numOrNull = v => v === null || isNum(v);
  const MONTH = /^\d{4}-\d{2}$/, DATE = /^\d{4}-\d{2}-\d{2}$/;

  function validate(data) {
    const ok = data && Array.isArray(data.persons) && Array.isArray(data.items) && Array.isArray(data.facilities)
      && data.facilities.every(isText)
      && data.items.every(i => i && isText(i.key) && isText(i.name) && isText(i.category) && isText(i.unit) && numOrNull(i.lower) && numOrNull(i.upper))
      && data.persons.every(p => p && isText(p.name) && Array.isArray(p.meds) && Array.isArray(p.labs)
        && p.meds.every(m => Array.isArray(m) && MONTH.test(m[0]) && isText(m[2]) && numOrNull(m[3]) && isText(m[4]) && numOrNull(m[5]) && numOrNull(m[6]))
        && p.labs.every(l => Array.isArray(l) && data.items[l[0]] && DATE.test(l[1]) && isText(l[2]) && numOrNull(l[3])));
    if (!ok) throw Object.assign(new Error('FAMILY_HEALTH_INVALID_RESPONSE'), { code: 'FAMILY_HEALTH_INVALID_RESPONSE' });
    return data;
  }

  // Drop the shared family name so the six buttons stay readable.
  function shortNames(names) {
    if (names.length < 2) return names.slice();
    const chars = names.map(n => Array.from(n));
    let common = 0;
    while (chars.every(c => c.length > common + 1 && c[common] === chars[0][common])) common++;
    return common ? chars.map(c => c.slice(common).join('').trim()) : names.slice();
  }
  const monthLabel = m => `${Number(m.slice(0, 4))}年${Number(m.slice(5, 7))}月`;
  const dateLabel = d => `${Number(d.slice(0, 4))}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;
  const yen = v => isNum(v) ? `${v.toLocaleString('ja-JP')}円` : '--';
  function monthsAgo(month, today) {
    return (Number(today.slice(0, 4)) - Number(month.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(month.slice(5, 7));
  }
  const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
  function todayIso(now = new Date()) { return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10); }
  const sum = (rows, column) => rows.reduce((total, row) => total + (row[column] || 0), 0);

  function medsByMonth(meds) {
    const months = [];
    for (const row of meds) {
      if (!months.length || months.at(-1).month !== row[0]) months.push({ month: row[0], rows: [] });
      months.at(-1).rows.push(row);
    }
    for (const entry of months) {
      entry.kinds = new Set(entry.rows.map(r => r[2])).size;
      entry.unpriced = entry.rows.filter(r => r[3] === null).length;
      entry.cost = entry.unpriced === entry.rows.length ? null : sum(entry.rows, 3);
      entry.saving = sum(entry.rows, 6);
    }
    return months;
  }

  function judge(value, lower, upper) {
    if (!isNum(value) || (lower === null && upper === null)) return null;
    if (upper !== null && value > upper) return 'high';
    if (lower !== null && value < lower) return 'low';
    return 'in';
  }

  // One item + its rows (oldest first) -> what the card shows.
  function itemView(item, rows, today) {
    let { lower, upper, unit } = item, note = '';
    // The Sheet's unit can miss the 万 that its own item name carries.
    if (unit && !unit.startsWith('万') && item.key.endsWith('万' + unit)) unit = '万' + unit;
    const numbers = rows.map(r => r[3]).filter(isNum);
    const pressure = rows.map(r => /^(\d{2,3})\s*\/\s*(\d{2,3})$/.exec(r[2].normalize('NFKC')));
    const isPressure = item.category === '血圧' && pressure.some(Boolean);
    if (!isPressure && lower !== null && numbers.length && lower > Math.max(...numbers) * 10) {
      lower = upper = null;
      note = '基準範囲の単位が検査値と合っていないため、高い・低いの判定はしていません。';
    }
    const alp = /^ALP/.test(item.key);
    const entries = rows.map((r, i) => {
      const entry = { date: r[1], text: r[2], value: isPressure ? null : r[3], facility: r[4], judged: null };
      if (isPressure && pressure[i]) {
        entry.high = Number(pressure[i][1]); entry.low = Number(pressure[i][2]);
        // The master keeps the two upper limits of blood pressure in lower/upper.
        if (upper !== null || lower !== null) entry.judged = (upper !== null && entry.high > upper) || (lower !== null && entry.low > lower) ? 'high' : 'in';
      } else if (!isPressure && !(alp && entry.date < ALP_CHANGE_DATE)) entry.judged = judge(entry.value, lower, upper);
      return entry;
    });
    if (alp && entries.some(e => e.date < ALP_CHANGE_DATE)) note = '2020年度から検査の方法が変わりました。2020年までの値は、今の基準とは比べられません。';
    const latest = entries.at(-1);
    let series;
    if (isPressure) {
      series = [{ label: '上', upper, lower: null, points: entries.filter(e => isNum(e.high)).map(e => ({ entry: e, value: e.high, out: upper !== null && e.high > upper })) },
        { label: '下', upper: lower, lower: null, points: entries.filter(e => isNum(e.low)).map(e => ({ entry: e, value: e.low, out: lower !== null && e.low > lower })) }];
    } else {
      series = [{ label: '', upper, lower, points: item.qualitative ? [] : entries.filter(e => isNum(e.value)).map(e => ({ entry: e, value: e.value, out: e.judged === 'high' || e.judged === 'low' })) }];
    }
    const range = isPressure ? (upper !== null && lower !== null ? `上 ${upper}まで・下 ${lower}まで` : '')
      : lower !== null && upper !== null ? `${lower}〜${upper}` : upper !== null ? `${upper}以下` : lower !== null ? `${lower}以上` : '';
    const old = daysBetween(latest.date, today) > OLD_RESULT_DAYS;
    return { name: READABLE[item.name] ? `${READABLE[item.name]} ${item.name}` : item.name, unit, range, note, entries, latest, old, series, isPressure,
      attention: !old && (latest.judged === 'high' || latest.judged === 'low') };
  }

  function labGroups(data, person, today) {
    const byItem = new Map();
    for (const row of person.labs) {
      if (HIDDEN_ITEMS.includes(data.items[row[0]].key)) continue;
      if (!byItem.has(row[0])) byItem.set(row[0], []);
      byItem.get(row[0]).push(row);
    }
    const groups = new Map(GROUPS.map(([name]) => [name, []]));
    // Master order inside each group.
    for (const index of [...byItem.keys()].sort((a, b) => a - b)) {
      const item = data.items[index];
      const known = GROUPS.find(([, categories]) => categories.includes(item.category));
      const name = known ? known[0] : item.category || OTHER_GROUP;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(itemView(item, byItem.get(index), today));
    }
    return [...groups].filter(([, views]) => views.length).map(([name, views]) => ({ name, views, attention: views.filter(v => v.attention).length }))
      .sort((a, b) => (a.name === OTHER_GROUP) - (b.name === OTHER_GROUP));
  }

  const api = Object.freeze({ validate, shortNames, medsByMonth, itemView, labGroups, monthsAgo, todayIso, monthLabel, dateLabel, yen });
  root.PALURUFamilyHealth = api;
  if (typeof document === 'undefined') return;
  const host = document.getElementById('familyHealthPanel');
  const status = document.getElementById('familyHealthStatus');
  const content = document.getElementById('familyHealthContent');
  const reload = document.getElementById('familyHealthReload');
  if (!host || !status || !content || !reload) return;

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = String(text);
    return el;
  }
  function svg(tag, attributes, text) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, String(v));
    if (text !== undefined) el.textContent = String(text);
    return el;
  }
  function panel(title, ...body) {
    const section = make('section', 'fh-panel'), inner = make('div', 'fh-panel-body');
    inner.append(...body);
    section.append(make('h2', 'fh-panel-head', title), inner);
    return section;
  }
  const facilityName = (data, index) => data.facilities[index] || '';

  function medTable(data, rows) {
    const table = make('table', 'fh-table'), head = make('tr'), body = make('tbody');
    const costHead = make('th', 'fh-num', 'お薬代'); costHead.scope = 'col';
    const nameHead = make('th', '', '薬'); nameHead.scope = 'col';
    head.append(nameHead, costHead);
    const thead = make('thead'); thead.append(head);
    const byPharmacy = new Map();
    for (const row of rows) { const key = facilityName(data, row[1]) || '薬局名の記載なし'; if (!byPharmacy.has(key)) byPharmacy.set(key, []); byPharmacy.get(key).push(row); }
    for (const [pharmacy, list] of byPharmacy) {
      const line = make('tr', 'fh-pharmacy'), cell = make('th', '', pharmacy);
      cell.colSpan = 2; cell.scope = 'colgroup'; line.append(cell); body.append(line);
      for (const row of list) {
        const tr = make('tr'), name = make('td');
        name.append(make('span', 'fh-med', row[2]));
        if (row[4]) {
          const saving = isNum(row[6]) && row[6] > 0 ? ` → ${yen(row[6])}安くなる見込み` : '';
          name.append(make('span', 'fh-generic', `ジェネリック：${row[4]}${saving}`));
        }
        tr.append(name, make('td', 'fh-num', yen(row[3]))); body.append(tr);
      }
    }
    table.append(thead, body);
    return table;
  }

  function chart(data, view) {
    const W = 300, H = 170, left = 46, right = 14, top = 22, bottom = 28;
    const points = view.series.flatMap(s => s.points);
    const limits = view.series.flatMap(s => [s.lower, s.upper]).filter(isNum);
    const values = points.map(p => p.value).concat(limits);
    let min = Math.min(...values), max = Math.max(...values);
    const pad = (max - min || Math.abs(max) || 1) * 0.1; min -= pad; max += pad;
    const times = points.map(p => Date.parse(p.entry.date)), t0 = Math.min(...times), t1 = Math.max(...times);
    const x = date => t1 === t0 ? (left + W - right) / 2 : left + 6 + (Date.parse(date) - t0) / (t1 - t0) * (W - right - left - 12);
    const y = value => top + (max - value) / (max - min) * (H - top - bottom);
    const box = make('div', 'fh-chart');
    const art = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0,
      'aria-label': `${view.name}の推移。${points.length}回分。左右キーで値を選べます。` });
    if (!view.isPressure && limits.length) {
      const { upper, lower } = view.series[0], y0 = upper === null ? top : y(upper), y1 = lower === null ? H - bottom : y(lower);
      art.append(svg('rect', { x: left, y: y0, width: W - left - right, height: Math.max(1, y1 - y0), class: 'fh-band' }));
    }
    // Axis labels: the limits when known, otherwise the observed extremes.
    const observed = points.map(p => p.value);
    const marks = [...new Set(limits.length ? limits : [Math.max(...observed), Math.min(...observed)])].sort((a, b) => b - a);
    let lastY = -Infinity;
    for (const mark of marks) {
      art.append(svg('line', { x1: left, x2: W - right, y1: y(mark), y2: y(mark), class: limits.length ? 'fh-limit' : 'fh-grid' }));
      if (y(mark) - lastY >= 16) { art.append(svg('text', { x: left - 6, y: y(mark) + 5, 'text-anchor': 'end', class: 'fh-axis' }, mark)); lastY = y(mark); }
    }
    const cursor = svg('line', { y1: top - 8, y2: H - bottom, class: 'fh-cursor', x1: 0, x2: 0 });
    art.append(cursor);
    for (const [index, s] of view.series.entries()) {
      if (s.points.length > 1) art.append(svg('polyline', { points: s.points.map(p => `${x(p.entry.date).toFixed(1)},${y(p.value).toFixed(1)}`).join(' '), class: `fh-line fh-line-${index}` }));
      for (const p of s.points) art.append(svg('circle', { cx: x(p.entry.date).toFixed(1), cy: y(p.value).toFixed(1), r: 4, class: p.out ? 'fh-dot is-out' : `fh-dot fh-dot-${index}` }));
      if (s.label && s.points.length) art.append(svg('text', { x: left + 2, y: y(s.points[0].value) - 9, class: 'fh-axis' }, s.label));
    }
    const y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear();
    if (y0 === y1) art.append(svg('text', { x: (left + W - right) / 2, y: H - 8, 'text-anchor': 'middle', class: 'fh-axis' }, `${y0}年`));
    else art.append(svg('text', { x: left, y: H - 8, class: 'fh-axis' }, `${y0}年`), svg('text', { x: W - right, y: H - 8, 'text-anchor': 'end', class: 'fh-axis' }, `${y1}年`));

    const readout = make('p', 'fh-readout'); readout.setAttribute('aria-live', 'polite');
    const dates = [...new Map(points.map(p => [p.entry, x(p.entry.date)])).entries()].sort((a, b) => a[1] - b[1]);
    let selected = dates.length - 1;
    function select(index) {
      selected = Math.max(0, Math.min(dates.length - 1, index));
      const [entry, at] = dates[selected];
      cursor.setAttribute('data-on', '');
      cursor.setAttribute('x1', at); cursor.setAttribute('x2', at);
      readout.textContent = [dateLabel(entry.date), `${entry.text}${view.unit ? ' ' + view.unit : ''}`, JUDGE[entry.judged], facilityName(data, entry.facility)].filter(Boolean).join('・');
    }
    function pick(event) {
      const rect = art.getBoundingClientRect(), at = (event.clientX - rect.left) / rect.width * W;
      let best = 0; dates.forEach(([, dx], i) => { if (Math.abs(dx - at) < Math.abs(dates[best][1] - at)) best = i; });
      select(best);
    }
    art.addEventListener('pointerdown', pick);
    art.addEventListener('pointermove', pick);
    art.addEventListener('keydown', event => {
      const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      if (step) { event.preventDefault(); select(selected + step); }
    });
    readout.textContent = 'グラフを触ると、その日の値が出ます。';
    box.append(art, readout);
    return box;
  }

  function judgeTag(view) {
    if (view.old) return make('span', 'fh-tag is-old', '2年以上前の値');
    const kind = view.latest.judged;
    if (!kind) return null;
    return make('span', `fh-tag ${kind === 'in' ? 'is-ok' : 'is-warn'}`, JUDGE[kind]);
  }

  function itemCard(data, view) {
    const card = make('article', 'fh-item'), head = make('div', 'fh-item-head'), tag = judgeTag(view);
    head.append(make('h3', '', view.name)); if (tag) head.append(tag);
    const latest = make('p', 'fh-latest');
    latest.append(make('strong', view.latest.text.length > 12 ? 'is-long' : '', view.latest.text));
    if (view.unit) latest.append(make('span', '', ` ${view.unit}`));
    card.append(head, latest, make('p', 'fh-sub', `${dateLabel(view.latest.date)}${view.range ? `・基準 ${view.range}` : ''}`));
    if (view.note) card.append(make('p', 'fh-note', view.note));
    if (view.series.some(s => s.points.length > 1)) card.append(chart(data, view));
    if (view.entries.length > 1) {
      const more = make('details', 'fh-values'), list = make('table', 'fh-table'), body = make('tbody');
      more.append(make('summary', '', `これまでの値（${view.entries.length}回）`));
      for (const entry of view.entries.slice().reverse()) {
        const tr = make('tr'), when = make('td', '', dateLabel(entry.date)), place = facilityName(data, entry.facility);
        if (place) when.append(make('span', 'fh-place', place));
        const value = make('td', entry.text.length > 12 ? '' : 'fh-num', entry.text);
        if (entry.judged === 'high' || entry.judged === 'low') value.append(make('span', 'fh-out', entry.judged === 'high' ? '高い' : '低い'));
        tr.append(when, value); body.append(tr);
      }
      list.append(body); more.append(list); card.append(more);
    }
    return card;
  }

  let read = null, last = null, sequence = 0, loading = null, personIndex = 0;

  function labPanel(data, person, today) {
    if (!person.labs.length) return panel('検査の値', make('p', 'fh-empty', 'まだデータなし'), make('p', 'fh-sub', '検査の結果が登録されると、ここにグラフが出ます。'));
    const groups = labGroups(data, person, today), nodes = [], openers = new Map();
    const list = make('div', 'fh-groups');
    for (const group of groups) {
      const box = make('details', 'fh-group'), summary = make('summary');
      summary.append(make('span', 'fh-group-name', group.name), make('span', 'fh-group-count', `${group.views.length}項目`));
      if (group.attention) summary.append(make('span', 'fh-tag is-warn', `基準の外 ${group.attention}`));
      const cards = new Map(), fill = () => {
        if (cards.size) return;
        for (const view of group.views) { const card = itemCard(data, view); cards.set(view, card); box.append(card); }
      };
      box.append(summary);
      box.addEventListener('toggle', () => { if (box.open) fill(); });
      for (const view of group.views) openers.set(view, () => { fill(); box.open = true; cards.get(view).scrollIntoView({ block: 'center' }); });
      list.append(box);
    }
    const attention = groups.flatMap(g => g.views.filter(v => v.attention));
    if (attention.length) {
      const box = make('div', 'fh-attention'), ul = make('ul');
      box.append(make('h3', '', `最新の値が基準の外：${attention.length}項目`));
      attention.forEach((view, index) => {
        const li = make('li'), button = make('button'); button.type = 'button';
        li.hidden = index >= ATTENTION_STEP;
        button.append(make('span', 'fh-att-name', view.name), make('span', 'fh-att-value', `${view.latest.text}${view.unit ? ' ' + view.unit : ''}`),
          make('span', 'fh-out', view.latest.judged === 'high' ? '高い' : '低い'));
        button.addEventListener('click', openers.get(view));
        li.append(button); ul.append(li);
      });
      box.append(ul);
      if (attention.length > ATTENTION_STEP) {
        const more = make('button', 'fh-more', `残り${attention.length - ATTENTION_STEP}項目も見る`); more.type = 'button';
        more.addEventListener('click', () => { for (const li of ul.children) li.hidden = false; more.remove(); });
        box.append(more);
      }
      nodes.push(box);
    }
    nodes.push(list, make('p', 'fh-sub', '基準の外でも病気とは限りません。気になる値は、かかりつけの先生に相談してください。'));
    return panel('検査の値', ...nodes);
  }

  function render() {
    const { data } = last, today = todayIso();
    if (!data.persons.length) { content.replaceChildren(make('p', 'fh-empty', '0件：シートにまだ記録がありません。')); return; }
    personIndex = Math.min(personIndex, data.persons.length - 1);
    const person = data.persons[personIndex], months = medsByMonth(person.meds), latest = months[0] || null;
    const nodes = [];

    const tabs = make('div', 'fh-persons'); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', '見る人');
    shortNames(data.persons.map(p => p.name)).forEach((name, index) => {
      const button = make('button', '', name); button.type = 'button';
      button.setAttribute('aria-pressed', String(index === personIndex));
      button.addEventListener('click', () => { personIndex = index; render(); content.querySelector('.fh-persons [aria-pressed="true"]')?.focus({ preventScroll: true }); });
      tabs.append(button);
    });
    nodes.push(tabs);

    // Whole-family freshness: a person without recent prescriptions is not "stale".
    const newest = data.persons.flatMap(p => p.meds.slice(0, 1).map(m => m[0])).sort().at(-1) || '';
    const stale = Boolean(newest) && monthsAgo(newest, today) > STALE_MONTHS;
    const labs = person.labs.length ? labGroups(data, person, today) : [];
    const outside = labs.reduce((n, g) => n + g.attention, 0);
    const strip = make('dl', 'fh-summary');
    const tile = (label, value, unit, sub, tone) => {
      const box = make('div', tone || ''), dd = make('dd');
      dd.append(make('strong', '', value)); if (unit) dd.append(make('span', '', unit));
      box.append(make('dt', '', label), dd, make('dd', 'fh-sub', sub)); strip.append(box);
    };
    tile('直近の薬', latest ? latest.kinds : '--', latest ? '種類' : '', latest ? `${monthLabel(latest.month)}分` : '記録なし');
    tile('基準の外', person.labs.length ? outside : '--', person.labs.length ? '項目' : '', person.labs.length ? '検査の最新の値' : 'まだデータなし', outside ? 'is-warn' : '');
    tile('減らせる額', latest ? latest.saving.toLocaleString('ja-JP') : '--', latest ? '円' : '', 'ジェネリックにした場合');
    nodes.push(strip);

    if (latest) {
      const lag = make('p', 'fh-sub', `医療費のお知らせが2〜3か月遅れて届くため、いちばん新しい記録は${monthLabel(latest.month)}分です。`);
      const rows = [lag];
      if (stale) rows.unshift(make('p', 'fh-stale', `未更新：家族全員の薬が${monthLabel(newest)}分で止まっています。`));
      rows.push(medTable(data, latest.rows), make('p', 'fh-total', `合計 ${yen(latest.cost)}（自己負担分${latest.unpriced ? `・金額の記載がない${latest.unpriced}件を除く` : ''}）`));
      nodes.push(panel(`直近の薬（${monthLabel(latest.month)}分）`, ...rows));
    } else nodes.push(panel('直近の薬', make('p', 'fh-empty', 'まだデータなし')));

    nodes.push(labPanel(data, person, today));

    const past = months.slice(1);
    if (past.length) {
      const list = make('div', 'fh-groups'), more = make('button', 'fh-more'); more.type = 'button';
      let shown = 0;
      const extend = () => {
        for (const entry of past.slice(shown, shown + HISTORY_STEP)) {
          const box = make('details', 'fh-group'), summary = make('summary');
          summary.append(make('span', 'fh-group-name', monthLabel(entry.month)), make('span', 'fh-group-count', `${entry.kinds}種類`), make('span', 'fh-group-count', yen(entry.cost)));
          box.append(summary);
          box.addEventListener('toggle', () => { if (box.open && box.children.length === 1) box.append(medTable(data, entry.rows)); });
          list.append(box);
        }
        shown = Math.min(past.length, shown + HISTORY_STEP);
        more.textContent = `前の月も見る（残り${past.length - shown}か月）`; more.hidden = shown >= past.length;
      };
      more.addEventListener('click', extend); extend();
      nodes.push(panel('薬の履歴', list, more));
    }

    const at = iso => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const foot = [`元の表の更新：${Number.isFinite(Date.parse(data.sourceUpdatedAt)) ? at(data.sourceUpdatedAt) : '不明'}`, `読み込み：${at(last.receivedAt)}`];
    const skipped = (data.skipped?.meds || 0) + (data.skipped?.labs || 0);
    if (skipped) foot.push(`読めなかった行：${skipped}件（表には残っています）`);
    nodes.push(make('p', 'fh-sub fh-foot', foot.join('\n')));
    content.replaceChildren(...nodes);
  }

  // Transport problems are never described as a login or permission problem.
  const messages = {
    FORBIDDEN: 'このページを表示する権限がありません。',
    UNAUTHENTICATED: 'ログインし直してから開いてください。', AUTHENTICATION_REQUIRED: 'ログインし直してから開いてください。',
    NOT_CONFIGURED: '元の表「家族の健康データ」が見つかりません。', INVALID_SOURCE: '元の表の見出しが変わっていて読めません。',
    FAMILY_HEALTH_INVALID_RESPONSE: '受け取ったデータの形を確認できませんでした。',
    FAMILY_HEALTH_TIMEOUT: '読み込みに時間がかかっています。もう一度お試しください。',
    HOME_CONTROL_UNAVAILABLE: '通信できませんでした。もう一度お試しください。',
  };
  function reset() { sequence++; last = null; loading = null; personIndex = 0; content.replaceChildren(); status.textContent = ''; reload.disabled = false; host.setAttribute('aria-busy', 'false'); }

  function load(force) {
    if (!read) { content.replaceChildren(); status.textContent = messages.FORBIDDEN; return Promise.resolve(); }
    if (!force && last && Date.now() - last.receivedAt < CACHE_MILLIS) { if (!content.children.length) render(); return Promise.resolve(); }
    if (loading) return loading;
    const current = ++sequence;
    reload.disabled = true; host.setAttribute('aria-busy', 'true'); status.textContent = '読み込み中…';
    loading = (async () => {
      try {
        const data = validate(await read());
        if (current !== sequence) return;
        last = { data, receivedAt: Date.now() };
        render(); status.textContent = '';
      } catch (error) {
        if (current !== sequence) return;
        const denied = ['FORBIDDEN', 'UNAUTHENTICATED', 'AUTHENTICATION_REQUIRED'].includes(error?.code);
        if (denied) { last = null; content.replaceChildren(); }
        status.textContent = (messages[error?.code] || '読み込めませんでした。もう一度お試しください。') + (last ? '前に読み込んだ内容を表示しています。' : '');
      } finally {
        if (current === sequence) { loading = null; reload.disabled = false; host.setAttribute('aria-busy', 'false'); }
      }
    })();
    return loading;
  }
  reload.addEventListener('click', () => { void load(true); });
  document.getElementById('familyHealthBack')?.addEventListener('click', () => document.dispatchEvent(new CustomEvent('paruru:view-request', { detail: { viewName: 'home' } })));
  // A token refresh re-sends this event: keep what is already on screen.
  document.addEventListener('paruru:authenticated', event => {
    const detail = event.detail || {};
    // Same family roles as the server; losing the role also clears the screen.
    read = ['admin', 'guardian', 'self_record'].includes(detail.context?.role) && typeof detail.familyHealthApi === 'function' ? detail.familyHealthApi : null;
    if (!read) reset();
  });
  document.addEventListener('family-health:opened', event => { const pending = load(false); event.detail?.waitUntil?.(pending); });
  document.addEventListener('kaz-os:locked', () => { read = null; reset(); });
})(globalThis);

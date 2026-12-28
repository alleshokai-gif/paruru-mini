(function registerStudyAdmin(global) {
  'use strict';
  // Administrator view of the reward ledger inside スタサプ学習. Amounts and days come from
  // studyReward.get; this file only arranges them. Render with textContent only.

  const HISTORY_LIMIT = 50; // studyReward.get returns at most this many history rows.
  const PENDING_SHOWN = 2;
  const REQUESTS_SHOWN = 5;
  const COIN_KINDS = Object.freeze([['stamp', 'スタンプ3日分'], ['badge', 'バッジ'], ['challenge', 'チャレンジ']]);
  const SOURCE_DOWN = '学習データを読めないため、記録済みの分だけを表示しています。';
  const TEXTS = Object.freeze({
    unknownWrite: '記録できたか確認できません。再読み込みで確かめてください。',
    loadFailed: 'ごほうびの記録を読み込めませんでした。再読み込みしてください。',
    denied: 'ごほうびは利用権限でオフになっています。',
    errors: Object.freeze({
      INVALID_INPUT: '今の状態ではこの操作はできません。再読み込みしてください。',
      CONFLICT: '別の操作と重なりました。再読み込みしてください。',
      INVALID_SOURCE: '学習データを読めないため、この操作はできませんでした。',
      NOT_CONFIGURED: 'ごほうびの読み込み設定を確認できませんでした。',
      FORBIDDEN: 'この記録を表示する権限がありません。',
      UNAUTHENTICATED: 'ログインし直してから開いてください。',
    }),
  });

  function clock(receivedAt) {
    return receivedAt.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' });
  }
  function readAt(data, receivedAt, dateLabel) {
    return `${clock(receivedAt)} 時点 ・ 学習記録 ${data.sourceLatest ? dateLabel(data.sourceLatest) + 'まで' : '未確認'}`;
  }
  const sum = rows => rows.reduce((total, row) => total + row.amount, 0);
  const isCoin = row => COIN_KINDS.some(([kind]) => kind === row.kind);
  const nameKey = text => String(text || '').normalize('NFKC').replace(/\s+/g, '');

  // The server puts every coin not yet requested into a request, so walking the ledger from
  // the oldest row gives its coins. They are shown only when they add up to its amount.
  function requestRows({ history, openRequest }) {
    const paid = new Map(history.filter(row => row.kind === 'paid').map(row => [row.number, row.occurredOn]));
    const rows = [];
    let waiting = [];
    history.slice().reverse().forEach(row => {
      if (isCoin(row)) waiting.push(row);
      if (row.kind !== 'request') return;
      const state = paid.has(row.number) ? 'paid' : openRequest?.number === row.number ? 'open' : 'unknown';
      rows.unshift({ number: row.number, on: row.occurredOn, yen: row.amount, state,
        paidOn: paid.get(row.number) || null, coins: waiting.length && sum(waiting) === row.amount ? waiting : null });
      waiting = [];
    });
    if (openRequest && !rows.some(row => row.number === openRequest.number)) {
      rows.unshift({ number: openRequest.number, on: openRequest.on, yen: openRequest.yen, state: 'open', paidOn: null, coins: null });
    }
    return rows;
  }

  function coinSources({ history, coins }) {
    const rows = history.filter(isCoin);
    return { complete: sum(rows) === coins.unpaidYen + coins.paidYen,
      kinds: COIN_KINDS.map(([kind, label]) => {
        const own = rows.filter(row => row.kind === kind);
        return { kind, label, count: own.length, yen: sum(own) };
      }) };
  }

  function badgeGroups({ history, startDate }, listed) {
    const rewarded = history.filter(row => row.kind === 'badge');
    const names = new Set(rewarded.map(row => nameKey(row.detail)));
    return { rewarded,
      before: listed.filter(row => row.date && row.date < startDate),
      waiting: listed.filter(row => row.date && row.date >= startDate && !names.has(nameKey(row.badge))),
      undated: listed.filter(row => !row.date) };
  }

  function coinSummary(coins) {
    return COIN_KINDS.map(([kind, label]) => {
      const own = coins.filter(row => row.kind === kind);
      if (!own.length) return '';
      return kind === 'stamp' ? `${label}×${own.length}` : `${label}「${own.map(row => row.detail).join('」「')}」`;
    }).filter(Boolean).join('、');
  }

  function mountAdmin(doc, mountReward) {
    const tabs = [['studyTabReward', 'studyAdminRewardView'], ['studyTabAnalysis', 'studySapuriPanel']]
      .map(([tab, panel]) => ({ tab: doc.getElementById(tab), panel: doc.getElementById(panel) }));
    if (tabs.some(({ tab, panel }) => !tab || !panel)) return;
    let analysis = { state: 'idle', badges: [] };
    let pendingOpen = false;

    function select(index, focus) {
      tabs.forEach(({ tab, panel }, position) => {
        const active = position === index;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        panel.hidden = !active;
      });
      if (focus) tabs[index].tab.focus();
    }
    tabs.forEach(({ tab }, index) => {
      tab.addEventListener('click', () => select(index));
      tab.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        select(1 - index, true);
      });
    });

    function render(ui) {
      const { data, receivedAt, stale, content, element, panel, dateLabel, yen } = ui;
      if (stale) content.append(element('p', `前回 ${clock(receivedAt)} の内容です。再読み込みするまで操作できません。`, 'reward-warning'));
      if (!data.sourceOk) content.append(element('p', SOURCE_DOWN, 'reward-warning'));

      const list = (parent, title, rows, empty) => {
        parent.append(element('h3', title));
        if (!rows.length) { if (empty) parent.append(element('p', empty)); return; }
        const items = element('ul', undefined, 'reward-history');
        rows.forEach(([date, label, value]) => {
          const item = element('li');
          item.append(element('time', date ? dateLabel(date) : '日付不明'), element('span', label), element('strong', value || ''));
          items.append(item);
        });
        parent.append(items);
      };

      const pending = ui.renderPending(content);
      const actions = Array.from(pending.children).filter(row => row.className === 'reward-action-row');
      if (!pendingOpen && actions.length > PENDING_SHOWN) {
        const hidden = actions.slice(PENDING_SHOWN);
        hidden.forEach(row => { row.hidden = true; });
        const more = element('button', `あと${hidden.length}件を表示`, 'reward-button');
        more.type = 'button';
        more.addEventListener('click', () => {
          pendingOpen = true;
          hidden.forEach(row => { row.hidden = false; });
          more.hidden = true;
        });
        pending.append(more);
      }

      const { stamps, coins, badges, challenge, openRequest } = data;
      const sources = coinSources(data);
      const cleared = data.history.filter(row => row.kind === 'challenge');
      const challengeNote = !data.sourceOk ? '学習データ未確認' : !challenge ? '次は未登録'
        : challenge.ready ? '挑戦できます' : challenge.nextDate ? `次は${dateLabel(challenge.nextDate)}から` : '次の日を確認中';
      const kpis = [
        ['有効学習日', `${stamps.confirmed}日`, [data.sourceOk ? '' : '記録済みの分', `次の100円まであと${stamps.toNext}日`]],
        ['交換できる額', yen(coins.unpaidYen - (openRequest?.yen || 0)), ['まだ申請していない分']],
        ['申請中', yen(openRequest?.yen || 0), [openRequest ? `${dateLabel(openRequest.on)}に申請` : '申請はありません']],
        ['支払い済み累計', yen(coins.paidYen), ['渡したと記録した分']],
        ['獲得バッジ', badges.total === null ? '—' : `${badges.total}個`, [badges.total === null ? '学習データ未確認'
          : badges.baselineMismatch ? '開始時の9個と一致しません' : `開始時9個＋新規${badges.total - 9}個`]],
        ['苦手チャレンジ', `達成${cleared.length}回${sources.complete ? '' : '以上'}`, [challengeNote]],
      ];
      const summary = element('dl', undefined, 'reward-kpis');
      kpis.forEach(([label, value, notes]) => {
        const item = element('div');
        const figure = element('dd', value, 'reward-kpi-value');
        if (['0日', '0円', '0個', '達成0回', '—'].includes(value)) figure.dataset.quiet = 'true';
        item.append(element('dt', label), figure);
        notes.filter(Boolean).forEach(note => item.append(element('dd', note, 'reward-kpi-note')));
        summary.append(item);
      });
      panel('ごほうびの状況', content).append(summary);

      const requests = panel('交換申請', content);
      const rows = requestRows(data);
      if (!rows.length) requests.append(element('p', '交換申請はまだありません。'));
      const requestList = (parent, items) => {
        const ul = element('ul', undefined, 'reward-requests');
        items.forEach(row => {
          const item = element('li');
          const head = element('div', undefined, 'reward-request-head');
          const state = row.state === 'paid' ? `渡し済み（${dateLabel(row.paidOn)}）` : row.state === 'open' ? '申請中' : '状態を確認できません';
          const chip = element('span', state, 'reward-state');
          chip.dataset.state = row.state;
          head.append(element('span', `${dateLabel(row.on)}申請`), chip, element('strong', yen(row.yen)));
          item.append(head, element('p', '対象: ' + (row.coins ? coinSummary(row.coins) : '確認できません')));
          ul.append(item);
        });
        parent.append(ul);
      };
      if (rows.length) requestList(requests, rows.slice(0, REQUESTS_SHOWN));
      if (rows.length > REQUESTS_SHOWN) {
        const older = element('details');
        older.append(element('summary', `以前の申請 ${rows.length - REQUESTS_SHOWN}件`));
        requestList(older, rows.slice(REQUESTS_SHOWN));
        requests.append(older);
      }
      if (data.history.length >= HISTORY_LIMIT) requests.append(element('p', `最新${HISTORY_LIMIT}件の記録から表示しています。`, 'reward-note'));

      const origin = panel('100円玉はどこから増えたか', content);
      const table = element('dl', undefined, 'reward-sources');
      sources.kinds.forEach(({ label, count, yen: amount }) => {
        const item = element('div');
        item.append(element('dt', label), element('dd', `${count}枚 ・ ${yen(amount)}`));
        table.append(item);
      });
      origin.append(table);
      if (!sources.complete) origin.append(element('p', '直近の記録分だけです。累計とは一致しません。', 'reward-warning'));

      const grid = element('div', undefined, 'reward-grid');
      content.append(grid);
      const badgePanel = panel('バッジ', grid);
      const groups = badgeGroups(data, analysis.badges);
      if (badges.baselineMismatch) badgePanel.append(element('p', '開始前のバッジ数が基準の9個と一致しません。', 'reward-warning'));
      list(badgePanel, '新しく獲得（1個100円）', groups.rewarded.map(row => [row.occurredOn, row.detail, '＋' + yen(row.amount)]),
        data.sourceOk ? '開始後の新しいバッジはまだありません。' : '新しいバッジは未確認です。');
      if (groups.waiting.length) list(badgePanel, 'ごほうび未反映', groups.waiting.map(row => [row.date, row.badge]));
      if (analysis.state === 'ready') {
        list(badgePanel, '開始時点から持っていた分（対象外）', groups.before.map(row => [row.date, row.badge]), '記録がありません。');
        if (groups.undated.length) list(badgePanel, '取得日が分からない分', groups.undated.map(row => [null, row.badge]));
      } else {
        badgePanel.append(element('h3', '開始時点から持っていた分（対象外）'), element('p', analysis.state === 'failed'
          ? '学習分析を読めないため、一覧は表示できません。' : '読み込み中です。'));
      }

      const challengePanel = ui.renderChallenge(grid, false);
      list(challengePanel, '達成', cleared.map(row => [row.occurredOn, row.detail, '＋' + yen(row.amount)]), 'まだ達成していません。');
      challengePanel.append(element('h3', '未達（挑戦する順）'));
      if (data.challengeQueue.length) {
        const queue = element('ol', undefined, 'reward-queue');
        data.challengeQueue.forEach(unit => queue.append(element('li', unit)));
        challengePanel.append(queue);
      } else challengePanel.append(element('p', '登録されている単元はありません。'));

      ui.renderWeakUnits(content);
      ui.renderHistory(content);
    }

    // Registered before the shared page so that a new session starts from the reward tab.
    doc.addEventListener('study-sapuri:opened', () => { pendingOpen = false; select(0); });
    const page = mountReward(doc, { prefix: 'studyAdminReward', openEvent: 'study-sapuri:opened', admin: { ...TEXTS, readAt, render } });
    doc.addEventListener('study-sapuri:data', event => {
      analysis = event.detail;
      page?.refresh();
    });
  }

  if (typeof module === 'object' && module.exports) module.exports = { mountAdmin, requestRows, coinSources, badgeGroups };
  if (typeof document !== 'undefined' && global.PALURUStudyReward) mountAdmin(document, global.PALURUStudyReward.mount);
})(globalThis);

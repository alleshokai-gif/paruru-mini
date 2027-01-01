(function registerStudyReward(global) {
  'use strict';

  const UNKNOWN_WRITE = 'とどいたか わかりません。「さいしんにする」を おしてね。';
  const SOURCE_UNAVAILABLE = '学習データを読めませんでした。スタンプと100円玉は記録ずみの分です。';
  const DAY_LABELS = {
    confirmed: ['済', 'スタンプ'], pending: ['中', 'かくにん中'], none: ['—', 'きろくが まだ とどいていない日'],
    future: ['・', 'これから'], before: ['前', 'スタンプ開始前'],
  };
  const ERRORS = {
    INVALID_INPUT: '今の状態では このそうさは できません。さいしんにしてね。',
    CONFLICT: 'べつの そうさと 重なりました。さいしんにしてね。',
    INVALID_SOURCE: SOURCE_UNAVAILABLE,
    NOT_CONFIGURED: SOURCE_UNAVAILABLE,
    FORBIDDEN: 'この画面を開けません。',
    UNAUTHENTICATED: 'もう一度 ログインしてね。',
  };

  function roleFor(context) {
    if (!context?.allowedViews?.includes('home') || context.features?.['study-reward'] === false) return '';
    if (context.role === 'admin' || ['father', 'mother'].includes(context.memberUserId)) return 'parent';
    return context.memberUserId === 'youngest_daughter' && ['', 'self_record'].includes(context.role) ? 'learner' : '';
  }

  // options: the administrator page mounts the same state machine with its own ids, texts and renderer.
  function mount(doc, options = {}) {
    const prefix = options.prefix || 'studyReward';
    const admin = options.admin || null;
    const view = doc.getElementById(prefix + 'View');
    if (!view) return;
    const content = doc.getElementById(prefix + 'Content');
    const reload = doc.getElementById(prefix + 'Reload');
    const status = doc.getElementById(prefix + 'Status');
    let session = null;
    let api = null;
    let data = null;
    let request = null;
    let uncertain = false;
    let receivedAt = null;
    let stale = false;
    const reloadLabel = admin ? '再読み込み' : 'さいしんにする';

    function element(tag, text, className) {
      const node = doc.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    }

    function panel(title, parent) {
      const section = element('section', undefined, 'reward-panel');
      const body = element('div', undefined, 'reward-panel-body');
      section.append(element('h2', title, 'reward-panel-head'), body);
      parent.append(section);
      return body;
    }

    function button(label, action, payload, options = {}) {
      const control = element('button', label, options.className || 'reward-button');
      control.type = 'button';
      control.disabled = Boolean(options.disabled) || uncertain || Boolean(admin && stale);
      control.addEventListener('click', () => {
        if (request || uncertain || (admin && stale) || (options.confirm && !global.confirm(options.confirm))) return;
        void load(action, payload, control);
      });
      return control;
    }

    function dateLabel(date) {
      const [, month, day] = date.split('-');
      return Number(month) + '月' + Number(day) + '日';
    }

    function yen(amount) { return amount.toLocaleString('ja-JP') + '円'; }

    function renderStamps(parent, learner) {
      const { card, toNext, pending, todayState, confirmed } = data.stamps;
      const body = panel('スタンプカード', parent);
      if (!learner) {
        body.append(element('p', confirmed + '日', 'reward-number'), element('p', '次の100円まであと' + toNext + '日'));
        return;
      }
      const circles = element('ol', undefined, 'reward-stamps');
      for (let index = 0; index < 3; index += 1) {
        const state = index < card ? 'confirmed' : index < card + pending ? 'pending' : 'empty';
        const stamp = element('li', state === 'confirmed' ? '★' : state === 'pending' ? 'かくにん中' : String(index + 1));
        stamp.dataset.state = state;
        stamp.setAttribute('aria-label', state === 'confirmed' ? 'スタンプ' : state === 'pending' ? 'かくにん中' : 'スタンプの あき');
        circles.append(stamp);
      }
      const summary = element('div', undefined, 'reward-learner-summary');
      summary.append(circles, element('p', 'あと' + toNext + '日で 100円', 'reward-emphasis'));
      body.append(summary);
      if (todayState === 'none') {
        body.append(button('やった！', 'tap', {}, { className: 'reward-button reward-primary', disabled: data.today < data.startDate }));
      } else {
        const messages = {
          pending: 'やったね！ メールで かくにん中だよ',
          confirmed: 'きょうの スタンプ、ついたよ',
          cancelled: 'おうちの人に きいてみてね',
        };
        body.append(element('p', messages[todayState], 'reward-tap-state reward-' + todayState));
      }
      body.append(element('p', 'メールは 9時間くらい おくれて とどくよ', 'reward-note'));
    }

    function renderCoins(parent, learner) {
      const { unpaid, unpaidYen, requestable, paidYen } = data.coins;
      const body = panel('100円玉', parent);
      const amount = element('p', yen(unpaidYen), 'reward-number');
      if (!learner) {
        body.append(amount, element('p', '未交換 ' + unpaid + '枚 ／ 渡した金額 ' + yen(paidYen)));
        return;
      }
      const summary = element('div', undefined, 'reward-learner-summary');
      summary.append(amount);
      const coins = element('div', undefined, 'reward-coins');
      coins.setAttribute('aria-hidden', 'true');
      for (let index = 0; index < Math.min(10, unpaid); index += 1) coins.append(element('span', '100'));
      if (unpaid > 10) coins.append(element('strong', '×' + unpaid));
      if (unpaid) summary.append(coins);
      body.append(summary);
      if (data.openRequest) {
        body.append(element('p', 'おうちの人に おねがい中（' + yen(data.openRequest.yen) + '）', 'reward-pending'));
      } else {
        body.append(button('交換したい', 'request', {}, { disabled: requestable < 1 }));
      }
    }

    function renderBadges(parent, learner) {
      const { total, latest, baselineMismatch } = data.badges;
      const body = panel('バッジ', parent);
      body.append(element('p', total === null ? '—' : total + (learner ? 'こ' : '個'), 'reward-number'));
      body.append(element('p', latest ? latest.badge : total === null
        ? (learner ? 'きろくを よめませんでした' : '記録を読み込めませんでした。')
        : (learner ? 'バッジは まだ ありません' : 'バッジはまだありません。')));
      if (!learner && baselineMismatch) body.append(element('p', '開始前のバッジ数が基準の9個と一致しません。', 'reward-warning'));
    }

    function renderChallenge(parent, learner) {
      const body = panel(learner ? 'にがてチャレンジ' : '苦手チャレンジ', parent);
      const challenge = data.challenge;
      if (challenge) {
        const { unit, ready, nextDate, doneThisMonth, lastDate, lastPct } = challenge;
        body.append(element('p', unit, 'reward-emphasis'));
        if (doneThisMonth) body.append(element('p', learner ? '今月は クリア！' : '今月のチャレンジは達成済み', 'reward-confirmed'));
        if (ready) body.append(element('p', learner ? 'いま ちょうせんできるよ' : '挑戦できます。', 'reward-confirmed'));
        else if (nextDate) body.append(element('p', dateLabel(nextDate) + (learner ? 'から ちょうせんできるよ' : 'から挑戦できます。')));
        else if (!doneThisMonth) body.append(element('p', learner ? 'ちょうせんできる日を かくにん中' : '挑戦できる日を確認中です。'));
        if (!learner && lastDate) {
          body.append(element('p', '前回 ' + dateLabel(lastDate) + ' ／ ' + (lastPct === null ? '集計なし' : lastPct + '%')));
        }
      } else {
        body.append(element('p', learner ? 'つぎの チャレンジは まだ ありません' : '次のチャレンジは未登録です。'));
      }
      body.append(element('p', learner ? 'さいしょの 1回で 80点いじょうなら 100円' : '初回の正答率が80%以上で100円', 'reward-note'));
      return body;
    }

    function renderWeek(parent) {
      const body = panel('今週の学習', parent);
      const list = element('ol', undefined, 'reward-week');
      data.week.forEach(({ date, state }, index) => {
        const [symbol, label] = DAY_LABELS[state];
        const item = element('li');
        item.dataset.state = state;
        item.setAttribute('aria-label', dateLabel(date) + ' ' + label);
        item.append(element('span', '月火水木金土日'[index]), element('strong', symbol));
        list.append(item);
      });
      body.append(list, element('p', '— きろくが まだ とどいていない日', 'reward-note'));
    }

    function renderPending(parent) {
      const body = panel('要対応', parent);
      const { openRequest, pendingTaps } = data;
      if (!openRequest && !pendingTaps.length) body.append(element('p', '対応することはありません'));
      if (openRequest) {
        const amount = yen(openRequest.yen);
        const row = element('div', undefined, 'reward-action-row');
        row.append(element('strong', '交換のおねがい ' + amount),
          button('渡した', 'pay', { request: openRequest.number }, { className: 'reward-button reward-primary', confirm: amount + 'を渡しましたか？' }));
        body.append(row);
      }
      pendingTaps.forEach(({ date }) => {
        const label = dateLabel(date);
        const row = element('div', undefined, 'reward-action-row');
        const actions = element('div', undefined, 'reward-action-buttons');
        actions.append(button('確認した', 'confirmTap', { date }),
          button('取り消す', 'cancelTap', { date }, { className: 'reward-button reward-danger', confirm: label + 'のスタンプ申請を取り消しますか？' }));
        row.append(element('strong', label + 'のスタンプ'), actions);
        body.append(row);
      });
      return body;
    }

    function renderWeakUnits(parent) {
      const body = panel('苦手な単元', parent);
      if (data.challengeQueue.length) body.append(element('p', 'チャレンジ順 ' + data.challengeQueue.join(' → ')));
      if (!data.weakUnits.length) {
        body.append(element('p', data.sourceOk ? '条件に合う単元はありません。' : '単元を読み込めませんでした。'));
        return;
      }
      const headers = ['単元', '初回正答率', '問題数', '最終挑戦日', '再挑戦できる日', 'チャレンジ'];
      const table = element('table', undefined, 'reward-table');
      const head = element('thead');
      const titles = element('tr');
      headers.forEach(label => {
        const cell = element('th', label);
        cell.scope = 'col';
        titles.append(cell);
      });
      head.append(titles);
      const rows = element('tbody');
      data.weakUnits.forEach(unit => {
        const row = element('tr');
        const values = [unit.unit, unit.pct + '%', unit.questions + '問', dateLabel(unit.lastDate), dateLabel(unit.recheckOn),
          unit.queued ? '登録済み' : button('次のチャレンジにする', 'addChallenge', { unit: unit.unit })];
        values.forEach((value, index) => {
          const cell = element(index === 0 ? 'th' : 'td', typeof value === 'string' ? value : undefined);
          if (index === 0) cell.scope = 'row';
          if (typeof value !== 'string') cell.append(value);
          cell.dataset.label = headers[index];
          row.append(cell);
        });
        rows.append(row);
      });
      table.append(head, rows);
      body.append(table);
    }

    function renderHistory(parent) {
      const body = panel('交換と発生の履歴', parent);
      if (!data.history.length) {
        body.append(element('p', '履歴はまだありません。'));
        return;
      }
      const list = element('ul', undefined, 'reward-history');
      data.history.forEach(({ occurredOn, kind, detail, amount, number }) => {
        const labels = { stamp: 'スタンプ3日分', badge: 'バッジ', challenge: 'チャレンジ', request: '交換申請', paid: '渡した' };
        const label = labels[kind] + (detail ? '・' + detail : '') + (['request', 'paid'].includes(kind) ? ' #' + number : '');
        const item = element('li');
        const time = element('time', occurredOn);
        time.dateTime = occurredOn;
        item.append(time, element('span', label), element('strong', yen(amount)));
        list.append(item);
      });
      body.append(list);
    }

    function render() {
      content.replaceChildren();
      if (!data) return;
      if (admin) {
        admin.render({ data, receivedAt, stale, content, element, panel, dateLabel, yen,
          renderPending, renderChallenge, renderWeakUnits, renderHistory });
        return;
      }
      const learner = data.role === 'learner';
      reload.textContent = learner ? 'さいしんにする' : '再読み込み';
      if (uncertain) reload.textContent = 'さいしんにする';
      if (!data.sourceOk) content.append(element('p', SOURCE_UNAVAILABLE, 'reward-warning'));
      else if (data.sourceLatest) content.append(element('p',
        (learner ? '学習のきろく ' : '学習記録 ') + dateLabel(data.sourceLatest) + 'まで', 'reward-note'));
      if (!learner) renderPending(content);
      const grid = element('div', undefined, 'reward-grid');
      content.append(grid);
      renderStamps(grid, learner);
      renderCoins(grid, learner);
      renderBadges(grid, learner);
      renderChallenge(grid, learner);
      if (learner) renderWeek(content);
      else {
        renderWeakUnits(content);
        renderHistory(content);
      }
    }

    function reset(next, nextApi) {
      if (next !== session) {
        request?.controller.abort();
        request = null;
        data = null;
        uncertain = false;
        receivedAt = null;
        stale = false;
        status.textContent = '';
        reload.textContent = reloadLabel;
        reload.disabled = false;
        content.setAttribute('aria-busy', 'false');
        render();
      }
      session = next;
      api = nextApi;
    }

    async function load(action = 'get', payload = {}, control = reload) {
      if (!session || !api || request) return;
      const current = { controller: new AbortController() };
      request = current;
      control.disabled = true;
      reload.disabled = true;
      status.textContent = action === 'get' ? (admin ? '読み込み中…' : 'よみこみ中…') : (admin ? '記録しています…' : 'おくっています…');
      content.setAttribute('aria-busy', 'true');
      try {
        const result = await api(action, payload, current.controller.signal);
        if (request !== current) return;
        if (result?.role !== session.role || !result.stamps || !result.coins || !result.badges || !Array.isArray(result.week)
            || (session.role === 'parent' && ![result.pendingTaps, result.weakUnits, result.history, result.challengeQueue].every(Array.isArray))) {
          throw new Error('invalid reward response');
        }
        data = result;
        uncertain = false;
        receivedAt = new Date();
        stale = false;
        const confirmations = { confirmTap: 'スタンプを確認しました。', cancelTap: 'スタンプ申請を取り消しました。',
          pay: '渡したことを記録しました。', addChallenge: 'チャレンジを追加しました。' };
        status.textContent = (confirmations[action] || '') + (admin ? admin.readAt(data, receivedAt, dateLabel) : '');
      } catch (error) {
        if (request !== current) return;
        const known = Object.prototype.hasOwnProperty.call(ERRORS, error?.code);
        const message = known ? (admin ? admin.errors : ERRORS)[error.code] : '';
        stale = Boolean(data);
        if (action !== 'get' && !message) uncertain = true;
        if (['FORBIDDEN', 'UNAUTHENTICATED'].includes(error?.code)) data = null;
        status.textContent = uncertain ? (admin ? admin.unknownWrite : UNKNOWN_WRITE)
          : message || (admin ? admin.loadFailed : 'よみこめませんでした。さいしんにしてね。');
      } finally {
        if (request === current) {
          request = null;
          reload.disabled = false;
          content.setAttribute('aria-busy', 'false');
          render();
        }
      }
    }

    function applyContext(detail) {
      const context = detail?.context;
      const role = admin && context?.role !== 'admin' ? '' : roleFor(context);
      const nextApi = detail?.studyRewardApi || api;
      if (!role || typeof nextApi !== 'function') {
        reset(null, null);
        if (admin) status.textContent = admin.denied;
      } else if (session?.member !== context.memberUserId || session?.home !== context.homeId || session?.role !== role) {
        reset({ member: context.memberUserId, home: context.homeId, role }, nextApi);
      } else {
        api = nextApi;
      }
    }

    doc.addEventListener('paruru:authenticated', event => applyContext(event.detail));
    doc.addEventListener('paruru:membership-refreshed', event => applyContext(event.detail));
    doc.addEventListener('kaz-os:locked', () => reset(null, null));
    doc.addEventListener(options.openEvent || 'study-reward:opened', event => {
      if (!uncertain) event.detail?.waitUntil?.(load());
    });
    reload.addEventListener('click', () => { void load(); });
    doc.getElementById(prefix + 'Back')?.addEventListener('click', () => {
      doc.dispatchEvent(new CustomEvent('paruru:view-request', { detail: { viewName: 'home' } }));
    });
    return { refresh: render };
  }

  global.PALURUStudyReward = Object.freeze({ mount });
  if (typeof module === 'object' && module.exports) module.exports = { mount, roleFor };
  if (typeof document !== 'undefined') mount(document);
})(globalThis);


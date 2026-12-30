(function (root) {
  'use strict';
  // 絵はこのフォルダの art/ に WebP で置き、拡張子なしのファイル名を指定する。
  // figure は透明・余白なしで足元を画像下端へ（高さ900px目安）、figureSize は実寸 [幅, 高さ]。
  // room は文字なしの背景（941×1672px）、floorY は画像上端から足元までの割合（0より大きく1未満）。
  // icon は112×112px。figure / room / icon が null なら光る魔法陣 / 暗い塔 / 科目の頭文字を表示する。
  // キーは正式な科目名、id は守護者の識別子、name は名札（空白で改行）、short は短縮科目名、accent は強調色。
  root.PALURUStudyGuardians = Object.freeze({
    化学: { id: 'chemistry', name: 'フラスコスライム', short: '化学', figure: 'flask-slime', figureSize: [887, 900], room: 'alchemy-workshop', floorY: .68, icon: 'flask-slime-icon', accent: '#a6ebd7' },
    科学: { id: 'science', name: 'ギアゴーレム', short: '科学', figure: 'gear-golem', figureSize: [845, 900], room: 'gear-chamber', floorY: .62, icon: 'gear-golem-icon', accent: '#ffd194' },
    公共: { id: 'civics', name: '天秤のグリフォン', short: '公共', figure: 'scale-griffin', figureSize: [895, 900], room: 'justice-hall', floorY: .625, icon: 'scale-griffin-icon', accent: '#e6caff' },
    '論理・表現I': { id: 'logic-expression', name: '言葉の番鳥 ロゴスオウル', short: '論表', figure: 'logos-owl', figureSize: [753, 900], room: 'magic-library', floorY: .655, icon: 'logos-owl-icon', accent: '#8FB8FF' },
    数学I: { id: 'math1', name: '三角の番人 トライゴン', short: '数I', figure: 'trigon', figureSize: [881, 900], room: 'star-observatory', floorY: .63, icon: 'trigon-icon', accent: '#7FE0D0' },
    数学A: { id: 'math-a', name: '賽の道化 ダイスジョーカー', short: '数A', figure: 'dice-joker', figureSize: [790, 900], room: 'dice-hall', floorY: .655, icon: 'dice-joker-icon', accent: '#FF9FC0' },
    言語文化: { id: 'classics', name: '墨の妖狐 スミギツネ', short: '言文', figure: 'sumi-fox', figureSize: [900, 864], room: 'moonlit-study', floorY: .645, icon: 'sumi-fox-icon', accent: '#E0B0FF' },
    現代の国語: { id: 'japanese', name: '本の怪 ブックミミック', short: '現国', figure: 'book-mimic', figureSize: [879, 900], room: 'book-maze', floorY: .64, icon: 'book-mimic-icon', accent: '#FFB98A' },
    英語コミュニケーションI: { id: 'english', name: '文の飛竜 レタードレイク', short: '英コミュ', figure: 'letter-drake', figureSize: [900, 821], room: 'harbor-tower', floorY: .61, icon: 'letter-drake-icon', accent: '#8AD8FF' },
    英検: { id: 'eiken', name: '語彙の獅子 レキシオン', short: '英検', figure: 'lexion-lion', figureSize: [881, 900], room: 'eiken-trial-hall', floorY: .565, icon: 'lexion-lion-icon', accent: '#F2C063' },
    歴史総合: { id: 'history', name: '時の騎士 クロノナイト', short: '歴史', figure: 'chrono-knight', figureSize: [640, 900], room: 'clockwork-ruins', floorY: .65, icon: 'chrono-knight-icon', accent: '#E8CC80' },
    保健: { id: 'health', name: '薬草の鹿 ハーブディア', short: '保健', figure: 'herb-deer', figureSize: [748, 900], room: 'herbal-greenhouse', floorY: .63, icon: 'herb-deer-icon', accent: '#A8E08A' },
    情報I: { id: 'informatics', name: '水晶の蜘蛛 バグスパイダー', short: '情報', figure: 'bug-spider', figureSize: [900, 835], room: 'crystal-circuit-cave', floorY: .65, icon: 'bug-spider-icon', accent: '#9CC8FF' },
  });
  const limits = Object.freeze({ term: 30, formula: 60, order: 60, number: null, choice: 60 });
  const floor = badges => (badges?.badges || []).reduce((sum, badge) => {
    if (badge.kind === 'unit') {
      sum.now += Math.min(badge.now, badge.goal);
      sum.total += badge.goal;
    }
    return sum;
  }, { now: 0, total: 0 });
  const nextBadge = badges => (badges?.badges || []).filter(b => !b.day && b.now < b.goal)
    .reduce((next, b) => !next || b.goal - b.now < next.goal - next.now ? b : next, null);
  function climberPosition({ now, total }) {
    const progress = total > 0 ? Math.max(0, Math.min(1, now / total)) : 0;
    const y = 76 - 55 * progress;
    const edge = [[76, .735], [70, .72], [50, .67], [32, .61], [22, .60], [21, .60]];
    const index = edge.findIndex(([height], i) => i > 0 && y >= height);
    const [lowY, lowX] = edge[index - 1], [highY, highX] = edge[index];
    return { x: lowX + (highX - lowX) * (lowY - y) / (lowY - highY), y: y / 100 };
  }
  const api = { limits, floor, nextBadge, climberPosition };
  if (typeof document === 'undefined') {
    root.PALURUStudyGame = Object.freeze(api);
    return;
  }

  const {
    make, action, messageFor, denied, invalidResponse, displayError, reloadStudyPage, retryMessage, answerError, hints, clock, money, yenWithBonus, photoFolderLink, goHome, validInstant,
  } = root.PALURUDailyStudy;
  const roomSize = [941, 1672];
  const tower = ['tower-night', ...roomSize];
  function sceneFor(q) {
    const scenes = root.PALURUStudyGuardians;
    return scenes && Object.hasOwn(scenes, q.subject) ? scenes[q.subject]
      : { name: `${q.subject}の守護者`, floorY: .76, accent: '#d9d9ed' };
  }
  const groups = { streak: '連続', solved: '正解', cured: 'リベンジ', unit: '単元制覇' };
  const kinds = { term: '用語', formula: '化学式', order: '並べ替え', choice: '4択' };
  const kindTime = q => `${kinds[q.kind]}は${limits[q.kind]}秒。`;
  const timeRule = q => `${limits[q.kind]}秒をすぎると、逃げられるよ`;
  const scoreTitle = (score, total) => !score ? '作戦を立て直そう' : score === total ? '完全制覇！'
    : score === total - 1 ? 'あと一歩！' : '突破口をひらいた';
  const isOpen = q => !q.result && !q.reported;
  const isHit = q => q.result?.correct === true;
  const closed = questions => questions.filter(q => !isOpen(q)).length;
  const hits = questions => questions.filter(isHit).length;
  function groupRooms(questions) {
    const grouped = new Map();
    for (const q of [...questions].sort((a, b) => a.slot - b.slot)) {
      if (!grouped.has(q.subject)) grouped.set(q.subject, []);
      grouped.get(q.subject).push(q);
    }
    return [...grouped.values()];
  }
  const sessionNames = { am: '朝', pm: '夜' };
  const scheduleRetryDelays = [5000, 15000, 60000];
  const activeSession = () => selectedSession ?? (roomsBySession.has('pm') ? 'pm' : roomsBySession.has('am') ? 'am' : null);
  const sessionRooms = () => roomsBySession.get(activeSession());
  const roomFor = q => sessionRooms().find(room => room.includes(q));
  function nextRoomQuestion(room) {
    const rooms = sessionRooms();
    const index = rooms.indexOf(room);
    return [...rooms.slice(index + 1), ...rooms.slice(0, index)].flat().find(isOpen);
  }
  const subjectRooms = () => data.schedule || sessionRooms().some(room => room.length > 1);
  const sessionPending = session => !session.released || session.slots.length < session.count;
  const planned = () => data.questions.length + (data.schedule?.sessions.find(sessionPending)?.count ?? 0);
  const scheduleSession = id => data.schedule.sessions.find(session => session.id === id);
  const dayProgress = () => `今日 ${closed(data.questions)}/${planned()}`;
  const jstTime = at => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
  const jstDay = at => new Date(at + 9 * 3600000).toISOString().slice(0, 10);
  const dayMs = 24 * 3600000;
  const announcedQuestTime = plan => !plan.schedule && validInstant(plan.next_at) ? plan.next_at : null;
  function nextQuestAt() {
    if (!data.schedule) return announcedQuestTime(data);
    const evening = scheduleSession('pm');
    return sessionPending(evening) ? evening.at : data.schedule.next_at;
  }
  function nextQuestTime(at = nextQuestAt(), now = Date.now()) {
    return at ? `${jstDay(Date.parse(at)) > jstDay(now) ? '明日 ' : ''}${jstTime(at)}` : '20:00';
  }
  const eveningPlan = () => `夜は ${jstTime(scheduleSession('pm').at)} に${scheduleSession('pm').count}問`;
  const remainingLabel = (id, count) => `${sessionNames[id]}の残り ${count}問`;
  const missed = () => data.questions.filter(q => q.result && !q.result.correct);
  const badgeList = () => data?.badges?.badges || [];
  const earnedToday = () => badgeList().filter(b => b.day === data.day);
  const streakBadges = () => badgeList().filter(b => b.kind === 'streak');
  const streak = () => Math.max(0, ...streakBadges().map(b => b.now));
  const badgeTitle = b => b.kind === 'unit' ? b.label : `${groups[b.kind]}${b.goal}${b.kind === 'streak' ? '日' : '問'}`;
  const badgeDistance = b => `あと${b.goal - b.now}${b.kind === 'streak' ? '日' : '問'}で『${badgeTitle(b)}』の紋章`;
  function stageState(q) {
    if (q.reported && (data.schedule || !q.result)) return '指摘済み';
    return q.result ? (isHit(q) ? '撃破' : '逃げられた') : '挑戦できる';
  }
  function roomState(room, answered) {
    if (room.length === 1) return stageState(room[0]);
    if (!answered) return '挑戦できる';
    if (answered < room.length) return '途中';
    return hits(room) === room.length ? '撃破' : '逃げられた';
  }
  const shortState = { 挑戦できる: '挑戦', 撃破: '撃破', 逃げられた: '逃亡', 指摘済み: '確認中' };
  const openRequest = badges => badges?.requests.find(r => r.state === 'open');
  const redeemGuide = '集めた紋章、交換する？';
  const minuteMs = 60000;
  const goodFeverBonus = 10;
  const activeFever = (fever, now) => fever?.state === 'active' && now < Date.parse(fever.ends_at);
  function guideLine(badges, day) {
    if (openRequest(badges)) return '申請、届いてるよ。のんびり待っててね。';
    if (badges?.badges.some(b => b.day === day)) return 'おつかれさま。よう頑張ったね';
    if (badges?.ready > 0) return redeemGuide;
    if (badges?.badges.some(b => b.day)) return 'ここまで集めたんやね。ゆっくり見ていってね。';
    return 'いらっしゃい。ひと休みしていってね。';
  }

  const dialog = make('dialog');
  dialog.id = 'dailyStudyGame';
  dialog.setAttribute('aria-labelledby', 'dsg-title');
  document.body.append(dialog);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (pendingConfirmation) pendingConfirmation.finish();
    else if (currentScreen === 'nudge') home();
    else close();
  });

  let data = null, roomsBySession = new Map(), selectedSession = null;
  let currentScreen = '', slot, reviewIndex = 0, revealed = false;
  const rounds = new Map(), readySeen = new Set(), timedOutSlots = new Set();
  const nudgedDays = new Set(), battleArt = new Map();
  let reward = null, climbedToday = 0, pendingConfirmation = null, badgeGuide = '';
  let busy = false, generation = 0, dayAlarm = null;
  let refreshWindow = null, refreshWait = null, resumeCheck = false;
  let uploadOpened = false, feverRecheck = false, expiredFever = '';
  let awaitingFeverConfirmation = false;
  let keepJudgement = false, selectEveningOnHome = false;
  let roundAlarm = null, running = null, timerView = null, notice, feedback;

  const button = (label, run, main = false) => action(label, main ? 'dsg-button dsg-primary' : 'dsg-button', run);
  const text = (value, className = '') => make('p', className, value);
  const note = value => text(value, 'dsg-note');
  const row = (...items) => {
    const el = make('div', 'dsg-row');
    el.append(...items);
    return el;
  };
  const card = (...items) => {
    const el = make('div', 'dsg-card');
    el.append(...items);
    return el;
  };
  const section = (className, ...items) => {
    const el = make('div', className);
    el.append(...items);
    return el;
  };
  function stat(label, value, detail, symbol) {
    const line = make('p', 'dsg-chip-value');
    if (symbol) line.append(symbol);
    line.append(make('span', '', value));
    return section('dsg-chip', text(label), line, detail);
  }
  const bar = (label, max, value) => {
    const el = make('progress', 'dsg-progress');
    el.max = Math.max(1, max);
    el.value = value;
    el.setAttribute('aria-label', label);
    return el;
  };
  const questionAt = () => data.questions.find(q => q.slot === slot);
  function roundFor(q) {
    if (!rounds.has(q.slot)) {
      const draft = q.kind === 'order' ? [] : q.kind === 'choice' ? null : '';
      rounds.set(q.slot, { left: limits[q.kind] * 1000, draft, retry: null, failed: false, error: '' });
    }
    return rounds.get(q.slot);
  }

  function resize() {
    if (!dialog.open || !root.visualViewport) return;
    const viewport = root.visualViewport;
    dialog.style.setProperty('--dsg-height', `${viewport.height}px`);
    dialog.style.setProperty('--dsg-top', `${viewport.offsetTop}px`);
  }

  function hide() {
    pauseClock();
    clearTimeout(dayAlarm);
    timerView = null;
    pendingConfirmation = null;
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
    clearFeverRoom();
    photo?.reset();
    currentScreen = '';
  }

  function clearFeverRoom() {
    uploadOpened = feverRecheck = awaitingFeverConfirmation = false;
  }

  function close() {
    if (busy && currentScreen !== 'loading') return;
    hide();
    goHome();
  }

  function clearDay() {
    roomsBySession.clear();
    selectedSession = null;
    refreshWindow = refreshWait = null;
    resumeCheck = keepJudgement = selectEveningOnHome = false;
    rounds.clear();
    readySeen.clear();
    timedOutSlots.clear();
    battleArt.clear();
    slot = undefined;
    reward = null;
    reviewIndex = 0;
    revealed = false;
    climbedToday = 0;
    badgeGuide = '';
  }

  function reset() {
    generation++;
    hide();
    data = null;
    notice = feedback = null;
    busy = false;
    expiredFever = '';
    clearDay();
  }

  function show(screen, title, build, back = null) {
    pauseClock();
    if (!dialog.open) return;
    if (currentScreen === 'badges' && screen !== 'badges') clearFeverRoom();
    currentScreen = screen;
    pendingConfirmation = null;
    dialog.dataset.screen = screen;
    timerView = null;
    const shell = make('div', 'dsg-shell');
    const header = make('header', 'dsg-header');
    const heading = make('h1', 'dsg-title', title);
    heading.id = 'dsg-title';
    heading.tabIndex = -1;
    const quit = button('×', screen === 'nudge' ? home : close);
    quit.classList.add('dsg-close');
    quit.setAttribute('aria-label', 'とじる');
    header.append(back ? button('もどる', back) : make('span'), heading, quit);
    const body = make('div', 'dsg-screen');
    if (data?.trial && screen !== 'photo') body.append(note('管理者の試し解きです。本人の記録には入りません。'));
    if (notice) {
      const banner = note(notice);
      banner.setAttribute('role', 'status');
      body.append(banner);
      notice = '';
    }
    feedback = text('', 'dsg-error');
    feedback.setAttribute('role', 'alert');
    shell.append(header, body);
    build(body);
    (body.querySelector('.dsg-fever-guide') || body).append(feedback);
    dialog.replaceChildren(shell);
    (body.querySelector('.dsg-verdict-banner') || heading).focus({ preventScroll: true });
    resumeClock();
  }

  function setBusy(value) {
    busy = value;
    dialog.setAttribute('aria-busy', String(value));
    const locked = currentScreen === 'quest' && rounds.get(slot)?.retry;
    for (const control of dialog.querySelectorAll('button, input')) {
      control.disabled = value || Boolean(locked && control.dataset.answerValue);
    }
  }

  function refreshPoint(times, now) {
    if (!times) return null;
    // A missed evening release must never hide the following day's cutoff.
    const point = now >= times.day.at ? times.day : times.earlier || times.day;
    return { ...point, due: now >= point.at };
  }

  function todayWindow(next, requestedAt) {
    if (next.schedule) {
      if (next.status === 'preparing') return null;
      const evening = next.schedule.sessions.find(session => session.id === 'pm');
      return {
        day: { kind: 'day', at: Date.parse(next.schedule.closes_at) },
        earlier: sessionPending(evening) ? { kind: 'session', at: Date.parse(evening.at) } : null,
      };
    }
    const announced = announcedQuestTime(next);
    if (announced) return { day: { kind: 'day', at: Date.parse(announced), announced: true } };
    const todayClose = Date.parse(jstDay(requestedAt) + 'T20:00:00+09:00');
    const close = requestedAt < todayClose ? todayClose : todayClose + dayMs;
    const morning = Date.parse(jstDay(close) + 'T07:00:00+09:00');
    return {
      day: { kind: 'day', at: close },
      earlier: next.status !== 'preparing' && requestedAt < morning ? { kind: 'morning', at: morning } : null,
    };
  }

  const currentRefresh = () => refreshPoint(refreshWindow, Date.now());
  function refreshBlocksPlay() {
    const point = currentRefresh();
    return resumeCheck || Boolean(point?.due && point.kind !== 'session');
  }

  function checkBeforePlay() {
    if (!refreshBlocksPlay()) return false;
    watchDay(true);
    return true;
  }

  function pendingFeverRefresh(now) {
    if (pendingConfirmation || !['home', 'badges'].includes(currentScreen)) return '';
    const fever = data?.badges?.fever;
    if (fever?.state === 'active' && !activeFever(fever, now) && fever.started_at !== expiredFever) return fever.started_at;
    return feverRecheck ? 'upload' : '';
  }

  function watchDay(learnerAction = false) {
    clearTimeout(dayAlarm);
    // Photos being submitted are never replaced by a new quest; the tower catches up on return.
    if (!dialog.open || document.hidden || busy || currentScreen === 'photo') return;
    const now = Date.now();
    const point = refreshPoint(refreshWindow, now);
    const fever = data?.badges?.fever;
    const feverAt = updateFeverClock(fever, now);
    let midnight = Infinity;
    const nextQuest = dialog.querySelector('.dsg-next-quest');
    if (nextQuest) {
      const at = nextQuestAt();
      nextQuest.textContent = `次のクエストは ${nextQuestTime(at, now)}`;
      if (at && jstDay(Date.parse(at)) > jstDay(now)) midnight = Date.parse(`${jstDay(now)}T00:00:00+09:00`) + dayMs;
    }
    let alarmAt = point?.at ?? Infinity;
    if (point && (point.due || (point.announced && resumeCheck))) {
      if (!learnerAction && currentScreen === 'judgement' && point.kind !== 'session') {
        if (point.kind === 'morning') dayAlarm = setTimeout(watchDay, refreshWindow.day.at - now);
        return;
      }
      const wait = refreshWait?.kind === point.kind ? refreshWait : null;
      if (point.kind !== 'session' || resumeCheck || currentScreen === 'home') {
        if (!wait || now >= wait.at) return refreshToday(point);
        if (wait.error && currentScreen !== 'error') showRefreshError(wait.error, point);
        alarmAt = wait.at;
      }
      // Revisit the decision at closing time even if evening is deferred or a fetch failed.
      if (point.kind === 'session') alarmAt = alarmAt > now ? Math.min(alarmAt, refreshWindow.day.at) : refreshWindow.day.at;
    }
    if (pendingFeverRefresh(now)) return refreshToday({ kind: 'fever' });
    alarmAt = Math.min(alarmAt, midnight, feverAt);
    if (Number.isFinite(alarmAt)) dayAlarm = setTimeout(watchDay, Math.min(alarmAt - now, dayMs));
  }

  function accept(response) {
    const next = response.trial ? { ...response, badges: null } : response;
    const changedDay = data?.day !== next.day;
    if (changedDay) clearDay();
    const correct = hits(next.questions);
    const places = floor(next.badges);
    if (changedDay) {
      // On a cold open, today's stored correct answers are the available daily baseline.
      climbedToday = Math.min(places.now, correct);
    } else {
      const newCorrect = Math.max(0, correct - hits(data.questions));
      const rise = Math.max(0, places.now - floor(data.badges).now);
      climbedToday += Math.min(newCorrect, rise);
    }
    // The trial can greet from its own record without exposing learner rewards or redemption.
    badgeGuide = guideLine(response.badges, response.day);
    data = next;
    if (next.schedule) {
      roomsBySession = new Map();
      for (const id of Object.keys(sessionNames)) {
        const session = scheduleSession(id);
        if (!sessionPending(session)) roomsBySession.set(id, groupRooms(next.questions.filter(q => session.slots.includes(q.slot))));
      }
    } else roomsBySession = new Map([[null, groupRooms(next.questions)]]);
    if (!roomsBySession.has(selectedSession)) selectedSession = null;
  }

  async function open() {
    if (dialog.open) return;
    selectedSession = null;
    dialog.showModal();
    resize();
    if (busy) loading();
    else await refreshToday();
  }

  function showDenied(error) {
    clearDay();
    data = null;
    show('denied', '塔に入れません', body => towerScreen(body, text(messageFor(error)), button('ホームへ', close, true)));
  }

  function loading() {
    show('loading', '塔へ移動中…', body => towerScreen(body, text('クエストを読み込み中…'), button('ホームへ', close)));
  }

  function showPlan() {
    if (data.status === 'preparing') {
      show('preparing', '塔の準備中', body => towerScreen(body, text('クエストを準備しているよ。'),
        ...(data.schedule ? [] : [note('英検はいつもの学習チャットへ。')]), button('もう一度', () => void refreshToday(), true),
        ...(data.schedule ? [] : [chatLink()])));
    } else if (dialog.open) {
      if (Number.isInteger(data.nudge) && data.nudge > 0 && !data.trial && !nudgedDays.has(data.day)) nudge();
      else home();
    }
  }

  function applyToday(next, requestedAt, point, banner, submissionRecheck) {
    const previous = data, previousWindow = refreshWindow, previousWait = refreshWait;
    const changedDay = previous?.day !== next.day;
    const pendingAnswer = currentScreen === 'quest' && rounds.get(slot)?.retry;
    const previousFever = previous?.badges?.fever;
    const oldFloor = floor(previous?.badges).now;
    const owned = new Set(badgeList().filter(b => b.day).map(b => b.id));
    accept(next);
    refreshWindow = todayWindow(next, requestedAt);
    resumeCheck = false;
    refreshWait = null;
    feedback.textContent = '';
    if (changedDay && point && previous) {
      notice = previous.schedule
        ? `新しい日のクエストに変わりました。${jstTime(previous.schedule.closes_at)}に前の日は終了しました。`
        : next.schedule ? `新しい日のクエストに変わりました。${jstTime(scheduleSession('am').at)}から始まりました。`
          : messageFor({ code: 'STUDY_DAY_CHANGED' });
    } else if (banner) notice = banner;
    const upcoming = currentRefresh();
    const waitingForSession = point?.kind === 'session' && refreshWindow?.earlier?.kind === 'session';
    const waitingForDay = upcoming?.due && upcoming.kind === 'day'
      && (point?.kind === 'day' || (point?.kind === 'morning' && upcoming.announced));
    const stillWaiting = !changedDay && (waitingForSession || waitingForDay);
    if (stillWaiting) deferRefresh(waitingForSession ? point : upcoming, previousWait);
    if (changedDay || previous.status !== next.status || currentScreen === 'loading'
      || (previousWindow?.day.announced && next.schedule)) return showPlan();

    if (!stillWaiting && point?.kind === 'session' && roomsBySession.has('pm')) {
      selectEveningOnHome = true;
    }

    if (pendingAnswer && questionAt()?.result) {
      showSavedAnswer(questionAt(), pendingAnswer.expired, oldFloor, owned, previousFever);
    } else if (currentScreen === 'home' && point?.kind === 'session' && !stillWaiting) {
      home();
    } else if (currentScreen === 'badges' && !pendingConfirmation && (previousFever || data.badges?.fever)) {
      if (submissionRecheck) {
        const fever = data.badges?.fever;
        const started = fever?.state === 'active' && fever.started_at !== previousFever?.started_at;
        const queued = fever?.queued && !previousFever?.queued;
        awaitingFeverConfirmation = Boolean(fever?.checked && fever.week_left > 0 && !started && !queued);
      }
      badgesRoom();
    } else if (currentScreen === 'home' && (previousFever || data.badges?.fever)) {
      paintCrest(dialog.querySelector('.dsg-fever-crest'));
    }
  }

  function deferRefresh(point, previousWait, error) {
    // The server owns the release decision when the device clock is ahead.
    const step = previousWait?.kind === point.kind && Number.isInteger(previousWait.step)
      ? Math.min(previousWait.step + 1, scheduleRetryDelays.length - 1) : 0;
    refreshWait = { kind: point.kind, step, at: Date.now() + scheduleRetryDelays[step], error };
  }

  function showRefreshError(error, point) {
    if (feedback.querySelector('button')) return;
    feedback.textContent = messageFor(error);
    feedback.append(button('再読み込み', () => void refreshToday(currentRefresh() || point)));
  }

  function showTodayError(error, retry) {
    if (error?.code === 'DAILY_STUDY_DISPLAY') {
      refreshWindow = refreshWait = null;
      show('error', '塔を表示できません', body => towerScreen(body, text(messageFor(error)), button('画面を読み直す', reloadStudyPage, true)));
    } else {
      show('error', '塔につながりません', body => towerScreen(body, text(messageFor(error)), button('もう一度', retry, true)));
    }
  }

  async function refreshToday(point = null, banner = '') {
    if (!dialog.open || busy) return;
    const current = generation, requestedAt = Date.now();
    const morningProbe = point?.kind === 'morning';
    const foreground = !point || (point.kind === 'day' && !point.announced && !data.schedule);
    const feverCheck = pendingFeverRefresh(requestedAt);
    const submissionRecheck = feverCheck && feverRecheck && currentScreen === 'badges';
    if (feverCheck) {
      feverRecheck = false;
      if (feverCheck !== 'upload') expiredFever = feverCheck;
    }
    if (morningProbe) {
      // The optional legacy probe runs once. The 20:00 cutoff still applies.
      refreshWindow.earlier = null;
      resumeCheck = false;
      dayAlarm = setTimeout(watchDay, Math.max(0, refreshWindow.day.at - requestedAt));
    }
    pauseClock();
    if (foreground) loading();
    setBusy(true);
    try {
      const next = await root.PALURUDailyStudy.request({ action: 'today' });
      if (current !== generation || !next || !dialog.open) return;
      if (morningProbe && !feverCheck && next.day === data.day && !announcedQuestTime(next)) return;
      try {
        applyToday(next, requestedAt, point, banner, submissionRecheck);
      } catch (cause) {
        throw displayError(cause);
      }
    } catch (error) {
      if (current !== generation || !dialog.open) return;
      if (submissionRecheck) {
        awaitingFeverConfirmation = false;
        dialog.querySelector('.dsg-fever-confirmation-wait')?.remove();
      }
      const failedDisplay = error?.code === 'DAILY_STUDY_DISPLAY';
      if (morningProbe && !failedDisplay) return;
      if (point?.announced && !failedDisplay) deferRefresh(point, refreshWait, error);
      else if (point && point.kind !== 'fever') refreshWait = { kind: point.kind, at: Infinity, error };
      if (denied(error)) showDenied(error);
      else if (failedDisplay) showTodayError(error);
      else if (foreground) showTodayError(error, () => void refreshToday(point && (currentRefresh() || point), banner));
      else if (point.kind === 'fever') feedback.textContent = messageFor(error);
      else showRefreshError(error, point);
    } finally {
      if (current === generation) { setBusy(false); watchDay(); resumeClock(); }
    }
  }

  function pauseClock() {
    clearInterval(roundAlarm);
    roundAlarm = null;
    if (running) {
      running.round.left = Math.max(0, running.round.left - (performance.now() - running.since));
      running = null;
    }
  }

  function resumeClock() {
    if (currentScreen !== 'quest' || !dialog.open || document.hidden || busy || running || pendingConfirmation || refreshBlocksPlay()) return;
    const q = questionAt(), round = roundFor(q);
    if (limits[q.kind] === null || round.failed) return;
    running = { round, since: performance.now() };
    roundAlarm = setInterval(tick, 100);
    tick();
  }

  function tick() {
    if (document.hidden) { pauseClock(); return; }
    const left = Math.max(0, running.round.left - (performance.now() - running.since));
    paintTimer(left);
    if (!left) {
      pauseClock();
      submit(questionAt(), true);
    }
  }

  function paintTimer(left) {
    if (!timerView) return;
    const seconds = Math.ceil(left / 1000);
    timerView.label.textContent = seconds ? `あと ${seconds} 秒` : '時間切れ';
    timerView.box.classList.toggle('dsg-urgent', seconds <= 5);
    timerView.bar.value = left / 1000;
  }

  function visibility() {
    if (document.hidden) {
      pauseClock();
      clearTimeout(dayAlarm);
    } else {
      if (uploadOpened) {
        uploadOpened = false;
        feverRecheck = true;
      }
      const point = currentRefresh();
      // The local clock can still be before next_at when the server has already released it.
      if (dialog.open && (point?.due || point?.announced) && !keepJudgement) resumeCheck = true;
      watchDay();
      resumeClock();
    }
  }

  function confirmation(trigger, message, yes, onToggle) {
    if (busy || pendingConfirmation || checkBeforePlay()) return;
    pauseClock();
    const shell = dialog.firstElementChild;
    const question = text(message, 'dsg-confirm-question');
    question.id = 'dsg-confirm-question';
    const title = make('h2', 'dsg-emphasis', '確認');
    title.id = 'dsg-confirm-title';
    const accept = button('はい', () => finish(true), true);
    const cancel = button('やめる', () => finish());
    const panel = section('dsg-confirm', title, question, section('dsg-pair', cancel, accept));
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', title.id);
    panel.setAttribute('aria-describedby', question.id);
    const overlay = section('dsg-confirm-overlay', panel);

    function finish(confirmed = false) {
      if (pendingConfirmation?.finish !== finish) return;
      pendingConfirmation = null;
      overlay.remove();
      shell.inert = false;
      onToggle?.(false);
      trigger.focus({ preventScroll: true });
      if (confirmed) yes();
      watchDay();
      resumeClock();
    }

    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        (event.target === cancel ? accept : cancel).focus();
      }
    });
    pendingConfirmation = { finish };
    shell.inert = true;
    dialog.append(overlay);
    onToggle?.(true);
    cancel.focus();
  }

  function towerScreen(body, ...items) {
    body.append(section('dsg-landscape dsg-tower-view', picture(...tower, 'dsg-scenery')),
      section('dsg-dock dsg-message', ...items));
  }

  function chatLink() {
    const chat = make('a', 'dsg-button', '英検（ChatGPT）');
    chat.href = 'https://chatgpt.com/';
    chat.target = '_blank';
    chat.rel = 'noopener noreferrer';
    return chat;
  }

  function home() {
    keepJudgement = false;
    if (selectEveningOnHome) {
      selectedSession = null;
      selectEveningOnHome = false;
    }
    show('home', '知恵の塔', body => {
      const places = floor(data.badges), total = planned(), next = nextBadge(data.badges);
      const rooms = sessionRooms(), session = activeSession();
      const grouped = subjectRooms(), score = hits(data.questions);
      const first = rooms.flat().find(isOpen);
      const other = session === 'am' ? 'pm' : 'am';
      const otherRooms = session && roomsBySession.get(other);
      const otherOpen = otherRooms ? otherRooms.flat().filter(isOpen).length : 0;
      const switchSession = () => { selectedSession = other; home(); };
      const level = stat('現在の階', `${places.now}階`,
        note(places.total ? `全 ${places.total} 階` : '塔の入口'));
      const goals = streakBadges(), nextStreak = goals.find(b => !b.day);
      const streakDetail = nextStreak ? `つぎは ${nextStreak.goal}日` : goals.length ? '最高の紋章' : '—';
      const streakLine = stat('連続日数', `${streak()}日`, note(streakDetail), icon('flame'));
      const marks = total > 3 ? bar('今日の正解', total, score)
        : text('★'.repeat(score) + '☆'.repeat(total - score), 'dsg-note dsg-star-glyphs');
      marks.setAttribute('aria-hidden', 'true');
      const todayStars = stat('今日の正解', `${score}/${total}`, marks);
      body.append(section('dsg-landscape dsg-home-landscape', towerArt(places, first), section('dsg-hud', level, streakLine, todayStars)));
      const dock = section(grouped ? 'dsg-dock dsg-subject-home' : 'dsg-dock');
      if (next) dock.append(section('dsg-next-badge', note(badgeDistance(next)), bar('次の紋章まで', next.goal, next.now)));
      const compact = rooms.length >= 4;
      const stages = make('div', compact ? 'dsg-stages dsg-stages-compact' : 'dsg-stages');
      stages.style.setProperty('--dsg-stage-columns', Math.max(1, Math.min(rooms.length, 5)));
      if (grouped) {
        stages.classList.add('dsg-subject-rooms');
        dock.append(text(dayProgress(), 'dsg-day-progress'));
      }
      if (session) {
        const questions = rooms.flat();
        const line = row(note(`${sessionNames[session]}のクエスト ${closed(questions)}/${questions.length}`));
        if (!otherRooms) line.append(note(eveningPlan()));
        else if (session === 'am' || otherOpen) {
          line.append(button(session === 'am' ? '夜のクエストへ' : remainingLabel(other, otherOpen), switchSession));
        }
        dock.append(line);
      }
      rooms.forEach((room, index) => {
        const [q] = room;
        const scene = sceneFor(q);
        const fullName = `${index + 1}の間・${q.subject}`;
        const answered = closed(room), progress = `${answered}/${room.length}`;
        const state = grouped ? roomState(room, answered) : stageState(q);
        const node = button('', () => {
          if (room.length > 1 && answered === room.length) roomVerdict(q.slot);
          else enter(room.find(isOpen) || q);
        });
        node.classList.add('dsg-stage');
        node.style.setProperty('--dsg-element', scene.accent);
        const stageIcon = scene.icon ? picture(scene.icon, 112, 112, 'dsg-stage-icon')
          : make('span', 'dsg-stage-icon dsg-stage-initial', Array.from(q.subject)[0] || '');
        stageIcon.setAttribute('aria-hidden', 'true');
        const subject = make('span', `dsg-stage-subject${compact && !scene.short ? ' dsg-stage-unlisted' : ''}`, compact || grouped ? scene.short || q.subject : fullName);
        if (grouped) {
          node.setAttribute('aria-label', `${q.subject}の間 ${progress} ${state}`);
          node.append(stageIcon, section('dsg-stage-copy', subject, make('small', '', progress), make('small', '', state)));
        } else {
          if (compact) node.setAttribute('aria-label', `${fullName}・${state}`);
          node.append(stageIcon, subject, make('small', '', compact ? shortState[state] : state));
        }
        stages.append(node);
      });
      dock.append(stages);
      const actions = section('dsg-pair');
      if (first) {
        dock.append(button('冒険に出る', () => enter(first), true));
      } else {
        const allClear = !otherOpen && (!session || !sessionPending(scheduleSession('pm')));
        const message = section('dsg-message', text(`${allClear ? '今日' : sessionNames[session]}の冒険はクリア！`, 'dsg-emphasis'));
        if (!otherOpen) message.append(text(`次のクエストは ${nextQuestTime()}`, 'dsg-note dsg-next-quest'));
        dock.append(message);
        if (otherOpen) dock.append(button(`${remainingLabel(other, otherOpen)}へ`, switchSession, true));
        actions.append(button('結果を見る', results, !otherOpen), button('復習の間', startReview));
      }
      const crest = button('紋章', badgesRoom);
      crest.classList.add('dsg-fever-crest');
      paintCrest(crest);
      const chat = data.schedule ? null : chatLink();
      if (photo && chat) chat.classList.add('dsg-full-row');
      if (!photo && !chat) crest.classList.add('dsg-full-row');
      actions.append(crest, ...(photo ? [photo.entry()] : []), ...(chat ? [chat] : []));
      dock.append(actions);
      body.append(dock);
    });
    return watchDay();
  }

  function nudge() {
    const { day, nudge: days } = data, first = sessionRooms().flat().find(isOpen);
    nudgedDays.add(day);
    show('nudge', '知恵の塔', body => {
      const stern = days >= 3;
      const lead = days === 1 ? '今日はまだやで！' : days === 2 ? '2日もあいてるで！' : `もう${days}日やで！！`;
      const line = make('h2');
      line.append(make('span', '', lead), make('br'), make('span', '', stern ? '1問だけでもやり！' : 'ほな、いこか！'));
      const balloon = section('dsg-balloon', line);
      balloon.append(text(days === 1 ? 'きのうのクエストは、また今度出るから大丈夫。' : 'あいた日のクエストは、また今度出るから大丈夫。'));
      const actions = section('dsg-pair dsg-nudge-actions', button('いくで！', first ? () => enter(first, true) : home, true), button('あとで', home));
      body.append(section(stern ? 'dsg-comic dsg-comic-stern' : 'dsg-comic', picture('okan-impact', 1000, 1000, 'dsg-scenery dsg-comic-lines'),
        picture('okan', 820, 900, 'dsg-okan'), balloon, actions));
    });
    void root.PALURUDailyStudy.request({ action: 'nudge_seen', day }).catch(() => {});
  }

  function enter(q, forceReady = false) {
    if (busy || checkBeforePlay()) return;
    const target = data.questions.find(question => question.slot === q.slot);
    if (!target) return home();
    q = target;
    selectedSession = data.schedule?.sessions.find(session => session.slots.includes(q.slot))?.id ?? null;
    slot = q.slot;
    reward = null;
    if (!isOpen(q)) return judgement();
    if (forceReady || (limits[q.kind] && !readySeen.has(q.kind))) {
      const timed = limits[q.kind] !== null;
      show('ready', '冒険の準備', body => body.append(battle(q, 'idle'),
        section('dsg-dock dsg-message', text(`${timed ? kindTime(q) : ''}準備はいい？`, 'dsg-emphasis'),
          text(timed ? timeRule(q) : '時間制限なし・じっくりでOK'),
          button('スタート', () => { if (!checkBeforePlay()) { readySeen.add(q.kind); quest(); } }, true))), home);
    } else quest();
  }

  function quest() {
    const q = questionAt(), round = roundFor(q);
    const index = data.questions.indexOf(q), room = roomFor(q), grouped = subjectRooms();
    const title = grouped ? `${q.subject}の間${room.length > 1 ? ` ${room.indexOf(q) + 1}/${room.length}` : ''}`
      : `第${index + 1}の間 / ${data.questions.length}`;
    show('quest', title, body => {
      const field = battle(q, 'idle');
      if (q.kind === 'choice') field.classList.add('dsg-choice-battle');
      body.append(field);
      const plate = field.querySelector('.dsg-battle-status');
      if (grouped) plate.append(text(dayProgress(), 'dsg-day-progress'));
      if (limits[q.kind] === null) plate.append(text('時間制限なし・じっくりでOK', 'dsg-timer-label dsg-unlimited'));
      else {
        const box = make('div', 'dsg-timer'), label = text('', 'dsg-timer-label');
        const meter = bar('残り時間', limits[q.kind], limits[q.kind]);
        timerView = { box, label, bar: meter };
        box.append(label, meter); plate.append(box);
        paintTimer(round.left);
      }
      const prompt = card(...(q.review ? [text('リベンジ戦', 'dsg-ribbon')] : []), note(q.unit), text(q.prompt, 'dsg-prompt'));
      prompt.classList.add('dsg-question');
      prompt.tabIndex = 0;
      prompt.setAttribute('role', 'region');
      prompt.setAttribute('aria-label', '問題');
      const controls = q.kind === 'choice' ? 'dsg-quest-controls dsg-choice-controls' : 'dsg-quest-controls';
      body.append(section(`dsg-dock ${controls}`, prompt, answerForm(q, round), reportButton(q)));
    }, home);
    const next = nextRoomQuestion(room);
    preloadScene(next);
  }

  function answerForm(q, round) {
    const form = make('form', 'dsg-form');
    const hint = note(hints[q.kind]);
    hint.id = 'dsg-hint';
    if (q.kind === 'order') form.append(hint, orderInput(q, round));
    else if (q.kind === 'choice') {
      const label = make('p', 'dsg-choice-label', kinds.choice);
      label.id = 'dsg-choice-label';
      form.append(label, hint, choiceInput(q, round));
    }
    else {
      const label = make('label', '', 'あなたの答え');
      const input = make('input', 'dsg-input');
      input.dataset.answerValue = 'true';
      input.disabled = Boolean(round.retry);
      label.htmlFor = input.id = 'dsg-answer';
      input.type = 'text';
      input.value = round.draft;
      input.maxLength = 80;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('autocapitalize', 'off');
      input.setAttribute('autocorrect', 'off');
      input.setAttribute('aria-describedby', 'dsg-hint dsg-answer-error');
      if (q.kind === 'number') input.inputMode = 'decimal';
      if (q.kind === 'formula') input.lang = 'en';
      input.addEventListener('input', () => { if (!round.retry) round.draft = input.value; });
      form.append(label, row(input, ...(q.unit_label ? [make('span', 'dsg-unit', q.unit_label)] : [])), hint);
    }
    const error = text(round.error, 'dsg-error');
    error.id = 'dsg-answer-error';
    error.setAttribute('role', 'alert');
    const attack = make('button', 'dsg-button dsg-primary', round.failed ? 'もう一度' : 'こうげき！');
    attack.type = 'submit';
    form.append(error, attack);
    form.addEventListener('submit', event => { event.preventDefault(); submit(q); });
    return form;
  }

  function choiceInput(q, round) {
    const short = q.items.every(item => Array.from(item).length <= 16 && !item.includes('\n'));
    const choices = section(short ? 'dsg-choices dsg-choices-short' : 'dsg-choices');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-labelledby', 'dsg-choice-label');
    choices.setAttribute('aria-describedby', 'dsg-hint dsg-answer-error');
    const options = q.items.map((item, index) => {
      const mark = make('span', 'dsg-choice-mark');
      mark.setAttribute('aria-hidden', 'true');
      const option = button('', () => {
        if (round.retry) return;
        round.draft = index;
        update();
        dialog.querySelector('#dsg-answer-error').textContent = '';
      });
      option.dataset.answerValue = 'true';
      option.disabled = Boolean(round.retry);
      option.append(mark, make('span', '', item));
      return { option, mark };
    });
    function update() {
      options.forEach(({ option, mark }, index) => {
        option.setAttribute('aria-pressed', String(round.draft === index));
        mark.textContent = round.draft === index ? '✓' : '';
      });
    }
    update();
    choices.append(...options.map(({ option }) => option));
    return choices;
  }

  function orderInput(q, round) {
    const order = make('div', 'dsg-order');
    function update() {
      order.replaceChildren(...q.items.map((item, index) => {
        const position = round.draft.indexOf(index);
        const pick = button('', () => {
          if (round.retry) return;
          round.draft = position < 0 ? [...round.draft, index] : round.draft.filter(i => i !== index);
          update();
          order.children[index].focus({ preventScroll: true });
        });
        pick.dataset.answerValue = 'true';
        pick.disabled = Boolean(round.retry);
        pick.append(make('b', '', position < 0 ? '―' : position + 1), make('span', '', item));
        pick.setAttribute('aria-pressed', String(position >= 0));
        return pick;
      }));
    }
    update();
    return order;
  }

  function submit(q, timedOut = false) {
    if (busy || currentScreen !== 'quest' || checkBeforePlay()) return;
    const round = roundFor(q);
    const send = attempt => void mutate({ action: 'answer', day: data.day, slot: q.slot, value: attempt.value }, attempt.expired);
    if (round.retry) return send(round.retry);
    pauseClock();
    const expired = timedOut || (!round.failed && limits[q.kind] !== null && round.left <= 0);
    const invalid = answerError(q, round.draft);
    if (invalid && !expired) {
      dialog.querySelector('#dsg-answer-error').textContent = invalid;
      resumeClock();
      return;
    }
    if (!expired) dialog.querySelector('.dsg-battle').classList.add('dsg-attacking');
    const value = invalid || (expired && q.kind === 'choice') ? null : round.draft;
    send({ value, expired });
  }

  function reportButton(q) {
    const report = button('この問題おかしい', () => confirmation(report, 'この問題を「おかしい」と知らせます。今後は出なくなります。', () => {
      void mutate({ action: 'report', day: data.day, slot: q.slot });
    }));
    report.classList.add('dsg-report');
    return report;
  }

  function showSavedAnswer(updated, expired, oldFloor, owned, previousFever) {
    if (expired) timedOutSlots.add(updated.slot);
    const point = currentRefresh();
    keepJudgement = Boolean(point?.due && point.kind !== 'session');
    const rise = isHit(updated) && floor(data.badges).now > oldFloor ? 1 : 0;
    const fever = data.badges?.fever;
    const grew = isHit(updated) && previousFever?.state === 'active' && fever?.state === 'active'
      && previousFever.started_at === fever.started_at && fever.bonus > previousFever.bonus
      && [5, 10].some(step => previousFever.correct < step && fever.correct >= step);
    reward = { rise, badges: earnedToday().filter(b => !owned.has(b.id)), fever: grew ? data.badges.bonus : null };
    rounds.delete(updated.slot);
    judgement();
  }

  async function mutate(payload, expired = false) {
    if (busy || checkBeforePlay()) return;
    const current = generation, oldFloor = floor(data.badges).now, requestedAt = Date.now();
    const owned = new Set(badgeList().filter(b => b.day).map(b => b.id));
    const previousFever = data.badges?.fever;
    const before = currentScreen;
    pauseClock();
    setBusy(true);
    feedback.textContent = '保存中…';
    let changed = '', retryButton;
    try {
      const next = await root.PALURUDailyStudy.request(payload);
      if (current !== generation || !next) return;
      if (next.day !== data.day) {
        changed = 'STUDY_DAY_CHANGED';
      } else {
        const updated = next.questions.find(q => q.slot === payload.slot);
        if ((payload.action === 'answer' && !updated?.result) || (payload.action === 'report' && !updated?.reported)
          || (payload.action === 'redeem' && !next.badges?.requests.some(r => r.number === payload.number && r.count === payload.count))) {
          throw invalidResponse();
        }
        try {
          if (announcedQuestTime(next) || refreshWindow?.day.announced) refreshWindow = todayWindow(next, requestedAt);
          accept(next);
          reward = null;
          if (payload.action === 'answer') showSavedAnswer(updated, expired, oldFloor, owned, previousFever);
          else if (payload.slot !== undefined) {
            rounds.delete(payload.slot);
            judgement();
          } else badgesRoom();
        } catch (cause) {
          throw displayError(cause);
        }
      }
    } catch (error) {
      if (current !== generation) return;
      if (['STUDY_DAY_CHANGED', 'STUDY_BADGES_CHANGED'].includes(error?.code)) changed = error.code;
      else if (denied(error)) showDenied(error);
      else if (error?.code === 'DAILY_STUDY_DISPLAY' && dialog.open) showTodayError(error);
      else if (before === 'quest' && dialog.open) {
        const round = roundFor(questionAt());
        round.failed = true;
        if (payload.action === 'answer') {
          round.retry = /^STUDY_ANSWER_/.test(error?.code || '') ? null : { value: payload.value, expired };
        }
        round.error = retryMessage(error);
        quest();
        retryButton = dialog.querySelector('.dsg-form')?.querySelector('.dsg-primary');
      } else if (dialog.open) feedback.textContent = retryMessage(error);
    } finally {
      if (current === generation) {
        setBusy(false);
        retryButton?.focus({ preventScroll: true });
      }
    }
    if (current !== generation) return;
    if (changed === 'STUDY_DAY_CHANGED') {
      await refreshToday({ ...refreshWindow?.day, kind: 'day' }, messageFor({ code: changed }));
    } else if (changed) await refreshToday(null, messageFor({ code: changed }));
    else watchDay();
  }

  function answerCard(q, includeGiven) {
    const { result } = q;
    const facts = make('dl', 'dsg-facts');
    const unit = q.kind === 'number' && result.given && q.unit_label && !result.given.endsWith(q.unit_label) ? ` ${q.unit_label}` : '';
    if (includeGiven) facts.append(make('dt', '', 'あなたの答え'), make('dd', '', result.given ? result.given + unit : result.note || '―'));
    facts.append(make('dt', '', '正しい答え'), make('dd', '', result.answer), make('dt', '', '解説'), make('dd', '', result.explanation));
    return card(facts);
  }

  function judgement() {
    const q = questionAt(), result = q.result;
    const room = roomFor(q), multiple = room.length > 1;
    const reported = q.reported && subjectRooms();
    const hit = isHit(q);
    const timedOut = result && !hit && (timedOutSlots.has(q.slot) || result.note === '時間切れ');
    const title = reported || !result ? '指摘済み' : timedOut ? '時間切れ！'
      : multiple ? (hit ? 'ヒット！' : 'かわされた…') : hit ? '撃破！' : '逃げられた…';
    const next = multiple ? room.find(isOpen) : nextRoomQuestion(room);
    show('judgement', '対戦の結果', body => {
      const pose = multiple || reported || !result ? 'idle' : hit ? 'defeated' : 'escaping';
      body.append(battle(q, pose, title, multiple ? Boolean(reward && hit) : Boolean(reward)));
      const details = section('dsg-judgement-details');
      details.tabIndex = 0;
      details.setAttribute('role', 'region');
      details.setAttribute('aria-label', '対戦の詳細');
      if (result) {
        if (reward && reward.fever !== null) {
          const growth = section('dsg-palulu-guide dsg-fever-growth', palulu(),
            text(`ボーナスが +${reward.fever}円に育ったよ！`, 'dsg-palulu-balloon'));
          growth.setAttribute('role', 'status');
          details.append(growth);
        }
        if (reward?.rise) details.append(text(`+${reward.rise}階`, 'dsg-emphasis'));
        if (!result.correct) details.append(note('あとで再戦できるよ'));
        if (result.note && result.given && result.note !== '時間切れ') details.append(note(result.note));
        if (reward?.badges.length) {
          const medals = make('div', 'dsg-reveal');
          medals.append(text('紋章を手に入れた！', 'dsg-emphasis'), section('dsg-medal-grid', ...reward.badges.map(medal)));
          details.append(medals);
        }
        details.append(answerCard(q, true));
      }
      if (q.reported) details.append(note('問題がおかしいと受け付けました。この問題は、もう出ません。'));
      const advance = keepJudgement ? button('次のクエストへ', home, true) : multiple
        ? next ? button('次のラウンドへ', () => enter(next), true) : button('対戦の結果へ', () => roomVerdict(q.slot), true)
        : button(next ? '次の間へ' : '結果へ', next ? () => enter(next) : results, true);
      const dock = section('dsg-dock', details, advance);
      if (result && !q.reported && !keepJudgement) dock.append(reportButton(q));
      body.append(dock);
    }, home);
  }

  function roomVerdict(roomSlot) {
    if (busy || checkBeforePlay()) return;
    const room = roomFor(data.questions.find(q => q.slot === roomSlot));
    reward = null;
    const score = hits(room), won = score === room.length;
    const next = nextRoomQuestion(room);
    const title = won ? '撃破！' : score ? 'あと一歩！' : '逃げられた…';
    show('judgement', `${room[0].subject}の間`, body => {
      body.append(battle(room[0], won ? 'defeated' : 'escaping', title), section('dsg-dock dsg-message',
        text(`${score}/${room.length} ヒット`, 'dsg-emphasis'), button(next ? '次の間へ' : '結果へ', next ? () => enter(next) : results, true)));
    }, home);
  }

  function roomResults(rooms) {
    const stages = make('ul', 'dsg-results');
    for (const room of rooms) {
      const entry = make('li'), list = make('ul', 'dsg-result-rounds');
      for (const [index, q] of room.entries()) {
        const state = q.reported ? '指摘済み' : isOpen(q) ? '未回答' : isHit(q) ? '正解' : '不正解';
        list.append(make('li', '', `${room.length > 1 ? `${index + 1}. ` : ''}${q.unit}　${state}`));
      }
      entry.append(make('strong', '', room[0].subject), list);
      stages.append(entry);
    }
    return stages;
  }

  function results() {
    if (currentScreen === 'judgement' && checkBeforePlay()) return;
    const grouped = subjectRooms(), score = hits(data.questions);
    const total = data.questions.length, target = planned();
    const session = activeSession();
    const showDayTitle = !session || (!sessionPending(scheduleSession('pm')) && !data.questions.some(isOpen));
    show('result', session ? `${sessionNames[session]}の冒険の結果` : '冒険の結果', body => {
      const stars = make('div', 'dsg-stars');
      for (let i = 0; i < target && target <= 3; i++) {
        const star = icon(i < score ? 'star' : 'dim-star');
        star.style.setProperty('--dsg-star-delay', `${i * 130}ms`);
        stars.append(star);
      }
      body.append(section('dsg-result-scene', picture(...tower, 'dsg-scenery dsg-result-painting'), icon('trophy'),
        target <= 3 ? stars : bar('今日の正解', target, score),
        text(`${score}/${target} 正解`, 'dsg-result-score'),
        ...(showDayTitle ? [make('h2', 'dsg-emphasis', scoreTitle(score, total))] : [])));
      const summary = section('dsg-result-details', row(text(`今日 +${climbedToday}階`), text(`連続 ${streak()}日`)));
      const medals = earnedToday();
      if (medals.length) summary.append(card(make('h2', '', '今日の紋章'), section('dsg-medal-grid', ...medals.map(medal))));
      if (session) {
        if (sessionPending(scheduleSession('pm'))) summary.append(note(eveningPlan()));
        for (const [id, rooms] of roomsBySession) {
          const group = make('section');
          group.append(make('h2', 'dsg-result-session', sessionNames[id]), roomResults(rooms));
          summary.append(group);
        }
      } else if (grouped) {
        summary.append(roomResults(sessionRooms()));
      } else {
        const stages = make('ul', 'dsg-results');
        for (const q of data.questions) {
          const mark = q.result ? (q.result.correct ? '○' : '×') : '―';
          stages.append(make('li', '', `${mark} ${q.subject}　${stageState(q)}`));
        }
        summary.append(stages);
      }
      const actions = section('dsg-pair');
      if (missed().length) actions.append(button('復習の間', startReview, true));
      actions.append(button('塔にもどる', home, !missed().length));
      body.append(section('dsg-dock', summary, actions));
    }, home);
  }

  function startReview() {
    reviewIndex = 0;
    revealed = false;
    if (!missed().length) {
      show('review', '復習の間', body => towerScreen(body, text('今日の復習はありません。'), button('塔にもどる', home, true)), home);
      return;
    }
    reviewRoom();
  }

  function reviewRoom() {
    const questions = missed(), q = questions[reviewIndex];
    if (!q) return results();
    show('review', '復習の間', body => {
      const review = section('dsg-review-card', fighterSpace(sceneFor(q), 'idle'), note('練習だけ。記録には残りません。'),
        text(`${reviewIndex + 1}/${questions.length}　${q.subject}`), card(note(q.unit), text(q.prompt, 'dsg-prompt')));
      if (revealed) {
        review.append(answerCard(q, false), button('次へ', () => {
          reviewIndex++;
          revealed = false;
          reviewRoom();
        }, true));
      } else review.append(button('答えを見る', () => { revealed = true; reviewRoom(); }, true));
      body.append(review);
    }, results);
  }

  function medal(b) {
    const entry = section(`dsg-medal${b.day ? ' dsg-earned' : ''}`, icon(`medal-${b.kind}`), text(badgeTitle(b), 'dsg-medal-name'),
      note(`${Math.min(b.now, b.goal)}/${b.goal}`));
    if (b.day) entry.append(note(b.used ? '換金済み' : '獲得済み'));
    else entry.append(bar('紋章までの進み具合', b.goal, b.now));
    return entry;
  }

  const palulu = () => picture('palulu', 391, 560, 'dsg-palulu-figure');

  function paintCrest(crest) {
    if (!crest) return;
    const tag = crest.querySelector('.dsg-fever-tag');
    if (activeFever(data.badges?.fever, Date.now())) {
      if (!tag) crest.append(make('span', 'dsg-fever-tag', 'フィーバー'));
      crest.setAttribute('aria-label', '紋章・フィーバー');
    } else if (tag) {
      tag.remove();
      crest.setAttribute('aria-label', '紋章');
    }
  }

  function feverTime(ends, now) {
    const minutes = Math.ceil((ends - now) / minuteMs);
    const hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
    return days ? `あと${days}日${hours % 24}時間`
      : hours ? `あと${hours}時間${minutes % 60}分` : `あと${minutes}分`;
  }

  function updateFeverClock(fever, now) {
    if (fever?.state !== 'active') return Infinity;
    const remaining = Date.parse(fever.ends_at) - now;
    const timer = dialog.querySelector('.dsg-fever-time');
    if (remaining > 0) {
      if (!timer) return Date.parse(fever.ends_at);
      timer.textContent = feverTime(Date.parse(fever.ends_at), now);
      return now + (remaining % minuteMs || minuteMs);
    }
    if (timer && !pendingConfirmation) dialog.querySelector('.dsg-fever-copy').replaceChildren(...feverCopy(data.badges, now));
    if (currentScreen === 'home') paintCrest(dialog.querySelector('.dsg-fever-crest'));
    return Infinity;
  }

  function feverLine(...parts) {
    const line = text('');
    line.append(...parts.map(part => make('span', 'dsg-fever-phrase', part)));
    return line;
  }

  function feverCopy(badges, now) {
    const fever = badges.fever, active = activeFever(fever, now);
    const balloon = text(active ? 'いまフィーバー中やで！' : badgeGuide, 'dsg-palulu-balloon');
    const lines = section('dsg-fever-lines');
    if (active) {
      const time = make('time', 'dsg-fever-time dsg-fever-nowrap', feverTime(Date.parse(fever.ends_at), now));
      time.dateTime = fever.ends_at;
      lines.append(section('dsg-fever-fact', make('span', '', '残り時間'), time));
      if (badges.bonus === 0) lines.append(text('ここまでの分は渡したよ'));
      else lines.append(section('dsg-fever-fact', make('span', '', '次の交換に'), make('strong', 'dsg-fever-nowrap', `+${badges.bonus}円`)));
      if (fever.next) {
        const left = `あと${fever.next.correct - fever.correct}問`;
        const nextEarned = fever.next.bonus + (fever.good ? goodFeverBonus : 0);
        const nextExchangeBonus = badges.bonus + (nextEarned - fever.bonus);
        const step = text('');
        step.append(make('span', 'dsg-fever-nowrap', left), make('span', 'dsg-fever-nowrap', '正解で'),
          make('strong', 'dsg-fever-nowrap', `+${nextExchangeBonus}円`));
        lines.append(step, bar(`次のボーナスまで：${left}`, fever.next.correct, fever.correct));
      } else lines.append(text('ボーナスは最高まで育ったよ'));
      if (fever.good) lines.append(text(`いい点のごほうび +${goodFeverBonus}円も入ってるよ`));
      if (fever.queued) lines.append(text('次のフィーバーも1回とってあるよ'));
    } else {
      lines.append(fever.week_left === 0 ? feverLine('今週のフィーバーはおしまい。', 'また来週な')
        : feverLine('小テストの写真を出すと', 'フィーバーになるよ'));
      if (badges.bonus > 0) {
        const pending = text('');
        const amount = make('span', 'dsg-fever-phrase', '前のフィーバーの ');
        amount.append(make('strong', 'dsg-fever-nowrap', `+${badges.bonus}円`), make('span', '', '、'));
        pending.append(amount, make('span', 'dsg-fever-phrase', '次の交換で渡すね'));
        lines.append(pending);
      }
    }
    if (badges.bonus > 0 && !badges.ready && active) lines.append(text('紋章が集まったら、いっしょに渡すね'));
    if (!fever.checked) lines.append(feverLine('写真の確認がうまくいかんかった。', 'あとでもう一回見てみるね'));
    else if (awaitingFeverConfirmation && fever.week_left > 0) {
      const wait = feverLine('ありがとう。', active ? '確認できたら順番に入れるね' : '確認できたら始まるよ');
      wait.classList.add('dsg-fever-confirmation-wait');
      lines.append(wait);
    }
    return [balloon, lines];
  }

  function feverGuide(badges, pending) {
    const fever = badges.fever;
    const main = !(badges.ready && !pending);
    const upload = photoFolderLink('小テストを出す', main ? 'dsg-button dsg-primary' : 'dsg-button', fever.upload_url);
    upload.addEventListener('click', () => { uploadOpened = true; });
    const check = button('出したよ', () => {
      uploadOpened = false;
      feverRecheck = true;
      watchDay();
    });
    const rules = make('details', 'dsg-fever-rules');
    rules.append(make('summary', '', 'フィーバーのきまり'),
      feverLine('確認は朝と夕方の1日2回。', '出した時からの正解も数えるよ。'),
      feverLine('写真を出すと +10円。', '5問正解で +20円、', '10問で +40円。'),
      feverLine(`いい点ならさらに +${goodFeverBonus}円で、`, '最高 +50円やで。'),
      feverLine('出した次の日の終わり（朝7時）まで。', '週に2回までで、', '重なった分は順番に始まるよ。'));
    return section('dsg-palulu-guide dsg-fever-guide', palulu(),
      section('dsg-fever-copy', ...feverCopy(badges, Date.now())), section('dsg-fever-actions', upload, check), rules);
  }

  function badgesRoom() {
    show('badges', '紋章の間', body => {
      const badges = data.badges, next = nextBadge(badges);
      const balloon = text(badgeGuide, 'dsg-palulu-balloon');
      const pending = openRequest(badges);
      body.append(badges?.fever ? feverGuide(badges, pending) : section('dsg-palulu-guide', palulu(), balloon));
      if (!badges) body.append(note('紋章の記録はまだありません。'));
      if (badges && !data.trial) {
        const chest = section('dsg-treasure', icon(badges.ready && !pending ? 'chest-open' : 'chest'));
        if (pending) chest.append(text(`申請中 ${money(pending)}`, 'dsg-emphasis'));
        else if (badges.ready) {
          const base = badges.ready * badges.yen, bonus = badges.bonus ?? 0;
          const redeem = button('換金する', () => {
            confirmation(redeem, `${badges.ready}枚を${base + bonus}円に換金します。Kazに知らせます。`, () => {
              void mutate({ action: 'redeem', day: data.day, count: badges.ready, number: badges.requests.length + 1 });
            }, badges.fever ? null : open => { balloon.textContent = open ? redeemGuide : badgeGuide; });
          }, true);
          chest.append(bonus ? text(`${badges.ready}枚 ${yenWithBonus(base, bonus)}`, 'dsg-fever-exchange')
            : text(`${badges.ready}枚 = ${base}円`, 'dsg-emphasis'), redeem);
        } else chest.append(text('紋章を集めると、ここに宝がたまるよ'));
        body.append(chest);
        const past = badges.requests.filter(r => r.state !== 'open').slice(0, 5);
        if (past.length) {
          const list = make('ul', 'dsg-history');
          for (const r of past) list.append(make('li', 'dsg-note', `${clock(r.at)}　${money(r)}　${r.state === 'paid' ? '受け渡しずみ' : '取り消し'}`));
          body.append(list);
        }
      }
      if (next) body.append(card(note(badgeDistance(next)), bar('次の紋章まで', next.goal, next.now)));
      for (const [kind, title] of Object.entries(groups)) {
        const entries = badgeList().filter(b => b.kind === kind);
        if (entries.length) body.append(section('dsg-medal-group', make('h2', '', title), section('dsg-medal-grid', ...entries.map(medal))));
      }
    }, home);
    if (data.badges?.fever) watchDay();
  }

  const SVG = 'http://www.w3.org/2000/svg';
  function shape(parent, tag, attributes) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    parent.append(node);
    return node;
  }
  const path = (parent, d, fill, stroke, width = 1) => shape(parent, 'path', {
    d, fill, ...(stroke ? { stroke, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } : {}),
  });
  const circle = (parent, cx, cy, r, fill) => shape(parent, 'circle', { cx, cy, r, fill });
  function svg(viewBox, className) {
    const el = document.createElementNS(SVG, 'svg');
    el.setAttribute('viewBox', viewBox);
    el.setAttribute('class', className);
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('focusable', 'false');
    return el;
  }
  function spark(parent, x, y, size, fill) {
    return path(parent, `M${x} ${y-size}l${size/4} ${size*3/4} ${size*3/4} ${size/4} ${-size*3/4} ${size/4} ${-size/4} ${size*3/4} ${-size/4} ${-size*3/4} ${-size*3/4} ${-size/4} ${size*3/4} ${-size/4}Z`, fill);
  }

  function picture(name, width, height, className = '', loaded = null) {
    const image = make('img', `dsg-art ${className}`.trim());
    image.alt = '';
    image.width = width;
    image.height = height;
    image.decoding = 'async';
    image.setAttribute('aria-hidden', 'true');
    image.addEventListener('load', () => {
      image.classList.add('dsg-art-loaded');
      loaded?.(image);
    });
    image.src = `./features/daily-study/art/${name}.webp?v=${encodeURIComponent(root.BUILD_ID)}`;
    return image;
  }

  function preloadScene(q) {
    // Keep the actual image nodes so battle transitions can paint already loaded art immediately.
    if (q && !battleArt.has(q.subject)) battleArt.set(q.subject, fighterSpace(sceneFor(q), 'idle'));
  }

  function towerArt(places, first) {
    const painting = picture(...tower, 'dsg-tower-painting', image => {
      if (image.isConnected && currentScreen === 'home') preloadScene(first);
    });
    const sides = picture('tower-sides', 1306, 1045, 'dsg-tower-sides');
    const climber = section('dsg-climber', picture('climber', 178, 240, 'dsg-climber-figure'));
    const { x, y } = climberPosition(places);
    climber.style.setProperty('--dsg-climber-x', `${x * 100}%`);
    climber.style.setProperty('--dsg-climber-y', `${y * 100}%`);
    return section('dsg-tower', section('dsg-tower-frame', sides, painting, climber));
  }

  function rune(className) {
    const circle = make('span', `dsg-rune ${className}`);
    circle.setAttribute('aria-hidden', 'true');
    return circle;
  }

  function fighterSpace(scene, pose) {
    const room = picture(scene.room || tower[0], ...roomSize, `dsg-room${scene.room ? '' : ' dsg-neutral-room'}`);
    const character = scene.figure ? picture(scene.figure, ...scene.figureSize, 'dsg-character') : rune('dsg-character');
    const guardian = section(`dsg-guardian dsg-pose-${pose}`, character);
    const field = section('dsg-fighter-space', room, guardian);
    field.style.setProperty('--dsg-floor-y', scene.floorY);
    field.style.setProperty('--dsg-element', scene.accent);
    if (scene.figureSize) guardian.style.setProperty('--dsg-figure-ratio', scene.figureSize[0] / scene.figureSize[1]);
    return field;
  }

  function burstArt() {
    const art = svg('0 0 420 380', 'dsg-burst');
    art.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    const rays = shape(art, 'g', { class: 'dsg-rays' });
    for (let i = 0; i < 12; i++) {
      path(rays, 'M210 190 190 -150h60Z', '#ffd183').setAttribute('transform', `rotate(${30*i} 210 190)`);
    }
    const particles = shape(art, 'g', { class: 'dsg-particles' });
    [[49, 125, 9], [87, 260, 14], [138, 69, 11], [310, 83, 13], [362, 142, 8], [306, 256, 15], [230, 306, 9]]
      .forEach(([x, y, r]) => spark(particles, x, y, r, '#ffe1a1'));
    return art;
  }

  function battle(q, pose, title = '', animate = false) {
    const scene = sceneFor(q), won = pose === 'defeated';
    const room = roomFor(q), multiple = room.length > 1;
    const hp = section('dsg-hp', make('span'));
    hp.setAttribute('role', 'progressbar');
    hp.setAttribute('aria-label', '守護者のHP');
    hp.setAttribute('aria-valuemin', '0');
    hp.setAttribute('aria-valuemax', '100');
    const remaining = (room.length - hits(room)) / room.length;
    hp.setAttribute('aria-valuenow', String(Math.round(remaining * 100)));
    if (multiple) {
      hp.classList.add('dsg-hp-rounds');
      hp.style.setProperty('--dsg-hp-after', remaining);
      hp.style.setProperty('--dsg-hp-before', Math.min(1, remaining + 1 / room.length));
    }
    const status = section('dsg-battle-status', text(scene.name, 'dsg-nameplate'), hp);
    const field = section(`dsg-battle dsg-battle-${pose}${title ? ' dsg-battle-verdict' : ''}${animate ? ' dsg-impact' : ''}`);
    field.style.setProperty('--dsg-element', scene.accent);
    if (won && animate) field.append(burstArt());
    preloadScene(q);
    const space = battleArt.get(q.subject);
    space.querySelector('.dsg-guardian').className = `dsg-guardian dsg-pose-${pose}`;
    field.append(space, status);
    if (title) {
      const banner = make('h2', 'dsg-verdict-banner', title);
      banner.tabIndex = -1;
      field.append(banner);
    }
    return field;
  }

  function icon(kind) {
    const art = svg('0 0 40 40', 'dsg-icon');
    const gold = '#ffd286', shade = '#a77040';
    switch (kind) {
      case 'flame':
        path(art, 'M22 3q2 9 9 16 9 12-2 18H11q-11-10 0-22 0 7 4 7 7-8 7-19Z', '#e88350');
        path(art, 'M22 17q0 6 5 9 5 6-2 10H15q-6-5 1-12l1 5Z', gold);
        break;
      case 'medal-streak':
        path(art, 'M9 3h8l4 16-9 3Zm14 0h8l-3 19-9-3Z', 'currentColor');
        circle(art, 20, 25, 12, 'currentColor');
        circle(art, 20, 25, 8.5, '#202031');
        spark(art, 20, 25, 6, 'currentColor');
        break;
      case 'medal-solved':
        path(art, 'M20 2l17 10-3 18-14 8L6 30 3 12Z', 'currentColor');
        path(art, 'M20 7l12 7-2 13-10 6-10-6-2-13Z', '#202031');
        path(art, 'M14 20l4 4 8-9', 'none', 'currentColor', 3);
        break;
      case 'medal-cured':
        path(art, 'M20 2 38 20 20 38 2 20Z', 'currentColor');
        path(art, 'M20 8l12 12-12 12L8 20Z', '#202031');
        path(art, 'M24 16a6 6 0 1 0 1 7m-1-11 1 5-6 1', 'none', 'currentColor', 2);
        break;
      case 'medal-unit':
        path(art, 'M4 8l8 5 8-10 8 10 8-5-3 19-13 10L7 27Z', 'currentColor');
        path(art, 'M10 17l5 3 5-8 5 8 5-3-2 8-8 6-8-6Z', '#202031');
        spark(art, 20, 23, 5, 'currentColor');
        break;
      case 'trophy':
        path(art, 'M11 8H3v5q0 10 12 10M29 8h8v5q0 10-12 10', 'none', gold, 2.5);
        path(art, 'M10 5h20v10q0 10-8 12v5h6v5H12v-5h6v-5q-8-2-8-12Z', '#eab56d', gold, 1.5);
        path(art, 'M27 7v8q0 9-6 10v9h6v2H16v-3h3v-9q5-4 5-17Z', shade);
        spark(art, 19, 14, 6, '#fff1b7');
        break;
      case 'chest-open':
      case 'chest':
        if (kind === 'chest-open') {
          path(art, 'M4 21 7 10l5-4h18l6 4-2 11Z', '#694334', gold, 1.5);
          path(art, 'M4 21h32l1 6H3Z', '#f8c37b');
          [[11, 17, 2.5], [20, 11, 5], [28, 17, 3]].forEach(([x,y,r]) => spark(art, x, y, r, '#fff2b2'));
        } else path(art, 'M4 22v-4l4-8h24l4 8v4Z', '#966044', gold, 1.5);
        path(art, 'M4 22h32v13H4Z', '#684638', gold, 1.5);
        path(art, 'M8 22v12m24-12v12m-15-12h6v7h-6Z', '#db9d5f', gold);
        break;
      default:
        path(art, 'M20 3l5 11 12 2-9 8 2 12-10-6-10 6 2-12-9-8 12-2Z', kind === 'star' ? gold : '#373648', kind === 'star' ? shade : '#877a9b', 2);
    }
    return art;
  }

  const photo = root.PALURUStudyPhoto?.create({
    show, home, button, text, note, section, svg, path, circle, setBusy, trial: () => data?.trial === true,
    status(value) { feedback.className = 'dsg-photo-progress'; feedback.textContent = value; },
    error(value) { feedback.className = 'dsg-error'; feedback.textContent = value; },
  });

  root.PALURUStudyGame = Object.freeze(Object.assign(api, { open, hide, reset, resize, visibility }));
})(globalThis);

(function (root) {
  'use strict';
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
    make, action, counts, messageFor, denied, invalidResponse, retryMessage, answerError, hints, clock, money, goHome,
  } = root.PALURUDailyStudy;
  const roomSize = [941, 1672];
  const tower = ['tower-night', ...roomSize];
  const scenes = root.PALURUStudyGuardians;
  const sceneFor = q => Object.hasOwn(scenes, q.subject) ? scenes[q.subject]
    : { name: `${q.subject}の守護者`, floorY: .76, accent: '#d9d9ed' };
  const groups = { streak: '連続', solved: '正解', cured: 'リベンジ', unit: '単元制覇' };
  const kinds = { term: '用語', formula: '化学式', order: '並べ替え', choice: '4択' };
  const kindTime = q => `${kinds[q.kind]}は${limits[q.kind]}秒。`;
  const timeRule = q => `${limits[q.kind]}秒をすぎると、逃げられるよ`;
  const scoreTitle = (score, total) => !score ? '作戦を立て直そう' : score === total ? '完全制覇！'
    : score === total - 1 ? 'あと一歩！' : '突破口をひらいた';
  const isOpen = q => !q.result && !q.reported;
  const isHit = q => q.result?.correct && !q.reported && q.result.note !== '時間切れ' && !timedOutSlots.has(q.slot);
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
  const planned = () => data.questions.length + (data.schedule?.sessions.find(session => !session.released)?.count ?? 0);
  const scheduleSession = id => data.schedule.sessions.find(session => session.id === id);
  const dayProgress = () => `今日 ${closed(data.questions)}/${planned()}`;
  const jstTime = at => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
  const jstDay = at => new Date(at + 9 * 3600000).toISOString().slice(0, 10);
  function nextQuestTime() {
    if (!data.schedule) return '20:00';
    const { next_at: at, next } = data.schedule;
    return `${next === 'day' && jstDay(Date.parse(at)) > jstDay(Date.now()) ? '明日 ' : ''}${jstTime(at)}`;
  }
  const eveningPlan = () => `夜は ${jstTime(scheduleSession('pm').at)} に${scheduleSession('pm').count}問`;
  const remainingLabel = (id, count) => `${sessionNames[id]}の残り ${count}問`;
  const missed = () => data.questions.filter(q => q.result && !q.result.correct);
  const badgeList = () => data.badges?.badges || [];
  const earnedToday = () => badgeList().filter(b => b.day === data.day);
  const streakBadges = () => badgeList().filter(b => b.kind === 'streak');
  const streak = () => Math.max(0, ...streakBadges().map(b => b.now));
  const badgeTitle = b => b.kind === 'unit' ? b.label : `${groups[b.kind]}${b.goal}${b.kind === 'streak' ? '日' : '問'}`;
  const badgeDistance = b => `あと${b.goal - b.now}${b.kind === 'streak' ? '日' : '問'}で『${badgeTitle(b)}』の紋章`;
  const stageState = q => q.result ? (q.result.correct ? '撃破' : '逃げられた') : q.reported ? '指摘済み' : '挑戦できる';
  function roomState(room, answered) {
    if (!answered) return '挑戦できる';
    if (answered < room.length) return '途中';
    return hits(room) === room.length ? '撃破' : '逃げられた';
  }
  const shortState = { 挑戦できる: '挑戦', 撃破: '撃破', 逃げられた: '逃亡', 指摘済み: '確認中' };
  const openRequest = badges => badges?.requests.find(r => r.state === 'open');
  const redeemGuide = '集めた紋章、交換する？';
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
  let busy = false, generation = 0, dayDeadline = 0, refreshNext = null, dayAlarm = null;
  let scheduleRetry = null;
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
      rounds.set(q.slot, { left: limits[q.kind] * 1000, draft, failed: false, error: '' });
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
    currentScreen = '';
  }

  function close() {
    if (busy && currentScreen !== 'loading') return;
    hide();
    goHome();
  }

  function clearDay() {
    roomsBySession.clear();
    selectedSession = refreshNext = null;
    scheduleRetry = null;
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
    dayDeadline = 0;
    busy = false;
    clearDay();
  }

  function show(screen, title, build, back = null) {
    pauseClock();
    if (!dialog.open) return;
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
    if (data?.trial) body.append(note('管理者の試し解きです。本人の記録には入りません。'));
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
    body.append(feedback);
    dialog.replaceChildren(shell);
    (body.querySelector('.dsg-verdict-banner') || heading).focus({ preventScroll: true });
    resumeClock();
  }

  function setBusy(value) {
    busy = value;
    dialog.setAttribute('aria-busy', String(value));
    for (const control of dialog.querySelectorAll('button, input')) control.disabled = value;
  }

  // Study days turn over at 20:00 JST. Translate the local cutoff to UTC for scheduling.
  const studyDay = now => new Date(now - 11 * 3600000).toISOString().slice(0, 10);
  function watchDay() {
    clearTimeout(dayAlarm);
    if (!dialog.open || document.hidden || !dayDeadline || busy) return;
    const now = Date.now();
    if (scheduleRetry) {
      if (currentScreen !== 'home' || pendingConfirmation) return;
      if (now >= scheduleRetry.at) return refreshSchedule(scheduleRetry.newDay);
      dayAlarm = setTimeout(watchDay, scheduleRetry.at - now);
    } else if (now >= dayDeadline) {
      if (data?.schedule) {
        if (pendingConfirmation || (refreshNext === 'session' && currentScreen !== 'home')) return;
        return refreshSchedule();
      }
      return load(messageFor({ code: 'STUDY_DAY_CHANGED' }), true);
    } else {
      const nextQuest = dialog.querySelector('.dsg-next-quest');
      let alarmAt = dayDeadline;
      if (nextQuest && data?.schedule?.next === 'day') {
        nextQuest.textContent = `次のクエストは ${nextQuestTime()}`;
        const midnight = Date.parse(`${jstDay(now)}T00:00:00+09:00`) + 86400000;
        alarmAt = Math.min(alarmAt, midnight);
      }
      dayAlarm = setTimeout(watchDay, alarmAt - now);
    }
  }

  function accept(response, keepSessionRefresh = false) {
    const next = response.trial ? { ...response, badges: null } : response;
    const changedDay = data?.day !== next.day;
    if (changedDay) clearDay();
    const correct = next.schedule ? hits(next.questions) : counts(next.questions).correct;
    const places = floor(next.badges);
    if (changedDay) {
      // On a cold open, today's stored correct answers are the available daily baseline.
      climbedToday = Math.min(places.now, correct);
    } else {
      const newCorrect = Math.max(0, correct - (data.schedule ? hits(data.questions) : counts(data.questions).correct));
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
        if (session.released) roomsBySession.set(id, groupRooms(next.questions.filter(q => session.slots.includes(q.slot))));
      }
    } else roomsBySession = new Map([[null, groupRooms(next.questions)]]);
    if (!keepSessionRefresh) {
      if (!roomsBySession.has(selectedSession) || (refreshNext === 'session' && next.schedule?.next === 'day')) selectedSession = null;
      const transition = next.schedule?.next ?? null;
      const deadline = next.schedule ? Date.parse(next.schedule.next_at) : Date.parse(studyDay(Date.now()) + 'T11:00:00Z') + 86400000;
      if (transition !== refreshNext || deadline !== dayDeadline) scheduleRetry = null;
      refreshNext = transition;
      dayDeadline = deadline;
    }
  }

  async function open() {
    if (dialog.open) return;
    selectedSession = null;
    dialog.showModal();
    resize();
    if (busy) loading();
    else if (data?.schedule && Date.now() >= dayDeadline && data.status === 'ready') await home();
    else await load();
  }

  function showDenied(error) {
    clearDay();
    data = null;
    dayDeadline = 0;
    show('denied', '塔に入れません', body => towerScreen(body, text(messageFor(error)), button('ホームへ', close, true)));
  }

  function loading() {
    show('loading', '塔へ移動中…', body => towerScreen(body, text('クエストを読み込み中…'), button('ホームへ', close)));
  }

  function showPlan() {
    if (data.status === 'preparing') {
      show('preparing', '塔の準備中', body => towerScreen(body, text('クエストを準備しているよ。'),
        ...(data.schedule ? [] : [note('英検はいつもの学習チャットへ。')]), button('もう一度', () => void load(), true),
        ...(data.schedule ? [] : [chatLink()])));
    } else if (dialog.open) {
      if (Number.isInteger(data.nudge) && data.nudge > 0 && !data.trial && !nudgedDays.has(data.day)) nudge();
      else home();
    }
  }

  async function refreshSchedule(newDay = refreshNext === 'day') {
    if (busy || !dialog.open) return;
    const current = generation, previous = data;
    pauseClock();
    setBusy(true);
    let recheck = false;
    try {
      const next = await root.PALURUDailyStudy.request({ action: 'today' });
      if (current !== generation || !next || !dialog.open) return;
      const changedDay = next.day !== previous.day;
      if (!changedDay && (newDay || next.schedule?.next !== 'day')) {
        const now = Date.now();
        if (next.schedule?.next !== (newDay ? 'day' : 'session') || Date.parse(next.schedule.next_at) > now) throw invalidResponse();
        // The server still owns the release decision even after the phone reaches next_at.
        const step = scheduleRetry?.newDay === newDay ? Math.min(scheduleRetry.step + 1, scheduleRetryDelays.length - 1) : 0;
        scheduleRetry = { newDay, step, at: now + scheduleRetryDelays[step] };
        feedback.textContent = '';
        recheck = true;
        return;
      }
      accept(next);
      recheck = true;
      if (changedDay) {
        notice = `新しい日のクエストに変わりました。${jstTime(previous.schedule.closes_at)}に前の日は終了しました。`;
        showPlan();
      } else home();
    } catch (error) {
      if (current !== generation || !dialog.open) return;
      scheduleRetry = null;
      if (denied(error)) showDenied(error);
      else {
        feedback.textContent = messageFor(error);
        feedback.append(button('再読み込み', () => void refreshSchedule(newDay)));
      }
    } finally {
      if (current === generation) {
        setBusy(false);
        if (recheck) watchDay();
        resumeClock();
      }
    }
  }

  async function load(banner = '', newDay = false) {
    if (!dialog.open || busy) return;
    const current = generation;
    if (newDay) { clearDay(); data = null; dayDeadline = 0; }
    setBusy(true);
    loading();
    try {
      const next = await root.PALURUDailyStudy.request({ action: 'today' });
      if (current !== generation || !next) return;
      accept(next);
      notice = newDay && next.schedule
        ? `新しい日のクエストに変わりました。${jstTime(scheduleSession('am').at)}から始まりました。` : banner;
      showPlan();
    } catch (error) {
      if (current !== generation) return;
      if (denied(error)) showDenied(error);
      else show('error', '塔につながりません', body => towerScreen(body,
        text(messageFor(error)), button('もう一度', () => void load(banner), true)));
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
    if (currentScreen !== 'quest' || !dialog.open || document.hidden || busy || running || pendingConfirmation) return;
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
      if (!data.schedule && Date.now() >= dayDeadline) watchDay();
      else submit(questionAt(), true);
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
      watchDay();
      resumeClock();
    }
  }

  function confirmation(trigger, message, yes, onToggle) {
    if (busy || pendingConfirmation) return;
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
      if (data?.schedule) watchDay();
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
    show('home', '知恵の塔', body => {
      const places = floor(data.badges), total = planned(), next = nextBadge(data.badges);
      const rooms = sessionRooms(), session = activeSession();
      const grouped = subjectRooms(), score = grouped ? hits(data.questions) : counts(data.questions).correct;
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
        const state = grouped ? roomState(room, answered)
          : compact && q.reported ? '指摘済み' : stageState(q);
        const node = button('', () => {
          if (room.length > 1 && answered === room.length) roomVerdict(room);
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
        const allClear = !otherOpen && data.schedule?.next !== 'session';
        const message = section('dsg-message', text(`${allClear ? '今日' : sessionNames[session]}の冒険はクリア！`, 'dsg-emphasis'));
        if (!otherOpen) message.append(text(`次のクエストは ${nextQuestTime()}`, 'dsg-note dsg-next-quest'));
        dock.append(message);
        if (otherOpen) dock.append(button(`${remainingLabel(other, otherOpen)}へ`, switchSession, true));
        actions.append(button('結果を見る', results, !otherOpen), button('復習の間', startReview));
      }
      const crest = button('紋章', badgesRoom);
      if (data.schedule) crest.classList.add('dsg-full-row');
      actions.append(crest, ...(data.schedule ? [] : [chatLink()]));
      dock.append(actions);
      body.append(dock);
    });
    if (data.schedule) return watchDay();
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
    if (busy) return;
    selectedSession = activeSession();
    slot = q.slot;
    reward = null;
    if (!isOpen(q)) return judgement();
    if (forceReady || (limits[q.kind] && !readySeen.has(q.kind))) {
      const timed = limits[q.kind] !== null;
      show('ready', '冒険の準備', body => body.append(battle(q, 'idle'),
        section('dsg-dock dsg-message', text(`${timed ? kindTime(q) : ''}準備はいい？`, 'dsg-emphasis'),
          text(timed ? timeRule(q) : '時間制限なし・じっくりでOK'),
          button('スタート', () => { readySeen.add(q.kind); quest(); }, true))), home);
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
      input.addEventListener('input', () => { round.draft = input.value; });
      form.append(label, row(input, ...(q.unit_label ? [make('span', '', q.unit_label)] : [])), hint);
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
        round.draft = index;
        update();
        dialog.querySelector('#dsg-answer-error').textContent = '';
      });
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
          round.draft = position < 0 ? [...round.draft, index] : round.draft.filter(i => i !== index);
          update();
          order.children[index].focus({ preventScroll: true });
        });
        pick.append(make('b', '', position < 0 ? '―' : position + 1), make('span', '', item));
        pick.setAttribute('aria-pressed', String(position >= 0));
        return pick;
      }));
    }
    update();
    return order;
  }

  function submit(q, timedOut = false) {
    if (busy || currentScreen !== 'quest') return;
    const round = roundFor(q);
    pauseClock();
    const expired = timedOut || (limits[q.kind] !== null && round.left <= 0);
    const invalid = answerError(q, round.draft);
    if (invalid && !expired) {
      dialog.querySelector('#dsg-answer-error').textContent = invalid;
      resumeClock();
      return;
    }
    if (!expired) dialog.querySelector('.dsg-battle').classList.add('dsg-attacking');
    const value = invalid || (expired && q.kind === 'choice') ? null : round.draft;
    void mutate({ action: 'answer', day: data.day, slot: q.slot, value }, expired);
  }

  function reportButton(q) {
    const report = button('この問題おかしい', () => confirmation(report, 'この問題を「おかしい」と知らせます。今後は出なくなります。', () => {
      void mutate({ action: 'report', day: data.day, slot: q.slot });
    }));
    report.classList.add('dsg-report');
    return report;
  }

  async function mutate(payload, expired = false) {
    if (busy) return;
    const current = generation, oldFloor = floor(data.badges).now;
    const owned = new Set(badgeList().filter(b => b.day).map(b => b.id));
    const before = currentScreen;
    pauseClock();
    setBusy(true);
    feedback.textContent = '保存中…';
    let changed = '';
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
        if (payload.action === 'answer' && expired) timedOutSlots.add(payload.slot);
        // Use the save response's totals immediately. The scheduled Today request still waits for Home.
        accept(next, refreshNext === 'session' && next.schedule?.next === 'day');
        reward = null;
        if (payload.action === 'answer') {
          const rise = updated.result.correct && floor(data.badges).now > oldFloor ? 1 : 0;
          reward = { rise, badges: earnedToday().filter(b => !owned.has(b.id)) };
        }
        if (payload.slot !== undefined) {
          rounds.delete(payload.slot);
          judgement();
        } else badgesRoom();
      }
    } catch (error) {
      if (current !== generation) return;
      if (['STUDY_DAY_CHANGED', 'STUDY_BADGES_CHANGED'].includes(error?.code)) changed = error.code;
      else if (denied(error)) showDenied(error);
      else if (before === 'quest' && dialog.open) {
        const round = roundFor(questionAt());
        round.failed = true;
        round.error = retryMessage(error);
        quest();
      } else if (dialog.open) feedback.textContent = retryMessage(error);
    } finally {
      if (current === generation) setBusy(false);
    }
    if (changed === 'STUDY_DAY_CHANGED' && data.schedule) await refreshSchedule(true);
    else if (changed) await load(messageFor({ code: changed }), changed === 'STUDY_DAY_CHANGED');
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
    const timedOut = result && (multiple || data.schedule || !result.correct) && (timedOutSlots.has(q.slot) || result.note === '時間切れ');
    const won = data.schedule ? hit : result?.correct;
    const title = reported || !result ? '指摘済み' : multiple ? (hit ? 'ヒット！' : 'かわされた…')
      : won ? '撃破！' : timedOut ? '時間切れ！' : '逃げられた…';
    const next = multiple ? room.find(isOpen) : nextRoomQuestion(room);
    show('judgement', '対戦の結果', body => {
      const pose = multiple || reported || !result ? 'idle' : won ? 'defeated' : 'escaping';
      body.append(battle(q, pose, title, multiple ? Boolean(reward && hit) : Boolean(reward)));
      const details = section('dsg-judgement-details');
      details.tabIndex = 0;
      details.setAttribute('role', 'region');
      details.setAttribute('aria-label', '対戦の詳細');
      if (result) {
        if (reward?.rise) details.append(text(`+${reward.rise}階`, 'dsg-emphasis'));
        if (multiple && timedOut) details.append(note('時間切れ'));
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
      const advance = multiple
        ? next ? button('次のラウンドへ', () => enter(next), true) : button('対戦の結果へ', () => roomVerdict(room), true)
        : button(next ? '次の間へ' : '結果へ', next ? () => enter(next) : results, true);
      const dock = section('dsg-dock', details, advance);
      if (result && !q.reported) dock.append(reportButton(q));
      body.append(dock);
    }, home);
  }

  function roomVerdict(room) {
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
    const grouped = subjectRooms(), score = grouped ? hits(data.questions) : counts(data.questions).correct;
    const total = data.questions.length, target = planned();
    const session = activeSession();
    const showDayTitle = !session || (data.schedule.next === 'day' && !data.questions.some(isOpen));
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
        if (data.schedule.next === 'session') summary.append(note(eveningPlan()));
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

  function badgesRoom() {
    show('badges', '紋章の間', body => {
      const badges = data.badges, next = nextBadge(badges);
      const balloon = text(badgeGuide, 'dsg-palulu-balloon');
      body.append(section('dsg-palulu-guide', picture('palulu', 391, 560, 'dsg-palulu-figure'), balloon));
      if (!badges) body.append(note('紋章の記録はまだありません。'));
      if (badges && !data.trial) {
        const pending = openRequest(badges);
        const chest = section('dsg-treasure', icon(badges.ready && !pending ? 'chest-open' : 'chest'));
        if (pending) chest.append(text(`申請中 ${money(pending)}`, 'dsg-emphasis'));
        else if (badges.ready) {
          const redeem = button('換金する', () => {
            confirmation(redeem, `${badges.ready}枚を${badges.ready * badges.yen}円に換金します。Kazに知らせます。`, () => {
              void mutate({ action: 'redeem', day: data.day, count: badges.ready, number: badges.requests.length + 1 });
            }, open => { balloon.textContent = open ? redeemGuide : badgeGuide; });
          }, true);
          chest.append(text(`${badges.ready}枚 = ${badges.ready * badges.yen}円`, 'dsg-emphasis'), redeem);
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
    const remaining = multiple ? (room.length - hits(room)) / room.length : won ? 0 : 1;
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

  root.PALURUStudyGame = Object.freeze(Object.assign(api, { open, hide, reset, resize, visibility }));
})(globalThis);

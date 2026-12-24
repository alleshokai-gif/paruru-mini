(function (root) {
  'use strict';
  const limits = Object.freeze({ term: 30, formula: 60, order: 60, number: null });
  const floor = badges => (badges?.badges || []).reduce((sum, badge) => {
    if (badge.kind === 'unit') {
      sum.now += Math.min(badge.now, badge.goal);
      sum.total += badge.goal;
    }
    return sum;
  }, { now: 0, total: 0 });
  const nextBadge = badges => (badges?.badges || []).filter(b => !b.day && b.now < b.goal)
    .reduce((next, b) => !next || b.goal - b.now < next.goal - next.now ? b : next, null);
  const api = { limits, floor, nextBadge };
  if (typeof document === 'undefined') {
    root.PALURUStudyGame = Object.freeze(api);
    return;
  }

  const {
    make, action, counts, messageFor, denied, invalidResponse, retryMessage, answerError, hints, clock, money, goHome,
  } = root.PALURUDailyStudy;
  const guardians = {
    化学: { name: 'フラスコスライム', art: 'slime' },
    科学: { name: 'ギアゴーレム', art: 'golem' },
    公共: { name: '天秤のグリフォン', art: 'griffin' },
  };
  const groups = { streak: '連続', solved: '正解', cured: 'リベンジ', unit: '単元制覇' };
  const kinds = { term: '用語', formula: '化学式', order: '並べ替え' };
  const kindTime = q => `${kinds[q.kind]}は${limits[q.kind]}秒。`;
  const timeRule = q => `${limits[q.kind]}秒をすぎると、逃げられるよ`;
  const scoreTitles = ['作戦を立て直そう', '突破口をひらいた', 'あと一歩！', '完全制覇！'];
  const isOpen = q => !q.result && !q.reported;
  const missed = () => data.questions.filter(q => q.result && !q.result.correct);
  const badgeList = () => data.badges?.badges || [];
  const earnedToday = () => badgeList().filter(b => b.day === data.day);
  const streak = () => Math.max(0, ...badgeList().filter(b => b.kind === 'streak').map(b => b.now));
  const guardian = q => Object.hasOwn(guardians, q.subject) ? guardians[q.subject] : { name: q.subject, art: 'slime' };
  const badgeTitle = b => b.kind === 'unit' ? b.label : `${groups[b.kind]}${b.goal}${b.kind === 'streak' ? '日' : '問'}`;
  const badgeDistance = b => `あと${b.goal - b.now}${b.kind === 'streak' ? '日' : '問'}で『${badgeTitle(b)}』の紋章`;
  const stageState = q => q.result ? (q.result.correct ? '撃破' : '逃げられた') : q.reported ? '指摘済み' : '挑戦できる';

  const dialog = make('dialog');
  dialog.id = 'dailyStudyGame';
  dialog.setAttribute('aria-labelledby', 'dsg-title');
  document.body.append(dialog);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (pendingConfirmation) pendingConfirmation.finish();
    else close();
  });

  let data = null, currentScreen = '', slot, reviewIndex = 0, revealed = false;
  const rounds = new Map(), readySeen = new Set(), timedOutSlots = new Set();
  let reward = null, climbedToday = 0, pendingConfirmation = null;
  let busy = false, generation = 0, dayDeadline = 0, dayAlarm = null;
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
      rounds.set(q.slot, { left: limits[q.kind] * 1000, draft: q.kind === 'order' ? [] : '', failed: false, error: '' });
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
    rounds.clear();
    readySeen.clear();
    timedOutSlots.clear();
    slot = undefined;
    reward = null;
    reviewIndex = 0;
    revealed = false;
    climbedToday = 0;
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
    const quit = button('×', close);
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
    if (Date.now() >= dayDeadline) {
      void load(messageFor({ code: 'STUDY_DAY_CHANGED' }), true);
    } else {
      dayAlarm = setTimeout(watchDay, dayDeadline - Date.now());
    }
  }

  function accept(response) {
    const next = response.trial ? { ...response, badges: null } : response;
    const correct = counts(next.questions).correct;
    const places = floor(next.badges);
    if (data?.day !== next.day) {
      clearDay();
      // On a cold open, today's stored correct answers are the available daily baseline.
      climbedToday = Math.min(places.now, correct);
    } else {
      const newCorrect = Math.max(0, correct - counts(data.questions).correct);
      const rise = Math.max(0, places.now - floor(data.badges).now);
      climbedToday += Math.min(newCorrect, rise);
    }
    data = next;
  }

  async function open() {
    if (dialog.open) return;
    dialog.showModal();
    resize();
    if (busy) loading();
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
      dayDeadline = Date.parse(studyDay(Date.now()) + 'T11:00:00Z') + 86400000;
      notice = banner;
      if (data.status === 'preparing') {
        show('preparing', '塔の準備中', body => towerScreen(body,
          text('クエストを準備しているよ。'), note('英検はいつもの学習チャットへ。'), button('もう一度', () => void load(), true), chatLink()));
      } else if (data.status === 'ready') {
        home();
      }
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
      if (Date.now() >= dayDeadline) watchDay();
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

  function confirmation(trigger, message, yes) {
    if (busy || pendingConfirmation) return;
    pauseClock();
    const shell = dialog.firstElementChild;
    const question = text(message, 'dsg-confirm-question');
    question.id = 'dsg-confirm-question';
    const title = make('h2', 'dsg-emphasis', '確認');
    title.id = 'dsg-confirm-title';
    const accept = button('はい', () => finish(true), true);
    const cancel = button('やめる', () => finish());
    const panel = section('dsg-confirm', title, question, row(cancel, accept));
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
      trigger.focus({ preventScroll: true });
      if (confirmed) yes();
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
    cancel.focus();
  }

  function towerScreen(body, ...items) {
    body.append(section('dsg-landscape', towerArt()), section('dsg-dock dsg-message', ...items));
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
      const places = floor(data.badges), score = counts(data.questions).correct, next = nextBadge(data.badges);
      const first = data.questions.find(isOpen);
      const level = section('dsg-chip', note('現在の階'), text(`${places.now}階`, 'dsg-floor'),
        note(places.total ? `全 ${places.total} 階` : '塔の入口'));
      const streakLine = make('p', 'dsg-chip dsg-streak');
      streakLine.append(icon('flame'), make('span', '', `連続 ${streak()}日`));
      const filled = Math.min(score, 3);
      const stars = make('span', 'dsg-star-glyphs', '★'.repeat(filled) + '☆'.repeat(3 - filled));
      stars.setAttribute('aria-hidden', 'true');
      const todayStars = section('dsg-chip dsg-today', note('今日の正解'), row(stars, make('b', '', `${score}/3`)));
      body.append(section('dsg-landscape', towerArt(places), section('dsg-hud', level, streakLine, todayStars)));
      const dock = section('dsg-dock');
      if (next) dock.append(section('dsg-next-badge', note(badgeDistance(next)), bar('次の紋章まで', next.goal, next.now)));
      const stages = make('div', 'dsg-stages');
      data.questions.forEach((q, index) => {
        const node = button('', () => enter(q));
        node.classList.add('dsg-stage', `dsg-${guardian(q).art}`);
        node.append(icon(guardian(q).art), make('span', '', `${index + 1}の間・${q.subject}`), make('small', '', stageState(q)));
        stages.append(node);
      });
      dock.append(stages);
      if (first) {
        dock.append(button('冒険に出る', () => enter(first), true));
      } else {
        dock.append(section('dsg-message', text('今日の冒険はクリア！', 'dsg-emphasis'), note('次のクエストは 20:00')),
          row(button('結果を見る', results, true), button('復習の間', startReview)));
      }
      dock.append(section('dsg-tabs', button('紋章', badgesRoom), chatLink()));
      body.append(dock);
    });
  }

  function enter(q) {
    if (busy) return;
    slot = q.slot;
    reward = null;
    if (!isOpen(q)) return judgement();
    if (limits[q.kind] && !readySeen.has(q.kind)) {
      show('ready', '冒険の準備', body => body.append(battle(q, 'idle'),
        section('dsg-dock dsg-message', text(`${kindTime(q)}準備はいい？`, 'dsg-emphasis'), text(timeRule(q)),
          button('スタート', () => { readySeen.add(q.kind); quest(); }, true))), home);
    } else quest();
  }

  function quest() {
    const q = questionAt(), round = roundFor(q);
    show('quest', `第${data.questions.indexOf(q) + 1}の間 / 3`, body => {
      const field = battle(q, 'idle');
      body.append(field);
      const plate = field.querySelector('.dsg-battle-status');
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
      body.append(section('dsg-dock dsg-quest-controls', prompt, answerForm(q, round), reportButton(q)));
    }, home);
  }

  function answerForm(q, round) {
    const form = make('form', 'dsg-form');
    const hint = note(hints[q.kind]);
    hint.id = 'dsg-hint';
    if (q.kind === 'order') form.append(hint, orderInput(q, round));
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
    void mutate({ action: 'answer', day: data.day, slot: q.slot, value: invalid ? null : round.draft }, expired);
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
        accept(next);
        if (payload.action === 'answer') {
          if (expired) timedOutSlots.add(payload.slot);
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
    if (changed) await load(messageFor({ code: changed }), changed === 'STUDY_DAY_CHANGED');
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
    const timedOut = result && !result.correct && (timedOutSlots.has(q.slot) || result.note === '時間切れ');
    const title = !result ? '指摘済み' : result.correct ? '撃破！' : timedOut ? '時間切れ！' : '逃げられた…';
    const next = data.questions.find(candidate => candidate.slot > q.slot && isOpen(candidate)) || data.questions.find(isOpen);
    show('judgement', '対戦の結果', body => {
      body.append(battle(q, result ? (result.correct ? 'defeated' : 'escaping') : 'idle', title, Boolean(reward)));
      const details = section('dsg-judgement-details');
      details.tabIndex = 0;
      details.setAttribute('role', 'region');
      details.setAttribute('aria-label', '対戦の詳細');
      if (result) {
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
      const dock = section('dsg-dock', details, button(next ? '次の間へ' : '結果へ', next ? () => enter(next) : results, true));
      if (result && !q.reported) dock.append(reportButton(q));
      body.append(dock);
    }, home);
  }

  function results() {
    const score = counts(data.questions).correct;
    show('result', '冒険の結果', body => {
      const stars = make('div', 'dsg-stars');
      for (let i = 0; i < 3; i++) stars.append(icon(i < score ? 'star' : 'dim-star'));
      body.append(section('dsg-result-scene', icon('trophy'), stars, text(`${score}/3 正解`, 'dsg-result-score'),
        make('h2', 'dsg-emphasis', scoreTitles[Math.min(score, 3)])));
      const summary = section('dsg-result-details', row(text(`今日 +${climbedToday}階`), text(`連続 ${streak()}日`)));
      const medals = earnedToday();
      if (medals.length) summary.append(card(make('h2', '', '今日の紋章'), section('dsg-medal-grid', ...medals.map(medal))));
      const stages = make('ul', 'dsg-results');
      for (const q of data.questions) {
        const mark = q.result ? (q.result.correct ? '○' : '×') : '―';
        stages.append(make('li', '', `${mark} ${q.subject}　${stageState(q)}`));
      }
      summary.append(stages);
      const actions = row();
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
      const review = section('dsg-review-card', guardianArt(q, 'idle'), note('練習だけ。記録には残りません。'),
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
      if (!badges) body.append(note('紋章の記録はまだありません。'));
      if (badges && !data.trial) {
        const pending = badges.requests.find(r => r.state === 'open');
        const chest = section('dsg-treasure', icon(badges.ready && !pending ? 'chest-open' : 'chest'));
        if (pending) chest.append(text(`申請中 ${money(pending)}`, 'dsg-emphasis'));
        else if (badges.ready) {
          const redeem = button('換金する', () => {
            confirmation(redeem, `${badges.ready}枚を${badges.ready * badges.yen}円に換金します。Kazに知らせます。`, () => {
              void mutate({ action: 'redeem', day: data.day, count: badges.ready, number: badges.requests.length + 1 });
            });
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
  const ellipse = (parent, cx, cy, rx, ry, fill) => shape(parent, 'ellipse', { cx, cy, rx, ry, fill });
  function svg(viewBox, className) {
    const el = document.createElementNS(SVG, 'svg');
    el.setAttribute('viewBox', viewBox);
    el.setAttribute('class', className);
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('focusable', 'false');
    return el;
  }
  function gradient(parent, id, radial, colors) {
    const node = shape(parent, radial ? 'radialGradient' : 'linearGradient', radial
      ? { id } : { id, x2: '100%', y2: '100%' });
    for (const [offset, color, opacity = 1] of colors) shape(node, 'stop', { offset, 'stop-color': color, 'stop-opacity': opacity });
    return `url(#${id})`;
  }
  function spark(parent, x, y, size, fill) {
    return path(parent, `M${x} ${y-size}l${size/4} ${size*3/4} ${size*3/4} ${size/4} ${-size*3/4} ${size/4} ${-size/4} ${size*3/4} ${-size/4} ${-size*3/4} ${-size*3/4} ${-size/4} ${size*3/4} ${-size/4}Z`, fill);
  }

  function towerArt(places = null) {
    const sky = svg('0 0 420 560', 'dsg-tower-sky');
    sky.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    const skyDefs = shape(sky, 'defs', {});
    const dusk = gradient(skyDefs, 'dsg-dusk', false, [[0, '#11132a'], [.5, '#413052'], [.75, '#2a354d'], [1, '#161b2c']]);
    const moon = gradient(skyDefs, 'dsg-moon', true, [[0, '#f8d7c6', .65], [.65, '#dda0b9', .25], [1, '#bf8bb4', 0]]);
    shape(sky, 'rect', { width: 420, height: 560, fill: dusk });
    circle(sky, 308, 154, 94, moon);
    path(sky, 'M330 113a43 43 0 1 0 6 66 39 39 0 0 1-6-66Z', '#f3d0be');
    [[24, 100], [76, 185], [125, 82], [156, 64], [234, 97], [352, 62], [388, 169], [104, 226], [324, 236]]
      .forEach(([x, y], i) => spark(sky, x, y, i % 3 ? 2 : 5, i % 3 ? '#bfa9c8' : '#f9d68e'));
    path(sky, 'M0 218q53-19 104-11t103-1q-35 16-108 14T0 227Zm420 45q-46-15-97-6t-90-5q40 19 99 15t88 5Z', '#b38aa7', '#977a9a');
    path(sky, 'M0 369l47-62 26 18 47-79 53 84 34-38 37 29 48-67 48 72 26-18 54 51v201H0Z', '#47405b');
    path(sky, 'M90 296l30-50 34 53-32-17-14 10-5-7Zm176-3 26-39 26 40-23-12-13 10-5-6Z', '#a78d9f');
    path(sky, 'M0 408l57-67 36 18 46-33 49 42 64-17 43 23 64-35 61 51v170H0Z', '#2b354a');
    path(sky, 'M0 405q50 12 97 1t87 2q-51 5-98 15T0 417Zm420 13q-59-9-95 7t-123 11q69 10 125 1t93-5Z', '#6b6680');
    path(sky, 'M0 485l54-29 40 9 63-27 53 18 52-20 71 30 31-11 56 27v78H0Z', '#212a3e');
    path(sky, 'M0 535l56-24 48 7 72-37 75 11 71 23 42-8 56 22v31H0Z', '#181e2e');

    const art = svg('0 0 300 470', 'dsg-tower-keep');
    const defs = shape(art, 'defs', {});
    const stone = gradient(defs, 'dsg-stone', false, [[0, '#9c7789'], [.45, '#56435d'], [1, '#222b43']]);
    const light = gradient(defs, 'dsg-lantern', true, [[0, '#fff0a9', .9], [.4, '#ffb153', .5], [1, '#ffb153', 0]]);
    ellipse(art, 149, 426, 121, 24, '#131827');
    path(art, 'M38 427l34-24 23-89 13-187h-9v-13l17-12 4-39h-9L150 14l40 49h-10l5 39 16 12v13h-9l16 187 24 89 30 24-39 11H79Z', stone, '#16172c', 4);
    path(art, 'M150 16l13 40h23ZM156 64h22l6 40h-17Zm11 63h23l16 190 25 87h-42l-13-87Z', '#292b44');
    path(art, 'M150 18l-22 36h21l4-21m-34 73h64m-80 19h96M73 403h158m-174 12h187m-167 16h146', 'none', '#b78d98', 3);
    path(art, 'M130 404v-27q19-35 41 0v27Z', '#211c33', '#ba8a97', 3);
    path(art, 'M139 402v-24q11-20 23 0v24Z', '#d98b58');
    for (let i = 0; i < 9; i++) {
      const y = 78 + 32 * i, x = i % 2 ? 142 : 151, span = 33 + 2 * i;
      ellipse(art, x, y + 5, 23, 23, light);
      path(art, `M${x-5} ${y+11}v-9l5-7 5 7v9Z`, '#ffdc94', '#8e604f', 2);
      path(art, `M${x} ${y+1}v9m${147-x-span} 9h${2*span}`, 'none', '#a67c87', 2);
      path(art, `M${148+span} ${y+21}h13l-5 4h-8`, '#a8808d');
    }
    if (places) {
      const progress = places.total ? Math.min(1, places.now / places.total) : 0;
      const y = 390 - 292 * progress, x = 216 - 27 * progress;
      const climber = shape(art, 'g', { transform: `translate(${x} ${y})` });
      path(climber, 'M-24 13H14l-6 5h-30Z', '#b2888c', '#382d43', 2);
      circle(climber, 17, -4, 28, light);
      path(climber, 'M-10 10v4m9-4v4m0-15 12-5', 'none', '#f3bb83', 3);
      path(climber, 'M-18 8l6-15q-5-11 7-19l11 12-4 9 6 13-15 3Z', '#a34854', '#2e253c', 2);
      path(climber, 'M-8-16l10 2-3 7-7-3Z', '#f2bd8f');
      path(climber, 'M13-8q3-5 6 0m-7 0h8l-1 9h-6Z', '#ffe5a2', '#925b42', 2);
    }
    return section('dsg-tower', sky, art);
  }

  function slime(g) {
    // Cork, glass, liquid shadow, then the creature behind the glass reflections.
    path(g, 'M98 29h45l-5 28h-34Z', '#a97357', '#17213a', 3);
    path(g, 'M101 34h38l-3 11-31 3Z', '#e2a577');
    path(g, 'M103 52h34v34l39 53q14 24-13 31H77q-26-8-13-31l39-53Z', '#2b6a6e', '#a9e9dd', 3);
    path(g, 'M102 53h36v10h-36Z', '#c5f3e0', '#387c82', 2);
    path(g, 'M82 124q18-12 35 0t43 0l14 22q8 16-13 19H80q-21-4-12-19Z', '#184f62');
    path(g, 'M83 151q-1-9 11-14 8-2 11-13 6-22 27-16 17 4 19 22 17 7 18 20-2 13-23 12l-45-1q-16 0-18-10Z', '#49d1ac', '#114e60', 2);
    path(g, 'M88 152q15 8 41 4 26-3 32-15 12 15-6 19-42 5-60-1Z', '#239989');
    path(g, 'M111 124q6-14 19-9m-53 27 21-33m-25 41-1 4m38-80v10', 'none', '#b4f7df', 3);
    const eyes = shape(g, 'g', { class: 'dsg-eyes' });
    ellipse(eyes, 116, 135, 4, 6, '#113743');
    ellipse(eyes, 138, 132, 4, 6, '#113743');
    circle(eyes, 117, 133, 1.4, '#f7ffe3');
    circle(eyes, 139, 130, 1.4, '#f7ffe3');
    path(g, 'M121 144q8 7 14-2', 'none', '#123d49', 2);
    circle(g, 91, 132, 3, '#87ecd2');
    circle(g, 155, 118, 4, '#87ecd2');
    circle(g, 146, 102, 2.5, '#a9e9dd');
  }

  function gear(g, x, y, radius) {
    const wheel = shape(g, 'g', { transform: `translate(${x} ${y})` });
    for (let i = 0; i < 8; i++) shape(wheel, 'rect', { x: -3, y: -radius-4, width: 6, height: 9, fill: '#d69549', transform: `rotate(${45*i})` });
    circle(wheel, 0, 0, radius, '#d69549');
    circle(wheel, 0, 0, radius-4, '#774a40');
    circle(wheel, 0, 0, radius-7, '#ffcd70');
    circle(wheel, 0, 0, 3, '#583a40');
  }

  function golem(g) {
    gear(g, 78, 67, 19);
    gear(g, 166, 79, 22);
    path(g, 'M82 130h32l-4 33-12 10H69l-5-10Zm47 0h29l14 33-8 10h-27l-11-12Z', '#695f64', '#392b3a', 3);
    path(g, 'M64 83 87 68l14 18-16 47-17 17-27-9-7-19 13-29Zm98-10 25 10 20 38-7 23-25 9-17-19-11-42Z', '#796965', '#392b3a', 4);
    path(g, 'M45 111 67 94l15 13-7 26-18 9-19-12Zm136-17 16 20 5 16-20 13-17-20Z', '#a99078');
    path(g, 'M95 71h50l20 22-11 47-21 17h-25l-22-17-7-40Z', '#99806d', '#392b3a', 4);
    path(g, 'M123 79h21l16 18-12 38-16 18h-18l12-33Z', '#635457');
    path(g, 'M94 54l13-19 28-2 15 19-4 31-18 13-25-8-12-17Z', '#b59a7e', '#392b3a', 4);
    path(g, 'M132 38l13 16-4 26-15 10 2-33Z', '#836859');
    path(g, 'M100 61l17 4-4 7-11-2Zm36-1-14 5 4 7 9-4Z', '#4c353d');
    path(g, 'M104 66l9 2m14 0 6-3', 'none', '#fff1a8', 3).setAttribute('class', 'dsg-eyes');
    path(g, 'M117 79h14m-34 19 9 9-4 11m41-8-6 9 4 4m-75 2 5-11-6-4', 'none', '#564554', 2);
    gear(g, 119, 123, 13);
  }

  function griffin(g) {
    path(g, 'M128 123q30 34 55 4 12-17 2-26', 'none', '#b09bd8', 7);
    path(g, 'M181 105q-10-12 7-18 7 12-7 18Z', '#d9b4ee');
    path(g, 'M121 115Q132 52 201 31q-3 18-20 34l23-8q-7 19-34 30l23-6q-11 20-43 22l18 4q-14 18-44 16Z', '#775da9', '#302142', 3);
    path(g, 'M132 101q26-36 63-61-11 21-36 38l26-9q-14 14-34 23l25-5q-16 12-44 14Z', '#b198d7');
    path(g, 'M77 115 99 90q20-11 41 9l21 29-14 14-1 19-26 2-3-5 10-10-5-10-19 8-9 19H68l-3-7 13-9 8-21Z', '#9277b5', '#302142', 3);
    path(g, 'M81 151 98 125l17-9 16 8-13 14-15 8-10 17H72Z', '#6d568e');
    path(g, 'M84 115 67 105l-8-22 1-18 13-8-1-20 15 12 16-15 1 19 13 11-3 24-11 19-7-7-4 17Z', '#d4bce7', '#302142', 3);
    path(g, 'M101 59q14 16 6 29l-10 16-5-11-9 12-8-16 15-10Z', '#a487c7');
    path(g, 'M65 79q-21 0-24 15l13-3 6 6 13-13Z', '#efb865', '#583d55', 2);
    path(g, 'M73 71q8-5 17-1l-7 9-7-2Z', '#3c264e');
    circle(g, 80, 73, 2.5, '#ffe29c').setAttribute('class', 'dsg-eyes');
    path(g, 'M84 134 64 123l-9 8 13 11 17-2', '#c5a8de', '#493557', 3);
    path(g, 'M55 119v24m-25 3 25-13 25 13m-45-2-11 17h22Zm41 0-11 17h22Z', 'none', '#f3c775', 2);
    path(g, 'M22 160h26q-12 15-26 0Zm41 0h26q-13 15-26 0Z', '#d49a57');
    circle(g, 55, 133, 4, '#ffdc8c');
  }

  const portraits = { slime, golem, griffin };
  const portraitViews = { slime: '43 22 154 160', golem: '30 24 183 157', griffin: '19 25 191 156' };
  function arena(art) {
    const scene = svg('0 0 420 380', 'dsg-arena');
    scene.setAttribute('preserveAspectRatio', 'xMidYMax slice');
    const palettes = {
      slime: ['#101b2b', '#285d60', '#294152', '#152334'],
      golem: ['#231c2a', '#77553e', '#503e3e', '#302632'],
      griffin: ['#231e3c', '#64517b', '#594e6f', '#343049'],
    };
    const [shade, glow, wall, floor] = palettes[art];
    const defs = shape(scene, 'defs', {});
    const backdrop = gradient(defs, 'dsg-arena-glow', true, [[0, glow], [1, shade]]);
    shape(scene, 'rect', { width: 420, height: 380, fill: backdrop });
    if (art === 'slime') {
      path(scene, 'M0 302V76l45 18 21-16 29 54-7 170Zm420 0V51l-63 60-34-9 10 200Z', wall);
      path(scene, 'M122 281V157q84-117 174 0v124h-23V161q-67-83-127 0v120Z', '#468183', shade, 3);
      path(scene, 'M0 143h46v46l31 22v61h-8v-55l-32-23v-42H0Zm420 27h-43v59l-29 15v26h-8v-33l28-14v-62h52Z', '#48757c', shade, 2);
      path(scene, 'M13 275h81l19 37H0Zm291 30 21-31h95v33Z', '#203447');
      [[22, 249], [113, 201], [306, 221], [391, 248]].forEach(([x, y]) => {
        path(scene, `M${x} ${y}v10l-7 13h18l-7-13v-10Z`, '#68b5a8', '#ade6ce', 2);
        circle(scene, x + 7, y - 8, 2, '#ade6ce');
      });
    } else if (art === 'golem') {
      path(scene, 'M0 216V77h420v139h-49V107H49v109Z', wall, '#30232c', 3);
      path(scene, 'M0 123h420m-370-45 80 44 82-44 76 44 81-44m-317 77h43v98H46m325-105h-47v104h49', 'none', '#947051', 5);
      gear(scene, 45, 226, 37);
      gear(scene, 377, 196, 30);
      gear(scene, 335, 247, 22);
      path(scene, 'M0 287h117v19H0Zm309 0h111v19H309Z', '#815744', shade, 3);
      path(scene, 'M138 123v85m144-85v67m-151 18h14v9h-14Zm144-18h14v9h-14Z', 'none', '#ecd295', 3);
    } else {
      path(scene, 'M0 213q48-34 100-19t100-4q-46 32-111 24T0 225Zm420 21q-76-34-129-14t-109 13q56 15 123-1t115 18Z', '#9d89ad');
      path(scene, 'M0 302V96h55v13H43v155h30v38Zm420 0V96h-55v13h12v155h-30v38ZM101 286V133q106-121 218 0v153h-18V138q-90-88-183 0v148Z', wall, '#9b86a5', 3);
      path(scene, 'M132 138q78-77 156 0m-146-6v80l19-12 19 12v-103m59 0v103l20-12 19 12v-80', '#76587c', '#c1a6c3', 2);
      spark(scene, 211, 102, 11, '#edc68d');
    }
    path(scene, 'M0 311H420v69H0Z', floor);
    path(scene, 'M0 320h420M0 350h420m-348-39-37 69m98-69-26 69m174-69 22 69m44-69 35 69', 'none', wall, 2);
    ellipse(scene, 210, 347, 123, 21, shade);
    ellipse(scene, 210, 342, 104, 14, wall);
    return scene;
  }

  function guardianArt(q, pose) {
    const { art } = guardian(q);
    const drawing = svg(portraitViews[art], `dsg-guardian dsg-pose-${pose} dsg-${art}`);
    const shadow = art === 'slime' ? 62 : 76;
    ellipse(drawing, 120, 168, shadow + 3, 12, '#0e1526');
    ellipse(drawing, 120, 166, shadow, 11, 'none').setAttribute('class', 'dsg-sigil');
    const character = shape(drawing, 'g', { class: 'dsg-character' });
    portraits[art](character);
    if (pose !== 'escaping') {
      path(drawing, 'M42 142 202 46 127 116 40 148Z', '#fff2bf').setAttribute('class', 'dsg-slash');
    }
    return drawing;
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
    const character = guardian(q), won = pose === 'defeated';
    const portrait = guardianArt(q, pose);
    const hp = section('dsg-hp', make('span'));
    hp.setAttribute('role', 'progressbar');
    hp.setAttribute('aria-label', '守護者のHP');
    hp.setAttribute('aria-valuemin', '0');
    hp.setAttribute('aria-valuemax', '100');
    hp.setAttribute('aria-valuenow', won ? '0' : '100');
    const status = section('dsg-battle-status', text(character.name, 'dsg-nameplate'), hp);
    const field = section(`dsg-battle dsg-${character.art} dsg-battle-${pose}${animate ? ' dsg-impact' : ''}`, arena(character.art));
    if (won && animate) field.append(burstArt());
    field.append(portrait, status);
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
      case 'slime':
        path(art, 'M16 6h8v11l8 13q3 5-4 5H12q-7 0-4-5l8-13Z', '#175e62', '#9af4dd', 2);
        path(art, 'M11 28q6-6 12 0l7 1 1 4H9Z', '#69dec2');
        break;
      case 'golem':
        gear(art, 20, 20, 13);
        break;
      case 'griffin':
        path(art, 'M20 7v26m-9 1h18M8 13l12-4 12 4M8 13 3 25h10Zm24 0-5 12h10Z', '#a689c6', '#e0c2ff', 2);
        break;
      default:
        path(art, 'M20 3l5 11 12 2-9 8 2 12-10-6-10 6 2-12-9-8 12-2Z', kind === 'star' ? gold : '#373648', kind === 'star' ? shade : '#877a9b', 2);
    }
    return art;
  }

  root.PALURUStudyGame = Object.freeze(Object.assign(api, { open, hide, reset, resize, visibility }));
})(globalThis);

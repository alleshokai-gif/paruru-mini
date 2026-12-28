(function (root) {
  'use strict';
  const byId = id => document.getElementById('familyWorks' + id);
  if (!byId('View')) return;
  const list = byId('List'), panel = byId('Panel'), rows = byId('Rows'), skipped = byId('Skipped');
  const listStatus = byId('ListStatus'), reload = byId('Reload');
  const player = byId('Player'), title = byId('Title'), playerStatus = byId('PlayerStatus');
  const frameHost = byId('Frame'), back = byId('Back');
  const dayLabel = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric' });
  const prefix = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; media-src data: blob:; form-action \'none\'; base-uri \'none\'">';
  const frameStyle = '<style>html,body{margin:0;height:100%}iframe{display:block;border:0;width:100%;height:100%}</style>';
  const messages = {
    FORBIDDEN: 'このページを表示する権限がありません。',
    UNAUTHENTICATED: 'ログインし直してから開いてください。',
    AUTHENTICATION_REQUIRED: 'ログインし直してから開いてください。',
    NOT_CONFIGURED: '作品フォルダの設定を確認してください。',
    INVALID_SOURCE: '作品のデータを読み込めませんでした。',
    NOT_FOUND: 'この作品は現在公開されていません。',
    FAMILY_WORKS_TIMEOUT: '読み込みに時間がかかっています。もう一度お試しください。',
    HOME_CONTROL_UNAVAILABLE: '通信できませんでした。もう一度お試しください。',
    SERVICE_UNAVAILABLE: '今は作品を読み込めません。しばらくしてからお試しください。',
  };
  let api = null, memberId = null, active = false, request = null, opener = null;

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function validMetadata(work) {
    return work && typeof work.workId === 'string' && work.workId.length === 15
      && /^w-\d{8}-[a-z0-9]{4}$/.test(work.workId)
      && typeof work.title === 'string' && work.title.trim() && Array.from(work.title).length <= 40
      && Number.isSafeInteger(work.contentVersion) && work.contentVersion > 0
      && typeof work.publishedAt === 'string' && Number.isFinite(Date.parse(work.publishedAt));
  }

  function cancelRequest() {
    request?.abort();
    request = null;
  }

  function removeFrame() {
    const frame = frameHost.firstChild;
    if (!frame) return;
    frame.remove();
    frame.removeAttribute('srcdoc');
  }

  function showList(restoreFocus = false) {
    cancelRequest();
    removeFrame();
    player.hidden = true;
    title.textContent = '';
    playerStatus.textContent = '';
    list.hidden = false;
    if (restoreFocus) opener?.focus();
    opener = null;
  }

  function reset() {
    showList();
    rows.replaceChildren();
    skipped.textContent = '';
    listStatus.textContent = '';
    reload.disabled = false;
    panel.setAttribute('aria-busy', 'false');
  }

  function revoke() {
    active = false;
    api = null;
    memberId = null;
    reset();
  }

  function showError(error, status) {
    const code = error?.code;
    if (['FORBIDDEN', 'UNAUTHENTICATED', 'AUTHENTICATION_REQUIRED'].includes(code)) {
      reset();
      status = listStatus;
    }
    status.textContent = messages[code] || '読み込めませんでした。もう一度お試しください。';
  }

  async function loadList() {
    reset();
    if (!api) { listStatus.textContent = messages.FORBIDDEN; return; }
    const pending = new AbortController();
    request = pending;
    reload.disabled = true;
    panel.setAttribute('aria-busy', 'true');
    listStatus.textContent = '読み込み中…';
    try {
      const data = await api({ action: 'familyWorks.list' }, pending.signal);
      if (request !== pending) return;
      if (!Array.isArray(data?.works) || data.works.length > 50 || !data.works.every(validMetadata)
          || !Number.isSafeInteger(data.skipped) || data.skipped < 0) throw new Error('INVALID_RESPONSE');
      const items = data.works.map(({ workId, title, publishedAt }) => {
        const row = make('li', 'fw-row'), label = make('div');
        const date = make('time', 'fw-date', dayLabel.format(new Date(publishedAt)) + 'に掲載');
        date.dateTime = publishedAt;
        label.append(make('h3', '', title), date);
        const play = make('button', 'fw-play', 'あそぶ');
        play.type = 'button';
        play.setAttribute('aria-label', 'あそぶ：' + title);
        play.addEventListener('click', () => { void openWork(workId, title, play); });
        row.append(label, play);
        return row;
      });
      rows.replaceChildren(...items);
      listStatus.textContent = items.length ? '' : 'まだ作品はありません';
      skipped.textContent = data.skipped ? `読めなかった作品：${data.skipped}件` : '';
    } catch (error) {
      if (request === pending) showError(error, listStatus);
    } finally {
      if (request === pending) {
        request = null;
        reload.disabled = false;
        panel.setAttribute('aria-busy', 'false');
      }
    }
  }

  function escapeFrameAttribute(value) {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  }

  function mountFrame(work) {
    const frame = make('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('allow', '');
    frame.setAttribute('title', work.title);
    let loaded = false;
    frame.addEventListener('load', () => {
      if (frameHost.firstChild !== frame) return;
      if (loaded) {
        removeFrame();
        playerStatus.textContent = '作品を止めました';
        back.focus();
      }
      loaded = true;
    });
    // The outer document's frame policy also applies when the inner frame navigates itself.
    const innerTitle = escapeFrameAttribute(work.title);
    const innerSrcdoc = escapeFrameAttribute(prefix + work.html);
    frame.srcdoc = prefix + frameStyle
      + `<iframe sandbox="allow-scripts" allow="" referrerpolicy="no-referrer" title="${innerTitle}" srcdoc="${innerSrcdoc}"></iframe>`;
    frameHost.append(frame);
  }

  async function openWork(workId, listedTitle, button) {
    if (!active || !api || list.hidden) return;
    cancelRequest();
    const pending = new AbortController();
    request = pending;
    opener = button;
    list.hidden = true;
    player.hidden = false;
    title.textContent = listedTitle;
    playerStatus.textContent = '読み込み中…';
    root.scrollTo({ top: 0, behavior: 'instant' });
    back.focus();
    try {
      const { work } = await api({ action: 'familyWorks.get', workId }, pending.signal);
      if (request !== pending) return;
      if (!validMetadata(work) || work.workId !== workId || typeof work.html !== 'string'
          || new TextEncoder().encode(work.html).length > 512 * 1024) throw new Error('INVALID_RESPONSE');
      title.textContent = work.title;
      mountFrame(work);
      playerStatus.textContent = '';
    } catch (error) {
      if (request === pending) showError(error, playerStatus);
    } finally {
      if (request === pending) request = null;
    }
  }

  function close() { active = false; reset(); }
  reload.addEventListener('click', () => { if (active) void loadList(); });
  back.addEventListener('click', () => showList(true));
  byId('Home').addEventListener('click', () => document.dispatchEvent(new CustomEvent('paruru:view-request', { detail: { viewName: 'home' } })));
  document.addEventListener('paruru:authenticated', ({ detail }) => {
    const context = detail?.context;
    if (!['admin', 'guardian', 'self_record'].includes(context?.role)
        || context.features?.['family-works'] === false || context.features?.home === false
        || typeof detail.familyWorksApi !== 'function') { revoke(); return; }
    if (memberId !== context.memberUserId) close();
    api = detail.familyWorksApi;
    memberId = context.memberUserId;
  });
  document.addEventListener('family-works:opened', event => {
    if (active) return;
    active = true;
    const pending = loadList();
    event.detail?.waitUntil?.(pending);
  });
  document.addEventListener('family-works:closed', close);
  document.addEventListener('family-works:access-revoked', revoke);
  document.addEventListener('kaz-os:locked', revoke);
  root.addEventListener('pagehide', reset);
  root.addEventListener('pageshow', event => { if (active && event.persisted) void loadList(); });
  root.addEventListener('hashchange', () => { if (active && root.location.hash !== '#family-works') close(); });
})(globalThis);

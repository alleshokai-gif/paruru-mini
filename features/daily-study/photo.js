(function (root) {
  'use strict';
  // kaz-context#777: photograph a test paper and submit it to the family's private folder.
  // Photos stay in memory only: never browser storage, Service Worker cache or logs.
  const MAX_PHOTOS = 10;
  const LONG_EDGE = 2800, THUMB_EDGE = 160;
  const MAX_BYTES = 6 * 1024 * 1024;
  const STATES = { ready: '送信前', sending: '送信中…', saved: '提出ずみ', known: '前に提出ずみ', failed: '未提出' };
  const UNCERTAIN = '届いたか確認できませんでした。もう一度送っても、二重にはなりません。';
  const UNAVAILABLE = '保存先を今は使えません。少し待ってから、もう一度送ってください。';
  const messages = {
    UNAUTHENTICATED: 'ログインし直してから送ってください。', AUTH_TOKEN_INVALID: 'ログインし直してから送ってください。',
    AUTHENTICATION_REQUIRED: 'ログインし直してから送ってください。',
    FORBIDDEN: 'この写真を提出できる人が決まっています。',
    INVALID_FILE: 'この写真は送れませんでした。撮り直してください。', FILE_TOO_LARGE: 'この写真は大きすぎました。撮り直してください。',
    INVALID_INPUT: 'この写真は送れませんでした。撮り直してください。',
    NOT_CONFIGURED: UNAVAILABLE, BUSY: UNAVAILABLE, SERVICE_UNAVAILABLE: UNAVAILABLE,
  };
  const messageFor = error => Object.hasOwn(messages, error?.code) ? messages[error.code] : UNCERTAIN;
  const isSaved = item => item.state === 'saved' || item.state === 'known';

  function decode(url) {
    return new Promise((resolve, reject) => {
      const image = new root.Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('PHOTO_UNREADABLE'));
      image.src = url;
    });
  }

  const jpeg = (canvas, quality) => new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));

  // Redrawing keeps the visible direction, drops the location data and makes every phone's photo a JPEG.
  async function prepare(file) {
    const url = root.URL.createObjectURL(file);
    try {
      const image = await decode(url);
      const { naturalWidth: width, naturalHeight: height } = image;
      if (!width || !height) throw new Error('PHOTO_UNREADABLE');
      for (const [edge, quality] of [[LONG_EDGE, .88], [LONG_EDGE, .7], [2000, .7]]) {
        const scale = Math.min(1, edge / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const blob = await jpeg(canvas, quality);
        if (blob?.type !== 'image/jpeg' || blob.size > MAX_BYTES) {
          canvas.width = canvas.height = 0;
          continue;
        }
        // The strip shows many photos at once, so it uses small copies.
        const small = document.createElement('canvas'), ratio = Math.min(1, THUMB_EDGE / Math.max(canvas.width, canvas.height));
        small.width = Math.max(1, Math.round(canvas.width * ratio));
        small.height = Math.max(1, Math.round(canvas.height * ratio));
        small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
        const thumb = await jpeg(small, .8);
        canvas.width = canvas.height = small.width = small.height = 0;
        return { blob, thumb: thumb || blob };
      }
      throw new Error('PHOTO_UNREADABLE');
    } finally { root.URL.revokeObjectURL(url); }
  }

  function toBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new root.FileReader();
      reader.onerror = () => reject(Object.assign(new Error('INVALID_FILE'), { code: 'INVALID_FILE' }));
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.readAsDataURL(blob);
    });
  }

  let api = null;

  // ui: the tower dialog's own parts, so this screen looks and locks like the others.
  function create(ui) {
    const { make } = root.PALURUDailyStudy;
    const { button, text, note, section } = ui;
    let items = [], selected = 0, message = '', working = null, real = false;
    let pickers = null; // The pickers on screen now; a result from any earlier one is dropped.

    function release(item) {
      root.URL.revokeObjectURL(item.url);
      root.URL.revokeObjectURL(item.thumbUrl);
    }

    function reset() {
      if (working) {
        working.abort();
        working = null;
        ui.setBusy(false);
      }
      items.forEach(release);
      items = [];
      selected = 0;
      pickers = null;
      message = '';
      real = false;
    }

    function leave() {
      reset();
      ui.home();
    }

    function picker(label, main, camera) {
      const owner = pickers;
      let replacing = null;
      const input = make('input', 'dsg-photo-input');
      input.type = 'file';
      input.accept = 'image/*';
      input.tabIndex = -1;
      input.setAttribute('aria-hidden', 'true');
      if (camera) input.setAttribute('capture', 'environment');
      else input.multiple = true;
      input.addEventListener('change', () => {
        const index = replacing;
        replacing = null;
        if (owner === pickers) void add(Array.from(input.files || []), index);
      });
      const open = (index = null) => {
        replacing = index;
        input.value = '';
        input.click();
      };
      return { input, open, button: button(label, () => open(), main) };
    }

    // Runs one piece of work with the screen locked. A reset ends it without touching the new screen.
    async function run(work) {
      if (working) return;
      const current = working = new AbortController();
      ui.setBusy(true);
      try { await work(current.signal); } finally {
        if (working === current) {
          working = null;
          ui.setBusy(false);
          show();
        }
      }
    }

    function add(files, index) {
      if (!files.length) return;
      message = '';
      const room = index === null ? MAX_PHOTOS - items.length : 1;
      return run(async signal => {
        ui.status('写真を準備中…');
        let unreadable = 0;
        for (const file of files.slice(0, room)) {
          let photo;
          try { photo = await prepare(file); } catch (_) { unreadable++; }
          if (signal.aborted) return;
          if (!photo) continue;
          const item = { blob: photo.blob, url: root.URL.createObjectURL(photo.blob),
            thumbUrl: root.URL.createObjectURL(photo.thumb), state: 'ready' };
          if (index === null) selected = items.push(item) - 1;
          else {
            release(items[index]);
            items[index] = item;
            selected = index;
          }
        }
        if (unreadable) message = `${unreadable}枚の写真を読めませんでした。撮り直してください。`;
        else if (files.length > room) message = `1回に出せるのは${MAX_PHOTOS}枚までです。`;
      });
    }

    function submit() {
      message = '';
      const target = ui.trial() ? { target: 'second_son', ...(real ? {} : { test: true }) } : {};
      return run(async signal => {
        for (const item of items) {
          if (isSaved(item)) continue;
          item.state = 'sending';
          ui.status(`${items.indexOf(item) + 1}/${items.length}枚目を送信中…`);
          try {
            if (!api) throw Object.assign(new Error('FORBIDDEN'), { code: 'FORBIDDEN' });
            const result = await api({ image: await toBase64(item.blob), ...target }, signal);
            if (signal.aborted) return;
            if (result?.saved !== true || typeof result.duplicate !== 'boolean') throw new Error('STUDY_PHOTO_UNCONFIRMED');
            item.state = result.duplicate ? 'known' : 'saved';
          } catch (error) {
            if (signal.aborted) return;
            item.state = 'failed';
            message = messageFor(error);
            selected = items.indexOf(item);
            return;
          }
        }
      });
    }

    function purpose() {
      const choices = section('dsg-photo-purpose');
      choices.setAttribute('role', 'radiogroup');
      choices.setAttribute('aria-label', '送る目的');
      for (const [value, label] of [[false, '動作テスト（成績に入れない）'], [true, '次男の成績として提出']]) {
        const line = make('label', 'dsg-photo-choice'), input = make('input');
        input.type = 'radio';
        input.name = 'dsg-photo-purpose';
        input.checked = real === value;
        input.addEventListener('change', () => {
          real = value;
          show();
        });
        line.append(input, make('span', '', label));
        choices.append(line);
      }
      return choices;
    }

    function preview() {
      const item = items[selected];
      const photo = make('img', 'dsg-photo-view');
      photo.src = item.url;
      photo.alt = `${selected + 1}枚目の写真`;
      const frame = section('dsg-photo-frame', photo);
      const caption = text(`${items.length > 1 ? `${selected + 1}/${items.length}枚目・` : ''}${STATES[item.state]}`, 'dsg-photo-state');
      caption.classList.add(`is-${item.state}`);
      frame.append(caption);
      return frame;
    }

    function strip() {
      const list = section('dsg-photo-strip');
      items.forEach((item, index) => {
        const thumb = button('', () => { selected = index; show(); });
        thumb.classList.add('dsg-photo-thumb');
        if (index === selected) thumb.setAttribute('aria-current', 'true');
        thumb.setAttribute('aria-label', `${index + 1}枚目・${STATES[item.state]}`);
        const image = make('img');
        image.src = item.thumbUrl;
        image.alt = '';
        thumb.append(image, make('span', '', isSaved(item) ? '✓' : item.state === 'failed' ? '!' : String(index + 1)));
        list.append(thumb);
      });
      return list;
    }

    function remove() {
      release(items[selected]);
      items.splice(selected, 1);
      selected = Math.max(0, Math.min(selected, items.length - 1));
      message = '';
      show();
    }

    function show() {
      const sent = items.filter(isSaved).length, done = items.length > 0 && sent === items.length;
      const trial = ui.trial(), test = trial && !real;
      pickers = {};
      ui.show('photo', '成績・小テスト', body => {
        const dock = section('dsg-dock');
        if (done) {
          const known = items.filter(item => item.state === 'known').length;
          body.append(section('dsg-photo-done', make('span', 'dsg-photo-check', '✓'),
            text(test ? `テストの写真を${sent}枚保存しました` : `${sent}枚 提出しました`, 'dsg-emphasis'),
            ...(known ? [note(`${known}枚は前に提出ずみでした。二重にはなっていません。`)] : []),
            note(test ? '保存を確かめて、すぐゴミ箱へ移しました。成績には入りません。' : 'おつかれさま。確認はこのあと順番にします。')));
          dock.append(button('塔にもどる', leave, true), button('続けて出す', () => { const keep = real; reset(); real = keep; show(); }));
          body.append(dock);
          return;
        }
        const camera = picker(items.length ? 'もう1枚撮る' : 'カメラで撮る', !items.length, true);
        const library = picker('写真から選ぶ', false, false);
        if (trial) {
          body.append(section('dsg-photo-admin', text('試し解きとは別の操作です。写真は実際に保存されます。'),
            ...(sent ? [] : [purpose()])));
        }
        if (!items.length) {
          body.append(section('dsg-photo-intro', cameraIcon('dsg-photo-hero'), text('小テストや成績表を撮って出そう', 'dsg-emphasis'),
            note('紙の全体が入るように、明るい所で撮ってね。')));
          dock.append(camera.button, library.button);
        } else {
          const item = items[selected], left = items.length - sent;
          body.append(preview());
          if (items.length > 1) dock.append(strip());
          const failed = items.some(entry => entry.state === 'failed');
          const label = failed ? 'もう一度送る' : test ? 'テスト送信する' : trial ? '次男の成績として提出する' : '提出する';
          dock.append(button(left > 1 ? `${label}（${left}枚）` : label, () => void submit(), true));
          if (!isSaved(item)) {
            dock.append(section('dsg-pair', button('撮り直す', () => camera.open(selected)), button('この写真を外す', remove)));
          }
          if (items.length < MAX_PHOTOS) dock.append(section('dsg-pair', camera.button, library.button));
        }
        dock.append(camera.input, library.input);
        body.append(dock);
        if (message) ui.error(message);
      }, leave);
    }

    function cameraIcon(className = 'dsg-photo-icon') {
      const art = ui.svg('0 0 40 40', className);
      ui.path(art, 'M5 12h7l3-5h10l3 5h7v21H5Z', '#eab56d', '#ffd286', 1.5);
      ui.circle(art, 20, 22, 8, '#202031');
      ui.circle(art, 20, 22, 5, '#ffe1a1');
      return art;
    }

    function entry() {
      const open = button('成績・小テスト', () => { reset(); show(); });
      open.textContent = '';
      open.classList.add('dsg-photo-entry');
      open.append(cameraIcon(), make('span', '', '成績・小テスト'));
      return open;
    }

    return { entry, reset };
  }

  root.PALURUStudyPhoto = Object.freeze({ create, messageFor });
  if (typeof document === 'undefined') return;
  document.addEventListener('paruru:authenticated', event => {
    const detail = event.detail || {}, context = detail.context;
    const allowed = context?.role === 'admin' || (context?.role === 'self_record' && context.memberUserId === 'second_son');
    api = allowed && typeof detail.studyPhotoApi === 'function' ? detail.studyPhotoApi : null;
  });
  document.addEventListener('kaz-os:locked', () => { api = null; });
})(globalThis);

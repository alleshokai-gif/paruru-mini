/*
 * PALURU 試合動画 (handball match videos) view module.
 *
 * - No automatic initialisation, no global auth reads, no network access.
 * - Exposes globalThis.PaluruMatchVideos = { create, ...pure helpers }.
 * - Compact mode: an item carrying watchUrl/thumbnailUrl (from the one authenticated
 *   catalog) renders an ordinary anchor immediately and a viewport-lazy mqdefault image.
 *   Invalid present fields fail closed for that item; no per-item API is ever called.
 * - Legacy mode (fields absent): getLink(id) only after the user's click, shown as a
 *   single-use, explicitly labelled YouTube anchor, and discarded afterwards.
 * - All payload text is rendered via textContent only. Nothing is persisted or logged.
 * See UI_NOTES.md for the lifecycle contract.
 */
(function (root) {
  'use strict';

  const LIMITS = Object.freeze({
    maxItems: 1000,         // complete bounded backend catalog; DOM stays paged
    maxScan: 1000,          // raw rows inspected at most
    idLength: 200,
    tournamentLabel: 80,
    matchLabel: 80,
    partLabel: 40,
    urlLength: 512,
    cardPage: 20,           // cards per "さらに表示" step
    thumbBytes: 2 * 1024 * 1024,
    thumbConcurrency: 3,
    thumbTimeoutMs: 15000,
    linkTimeoutMs: 15000,
    linkLifetimeMs: 60000   // revealed link reverts to the button after this
  });

  const STATUS = Object.freeze({
    match_identified: Object.freeze({ rank: 2, label: '試合確認済み', tone: 'ok' }),
    tournament_only: Object.freeze({ rank: 1, label: '大会のみ確認', tone: 'warn' }),
    unclassified: Object.freeze({ rank: 0, label: '分類未確認', tone: 'warn' })
  });
  const STATUS_BY_RANK = ['unclassified', 'tournament_only', 'match_identified'];

  const THUMB_UNSUPPORTED_CODES = ['THUMBNAIL_UNSUPPORTED', 'NOT_SUPPORTED', 'UNSUPPORTED'];
  const THUMB_NONE_CODES = ['THUMBNAIL_NOT_FOUND', 'NOT_FOUND'];
  const IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
  const WEEKDAYS = '日月火水木金土';
  const UNSAFE_CHARS = /[\u0000-\u001F\u007F-\u009F​‌‎‏‪-‮⁠-⁤⁦-⁩﻿]/g;
  const UNSAFE_ID = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/;
  const VIDEO_TOKEN = /^[A-Za-z0-9_-]{1,64}$/;
  const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

  /* ------------------------------------------------------------------ */
  /* Pure helpers                                                        */
  /* ------------------------------------------------------------------ */

  function cleanText(value, max) {
    if (typeof value !== 'string') return '';
    const limit = Math.max(1, max | 0);
    let s = value.length > limit * 4 + 64 ? value.slice(0, limit * 4 + 64) : value;
    s = s.replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim();
    const chars = Array.from(s);
    return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : s;
  }

  function cleanId(value) {
    if (typeof value !== 'string') return null;
    if (value.length === 0 || value.length > LIMITS.idLength) return null;
    if (UNSAFE_ID.test(value) || value.trim() === '') return null;
    return value; // opaque: compared exactly, never displayed
  }

  function parseMatchDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const y = Number(value.slice(0, 4)), m = Number(value.slice(5, 7)), d = Number(value.slice(8, 10));
    const t = new Date(Date.UTC(y, m - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
    return value;
  }

  function formatMatchDate(value) {
    const v = parseMatchDate(value);
    if (!v) return '日付不明';
    const y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8, 10));
    const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    return y + '年' + m + '月' + d + '日（' + wd + '）';
  }

  function shortMatchDate(value) {
    const v = parseMatchDate(value);
    return v ? Number(v.slice(5, 7)) + '/' + Number(v.slice(8, 10)) : '日付不明';
  }

  /** postedAt: 'YYYY-MM-DD' (date only) or ISO timestamp with zone. */
  function parsePostedAt(value) {
    if (typeof value !== 'string' || value.length > 40) return null;
    if (parseMatchDate(value)) return Object.freeze({ kind: 'date', value: value });
    if (TIMESTAMP.test(value) && Number.isFinite(Date.parse(value))) return Object.freeze({ kind: 'timestamp', value: value });
    return null;
  }

  function formatPostedAt(posted) {
    const p = posted && typeof posted === 'object' ? posted : parsePostedAt(posted);
    if (!p) return '投稿日不明';
    if (p.kind === 'date') {
      // Date only: never invent a time.
      return '投稿 ' + Number(p.value.slice(0, 4)) + '年' + Number(p.value.slice(5, 7)) + '月' + Number(p.value.slice(8, 10)) + '日';
    }
    try {
      return '投稿 ' + new Date(p.value).toLocaleString('ja-JP', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
    } catch (_) {
      return '投稿日不明';
    }
  }

  function normalizeStatus(value) {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STATUS, value) ? value : 'unclassified';
  }

  /** Returns a rebuilt canonical YouTube watch URL, or null if not allowed. */
  function safeWatchUrl(value) {
    if (typeof value !== 'string' || value.length === 0 || value.length > LIMITS.urlLength) return null;
    if (/[\s\u0000-\u001F\u007F\\]/.test(value)) return null;
    if (!/^https:\/\//i.test(value)) return null;
    let u;
    try { u = new URL(value); } catch (_) { return null; }
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase();
    if (host === 'www.youtube.com' || host === 'youtube.com') {
      if (u.pathname !== '/watch') return null;
      const v = u.searchParams.getAll('v');
      if (v.length !== 1 || !VIDEO_TOKEN.test(v[0])) return null;
      return 'https://www.youtube.com/watch?v=' + v[0];
    }
    if (host === 'youtu.be') {
      const m = /^\/([A-Za-z0-9_-]{1,64})$/.exec(u.pathname);
      return m ? 'https://youtu.be/' + m[1] : null;
    }
    return null;
  }

  /** getLink response proposal: a URL string or {watchUrl: string}. */
  function linkFromResponse(response) {
    try {
      if (typeof response === 'string') return safeWatchUrl(response);
      if (response && typeof response === 'object' && !Array.isArray(response)) return safeWatchUrl(response.watchUrl);
    } catch (_) { /* fall through */ }
    return null;
  }

  function sniffImageType(bytes) {
    const b = bytes;
    if (!b || typeof b.length !== 'number' || b.length < 4) return null;
    if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
        b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 &&
        (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
    if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
        b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
    return null;
  }

  /** Compact-mode watch URL: exactly https://www.youtube.com/watch?v=<11 chars>. Returns the video id or null. */
  function directVideoId(value) {
    if (typeof value !== 'string' || value.length > 64) return null;
    const m = /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/.exec(value);
    return m ? m[1] : null;
  }

  /** Compact-mode thumbnail: only https://i.ytimg.com/vi/<SAME id>/mqdefault.jpg. */
  function directThumbUrl(value, videoId) {
    if (!videoId || typeof value !== 'string' || value.length > 80) return null;
    const m = /^https:\/\/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\/mqdefault\.jpg$/.exec(value);
    return m && m[1] === videoId ? value : null;
  }

  /**
   * Additive compact mode. Fields ABSENT -> legacy (getLink/readThumbnail).
   * Fields PRESENT -> direct; each is validated independently and an invalid value
   * fails closed for that item (never falls back to the legacy API).
   */
  function directFields(raw) {
    const hasWatch = raw.watchUrl !== undefined, hasThumb = raw.thumbnailUrl !== undefined;
    if (!hasWatch && !hasThumb) return { direct: false, watchUrl: null, thumbUrl: null };
    const vid = directVideoId(raw.watchUrl);
    return {
      direct: true,
      watchUrl: vid ? 'https://www.youtube.com/watch?v=' + vid : null,
      thumbUrl: directThumbUrl(raw.thumbnailUrl, vid)
    };
  }

  function videoOrder(title) {
    const circled = /[①-⑳]/.exec(title);
    const trailing = /([0-9]+)$/.exec(title);
    return {
      number: circled ? circled[0].charCodeAt(0) - '①'.charCodeAt(0) + 1 : trailing ? Number(trailing[1]) : Infinity,
      half: title.includes('前半') ? 0 : title.includes('後半') ? 1 : 2
    };
  }

  function compareVideos(a, b) {
    return a.videoOrder.number - b.videoOrder.number || a.videoOrder.half - b.videoOrder.half || a.order - b.order;
  }

  /** Reads whitelisted display-metadata keys plus the optional compact-mode link/image fields. */
  function normalizeItem(raw, order) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const id = cleanId(raw.id);
    if (!id) return null;
    const d = directFields(raw);
    const title = typeof raw.partLabel === 'string' ? raw.partLabel : raw.title;
    return Object.freeze({
      direct: d.direct,
      watchUrl: d.watchUrl,
      thumbUrl: d.thumbUrl,
      id: id,
      order: order,
      status: normalizeStatus(raw.classificationStatus),
      tournamentId: cleanId(raw.tournamentId),
      matchId: cleanId(raw.matchId),
      tournamentLabel: cleanText(raw.tournamentLabel, LIMITS.tournamentLabel),
      matchLabel: cleanText(raw.matchLabel, LIMITS.matchLabel),
      partLabel: cleanText(title, LIMITS.partLabel),
      videoOrder: videoOrder(typeof title === 'string' ? title.trimEnd() : ''),
      matchDate: parseMatchDate(raw.matchDate) || parseMatchDate(raw.playedOn),   // never derived from postedAt
      postedAt: parsePostedAt(raw.postedAt)
    });
  }

  /** Validates the list payload. Throws {code:'INVALID_PAYLOAD'} on bad shape. */
  function normalizePayload(payload) {
    let raw;
    try { raw = payload && typeof payload === 'object' ? payload.items : undefined; } catch (_) { raw = undefined; }
    if (!Array.isArray(raw)) {
      const err = new Error('INVALID_PAYLOAD');
      err.code = 'INVALID_PAYLOAD';
      throw err;
    }
    const items = [], seen = new Set();
    let invalidCount = 0, truncated = false;
    const scan = Math.min(raw.length, LIMITS.maxScan);
    for (let i = 0; i < scan; i++) {
      if (items.length >= LIMITS.maxItems) { truncated = true; break; }
      let item = null;
      try { item = normalizeItem(raw[i], items.length); } catch (_) { item = null; }
      if (!item || seen.has(item.id)) { invalidCount++; continue; }
      seen.add(item.id);
      items.push(item);
    }
    if (raw.length > scan) truncated = true;
    return { items: items, receivedCount: raw.length, invalidCount: invalidCount, truncated: truncated };
  }

  function weakestStatus(parts) {
    let rank = 2;
    for (const p of parts) rank = Math.min(rank, STATUS[p.status].rank);
    return STATUS_BY_RANK[rank];
  }

  function newestFirst(a, b) {
    if (a === b) return 0;
    return (a ?? '') < (b ?? '') ? 1 : -1;
  }

  function sortCards(cards) {
    cards.sort(function (a, b) {
      return newestFirst(a.date, b.date) || a.first - b.first;
    });
  }

  function single(it) {
    // One upload = one card. Keyed by the item's own opaque id; never merged by label/date.
    return { kind: 'single', key: 'i:' + it.id, label: it.matchLabel, parts: [it], first: it.order,
      date: it.matchDate, dateConflict: false, status: it.status };
  }

  function buildDaySections(items) {
    const ordered = items.slice().sort(function (a, b) {
      return newestFirst(a.matchDate, b.matchDate) || (a.matchDate ? compareVideos(a, b) : a.order - b.order);
    });
    const days = new Map();
    for (const item of ordered) {
      const date = item.matchDate;
      if (!days.has(date)) days.set(date, { title: date ? date.replace(/-/g, '/') : '日付不明', cards: [] });
      days.get(date).cards.push(single(item));
    }
    return Array.from(days.values());
  }

  const RED_WHITE = '紅白戦';
  const UNKNOWN_OPPONENT = '対戦相手不明';

  // Readings of opponent schools (grouping key -> hiragana) so the opponent list
  // follows あいうえお order; kanji code order would not. Names only, no rows.
  // Add a school here when a new opponent appears; unknown keys sort after these.
  const OPPONENT_READINGS = Object.freeze({
    '江戸川': 'えどがわ', '加藤学園': 'かとうがくえん', '関東第一': 'かんとうだいいち',
    '佼成': 'こうせい', '越谷南': 'こしがやみなみ', '御殿場': 'ごてんば',
    '埼玉栄': 'さいたまさかえ', '湘南工大': 'しょうなんこうだい', '聖光学院': 'せいこうがくいん',
    '大成': 'たいせい', '桐光': 'とうこう', '日体荏原': 'にったいえばら',
    '三郷北': 'みさときた', '武蔵村山五中': 'むさしむらやまごちゅう', '横浜創英': 'よこはまそうえい',
    '早稲田実業': 'わせだじつぎょう'
  });
  const kanaCollator = typeof Intl !== 'undefined' && Intl.Collator ? new Intl.Collator('ja') : null;
  function compareJa(a, b) { return kanaCollator ? kanaCollator.compare(a, b) : (a < b ? -1 : a > b ? 1 : 0); }
  function opponentReading(key) {
    return Object.prototype.hasOwnProperty.call(OPPONENT_READINGS, key) ? OPPONENT_READINGS[key] : null;
  }

  function normalizeOpponentName(name) {
    return name.normalize('NFKC').trim().replace(/\s+/g, '');
  }

  function deriveOpponent(matchLabel) {
    const label = typeof matchLabel === 'string' ? matchLabel.trim() : '';
    if (label === RED_WHITE) return { kind: 'red-white', key: RED_WHITE, name: RED_WHITE, note: '' };
    const match = /^[vｖ][sｓ]\s*(.*)$/i.exec(label);
    if (match) {
      const trailing = /(?:（([^（）]*)）|\(([^()]*)\))$/.exec(match[1]);
      const name = (trailing ? match[1].slice(0, trailing.index) : match[1]).trim();
      if (name) {
        const normalized = normalizeOpponentName(name);
        const key = normalized.replace(/(?:高等学校|高校|高)$/, '');
        return { kind: 'school', key: key, name: name, note: trailing ? (trailing[1] ?? trailing[2]).trim() : '' };
      }
    }
    return { kind: 'unknown', key: UNKNOWN_OPPONENT, name: UNKNOWN_OPPONENT, note: '' };
  }

  function buildOpponentSections(items) {
    const groups = new Map();
    for (const item of items) {
      const opponent = deriveOpponent(item.matchLabel);
      const id = opponent.kind + ':' + opponent.key;
      if (!groups.has(id)) groups.set(id, { id: id, key: opponent.key, kind: opponent.kind, names: new Map(), cards: [] });
      const group = groups.get(id);
      group.names.set(opponent.name, (group.names.get(opponent.name) || 0) + 1);
      group.cards.push({ ...single(item), note: opponent.note });
    }
    const sections = Array.from(groups.values(), function (group) {
      const title = Array.from(group.names).sort(function (a, b) { return b[1] - a[1]; })[0][0];
      group.cards.sort(function (a, b) {
        return newestFirst(a.date, b.date) || compareVideos(a.parts[0], b.parts[0]);
      });
      return { id: group.id, title: title, kind: group.kind, cards: group.cards,
        reading: group.kind === 'school' ? opponentReading(group.key) : null,
        dates: Array.from(new Set(group.cards.map(function (c) { return c.date; }))),
        tournaments: Array.from(new Set(group.cards.map(function (c) { return c.parts[0].tournamentLabel; }).filter(Boolean))) };
    });
    const rank = { school: 0, 'red-white': 1, unknown: 2 };
    // Schools in あいうえお order by reading (known readings first), then 紅白戦, 対戦相手不明.
    return sections.sort(function (a, b) {
      return rank[a.kind] - rank[b.kind]
        || (a.reading === null) - (b.reading === null)
        || compareJa(a.reading || a.title, b.reading || b.title);
    });
  }

  function disambiguate(list, labelOf, suffixOf) {
    const counts = new Map();
    for (const x of list) counts.set(labelOf(x), (counts.get(labelOf(x)) || 0) + 1);
    const seen = new Map();
    for (const x of list) {
      const label = labelOf(x);
      if (counts.get(label) > 1) {
        const n = (seen.get(label) || 0) + 1;
        seen.set(label, n);
        x.optionLabel = label + '（' + suffixOf(x, n) + '）';
      } else {
        x.optionLabel = label;
      }
    }
  }

  /**
   * tournament (by tournamentId) -> cards.
   * A "match" card groups parts ONLY when they share non-null tournamentId AND matchId.
   * Rows with matchId null become individual "試合未確定" cards (one per upload).
   * Rows with tournamentId null go to `unassigned`, one card each.
   */
  function buildCatalog(items) {
    const tMap = new Map(), tournaments = [], unassigned = [];
    for (const it of items) {
      if (!it.tournamentId) { unassigned.push(single(it)); continue; }
      let t = tMap.get(it.tournamentId);
      if (!t) {
        t = { id: it.tournamentId, label: it.tournamentLabel || '大会名未設定', cards: [], matches: [],
          singleCount: 0, videoCount: 0, matchMap: new Map() };
        tMap.set(it.tournamentId, t);
        tournaments.push(t);
      }
      t.videoCount++;
      if (!it.matchId) { t.cards.push(single(it)); t.singleCount++; continue; }
      let m = t.matchMap.get(it.matchId);
      if (!m) {
        m = { kind: 'match', key: 'm:' + it.matchId, id: it.matchId, label: '', parts: [], first: it.order,
          date: null, dateConflict: false, status: 'unclassified' };
        t.matchMap.set(it.matchId, m);
        t.cards.push(m);
        t.matches.push(m);
      }
      m.parts.push(it);
    }
    for (const t of tournaments) {
      for (const m of t.matches) {
        const dates = new Set(m.parts.map(function (p) { return p.matchDate; }));
        m.date = dates.size === 1 ? m.parts[0].matchDate : null;
        m.dateConflict = dates.size > 1;
        m.status = weakestStatus(m.parts);
        const named = m.parts.find(function (p) { return p.matchLabel; });
        m.label = named ? named.matchLabel : '試合名未設定';
        m.parts.sort(compareVideos);
      }
      sortCards(t.cards);
      sortCards(t.matches);
      disambiguate(t.matches, function (m) { return m.label; }, function (m, n) {
        return (m.dateConflict ? '日付要確認' : shortMatchDate(m.date)) + '・' + n;
      });
      delete t.matchMap;
    }
    tournaments.sort(function (a, b) {
      return newestFirst(a.matches[0]?.date ?? null, b.matches[0]?.date ?? null);
    });
    sortCards(unassigned);
    disambiguate(tournaments, function (t) { return t.label; }, function (_t, n) { return String(n); });
    return { tournaments: tournaments, unassigned: unassigned, days: buildDaySections(items),
      opponents: buildOpponentSections(items), videoCount: items.length };
  }

  function readBlobHead(blob) {
    const head = blob.slice(0, 12);
    if (typeof head.arrayBuffer === 'function') return head.arrayBuffer();
    return new Promise(function (resolve, reject) {
      const r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsArrayBuffer(head);
    });
  }

  /** Resolves to the verified mime type, or null. Never throws. */
  async function validateImageBlob(blob) {
    try {
      if (typeof Blob === 'undefined' || !(blob instanceof Blob)) return null;
      const type = String(blob.type || '').toLowerCase().split(';')[0].trim();
      if (IMAGE_TYPES.indexOf(type) < 0) return null;
      if (!(blob.size > 0 && blob.size <= LIMITS.thumbBytes)) return null;
      const bytes = new Uint8Array(await readBlobHead(blob));
      return sniffImageType(bytes) === type ? type : null;
    } catch (_) {
      return null;
    }
  }

  function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
      promise,
      new Promise(function (_r, reject) { timer = setTimeout(function () { reject(new Error('TIMEOUT')); }, ms); })
    ]).finally(function () { clearTimeout(timer); });
  }

  function errorCode(err) {
    try { return err && typeof err.code === 'string' ? err.code : ''; } catch (_) { return ''; }
  }

  /* ------------------------------------------------------------------ */
  /* View controller                                                     */
  /* ------------------------------------------------------------------ */

  const THUMB_TEXT = Object.freeze({
    loading: '読み込み中',
    none: 'サムネイルなし',
    unavailable: 'サムネイル表示不可',
    failed: 'サムネイル読込失敗'
  });

  function create(options) {
    const opts = options || {};
    const host = opts.root;
    if (!host || typeof host.appendChild !== 'function' || !host.ownerDocument) {
      throw new TypeError('MATCH_VIDEOS_ROOT_REQUIRED');
    }
    const doc = host.ownerDocument;
    const read = typeof opts.read === 'function' ? opts.read : null;
    const getLink = typeof opts.getLink === 'function' ? opts.getLink : null;
    const readThumbnail = typeof opts.readThumbnail === 'function' ? opts.readThumbnail : null;
    const onBack = typeof opts.onBack === 'function' ? opts.onBack : null;
    const URLApi = root.URL;

    // Ordinary PALURU family page: the app's common lock screen and API handle
    // access. This view has no sign-in/permission screens of its own; it only
    // waits until PALURU hands it a reader (kaz-context#540).
    let hasReader = false;
    let isOpen = false, destroyed = false, loading = false;
    let seq = 0, viewState = 'closed', currentLoad = null;
    let catalog = null, meta = null;
    let mode = 'date';
    // Selection (memory only). selT: {type:'all'} | {type:'t', id} | {type:'u'}
    // selM: {type:'all'} | {type:'m', id} | {type:'x'} (match-unconfirmed uploads)
    let selT = { type: 'all' }, selM = { type: 'all' };
    let cardLimit = LIMITS.cardPage;

    // Thumbnails
    let thumbGen = 0, thumbActive = 0, thumbsUnsupported = false;
    const thumbCache = new Map();
    const thumbPending = new Set();
    const thumbQueue = [];
    const slots = new Map();
    const objectUrls = new Set();
    let visibleThumbs = new WeakMap();
    const thumbObserver = typeof root.IntersectionObserver === 'function' ? new root.IntersectionObserver(entries => {
      for (const entry of entries) {
        const item = visibleThumbs.get(entry.target);
        if (entry.isIntersecting && item && isOpen && !destroyed) {
          thumbObserver.unobserve(entry.target);
          visibleThumbs.delete(entry.target);
          if (item.direct) applyDirectThumb(item, entry.target);
          else queueThumb(item, entry.target);
        }
      }
    }) : null;

    // Link (at most one in flight or revealed at a time; never cached)
    let linkGen = 0, active = null; // {slot, item, context, timer}

    function el(tag, cls, text) {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    }
    function option(text, value) {
      const o = doc.createElement('option');
      o.value = value;
      o.textContent = text;
      return o;
    }
    function button(text, cls, handler) {
      const b = el('button', cls, text);
      b.type = 'button';
      b.addEventListener('click', function () { if (!destroyed) handler(); });
      return b;
    }
    function badge(text, tone) {
      const b = el('span', 'mv-badge mv-badge-' + tone, text);
      return b;
    }
    function statusBadge(status) {
      const s = STATUS[status];
      return badge(s.label, s.tone);
    }

    /* ---------- scaffold ---------- */
    host.replaceChildren();
    const wrap = el('div', 'mv');
    wrap.dataset.state = 'closed';
    const header = el('div', 'view-header mv-header');
    if (onBack) header.append(button('戻る', 'secondary-button mv-back', function () { onBack(); }));
    header.append(el('h1', 'mv-title', '試合動画'));
    const lead = el('p', 'mv-lead', '動画はYouTubeで開きます。');

    const panel = el('div', 'mv-panel');
    const controls = el('div', 'mv-controls');
    controls.hidden = true;
    const modes = el('div', 'mv-modes');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', '動画の表示順');
    const dateModeBtn = button('時系列', 'mv-button', function () { setMode('date'); });
    const matchModeBtn = button('試合別', 'mv-button', function () { setMode('match'); });
    const opponentModeBtn = button('対戦相手別', 'mv-button', function () { setMode('opponent'); });
    modes.append(dateModeBtn, matchModeBtn, opponentModeBtn);
    const tField = el('label', 'mv-field');
    const tSelect = el('select', 'mv-select');
    tSelect.name = 'matchVideosTournament';
    tField.append(el('span', 'mv-field-label', '大会'), tSelect);
    const mField = el('label', 'mv-field');
    const mSelect = el('select', 'mv-select');
    mSelect.name = 'matchVideosMatch';
    mField.append(el('span', 'mv-field-label', '試合'), mSelect);
    const searchField = el('label', 'mv-field mv-opponent-field');
    const opponentSelect = el('select', 'mv-select');
    opponentSelect.name = 'matchVideosOpponent';
    searchField.append(el('span', 'mv-field-label', '対戦相手'), opponentSelect);
    let selO = '';
    const reloadBtn = button('再読み込み', 'mv-button mv-reload', function () { reload(); });
    controls.append(modes, tField, mField, searchField, reloadBtn);

    const status = el('p', 'mv-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const notices = el('div', 'mv-notices');
    const body = el('div', 'mv-body');
    panel.append(controls, status, notices, body);
    wrap.append(header, lead, panel);
    host.append(wrap);

    tSelect.addEventListener('change', function () {
      if (destroyed || !catalog || mode !== 'match') return;
      const v = tSelect.value;
      const m = /^t(\d+)$/.exec(v);
      const t = m ? catalog.tournaments[Number(m[1])] : null;
      if (t) selT = { type: 't', id: t.id };
      else if (v === 'u' && catalog.unassigned.length) selT = { type: 'u' };
      else selT = { type: 'all' };
      selM = { type: 'all' };              // always reset: match IDs are tournament-scoped
      fillMatchOptions();
      filterRerender();
    });
    mSelect.addEventListener('change', function () {
      if (destroyed || !catalog || mode !== 'match') return;
      const t = currentTournament();
      const v = mSelect.value;
      const m = /^m(\d+)$/.exec(v);
      const match = t && m ? t.matches[Number(m[1])] : null;
      if (match) selM = { type: 'm', id: match.id };
      else if (t && v === 'x' && t.singleCount) selM = { type: 'x' };
      else selM = { type: 'all' };
      filterRerender();
    });
    opponentSelect.addEventListener('change', function () {
      if (viewState !== 'ready' || mode !== 'opponent') return;
      selO = catalog.opponents.some(function (sec) { return sec.id === opponentSelect.value; }) ? opponentSelect.value : '';
      cardLimit = LIMITS.cardPage;
      renderList(null);
    });

    /* ---------- state helpers ---------- */
    function setViewState(name) {
      viewState = name;
      wrap.dataset.state = name;
      body.setAttribute('aria-busy', name === 'loading' ? 'true' : 'false');
    }

    function revokeThumbs() {
      thumbGen++;
      thumbObserver?.disconnect();
      visibleThumbs = new WeakMap();
      for (const url of objectUrls) { try { URLApi.revokeObjectURL(url); } catch (_) { /* ignore */ } }
      objectUrls.clear();
      thumbCache.clear();
      thumbPending.clear();
      thumbQueue.length = 0;
      slots.clear();
    }

    function resetData() {
      clearLinks();
      revokeThumbs();
      thumbsUnsupported = false;
      catalog = null;
      meta = null;
      cardLimit = LIMITS.cardPage;
      body.replaceChildren();
      notices.replaceChildren();
      tSelect.replaceChildren();
      mSelect.replaceChildren();
      controls.hidden = true;
    }

    function resetSelection() { selT = { type: 'all' }; selM = { type: 'all' }; }

    const STATES = {
      'not-configured': { icon: '－', title: '試合動画は未接続です', text: '動画の配信元との接続がまだ設定されていないため、表示できません。' },
      error: { icon: '!', title: '試合動画を読み込めませんでした', text: '通信状況を確認して、もう一度お試しください。' },
      invalid: { icon: '!', title: '試合動画を読み込めませんでした', text: '受け取ったデータの形式を確認できませんでした。時間をおいてもう一度お試しください。' },
      empty: { icon: '▶', title: 'まだ試合動画がありません', text: '動画が登録されると、ここに表示されます。' }
    };

    function showState(kind) {
      const def = STATES[kind];
      clearLinks();
      setViewState(kind);
      controls.hidden = true;
      status.className = 'mv-status mv-sr';
      status.textContent = def.title;
      const card = el('section', 'mv-state');
      card.dataset.kind = kind;
      const icon = el('span', 'mv-state-icon', def.icon);
      icon.setAttribute('aria-hidden', 'true');
      card.append(icon, el('h2', 'mv-state-title', def.title), el('p', 'mv-state-text', def.text));
      if ((kind === 'error' || kind === 'invalid') && read) {
        card.append(button('もう一度読み込む', 'mv-button mv-button-primary', function () { reload(); }));
      }
      body.replaceChildren(card);
    }

    function showLoading() {
      setViewState('loading');
      controls.hidden = true;
      status.className = 'mv-status';
      status.textContent = '試合動画を読み込み中…';
      const box = el('div', 'mv-skeletons');
      box.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 3; i++) box.append(el('div', 'mv-skeleton'));
      body.replaceChildren(box);
    }

    function gate() {
      if (!hasReader) { showLoading(); return false; }  // PALURU is still restoring its session
      if (!read) { showState('not-configured'); return false; }
      return true;
    }

    function handleReadError(err) {
      const code = errorCode(err);
      if (code === 'MATCH_VIDEOS_NOT_CONFIGURED') showState('not-configured');
      else showState('error');
    }

    async function load() {
      if (destroyed || !isOpen) return;
      const current = ++seq;
      resetData();
      if (!gate()) { loading = false; return; }
      loading = true;
      showLoading();
      let payload;
      try {
        payload = await read();
      } catch (err) {
        if (current !== seq || !isOpen || destroyed) return;
        loading = false;
        handleReadError(err);
        return;
      }
      if (current !== seq || !isOpen || destroyed) return;  // late read: ignore
      loading = false;
      let normalized;
      try { normalized = normalizePayload(payload); } catch (_) { showState('invalid'); return; }
      payload = null;
      catalog = buildCatalog(normalized.items);
      meta = { receivedCount: normalized.receivedCount, invalidCount: normalized.invalidCount, truncated: normalized.truncated };
      if (!catalog.videoCount) {
        showState('empty');
        status.className = 'mv-status';
        status.textContent = '動画 全' + meta.receivedCount + '本';
        renderNotices();
        return;
      }
      // Keep the in-memory selection only if it is still valid.
      if (selT.type === 't') {
        const t = currentTournament();
        if (!t) resetSelection();
        else if (selM.type === 'm' && !t.matches.some(function (m) { return m.id === selM.id; })) selM = { type: 'all' };
        else if (selM.type === 'x' && !t.singleCount) selM = { type: 'all' };
      } else if (selT.type === 'u' && !catalog.unassigned.length) {
        resetSelection();
      } else {
        selM = { type: 'all' };
      }
      renderReady();
    }

    function currentTournament() {
      if (!catalog || selT.type !== 't') return null;
      for (const t of catalog.tournaments) if (t.id === selT.id) return t;
      return null;
    }

    function fillTournamentOptions() {
      tSelect.replaceChildren(option('すべての大会', ''));
      let selected = '';
      catalog.tournaments.forEach(function (t, i) {
        tSelect.append(option(t.optionLabel, 't' + i));
        if (selT.type === 't' && t.id === selT.id) selected = 't' + i;
      });
      if (catalog.unassigned.length) {
        tSelect.append(option('大会未分類の動画（' + catalog.unassigned.length + '本）', 'u'));
        if (selT.type === 'u') selected = 'u';
      }
      tSelect.value = selected;
      tSelect.disabled = tSelect.options.length <= 1;
    }

    function fillMatchOptions() {
      const t = currentTournament();
      if (!t) {
        mSelect.replaceChildren(option(selT.type === 'u' ? '大会未分類のため選べません' : '大会を選ぶと選べます', ''));
        mSelect.value = '';
        mSelect.disabled = true;
        return;
      }
      mSelect.replaceChildren(option('すべての試合', ''));
      let selected = '';
      t.matches.forEach(function (m, i) {
        mSelect.append(option(m.optionLabel, 'm' + i));
        if (selM.type === 'm' && m.id === selM.id) selected = 'm' + i;
      });
      if (t.singleCount) {
        mSelect.append(option('試合未確定の動画（' + t.singleCount + '本）', 'x'));
        if (selM.type === 'x') selected = 'x';
      }
      mSelect.value = selected;
      mSelect.disabled = false;
    }

    function renderReady() {
      setViewState('ready');
      controls.hidden = false;
      reloadBtn.disabled = false;
      fillTournamentOptions();
      fillMatchOptions();
      fillOpponentOptions();
      renderList(null);
    }

    function fillOpponentOptions() {
      opponentSelect.replaceChildren(option('すべての対戦相手（' + catalog.videoCount + '本）', ''));
      for (const sec of catalog.opponents) {
        opponentSelect.append(option(sec.title + '（' + sec.cards.length + '本）', sec.id));
      }
      if (!catalog.opponents.some(function (sec) { return sec.id === selO; })) selO = '';
      opponentSelect.value = selO;
    }

    function filterRerender() {
      revokeThumbs();
      cardLimit = LIMITS.cardPage;
      renderList(null);
    }

    function setMode(next) {
      if (viewState !== 'ready' || mode === next) return;
      mode = next;
      if (mode === 'opponent') {
        // Keep completed legacy thumbnails, but stop queued reads from the previous view.
        for (const id of thumbQueue) thumbPending.delete(id);
        thumbQueue.length = 0;
      }
      cardLimit = LIMITS.cardPage;
      renderList(null);
    }

    function renderNotices() {
      notices.replaceChildren();
      if (!meta) return;
      if (meta.truncated) {
        notices.append(el('p', 'mv-notice', '表示できる上限（' + LIMITS.maxItems + '本）を超えたため、一部の動画のみ表示しています。'));
      }
      if (meta.invalidCount > 0) {
        notices.append(el('p', 'mv-notice', '形式を確認できない動画データが' + meta.invalidCount + '件あったため、表示から除外しました。'));
      }
    }

    function visibleSections() {
      if (mode === 'date') return catalog.days;
      if (mode === 'opponent') {
        return selO ? catalog.opponents.filter(function (sec) { return sec.id === selO; }) : catalog.opponents;
      }
      const out = [];
      if (selT.type === 'u') {
        out.push({ unassigned: true, title: '大会未分類の動画', cards: catalog.unassigned });
        return out;
      }
      const t = currentTournament();
      if (t) {
        let cards = t.cards;
        if (selM.type === 'm') cards = t.cards.filter(function (c) { return c.kind === 'match' && c.id === selM.id; });
        else if (selM.type === 'x') cards = t.cards.filter(function (c) { return c.kind === 'single'; });
        out.push({ title: t.label, cards: cards, videoCount: t.videoCount });
        return out;
      }
      for (const tour of catalog.tournaments) out.push({ title: tour.label, cards: tour.cards });
      if (catalog.unassigned.length) out.push({ unassigned: true, title: '大会未分類の動画', cards: catalog.unassigned });
      return out;
    }

    function renderList(focusIndex) {
      clearLinks();
      thumbObserver?.disconnect();
      visibleThumbs = new WeakMap();
      slots.clear();
      const byMatch = mode === 'match';
      const byOpponent = mode === 'opponent';
      dateModeBtn.setAttribute('aria-pressed', String(mode === 'date'));
      matchModeBtn.setAttribute('aria-pressed', String(byMatch));
      opponentModeBtn.setAttribute('aria-pressed', String(byOpponent));
      tField.hidden = mField.hidden = !byMatch;
      searchField.hidden = !byOpponent;
      const frag = doc.createDocumentFragment();
      const sections = visibleSections();
      const cards = [];
      let rendered = 0, totalCards = 0, videoCount = 0;

      for (const sec of sections) {
        let secMatches = 0, secSingles = 0, secVideos = 0;
        for (const c of sec.cards) {
          if (c.kind === 'match') secMatches++; else secSingles++;
          secVideos += c.parts.length;
        }
        totalCards += sec.cards.length;
        videoCount += secVideos;
        // Opponent headings remain visible even when their videos are on a later page.
        if ((!byOpponent && rendered >= cardLimit) || !sec.cards.length) continue;

        const section = el('section', sec.unassigned ? 'mv-tournament mv-unassigned' : 'mv-tournament');
        const head = el('div', 'mv-tournament-head');
        const metaBits = [];
        if (secMatches) metaBits.push('試合 ' + secMatches);
        if (secSingles && !sec.unassigned) metaBits.push('試合未確定 ' + secSingles + '本');
        metaBits.push('動画 ' + (sec.videoCount ?? secVideos) + '本');
        head.append(el('h2', 'mv-tournament-title', sec.title));
        if (byMatch) head.append(el('p', 'mv-tournament-meta', metaBits.join(' · ')));
        if (byOpponent) {
          const details = ['動画 ' + secVideos + '本', sec.dates.map(shortMatchDate).join('・')];
          if (sec.tournaments.length) details.push(sec.tournaments.join('・'));
          head.append(el('p', 'mv-tournament-meta', details.join(' · ')));
        }
        section.append(head);
        if (sec.unassigned) {
          section.append(el('p', 'mv-section-note', '大会がまだ確認されていない動画です。1本ずつ表示しています。'));
        } else if (byMatch && secSingles) {
          section.append(el('p', 'mv-section-note', '「試合未確定」の動画は、同じ試合か確認されていないため、名称や日付が同じでも1本ずつ表示しています。'));
        }
        const grid = byMatch ? el('div', 'mv-match-grid') : el('ul', 'mv-parts');
        for (const c of sec.cards) {
          if (rendered >= cardLimit) break;
          const node = byMatch ? card(c, !!sec.unassigned) : chronologicalRow(c.parts[0], byOpponent ? c.note : null);
          grid.append(node);
          cards.push(node);
          rendered++;
        }
        if (grid.children.length) section.append(grid);
        frag.append(section);
      }

      if (byOpponent && !totalCards) {
        const empty = el('p', 'mv-state', '該当なし');
        empty.setAttribute('role', 'status');
        frag.append(empty);
      }
      const remaining = totalCards - rendered;
      if (remaining > 0) {
        const before = rendered;
        frag.append(button('さらに表示（残り' + remaining + '件）', 'mv-button mv-more', function () {
          cardLimit += LIMITS.cardPage;
          renderList(before);
        }));
      }

      body.replaceChildren(frag);

      status.className = 'mv-status';
      status.textContent = '動画 全' + meta.receivedCount + '本' +
        (byMatch && selT.type !== 'all' ? ' · 絞り込み ' + videoCount + '本' : '');
      renderNotices();

      if (focusIndex !== null && cards[focusIndex]) cards[focusIndex].focus();
    }

    function chronologicalRow(p, note) {
      const matchContext = note === null ? p.matchLabel : shortMatchDate(p.matchDate);
      const context = [p.tournamentLabel, matchContext].filter(Boolean).join(' / ') || '未分類';
      const row = partRow(p, p.order, { context: context, showContext: true, note: note });
      row.tabIndex = -1;
      return row;
    }

    function card(c, unassigned) {
      const node = el('article', 'mv-match' + (c.kind === 'single' ? ' is-single' : ''));
      node.tabIndex = -1;
      const head = el('div', 'mv-match-head');
      const metaRow = el('div', 'mv-match-meta');
      metaRow.append(el('span', 'mv-match-date' + (c.date ? '' : ' is-unknown'),
        c.dateConflict ? '試合日 要確認' : formatMatchDate(c.date)));
      if (c.kind === 'single') metaRow.append(badge(unassigned ? '大会未確定' : '試合未確定', 'warn'));
      metaRow.append(statusBadge(c.status));
      metaRow.append(el('span', 'mv-match-count', '動画 ' + c.parts.length + '本'));
      head.append(metaRow);
      if (c.kind === 'match') {
        head.append(el('h3', 'mv-match-title', c.label));
      } else {
        const p = c.parts[0];
        head.append(el('h3', 'mv-match-title', c.label || '試合名なし'));
        if (c.label) head.append(el('p', 'mv-match-hint', '試合名は参考情報です。同じ試合かは未確認です。'));
        if (unassigned && p.tournamentLabel) head.append(el('p', 'mv-match-hint', '大会名（未確認）: ' + p.tournamentLabel));
      }
      const list = el('ul', 'mv-parts');
      c.parts.forEach(function (p, i) {
        list.append(partRow(p, i, {
          showDate: c.dateConflict,
          showStatus: c.kind === 'match' && p.status !== c.status,
          context: c.label || '試合名なし'
        }));
      });
      node.append(head, list);
      return node;
    }

    function partRow(p, index, flags) {
      const li = el('li', 'mv-part');
      const label = p.partLabel || '動画' + (index + 1);
      const thumb = el('span', 'mv-thumb');
      thumb.setAttribute('aria-hidden', 'true');
      const text = el('div', 'mv-part-text');
      const labelLine = el('p', 'mv-part-label', label);
      text.append(labelLine);
      if (flags.showStatus) text.append(statusBadge(p.status));
      if (flags.note) {
        const note = badge(flags.note, 'warn');
        note.className += ' mv-opponent-note';
        text.append(note);
      }
      const metaBits = [];
      if (flags.showContext) {
        metaBits.push(flags.context);
      } else {
        if (flags.showDate) metaBits.push('試合日 ' + formatMatchDate(p.matchDate));
        metaBits.push(formatPostedAt(p.postedAt));
      }
      text.append(el('p', 'mv-part-meta', metaBits.join(' · ')));
      const action = el('div', 'mv-part-action');
      li.append(thumb, text, action);
      const ctx = { item: p, slot: action, name: flags.context + ' ' + label };
      if (p.direct) renderDirectLink(ctx);
      else renderLinkIdle(ctx, false);
      attachThumb(p, thumb);
      return li;
    }

    /* ---------- direct links (compact mode): ordinary anchor, no API call ever ---------- */
    function renderDirectLink(ctx) {
      const slot = ctx.slot;
      if (!ctx.item.watchUrl) {
        slot.dataset.link = 'invalid';
        slot.replaceChildren(el('span', 'mv-link-note is-muted', 'リンクを確認できません'));
        return;
      }
      slot.dataset.link = 'direct';
      const a = el('a', 'mv-button mv-button-primary mv-link-open');
      a.href = ctx.item.watchUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.referrerPolicy = 'no-referrer';
      a.append(el('span', null, 'YouTubeで開く'), el('span', 'mv-sr', '（' + ctx.name + '、新しいタブで開きます）'));
      slot.replaceChildren(a);
    }

    /* ---------- links: fetched fresh on click, single use, never cached ---------- */
    function focusIfInside(slot, target) {
      const activeEl = doc.activeElement;
      return activeEl && slot.contains(activeEl) ? target : null;
    }

    function renderLinkIdle(ctx, restoreFocus, message) {
      const slot = ctx.slot;
      if (!getLink) {
        slot.dataset.link = 'unavailable';
        slot.replaceChildren(el('span', 'mv-link-note is-muted', 'リンクを利用できません（未接続）'));
        return;
      }
      slot.dataset.link = message ? 'error' : 'idle';
      const b = button(message ? 'もう一度取得' : 'リンクを取得', 'mv-button mv-link-button', function () { void requestLink(ctx); });
      b.append(el('span', 'mv-sr', '（' + ctx.name + '）'));
      const nodes = [];
      if (message) {
        const msg = el('p', 'mv-link-note is-error', message);
        msg.setAttribute('role', 'alert');
        nodes.push(msg);
      }
      nodes.push(b);
      slot.replaceChildren.apply(slot, nodes);
      if (restoreFocus) b.focus();
    }

    function clearLinks() {
      linkGen++;
      if (!active) return;
      const a = active;
      active = null;
      clearTimeout(a.timer);
      if (a.ctx.slot.isConnected && !destroyed) {
        const hadFocus = !!focusIfInside(a.ctx.slot, true);
        renderLinkIdle(a.ctx, hadFocus);
      }
    }

    async function requestLink(ctx) {
      if (destroyed || !isOpen || viewState !== 'ready' || !getLink) return;
      clearLinks();                         // only one link in flight / revealed at a time
      const gen = linkGen;
      active = { ctx: ctx, timer: 0 };
      ctx.slot.dataset.link = 'loading';
      const pending = el('button', 'mv-button mv-link-button', 'リンクを確認中…');
      pending.type = 'button';
      pending.disabled = true;
      ctx.slot.replaceChildren(pending);
      pending.setAttribute('aria-busy', 'true');
      let response;
      try {
        response = await withTimeout(Promise.resolve().then(function () {
          return gen === linkGen && isOpen && !destroyed ? getLink(ctx.item.id) : null;
        }), LIMITS.linkTimeoutMs);
      } catch (err) {
        if (gen !== linkGen || destroyed || !isOpen) return;
        const code = errorCode(err);
        active = null;
        if (!ctx.slot.isConnected) return;
        renderLinkIdle(ctx, true, 'リンクを取得できませんでした。');
        return;
      }
      if (gen !== linkGen || destroyed || !isOpen || !ctx.slot.isConnected) return;  // late: discard
      const url = linkFromResponse(response);
      response = null;
      if (!url) {
        active = null;
        renderLinkIdle(ctx, true, '有効なYouTubeリンクを確認できませんでした。');
        return;
      }
      ctx.slot.dataset.link = 'ready';
      const a = el('a', 'mv-button mv-button-primary mv-link-open');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.referrerPolicy = 'no-referrer';
      a.append(el('span', null, 'YouTubeで開く'), el('span', 'mv-sr', '（' + ctx.name + '、新しいタブで開きます）'));
      const done = function () { setTimeout(function () { if (gen === linkGen) clearLinks(); }, 0); };
      a.addEventListener('click', done);
      a.addEventListener('auxclick', done);
      const note = el('p', 'mv-link-note', 'この画面のリンク表示は1分で閉じます。開き直す時は再取得してください。');
      ctx.slot.replaceChildren(a, note);
      active.timer = setTimeout(function () { if (gen === linkGen) clearLinks(); }, LIMITS.linkLifetimeMs);
      a.focus();
    }

    /* ---------- thumbnails ---------- */
    function setThumb(slot, kind) {
      slot.dataset.thumb = kind;
      slot.replaceChildren(el('span', 'mv-thumb-text', THUMB_TEXT[kind]));
    }

    function applyThumb(id, slot, result) {
      if (result.status === 'none') { setThumb(slot, 'none'); return; }
      if (result.status === 'unsupported') { setThumb(slot, 'unavailable'); return; }
      if (result.status !== 'loaded') { setThumb(slot, 'failed'); return; }
      const img = el('img', 'mv-thumb-img');
      img.alt = '';
      img.decoding = 'async';
      img.addEventListener('error', function () {
        if (objectUrls.has(result.url)) {
          try { URLApi.revokeObjectURL(result.url); } catch (_) { /* ignore */ }
          objectUrls.delete(result.url);
        }
        thumbCache.set(id, { status: 'failed' });
        if (slot.isConnected) setThumb(slot, 'failed');
      });
      slot.dataset.thumb = 'loaded';
      slot.replaceChildren(img);
      img.src = result.url;
    }

    /** Direct image: src assigned only once the slot intersects the viewport. */
    function applyDirectThumb(item, slot) {
      if (!item.thumbUrl || !slot.isConnected) { setThumb(slot, 'none'); return; }
      const img = el('img', 'mv-thumb-img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.width = 320;
      img.height = 180;
      img.addEventListener('error', function () { if (img.parentNode === slot) setThumb(slot, 'none'); });
      slot.dataset.thumb = 'loaded';
      slot.replaceChildren(img);
      img.src = item.thumbUrl;
    }

    function attachThumb(item, slot) {
      slots.set(item.id, slot);
      if (item.direct) {
        setThumb(slot, 'none');                 // placeholder until visible; never calls readThumbnail
        if (item.thumbUrl && thumbObserver) {
          visibleThumbs.set(slot, item);
          thumbObserver.observe(slot);
        }
        return;
      }
      if (mode === 'opponent') {
        const cached = thumbCache.get(item.id);
        if (cached) applyThumb(item.id, slot, cached);
        else setThumb(slot, 'unavailable');
        return;
      }
      if (!readThumbnail || !thumbObserver) { setThumb(slot, 'unavailable'); return; }
      setThumb(slot, 'none');
      visibleThumbs.set(slot, item);
      thumbObserver.observe(slot);
    }

    function queueThumb(item, slot) {
      if (!readThumbnail || thumbsUnsupported || !URLApi || typeof URLApi.createObjectURL !== 'function') {
        setThumb(slot, 'unavailable');
        return;
      }
      const cached = thumbCache.get(item.id);
      if (cached) { applyThumb(item.id, slot, cached); return; }
      setThumb(slot, 'loading');
      if (!thumbPending.has(item.id)) {
        thumbPending.add(item.id);
        thumbQueue.push(item.id);
        pumpThumbs();
      }
    }

    function pumpThumbs() {
      while (!thumbsUnsupported && thumbActive < LIMITS.thumbConcurrency && thumbQueue.length) {
        const id = thumbQueue.shift();
        const gen = thumbGen;
        thumbActive++;
        runThumb(id, gen).finally(function () {
          thumbActive--;
          if (!destroyed) pumpThumbs();
        });
      }
    }

    function markUnsupported() {
      thumbsUnsupported = true;
      thumbQueue.length = 0;
      thumbPending.clear();
      for (const slot of slots.values()) {
        if (slot.isConnected && slot.dataset.thumb === 'loading') setThumb(slot, 'unavailable');
      }
    }

    async function runThumb(id, gen) {
      let result = { status: 'failed' };
      try {
        const blob = await withTimeout(Promise.resolve().then(function () {
          return gen === thumbGen && isOpen && !destroyed ? readThumbnail(id) : null;
        }), LIMITS.thumbTimeoutMs);
        if (gen !== thumbGen || destroyed) return;
        if (blob === null || blob === undefined) {
          result = { status: 'none' };
        } else {
          const type = await validateImageBlob(blob);
          if (gen !== thumbGen || destroyed) return;
          if (type) {
            const url = URLApi.createObjectURL(blob);
            objectUrls.add(url);
            result = { status: 'loaded', url: url };
          }
        }
      } catch (err) {
        if (gen !== thumbGen || destroyed) return;
        const code = errorCode(err);
        if (THUMB_UNSUPPORTED_CODES.indexOf(code) >= 0) { markUnsupported(); return; }
        if (THUMB_NONE_CODES.indexOf(code) >= 0) result = { status: 'none' };
      }
      thumbCache.set(id, result);
      thumbPending.delete(id);
      const slot = slots.get(id);
      if (slot && slot.isConnected) applyThumb(id, slot, result);
    }

    /* ---------- public lifecycle ---------- */
    function open() {
      if (destroyed) return Promise.resolve();
      if (isOpen && (loading || catalog)) return currentLoad || Promise.resolve();
      isOpen = true;
      currentLoad = load();
      return currentLoad;
    }

    function reload() {
      if (destroyed || !isOpen || loading) return currentLoad || Promise.resolve();
      currentLoad = load();
      return currentLoad;
    }

    function close() {
      if (destroyed) return;
      isOpen = false;
      seq++;
      loading = false;
      currentLoad = null;
      resetData();
      resetSelection();
      selO = '';
      setViewState('closed');
      status.className = 'mv-status';
      status.textContent = '';
    }

    function setSession(next) {
      if (destroyed) return;
      const authenticated = !!(next && next.authenticated === true);
      hasReader = authenticated;
      seq++;
      loading = false;
      currentLoad = null;
      resetData();
      resetSelection();
      mode = 'date';
      selO = '';
      if (!isOpen) { setViewState('closed'); status.textContent = ''; return; }
      currentLoad = load();
    }

    function destroy() {
      if (destroyed) return;
      close();
      destroyed = true;
      host.replaceChildren();
    }

    function getState() {
      return Object.freeze({ state: viewState, isOpen: isOpen, loading: loading, destroyed: destroyed });
    }

    return Object.freeze({ open: open, close: close, reload: reload, setSession: setSession, destroy: destroy, getState: getState });
  }

  root.PaluruMatchVideos = Object.freeze({
    create: create,
    normalizePayload: normalizePayload,
    buildCatalog: buildCatalog,
    deriveOpponent: deriveOpponent,
    opponentReading: opponentReading,
    safeWatchUrl: safeWatchUrl,
    linkFromResponse: linkFromResponse,
    directVideoId: directVideoId,
    directThumbUrl: directThumbUrl,
    cleanText: cleanText,
    parseMatchDate: parseMatchDate,
    parsePostedAt: parsePostedAt,
    formatMatchDate: formatMatchDate,
    formatPostedAt: formatPostedAt,
    normalizeStatus: normalizeStatus,
    sniffImageType: sniffImageType,
    validateImageBlob: validateImageBlob,
    STATUS: STATUS,
    LIMITS: LIMITS
  });
})(globalThis);

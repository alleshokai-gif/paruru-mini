const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ui = require('../features/bus/home-route.js');

const epoch = (time) => Date.parse(`2026-09-28T${time}:00+09:00`) / 1000;
function fakeDocument() {
  return { createElement(tagName) { return { tagName, children: [], listeners: {}, dataset: {}, attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    append(...children) { this.children.push(...children); },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    replaceChildren(...children) { this.children = children; } }; } };
}
const renderedText = (node) => [node.textContent || '', ...(node.children || []).flatMap(renderedText)].join(' ');

test('family route source sends the current Firebase token and hides the panel on access denial', async () => {
  const config = fs.readFileSync(require.resolve('../features/bus/config.js'), 'utf8');
  const route = fs.readFileSync(require.resolve('../features/bus/home-route.js'), 'utf8');
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const trains = '/api/bus/trains', home = '/api/bus/home-route', commute = '/api/bus/commute-route';
  for (const [deniedPath, denial] of [[trains, 401], [home, 403], [commute, 403]]) {
    const doc = fakeDocument(), mount = doc.createElement('section'), requests = [];
    doc.querySelector = selector => selector === '#busHomeRouteMount' ? mount : null;
    const ctx = vm.createContext({ document: doc, URL, URLSearchParams,
      PALURU_BUS_GET_AUTH: async () => ({ provider: 'firebase', idToken: `fixture-${requests.length}` }),
      fetch: async (url, options) => {
        assert.equal(options.headers.Authorization, `Bearer fixture-${requests.length}`);
        assert.equal(options.cache, 'no-store');
        assert.equal(options.redirect, 'error');
        requests.push(url.pathname);
        return url.pathname === deniedPath ? { ok: false, status: denial }
          : { ok: true, json: async () => ({ trains: [{ id: 'one', label: 'Trip' }] }) };
      }
    });
    vm.runInContext(config, ctx);
    vm.runInContext(route, ctx);
    ctx.PALURUBusHomeRoute.setActive(true);
    const [toggle, content] = mount.children;
    const [, commutes, choices, status, result] = content.children;
    toggle.listeners.click();
    await settle();
    if (deniedPath === home) {
      const select = choices.children[0].children[0];
      select.value = 'one';
      select.listeners.change();
    }
    if (deniedPath === commute) commutes.children[0].listeners.click();
    await settle();
    assert.deepEqual(requests, deniedPath === trains ? [trains] : [trains, deniedPath]);
    assert.equal(mount.hidden, true);
    assert.equal(content.hidden, true);
    assert.equal(toggle.attributes['aria-expanded'], 'false');
    assert.equal(choices.children.length + result.children.length, 0);
    assert.equal(status.textContent, '');
    ctx.PALURUBusHomeRoute.resetSession();
    assert.equal(mount.hidden, false);
    ctx.PALURU_BUS_GET_AUTH = async () => null;
    await assert.rejects(ctx.PALURU_BUS_HOME_ROUTE_SOURCE.getTrainChoices('university'), /BUS_FAMILY_ACCESS_DENIED/);
    assert.equal(requests.at(-1), deniedPath);
  }
});

test('train choice uses an explicit accessible dropdown rather than GPS inference', () => {
  const doc = fakeDocument(), mount = doc.createElement('div'), selected = [];
  ui.renderTrainChoices(doc, mount, [{ id: 'train-a', label: 'この電車 18:18 登戸着' }],
    (id) => selected.push(id));
  const select = mount.children[0].children[0];
  assert.equal(mount.children[0].tagName, 'label');
  assert.equal(select.tagName, 'select');
  assert.equal(select.children[1].value, 'train-a');
  select.value = 'train-a';
  select.listeners.change();
  assert.deepEqual(selected, ['train-a']);
  const css = fs.readFileSync(require.resolve('../features/bus/home-route.css'), 'utf8');
  assert.match(css, /min-height: 48px/);
  assert.match(css, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.bus-home-route-toggle\s*\{[^}]*text-align: center;/);
  const config = fs.readFileSync(require.resolve('../features/bus/config.js'), 'utf8');
  assert.match(config, /PALURU_BUS_HOME_ROUTE_ENABLED\s*=\s*true/);
  assert.match(config, /\/api\/bus\/trains/);
  assert.match(config, /\/api\/bus\/home-route/);
});

test('user rail choices show source departure and both comparison arrivals with paging', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const selected = [], pages = [];
  ui.renderTrainChoices(doc, mount, [{ id: 'rail-1',
    label: '18:00 玉川学園前発・各駅停車・向ヶ丘遊園18:18着／登戸18:21着',
    sourceStation: '玉川学園前', sourceDeparture: '18:00', trainType: '各駅停車',
    candidateStations: [{ label: '向ヶ丘遊園', stationTime: '18:18', stationTimeSource: 'arrival' },
      { label: '登戸', stationTime: '18:21', stationTimeSource: 'arrival' }] }], (id) => selected.push(id),
  { sample: true, hasPrevious: false, hasNext: true, onPage: (delta) => pages.push(delta) });
  const select = mount.children[1].children[0];
  assert.match(select.children[1].textContent, /玉川学園前 18:00発.*向ヶ丘遊園 18:18着.*登戸 18:21着/);
  select.value = 'rail-1'; select.listeners.change();
  assert.deepEqual(selected, ['rail-1']);
  assert.match(renderedText(mount), /玉川学園前 18:00発.*向ヶ丘遊園 18:18着.*登戸 18:21着/s);
  assert.match(renderedText(mount), /架空列車時刻/);
  assert.equal(mount.children[3].children[0].textContent, '前の5本');
  assert.equal(mount.children[3].children[0].disabled, true);
  assert.equal(mount.children[3].children[1].textContent, '次の5本');
  mount.children[3].children[1].listeners.click();
  assert.deepEqual(pages, [1]);
});

test('previous and next five buttons disable at service-date edges', () => {
  const doc = fakeDocument(), mount = doc.createElement('div'), pages = [];
  const trains = [{ id: 'earlier', label: '前の列車' }];
  ui.renderTrainChoices(doc, mount, trains, () => {},
    { hasPrevious: true, hasNext: false, onPage: (delta) => pages.push(delta) });
  const navigation = mount.children.at(-1);
  assert.equal(navigation.children[0].textContent, '前の5本');
  assert.equal(navigation.children[0].disabled, false);
  assert.equal(navigation.children[1].textContent, '次の5本');
  assert.equal(navigation.children[1].disabled, true);
  navigation.children[0].listeners.click();
  assert.deepEqual(pages, [-1]);
  ui.renderTrainChoices(doc, mount, trains, () => {},
    { hasPrevious: false, hasNext: false, onPage: (delta) => pages.push(delta) });
  assert.ok(mount.children.at(-1).children.every((button) => button.disabled));
});

test('route decision shows station, bus, home arrival and static quality without internal calculation detail', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const option = { stationId: 'mukougaoka', stationLabel: '向ヶ丘遊園駅南口', stationArrivalAt: epoch('18:21'),
    departureAt: epoch('18:27'), provider: 'tokyu', routeLabel: '向０１',
    homeArrivalAt: epoch('18:39'), timingQuality: 'static_only' };
  ui.renderDecision(doc, mount, { status: 'available', fastest: option,
    alternate: { ...option, stationId: 'noborito', stationLabel: '登戸駅', stationArrivalAt: epoch('18:18'),
      departureAt: epoch('18:31'), provider: 'kawasaki', routeLabel: '登０５',
      homeArrivalAt: epoch('18:44'), timingQuality: 'realtime_arrival' },
    differenceMinutes: 5, unavailablePlaces: [] });
  const text = renderedText(mount);
  assert.match(text, /時刻表上の最速候補/);
  assert.match(text, /向ヶ丘遊園で下車.*🚃 向ヶ丘遊園 18:21着.*↓.*🚌 18:27 東急バス 向０１.*乗り場：向ヶ丘遊園駅南口.*↓.*🏠 神木本町 18:39着/s);
  assert.match(text, /登戸で下車.*🚃 登戸 18:18着.*↓.*🚌 18:31 川崎市バス 登０５.*↓.*🏠 神木本町 18:44着/s);
  assert.match(text, /5分差/);
  assert.doesNotMatch(text, /confidence|GPS|lat|lon|sourceId|stationTimeSource|着時刻未提供/);
  const css = fs.readFileSync(require.resolve('../features/bus/home-route.css'), 'utf8');
  assert.match(css, /\.bus-home-route-station\s*\{[^}]*border-radius: 999px/);
  assert.match(css, /\.bus-home-route-option\.is-primary \.bus-home-route-station\s*\{[^}]*font-size: 21px/);
});

test('unknown-arrival boarding options stay separate from recommendations and render beside a fastest result', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const fastest = { stationId: 'noborito', stationLabel: '登戸駅', stationTimeAt: epoch('18:18'),
    boardingAt: epoch('18:26'), departureAt: epoch('18:31'), provider: 'kawasaki', routeLabel: '登０５',
    tripId: 'known-bus', homeArrivalAt: epoch('18:44'), timingQuality: 'static_only', recommendable: true };
  const unknown = { placeId: 'mukougaoka', stationId: 'mukougaoka', stationLabel: '向ヶ丘遊園駅南口',
    boardingAt: epoch('18:25'), departureAt: epoch('18:35'), provider: 'kawasaki', routeLabel: '溝１９',
    tripId: 'unknown-bus', homeArrivalAt: null, timingQuality: 'arrival_unknown', recommendable: false };
  ui.renderDecision(doc, mount, { status: 'partial', fastest, alternate: null,
    differenceMinutes: null, options: [fastest, unknown], unavailableSources: ['tokyu:mukougaoka_to_kibukihoncho'] });
  const text = renderedText(mount);
  assert.match(text, /最速候補（到着時刻判明分）/);
  assert.match(text, /最速候補.*18:31 川崎市バス 登０５.*神木本町 18:44着/s);
  assert.match(text, /到着時刻不明の乗車候補.*18:35 川崎市バス 溝１９.*到着時刻は不明.*最速比較・推薦の対象外/s);
  assert.match(text, /一部の経路情報を取得できませんでした/);
  assert.doesNotMatch(text, /09:00|神木本町 null着/);
});

test('departure-only options remain visible when there is no rankable recommendation', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const unknown = { placeId: 'noborito-normal', stationId: 'noborito', stationLabel: '登戸駅',
    boardingAt: epoch('18:26'), departureAt: epoch('18:31'), provider: 'kawasaki', routeLabel: '登０５',
    tripId: 'unknown-bus', homeArrivalAt: null, timingQuality: 'arrival_unknown', recommendable: false };
  ui.renderDecision(doc, mount, { status: 'insufficient_data', fastest: null, alternate: null,
    options: [unknown], unavailablePlaces: [] });
  assert.match(renderedText(mount), /帰宅時刻を比較できません.*到着時刻不明の乗車候補.*18:31 川崎市バス 登０５.*到着時刻は不明/s);
  assert.doesNotMatch(renderedText(mount), /09:00|神木本町 null着/);
});

test('display-only options reject invalid times, deduplicate trips, sort and cap the list', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const option = (time, tripId) => ({ placeId: 'noborito-normal', stationId: 'noborito',
    stationLabel: '登戸駅', boardingAt: epoch('18:00'), departureAt: epoch(time),
    provider: 'kawasaki', routeLabel: '登０５', tripId, homeArrivalAt: null,
    timingQuality: 'arrival_unknown', recommendable: false });
  const options = [option('18:40', 'bus-40'), option('18:10', 'duplicate'),
    option('18:50', 'bus-50'), option('18:55', 'bus-55'), option('18:20', 'bus-20'), option('18:30', 'bus-30'),
    option('18:11', 'duplicate'), option('18:05', 'invalid-null'),
    { ...option('18:06', 'invalid-nan'), departureAt: NaN },
    { ...option('18:07', 'invalid-string'), departureAt: 'not-a-time' },
    { ...option('18:08', 'invalid-boarding'), boardingAt: epoch('18:09') },
    { ...option('18:09', 'arrival-present'), homeArrivalAt: epoch('18:30') }];
  options[7] = { ...options[7], departureAt: null };
  ui.renderDecision(doc, mount, { status: 'insufficient_data', fastest: null, alternate: null,
    options, unavailablePlaces: [] });
  const text = renderedText(mount);
  assert.match(text, /18:10.*18:20.*18:30.*18:40.*18:50/s);
  assert.match(text, /ほか 1 件は省略しています/);
  assert.equal((text.match(/川崎市バス 登０５/g) || []).length, 5);
  assert.doesNotMatch(text, /09:00|18:11|not-a-time|invalid-null|invalid-nan/);
});

test('JR train choice presents station times as arrivals while preserving departure metadata', () => {
  const doc = fakeDocument(), choice = doc.createElement('div'), result = doc.createElement('div');
  const train = { id: 'jr-4554f',
    label: '15:54 立川発・快速・登戸16:15発／武蔵溝ノ口16:21発',
    sourceStation: '立川', sourceDeparture: '15:54', trainType: '快速',
    railRealtimeState: 'confirmed_delay', delaySeconds: 120,
    candidateStations: [{ label: '登戸', stationTime: '16:15', stationTimeSource: 'departure' },
      { label: '武蔵溝ノ口', stationTime: '16:21', stationTimeSource: 'departure' }] };
  ui.renderTrainChoices(doc, choice, [train], () => {});
  assert.match(choice.children[0].children[0].children[1].textContent,
    /立川 15:54発.*登戸 16:15着.*武蔵溝ノ口 16:21着/);
  choice.children[0].children[0].value = 'jr-4554f';
  choice.children[0].children[0].listeners.change();
  assert.match(renderedText(choice), /登戸 16:15着/);
  assert.match(renderedText(choice), /武蔵溝ノ口 16:21着/);
  assert.match(renderedText(choice), /列車遅延 \+2分・遅延に基づく見込み/);
  assert.doesNotMatch(renderedText(choice), /着時刻未提供|stationTimeSource/);
  assert.equal(train.candidateStations[0].stationTimeSource, 'departure');
  const option = { stationId: 'noborito', stationLabel: '登戸駅', stationTimeAt: epoch('16:17'),
    stationTimeSource: 'departure', railTimingQuality: 'delay_projection',
    departureAt: epoch('16:30'), provider: 'kawasaki', routeLabel: '登０５',
    homeArrivalAt: epoch('16:44'), timingQuality: 'static_only' };
  ui.renderDecision(doc, result, { status: 'available', fastest: option,
    alternate: null, differenceMinutes: null, unavailablePlaces: [] });
  assert.match(renderedText(result), /登戸で下車.*🚃 登戸 16:17着・遅延に基づく見込み/s);
  assert.doesNotMatch(renderedText(result), /着時刻未提供|stationTimeSource/);
  assert.equal(option.stationTimeSource, 'departure');
});

test('rush-transfer option is visible instead of silently dropping a close bus', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  ui.renderDecision(doc, mount, { status: 'available', fastest: {
    placeId: 'noborito-normal', stationId: 'noborito', stationLabel: '登戸駅（生田緑地口）',
    stationTimeAt: epoch('19:54'), departureAt: epoch('20:00'), provider: 'kawasaki',
    routeLabel: '登０５', homeArrivalAt: epoch('20:08'), timingQuality: 'realtime_arrival',
    transferMode: 'rush', transferMinutes: 8, rushTransferMinutes: 6
  }, alternate: null, differenceMinutes: null, unavailablePlaces: [] });
  assert.match(renderedText(mount), /登戸 19:54着.*🏃 急げば間に合う.*🚌 20:00 川崎市バス 登０５.*🏠 神木本町 20:08着/s);
});

test('Musashi-Mizonokuchi decision keeps its rail station distinct from the bus stop', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  ui.renderDecision(doc, mount, { status: 'available', fastest: {
    placeId: 'mizonokuchi', stationId: 'musashi_mizonokuchi', stationLabel: '溝の口駅南口',
    stationTimeAt: epoch('13:04'), stationTimeSource: 'departure',
    departureAt: epoch('13:10'), provider: 'kawasaki', routeLabel: '溝１８',
    homeArrivalAt: epoch('13:17'), timingQuality: 'static_only'
  }, alternate: null, differenceMinutes: null, unavailablePlaces: [] });
  const text = renderedText(mount);
  assert.match(text, /武蔵溝ノ口で下車.*🚃 武蔵溝ノ口 13:04着.*↓.*🚶 溝の口駅南口へ移動.*↓.*🚌 13:10 川崎市バス 溝１８.*乗り場：溝の口駅南口.*↓.*🏠 神木本町 13:17着/s);
});

test('Tamagawa route keeps Noborito as the rail station and highlights the separate walk', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  ui.renderDecision(doc, mount, { status: 'available', fastest: {
    placeId: 'noborito-tamagawa', stationId: 'noborito', stationLabel: '登戸駅多摩川口',
    stationTimeAt: epoch('12:35'), stationTimeSource: 'departure',
    departureAt: epoch('12:48'), provider: 'kawasaki', routeLabel: '登０６',
    homeArrivalAt: epoch('12:59'), timingQuality: 'static_only'
  }, alternate: null, differenceMinutes: null, unavailablePlaces: [] });
  const text = renderedText(mount);
  assert.match(text, /登戸で下車.*多摩川口.*🚃 登戸 12:35着.*↓.*🚶 多摩川口側へ移動.*↓.*🚌 12:48 川崎市バス 登０６.*🏠 神木本町 12:59着/s);
  assert.doesNotMatch(text, /🚃 登戸駅多摩川口/);
});

test('unavailable source warning is visible with insufficient data and no fastest option', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  ui.renderDecision(doc, mount, { status: 'insufficient_data', fastest: null, alternate: null,
    unavailablePlaces: [], unavailableSources: ['tokyu:mukougaoka_to_kibukihoncho'] });
  assert.match(renderedText(mount), /一部の経路情報を取得できませんでした/);
});

test('home route selects the related normal Bus location only from an exact station ID', () => {
  assert.equal(ui.hubForJourney('university'), 'noborito-mukougaoka');
  assert.equal(ui.hubForJourney('high_school', { fastest: { stationId: 'musashi_mizonokuchi' } }),
    'mizonokuchi-minamiguchi');
  assert.equal(ui.hubForJourney('high_school', { fastest: { stationId: 'noborito' } }),
    'noborito-mukougaoka');
  assert.equal(ui.hubForJourney('high_school', { fastest: { stationLabel: '溝の口駅南口' } }), null);
  assert.equal(ui.hubForJourney('high_school', { fastest: null }), null);
});

test('Kazu commute cards prioritize first action, transfer train and home arrival', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  ui.renderCommute(doc, mount, { mode: 'hibiya', firstAction: '千代田線へ', routes: [
    { id: 'chiyoda_odakyu', rank: 1, firstAction: '千代田線へ', durationMinutes: 58,
      homeArrivalAt: epoch('18:26'), steps: [
        { type: 'train', from: '日比谷', to: '代々木上原', line: '千代田線',
          trainType: '各停', destination: '代々木上原', departureAt: epoch('17:34'), stationTimeAt: epoch('17:57') },
        { type: 'transfer', station: '代々木上原', nextLine: '小田急線',
          nextTrainType: '快速急行', nextDestination: '藤沢' },
        { type: 'train', from: '代々木上原', to: '登戸', line: '小田急線',
          trainType: '快速急行', destination: '藤沢', departureAt: epoch('18:02'), stationTimeAt: epoch('18:12') },
        { type: 'bus', provider: 'kawasaki', routeLabel: '登05', platform: '2番', departureAt: epoch('18:16') }
      ] },
    { id: 'jimbocho_denentoshi', rank: 2, firstAction: '三田線へ',
      differenceMinutes: 4, durationMinutes: 62, steps: [] }
  ] });
  const text = renderedText(mount);
  assert.match(text, /いま向かうなら：千代田線/);
  assert.match(text, /17:34 日比谷発.*代々木上原で小田急線 快速急行 藤沢行へ乗換.*18:02 代々木上原発.*🚌 18:16 川崎市バス 登05・2番.*🏠 18:26 神木本町着/s);
  assert.match(text, /\+4分/);
  assert.doesNotMatch(text, /trainId|odpt:|GPS|confidence/);
  const css = fs.readFileSync(require.resolve('../features/bus/home-route.css'), 'utf8');
  assert.match(css, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(css, /bus-home-route-commute-choice[^}]*min-height: 48px/s);
});

test('Kazu through service is clearly distinct from a platform transfer', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  ui.renderCommute(doc, mount, { mode: 'pharmacy', firstAction: '千代田線へ', routes: [{
    rank: 1, firstAction: '千代田線へ', durationMinutes: 44, steps: [
      { type: 'train', from: '日比谷', to: '代々木上原', line: '千代田線',
        trainType: '急行', destination: '唐木田', departureAt: epoch('17:34'), stationTimeAt: epoch('17:57') },
      { type: 'through', station: '代々木上原', nextLine: '小田急線' },
      { type: 'train', from: '代々木上原', to: '登戸', line: '小田急線',
        trainType: '急行', destination: '唐木田', departureAt: epoch('17:58'), stationTimeAt: epoch('18:12') }
    ] }] });
  const text = renderedText(mount);
  assert.match(text, /17:34 日比谷発.*代々木上原から小田急線へ直通（乗換なし）.*17:58 代々木上原発/s);
  assert.doesNotMatch(text, /🚶 代々木上原で/);
});

test('PALURU Bus view mounts the accepted manual train selector with a production source', () => {
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
  const sw = fs.readFileSync(require.resolve('../sw.js'), 'utf8');
  const config = fs.readFileSync(require.resolve('../features/bus/config.js'), 'utf8');
  const hub = fs.readFileSync(require.resolve('../features/bus/hub.js'), 'utf8');
  const preview = fs.readFileSync(require.resolve('../bus/scripts/preview-product-acceptance.js'), 'utf8');
  assert.match(html, /id="busHomeRouteMount"[^>]*hidden/);
  assert.match(html, /features\/bus\/home-route\.js/);
  assert.match(html, /features\/bus\/home-route\.css/);
  assert.match(app, /PALURUBusHomeRoute\?\.setActive\(resolvedView === "bus"\)/);
  assert.match(sw, /versioned\("features\/bus\/home-route\.js"\)/);
  assert.match(sw, /versioned\("features\/bus\/home-route\.css"\)/);
  assert.match(config, /PALURU_BUS_HOME_ROUTE_ENABLED\s*=\s*true/);
  assert.match(config, /PALURU_BUS_POSITION_SHADOW_ENABLED\s*=\s*true/);
  assert.match(hub, /replaceChildren\(rootHeading,.*homeRoute.*locations\)/);
  assert.match(preview, /window\.PALURUBusHomeRoute\?\.setActive\(true\)/);
  assert.doesNotMatch(preview, /nav\.innerHTML/);
});

test('unknown-arrival options retain transfer guidance and rail delay notes', () => {
  const cases = [
    { placeId: 'noborito-tamagawa', stationId: 'noborito', stationLabel: '登戸駅多摩川口',
      station: '登戸', walk: '多摩川口側へ移動', routeLabel: '登０６' },
    { placeId: 'mizonokuchi', stationId: 'musashi_mizonokuchi', stationLabel: '溝の口駅南口',
      station: '武蔵溝ノ口', walk: '溝の口駅南口へ移動', routeLabel: '溝１８' }
  ];
  for (const entry of cases) {
    const doc = fakeDocument(), mount = doc.createElement('div');
    const option = { ...entry, stationTimeAt: epoch('18:18'), stationTimeSource: 'departure',
      railTimingQuality: 'delay_projection', boardingAt: epoch('18:26'),
      departureAt: epoch('18:31'), provider: 'kawasaki', tripId: entry.placeId,
      homeArrivalAt: null, timingQuality: 'arrival_unknown', recommendable: false };
    const original = { ...option };
    ui.renderDecision(doc, mount, { status: 'insufficient_data', fastest: null,
      alternate: null, options: [option], unavailablePlaces: [] });
    const text = renderedText(mount);
    assert.match(text, /帰宅時刻を比較できません.*到着時刻不明の乗車候補/s);
    assert.ok(text.includes(`${entry.station}で下車`));
    assert.ok(text.includes(`乗り場：${entry.stationLabel}`));
    const card = mount.children.find((child) =>
      child.className === 'bus-home-route-option bus-home-route-display-only');
    const railIndex = card.children.findIndex((child) => child.className === 'bus-home-route-rail');
    assert.deepEqual(card.children.slice(railIndex, railIndex + 5).map((child) => child.textContent), [
      `🚃 ${entry.station} 18:18着・遅延に基づく見込み`, '↓', `🚶 ${entry.walk}`, '↓',
      `🚌 18:31 川崎市バス ${entry.routeLabel}`
    ]);
    const badges = card.children[0].children.filter((child) => child.className === 'bus-home-route-area');
    assert.deepEqual(badges.map((child) => child.textContent),
      entry.placeId === 'noborito-tamagawa' ? ['多摩川口'] : []);
    assert.match(text, /到着時刻は不明.*最速比較・推薦の対象外/s);
    assert.doesNotMatch(text, /神木本町 .*着|到着予測|時刻表上の最速候補/);
    assert.deepEqual(option, original);
  }
});



test('arrival difference belongs to the alternate card and requires both known arrivals', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const fastest = {stationId:'noborito', stationLabel:'登戸', departureAt:epoch('18:10'),
    provider:'kawasaki', routeLabel:'A', homeArrivalAt:epoch('18:20'), timingQuality:'static_only'};
  const alternate = {...fastest, routeLabel:'B', homeArrivalAt:epoch('18:25')};
  const render = (other, gap) => {
    ui.renderDecision(doc,mount,{status:'available',fastest,alternate:other,differenceMinutes:gap});
    return mount.children;
  };
  let children = render(alternate,5);
  assert.doesNotMatch(renderedText(children[1]),/5分差/);
  assert.match(renderedText(children[2]),/5分差/);
  assert.equal(children.length,3);
  assert.doesNotMatch(renderedText({children:render({...alternate,homeArrivalAt:null},5)}),/5分差/);
  assert.doesNotMatch(renderedText({children:render(alternate,-1)}),/分差/);
  for (const invalid of [null, undefined, NaN, Infinity, -1, 1e99, '18:25']) {
    assert.doesNotMatch(renderedText({children:render({...alternate,homeArrivalAt:invalid},5)}),/分差/);
    ui.renderDecision(doc,mount,{status:'available',fastest:{...fastest,homeArrivalAt:invalid},
      alternate,differenceMinutes:5});
    assert.doesNotMatch(renderedText(mount),/分差/);
  }
  assert.doesNotMatch(renderedText({children:render({...alternate,homeArrivalAt:epoch('18:19')},5)}),/分差/);
  for (const invalid of [null, NaN, Infinity, -1, '5'])
    assert.doesNotMatch(renderedText({children:render(alternate,invalid)}),/分差/);
});

test('unknown-arrival walking guidance does not imply a rail delay without evidence', () => {
  for (const placeId of ['noborito-tamagawa','mizonokuchi']) {
    const doc=fakeDocument(), mount=doc.createElement('div');
    ui.renderDecision(doc,mount,{status:'insufficient_data',options:[{
      placeId,stationId:'noborito',stationLabel:'架空の乗り場',stationTimeAt:epoch('18:18'),
      departureAt:epoch('18:31'),boardingAt:epoch('18:26'),homeArrivalAt:null,
      timingQuality:'arrival_unknown',recommendable:false
    }]});
    assert.match(renderedText(mount),/🚶/);
    assert.doesNotMatch(renderedText(mount),/遅延に基づく見込み|分差/);
  }
});

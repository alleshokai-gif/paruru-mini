const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ui = require('../features/bus/home-route.js');

const renderDecision = (doc, mount, result) => ui.renderDecision(doc, mount, result, '到着地 A');
const renderCommute = (doc, mount, result) => ui.renderCommute(doc, mount, result, {
  destinationLabel: '到着地 A', railDestinationLabel: '登戸'
});
const epoch = (time) => Date.parse(`2026-09-28T${time}:00+09:00`) / 1000;
function fakeDocument() {
  return { createElement(tagName) { return { tagName, children: [], listeners: {}, dataset: {}, attributes: {},
    classList: { toggle() {} },
    setAttribute(name, value) { this.attributes[name] = value; },
    append(...children) { this.children.push(...children); },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    replaceChildren(...children) { this.children = children; } }; } };
}
const renderedText = (node) => [node.textContent || '', ...(node.children || []).flatMap(renderedText)].join(' ');

test('train choice uses an explicit accessible dropdown rather than GPS inference', () => {
  const doc = fakeDocument(), mount = doc.createElement('div'), selected = [];
  ui.renderTrainChoices(doc, mount, [{ id: 'train-a', label: 'この電車 18:18 駅 E着' }],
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
    label: '18:00 駅 B発・各駅停車・駅 C18:18着／駅 E18:21着',
    sourceStation: '駅 B', sourceDeparture: '18:00', trainType: '各駅停車',
    candidateStations: [{ label: '駅 C', stationTime: '18:18', stationTimeSource: 'arrival' },
      { label: '駅 E', stationTime: '18:21', stationTimeSource: 'arrival' }] }], (id) => selected.push(id),
  { sample: true, hasPrevious: false, hasNext: true, onPage: (delta) => pages.push(delta) });
  const select = mount.children[1].children[0];
  assert.match(select.children[1].textContent, /駅 B 18:00発.*駅 C 18:18着.*駅 E 18:21着/);
  select.value = 'rail-1'; select.listeners.change();
  assert.deepEqual(selected, ['rail-1']);
  assert.match(renderedText(mount), /駅 B 18:00発.*駅 C 18:18着.*駅 E 18:21着/s);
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
  const option = { stationId: 'place_d', stationLabel: 'のりば D', railStationLabel: "駅 C", stationArrivalAt: epoch('18:21'),
    departureAt: epoch('18:27'), provider: 'tokyu', routeLabel: '向０１',
    homeArrivalAt: epoch('18:39'), timingQuality: 'static_only' };
  renderDecision(doc, mount, { status: 'available', fastest: option,
    alternate: { ...option, stationId: 'station_e', stationLabel: '駅 E駅', railStationLabel: "駅 E", stationArrivalAt: epoch('18:18'),
      departureAt: epoch('18:31'), provider: 'kawasaki', routeLabel: '登０５',
      homeArrivalAt: epoch('18:44'), timingQuality: 'realtime_arrival' },
    differenceMinutes: 5, unavailablePlaces: [] });
  const text = renderedText(mount);
  assert.match(text, /時刻表上の最速候補/);
  assert.match(text, /駅 Cで下車.*🚃 駅 C 18:21着.*↓.*🚌 18:27 東急バス 向０１.*乗り場：のりば D.*↓.*🏠 到着地 A 18:39着/s);
  assert.match(text, /駅 Eで下車.*🚃 駅 E 18:18着.*↓.*🚌 18:31 川崎市バス 登０５.*↓.*🏠 到着地 A 18:44着/s);
  assert.match(text, /5分差/);
  assert.doesNotMatch(text, /confidence|GPS|lat|lon|sourceId|stationTimeSource|着時刻未提供/);
  const css = fs.readFileSync(require.resolve('../features/bus/home-route.css'), 'utf8');
  assert.match(css, /\.bus-home-route-station\s*\{[^}]*border-radius: 999px/);
  assert.match(css, /\.bus-home-route-option\.is-primary \.bus-home-route-station\s*\{[^}]*font-size: 21px/);
});

test('unknown-arrival boarding options stay separate from recommendations and render beside a fastest result', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const fastest = { stationId: 'station_e', stationLabel: '駅 E駅', railStationLabel: "駅 E", stationTimeAt: epoch('18:18'),
    boardingAt: epoch('18:26'), departureAt: epoch('18:31'), provider: 'kawasaki', routeLabel: '登０５',
    tripId: 'known-bus', homeArrivalAt: epoch('18:44'), timingQuality: 'static_only', recommendable: true };
  const unknown = { placeId: 'place_d', stationId: 'place_d', stationLabel: 'のりば D', railStationLabel: "駅 C",
    boardingAt: epoch('18:25'), departureAt: epoch('18:35'), provider: 'kawasaki', routeLabel: '溝１９',
    tripId: 'unknown-bus', homeArrivalAt: null, timingQuality: 'arrival_unknown', recommendable: false };
  renderDecision(doc, mount, { status: 'partial', fastest, alternate: null,
    differenceMinutes: null, options: [fastest, unknown], unavailableSources: ['tokyu:place_d_to_kibukihoncho'] });
  const text = renderedText(mount);
  assert.match(text, /最速候補（到着時刻判明分）/);
  assert.match(text, /最速候補.*18:31 川崎市バス 登０５.*到着地 A 18:44着/s);
  assert.match(text, /到着時刻不明の乗車候補.*18:35 川崎市バス 溝１９.*到着時刻は不明.*最速比較・推薦の対象外/s);
  assert.match(text, /一部の経路情報を取得できませんでした/);
  assert.doesNotMatch(text, /09:00|到着地 A null着/);
});

test('departure-only options remain visible when there is no rankable recommendation', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const unknown = { placeId: 'place_b', stationId: 'station_e', stationLabel: '駅 E駅', railStationLabel: "駅 E",
    boardingAt: epoch('18:26'), departureAt: epoch('18:31'), provider: 'kawasaki', routeLabel: '登０５',
    tripId: 'unknown-bus', homeArrivalAt: null, timingQuality: 'arrival_unknown', recommendable: false };
  renderDecision(doc, mount, { status: 'insufficient_data', fastest: null, alternate: null,
    options: [unknown], unavailablePlaces: [] });
  assert.match(renderedText(mount), /帰宅時刻を比較できません.*到着時刻不明の乗車候補.*18:31 川崎市バス 登０５.*到着時刻は不明/s);
  assert.doesNotMatch(renderedText(mount), /09:00|到着地 A null着/);
});

test('display-only options reject invalid times, deduplicate trips, sort and cap the list', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const option = (time, tripId) => ({ placeId: 'place_b', stationId: 'station_e',
    stationLabel: '駅 E駅', boardingAt: epoch('18:00'), departureAt: epoch(time),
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
  renderDecision(doc, mount, { status: 'insufficient_data', fastest: null, alternate: null,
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
    label: '15:54 駅 D発・快速・駅 E16:15発／駅 A16:21発',
    sourceStation: '駅 D', sourceDeparture: '15:54', trainType: '快速',
    railRealtimeState: 'confirmed_delay', delaySeconds: 120,
    candidateStations: [{ label: '駅 E', stationTime: '16:15', stationTimeSource: 'departure' },
      { label: '駅 A', stationTime: '16:21', stationTimeSource: 'departure' }] };
  ui.renderTrainChoices(doc, choice, [train], () => {});
  assert.match(choice.children[0].children[0].children[1].textContent,
    /駅 D 15:54発.*駅 E 16:15着.*駅 A 16:21着/);
  choice.children[0].children[0].value = 'jr-4554f';
  choice.children[0].children[0].listeners.change();
  assert.match(renderedText(choice), /駅 E 16:15着/);
  assert.match(renderedText(choice), /駅 A 16:21着/);
  assert.match(renderedText(choice), /列車遅延 \+2分・遅延に基づく見込み/);
  assert.doesNotMatch(renderedText(choice), /着時刻未提供|stationTimeSource/);
  assert.equal(train.candidateStations[0].stationTimeSource, 'departure');
  const option = { stationId: 'station_e', stationLabel: '駅 E駅', railStationLabel: "駅 E", stationTimeAt: epoch('16:17'),
    stationTimeSource: 'departure', railTimingQuality: 'delay_projection',
    departureAt: epoch('16:30'), provider: 'kawasaki', routeLabel: '登０５',
    homeArrivalAt: epoch('16:44'), timingQuality: 'static_only' };
  renderDecision(doc, result, { status: 'available', fastest: option,
    alternate: null, differenceMinutes: null, unavailablePlaces: [] });
  assert.match(renderedText(result), /駅 Eで下車.*🚃 駅 E 16:17着・遅延に基づく見込み/s);
  assert.doesNotMatch(renderedText(result), /着時刻未提供|stationTimeSource/);
  assert.equal(option.stationTimeSource, 'departure');
});

test('rush-transfer option is visible instead of silently dropping a close bus', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  renderDecision(doc, mount, { status: 'available', fastest: {
    placeId: 'place_b', stationId: 'station_e', stationLabel: 'のりば B', railStationLabel: "駅 E",
    stationTimeAt: epoch('19:54'), departureAt: epoch('20:00'), provider: 'kawasaki',
    routeLabel: '登０５', homeArrivalAt: epoch('20:08'), timingQuality: 'realtime_arrival',
    transferMode: 'rush', transferMinutes: 8, rushTransferMinutes: 6
  }, alternate: null, differenceMinutes: null, unavailablePlaces: [] });
  assert.match(renderedText(mount), /駅 E 19:54着.*🏃 急げば間に合う.*🚌 20:00 川崎市バス 登０５.*🏠 到着地 A 20:08着/s);
});

test('A decision keeps its rail station distinct from the bus stop', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  renderDecision(doc, mount, { status: 'available', fastest: {
    placeId: 'place_c', walkLabel: "南口へ徒歩", stationId: 'station_a', stationLabel: 'のりば C', railStationLabel: "駅 A",
    stationTimeAt: epoch('13:04'), stationTimeSource: 'departure',
    departureAt: epoch('13:10'), provider: 'kawasaki', routeLabel: '溝１８',
    homeArrivalAt: epoch('13:17'), timingQuality: 'static_only'
  }, alternate: null, differenceMinutes: null, unavailablePlaces: [] });
  const text = renderedText(mount);
  assert.match(text, /駅 Aで下車.*🚃 駅 A 13:04着.*↓.*🚶 南口へ徒歩.*↓.*🚌 13:10 川崎市バス 溝１８.*乗り場：のりば C.*↓.*🏠 到着地 A 13:17着/s);
});

test('A separate transfer keeps the rail station and highlights the separate walk', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  renderDecision(doc, mount, { status: 'available', fastest: {
    placeId: 'place_a', walkLabel: "別出口へ徒歩", areaLabel: "別出口", stationId: 'station_e', stationLabel: 'のりば A', railStationLabel: "駅 E",
    stationTimeAt: epoch('12:35'), stationTimeSource: 'departure',
    departureAt: epoch('12:48'), provider: 'kawasaki', routeLabel: '登０６',
    homeArrivalAt: epoch('12:59'), timingQuality: 'static_only'
  }, alternate: null, differenceMinutes: null, unavailablePlaces: [] });
  const text = renderedText(mount);
  assert.match(text, /駅 Eで下車.*別出口.*🚃 駅 E 12:35着.*↓.*🚶 別出口へ徒歩.*↓.*🚌 12:48 川崎市バス 登０６.*🏠 到着地 A 12:59着/s);
  assert.doesNotMatch(text, /🚃 のりば A/);
});

test('unavailable source warning is visible with insufficient data and no fastest option', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  renderDecision(doc, mount, { status: 'insufficient_data', fastest: null, alternate: null,
    unavailablePlaces: [], unavailableSources: ['tokyu:place_d_to_kibukihoncho'] });
  assert.match(renderedText(mount), /一部の経路情報を取得できませんでした/);
});

test('family route selects only the public hub configured for the journey and station', () => {
  assert.equal(ui.hubForJourney({ hubId: 'hub-a' }), 'hub-a');
  const journey = { stationHubs: { station_a: 'hub-a', station_b: 'hub-b' } };
  assert.equal(ui.hubForJourney(journey, { fastest: { stationId: 'station_b' } }), 'hub-b');
  assert.equal(ui.hubForJourney(journey, { fastest: { stationId: 'station_a' } }), 'hub-a');
  assert.equal(ui.hubForJourney(journey, { fastest: { stationLabel: '駅 A' } }), null);
  assert.equal(ui.hubForJourney(journey, { fastest: null }), null);
});

test('commute cards prioritize first action, transfer train and home arrival', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  renderCommute(doc, mount, { mode: 'option_a', firstAction: '千代田線へ', routes: [
    { id: 'corridor_d', rank: 1, firstAction: '千代田線へ', durationMinutes: 58,
      homeArrivalAt: epoch('18:26'), steps: [
        { type: 'train', from: '出発地 A', to: '地点 B', line: '千代田線',
          trainType: '各停', destination: '地点 B', departureAt: epoch('17:34'), stationTimeAt: epoch('17:57') },
        { type: 'transfer', station: '地点 B', nextLine: '小田急線',
          nextTrainType: '快速急行', nextDestination: '藤沢' },
        { type: 'train', from: '地点 B', to: '駅 E', line: '小田急線',
          trainType: '快速急行', destination: '藤沢', departureAt: epoch('18:02'), stationTimeAt: epoch('18:12') },
        { type: 'bus', provider: 'kawasaki', routeLabel: '登05', platform: '2番', departureAt: epoch('18:16') }
      ] },
    { id: 'corridor_a', rank: 2, firstAction: '三田線へ',
      differenceMinutes: 4, durationMinutes: 62, steps: [] }
  ] });
  const text = renderedText(mount);
  assert.match(text, /いま向かうなら：千代田線/);
  assert.match(text, /17:34 出発地 A発.*地点 Bで小田急線 快速急行 藤沢行へ乗換.*18:02 地点 B発.*🚌 18:16 川崎市バス 登05・2番.*🏠 18:26 到着地 A着/s);
  assert.match(text, /\+4分/);
  assert.doesNotMatch(text, /trainId|odpt:|GPS|confidence/);
  const css = fs.readFileSync(require.resolve('../features/bus/home-route.css'), 'utf8');
  assert.match(css, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(css, /bus-home-route-commute-choice[^}]*min-height: 48px/s);
});

test('through service is clearly distinct from a platform transfer', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  renderCommute(doc, mount, { mode: 'rail_only', railOnly: true, firstAction: '千代田線へ', routes: [{
    rank: 1, firstAction: '千代田線へ', durationMinutes: 44, steps: [
      { type: 'train', from: '出発地 A', to: '地点 B', line: '千代田線',
        trainType: '急行', destination: '唐木田', departureAt: epoch('17:34'), stationTimeAt: epoch('17:57') },
      { type: 'through', station: '地点 B', nextLine: '小田急線' },
      { type: 'train', from: '地点 B', to: '駅 E', line: '小田急線',
        trainType: '急行', destination: '唐木田', departureAt: epoch('17:58'), stationTimeAt: epoch('18:12') }
    ] }] });
  const text = renderedText(mount);
  assert.match(text, /17:34 出発地 A発.*地点 Bから小田急線へ直通（乗換なし）.*17:58 地点 B発/s);
  assert.doesNotMatch(text, /🚶 地点 Bで/);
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
    { placeId: 'place_a', stationId: 'station_e', stationLabel: 'のりば A', railStationLabel: "駅 E",
      station: '駅 E', walk: '別出口へ徒歩', routeLabel: '登０６' },
    { placeId: 'place_c', stationId: 'station_a', stationLabel: 'のりば C', railStationLabel: "駅 A",
      station: '駅 A', walk: '南口へ徒歩', routeLabel: '溝１８' }
  ];
  for (const entry of cases) {
    const doc = fakeDocument(), mount = doc.createElement('div');
    const option = { ...entry, railStationLabel: entry.station, walkLabel: entry.walk,
      areaLabel: entry.placeId === 'place_a' ? "別出口" : null,
      stationTimeAt: epoch('18:18'), stationTimeSource: 'departure',
      railTimingQuality: 'delay_projection', boardingAt: epoch('18:26'),
      departureAt: epoch('18:31'), provider: 'kawasaki', tripId: entry.placeId,
      homeArrivalAt: null, timingQuality: 'arrival_unknown', recommendable: false };
    const original = { ...option };
    renderDecision(doc, mount, { status: 'insufficient_data', fastest: null,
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
      entry.placeId === 'place_a' ? ['別出口'] : []);
    assert.match(text, /到着時刻は不明.*最速比較・推薦の対象外/s);
    assert.doesNotMatch(text, /到着地 A .*着|到着予測|時刻表上の最速候補/);
    assert.deepEqual(option, original);
  }
});



test('arrival difference belongs to the alternate card and requires both known arrivals', () => {
  const doc = fakeDocument(), mount = doc.createElement('div');
  const fastest = {stationId: 'station_e', stationLabel:'駅 E', railStationLabel: "駅 E", departureAt:epoch('18:10'),
    provider:'kawasaki', routeLabel:'A', homeArrivalAt:epoch('18:20'), timingQuality:'static_only'};
  const alternate = {...fastest, routeLabel:'B', homeArrivalAt:epoch('18:25')};
  const render = (other, gap) => {
    renderDecision(doc,mount,{status:'available',fastest,alternate:other,differenceMinutes:gap});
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
    renderDecision(doc,mount,{status:'available',fastest:{...fastest,homeArrivalAt:invalid},
      alternate,differenceMinutes:5});
    assert.doesNotMatch(renderedText(mount),/分差/);
  }
  assert.doesNotMatch(renderedText({children:render({...alternate,homeArrivalAt:epoch('18:19')},5)}),/分差/);
  for (const invalid of [null, NaN, Infinity, -1, '5'])
    assert.doesNotMatch(renderedText({children:render(alternate,invalid)}),/分差/);
});

test('unknown-arrival walking guidance does not imply a rail delay without evidence', () => {
  for (const placeId of ['place_a','place_c']) {
    const doc=fakeDocument(), mount=doc.createElement('div');
    renderDecision(doc,mount,{status:'insufficient_data',options:[{
      placeId, walkLabel: 'のりばへ徒歩', stationId: 'station_e',stationLabel:'架空の乗り場', railStationLabel: "駅 E",stationTimeAt:epoch('18:18'),
      departureAt:epoch('18:31'),boardingAt:epoch('18:26'),homeArrivalAt:null,
      timingQuality:'arrival_unknown',recommendable:false
    }]});
    assert.match(renderedText(mount),/🚶/);
    assert.doesNotMatch(renderedText(mount),/遅延に基づく見込み|分差/);
  }
});

test('family transport sends the current Firebase token and handles missing auth and denied membership', async () => {
  const vm = require('node:vm');
  const calls = [];
  let status = 200;
  const root = { URL, URLSearchParams, fetch: async (url, init) => {
    calls.push({ url, init }); return { status, ok: status === 200, json: async () => ({}) };
  } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../features/bus/config.js'), 'utf8'), root);
  const source = root.PALURU_BUS_HOME_ROUTE_SOURCE;
  await assert.rejects(source.getOptions(), /BUS_AUTH_REQUIRED/);
  assert.equal(calls.length, 0);
  source.setAuthProvider(async () => ({ provider: 'firebase', idToken: 'synthetic' }));
  await source.getOptions(); await source.getTrainChoices('university');
  await source.evaluate({ journeyId: 'university', trainId: '2026-09-28:0' });
  await source.evaluateCommute('option_a');
  await source.getHub('fixture-hub');
  await source.getJourney('fixture-journey');
  assert.deepEqual(calls.slice(-2).map(({ url }) => url.pathname), ['/api/bus/family-hub', '/api/bus/family-journey']);
  for (const { url, init } of calls) {
    assert.equal(init.headers.Authorization, 'Bearer synthetic');
    assert.equal(init.cache, 'no-store'); assert.doesNotMatch(url.search, /synthetic/);
  }
  status = 401; await assert.rejects(source.getOptions(), /BUS_AUTH_REQUIRED/);
  status = 403; await assert.rejects(source.getOptions(), /BUS_MEMBER_REQUIRED/);
});

test('selecting a train switches the Hub tab to the fastest station from the loaded journey', async () => {
  const hub = require('../features/bus/hub.js');
  const doc = fakeDocument(), hubMount = doc.createElement('div'), routeMount = doc.createElement('div');
  doc.querySelector = selector => selector === '#busHubMount' ? hubMount : routeMount;
  doc.addEventListener = () => {};
  const stored = [];
  const root = {
    PALURU_BUS_HUB_UI_ENABLED: true, PALURU_BUS_HOME_ROUTE_ENABLED: true,
    PALURU_BUS_HUBS: [{ id: 'public-stop', label: '停留所' }],
    PALURUBus: { createController: () => ({ setActive() {} }) },
    PALURUBusHub: hub, sessionStorage: { setItem: (...args) => stored.push(args) },
    PALURU_BUS_HOME_ROUTE_SOURCE: {
      async getOptions() { return { journeys: [{ id: 'fixture', label: '経路 A', hubId: 'hub-a',
        stationHubs: { station_b: 'hub-b' } }], commutes: [], hubs: [
        { id: 'hub-a', label: '地点 A' }, { id: 'hub-b', label: '地点 B' }
      ] }; },
      async getTrainChoices(id) {
        assert.equal(id, 'fixture'); return { trains: [{ id: 'train', label: '列車 A' }] };
      },
      async evaluate({ journeyId, trainId }) {
        assert.equal(journeyId, 'fixture'); assert.equal(trainId, 'train');
        return { status: 'available', fastest: { stationId: 'station_b', stationLabel: '地点 B' } };
      }
    }
  };
  hub.install(doc, root); ui.install(doc, root);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const tabs = () => hubMount.children[0].children[1].children;
  const selectedTab = () => tabs().find(tab => tab.attributes['aria-selected'] === 'true')?.id;
  try {
    assert.equal(tabs().length, 1);
    hub.setActive(true); ui.setActive(true);
    routeMount.children[0].listeners.click();
    await flush();
    assert.equal(selectedTab(), 'busHubTab-hub-a');
    const select = routeMount.children[1].children[2].children[0].children[0];
    select.value = 'train';
    select.listeners.change();
    await flush();
    assert.equal(selectedTab(), 'busHubTab-hub-b');
    assert.deepEqual(stored, []);
  } finally {
    ui.setActive(false); hub.setActive(false);
  }
  assert.equal(tabs().length, 1);
});

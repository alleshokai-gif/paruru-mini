'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const now = Date.now();
const iso = minutes => new Date(now + minutes * 60000).toISOString();
const keys = ['audit','requests','operations','work','incidents','activity','executions'];
function fixture() {
  return { schema_version:'kaz-paluru-overview-v1',generated_at:iso(0),raw_payload_stored:false,
    sources:Object.fromEntries(keys.map(key => [key,{at:iso(-5),limit_minutes:60}])),
    owner:{count:0,partial:false,checking:0,items:[]},
    requests:Object.fromEntries(['unreceived','running','reported','stalled'].map(key => [key,{count:0,partial:false}])),
    changes:{total:0,items:[]} };
}
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.own = ''; }
  get textContent() { return [this.own,...this.children.map(node => node.textContent)].join(' '); }
  set textContent(value) { this.own = value; this.children = []; }
  appendChild(node) { this.children.push(node); return node; }
  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren(...nodes) { this.own = ''; this.children = nodes; }
  querySelectorAll() { return []; }
  querySelector(selector) { return all(this).find(node => node.className?.split(' ').includes(selector.slice(1))) || null; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(name, handler) { this['on' + name] = handler; }
  after() {}
}
const all = node => [node,...node.children.flatMap(all)];
const headings = node => all(node).filter(n => n.tag === 'h2').map(n => n.own);
const load = (sandbox, name) => vm.runInContext(fs.readFileSync(name,'utf8'),sandbox);
function setup() {
  const document = {createElement(tag) {
    const node = new Node(tag);
    node.focus = () => { document.activeElement = node; };
    return node;
  }};
  const sandbox = vm.createContext({ Date, Intl, URL, document });
  load(sandbox,'features/kaz-os/overview.js');
  return sandbox;
}
test('phone-only overview uses shared type tokens and two equally sized KPI columns', () => {
  const css = fs.readFileSync('features/kaz-os/personal.css', 'utf8');
  const start = css.lastIndexOf('@media (max-width: 768px), (hover: none) and (pointer: coarse) {');
  assert(start >= 0);
  assert.doesNotMatch(css.slice(0, start), /--kaz-(page-title|section-title|kpi):|\.overview-requests\s*\{/);
  const mobile = css.slice(start);
  const shell = fs.readFileSync('style.css', 'utf8');
  assert(shell.includes('@media (max-width: 768px), (hover: none) and (pointer: coarse) {'));
  assert.match(mobile, /#kazOsView,\s*#locationHistory\s*\{[^}]*--kaz-page-title:\s*1\.375rem;[^}]*--kaz-section-title:\s*1rem;[^}]*--kaz-kpi:\s*1\.625rem;/);
  assert.match(mobile, /#kazOsView \.overview-requests\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/);
});
test('owner preview toggles the extra rows and restores button state and focus after render', () => {
  const {KazOverview:api, document} = setup();
  const value = fixture();
  value.owner.count = 7;
  value.owner.items = Array.from({ length: 5 }, () => ({ title: '案件', ask: '要確認', url: null }));
  const host = new Node('main');
  const button = () => host.querySelector('.overview-owner-toggle');
  api.render(host, value, now);

  const first = button();
  assert.equal(first.type, 'button');
  assert.equal(first['aria-expanded'], 'false');
  assert.equal(first.own, 'あと3件を表示');
  const rows = all(host).filter(n => n.className?.includes('overview-row'));
  assert.deepEqual(rows.map(n => n.className.includes('overview-owner-extra')), [false, false, true, true, true]);
  assert.match(host.textContent, /ほか 2件/);
  first.onclick();
  assert.equal(first['aria-expanded'], 'true');
  assert.equal(first.own, 'たたむ');
  assert.equal(document.activeElement, first);

  api.render(host, value, now + 60000);
  const refreshed = button();
  assert.notEqual(refreshed, first);
  assert.equal(refreshed['aria-expanded'], 'true');
  assert.equal(document.activeElement, refreshed);
  refreshed.onclick();
  assert.equal(refreshed['aria-expanded'], 'false');
  assert.equal(refreshed.own, 'あと3件を表示');
  assert.equal(document.activeElement, refreshed);

  for (const count of [2, 1, 0]) {
    value.owner.items.length = count;
    api.render(host, value, now);
    assert.equal(button(), null);
  }
});
test('only a confirmed request zero gets the quiet count class', () => {
  const {KazOverview:api} = setup();
  const value = fixture();
  value.requests.running = { count: 0, partial: true };
  value.requests.reported = { count: null, partial: false };
  value.requests.stalled = { count: 3, partial: true };
  const host = new Node('main');
  api.render(host, value, now);
  const cells = all(host).find(n => n.className?.includes('overview-requests')).children;
  assert.equal(cells.length, 4);
  assert.deepEqual(cells.map(cell => cell.children[1].own), ['0件', '--件', '--件', '3件以上']);
  assert.deepEqual(cells.map(cell => cell.children[1].className.includes('overview-zero')), [true, false, false, false]);
  value.sources.audit.at = iso(-120);
  api.render(host, value, now);
  const stale = all(host).find(n => n.className?.includes('overview-requests')).children;
  assert.equal(stale[1].children[1].own, '--件');
  assert.match(stale[1].children[1].className, /overview-stale/);
  assert.doesNotMatch(stale[1].children[1].className, /overview-zero/);
});
test('strict overview contract rejects malformed fields and disallowed URL shapes', () => {
  const {KazOverview:api} = setup();
  const value = fixture();
  value.owner = {count:2,partial:true,checking:1,items:[
    {title:'架空の確認',ask:'内容を選択',url:'https://github.com/example/example'},
    {title:'架空の記録',ask:'確認',url:null}]};
  assert.equal(api.validate(value),value);
  const invalid = [
    v => v.schema_version = 'other', v => v.raw_payload_stored = true,
    v => v.generated_at = 'yesterday', v => v.generated_at = '2026-02-31T12:00:00Z', v => delete v.sources.audit,
    v => v.sources.audit.at = 0, v => v.sources.audit.limit_minutes = -1,
    v => v.sources.audit.limit_minutes = 1.5, v => v.owner.count = -1,
    v => v.owner.count = '2', v => v.owner.count = 1, v => v.owner.partial = 'false', v => v.owner.checking = null,
    v => v.owner.items = Array(6).fill(v.owner.items[0]), v => v.owner.items[0].ask = {},
    v => v.owner.items[0].url = 'javascript:alert(1)',
    v => v.owner.items[0].url = 'http://github.com/example',
    v => v.owner.items[0].url = 'https://github.com.example.invalid/',
    v => v.owner.items[0].url = 'https://example.invalid/',
    v => v.owner.items[0].url = ['https:', '', 'fixture.slack.com', 'other'].join('/'),
    v => delete v.requests.reported, v => v.requests.running.count = -1,
    v => v.requests.stalled.partial = 0, v => v.changes.total = 1.5,
    v => v.changes.items = [{title:'架空',summary:'更新',at:'bad'}],
    v => v.changes.items = Array(6).fill({title:'架空',summary:'更新',at:null}),
    v => v.extra = 'unexpected',
  ];
  for (const mutate of invalid) {
    const copy = structuredClone(value);
    mutate(copy);
    assert.throws(() => api.validate(copy),/OVERVIEW_CONTRACT_INVALID/);
  }
  value.owner.items[0].url = ['https:', '', 'fixture.slack.com', 'archives', 'synthetic'].join('/');
  assert.equal(api.validate(value),value);
});
test('all synthetic overview harness scenarios have the expected contract', () => {
  const sandbox = setup();
  load(sandbox,'harness/ui240/fixtures.js');
  for (const scenario of sandbox.KazUi240Fixtures.scenarios) {
    const value = sandbox.KazUi240Fixtures.build(scenario,now).overview;
    if (['failed','overview-failed'].includes(scenario)) assert.equal(value.__error,'OVERVIEW_UNAVAILABLE');
    else assert.equal(sandbox.KazOverview.validate(value),value);
  }
});
test('overview direct read uses the v3 host, auth selection and strict validator', async () => {
  const sandbox = setup();
  Object.assign(sandbox,{AbortController,setTimeout,clearTimeout});
  load(sandbox,'features/transport/read-v2.js');
  const transport = sandbox.PALURUReadTransportV2;
  const config = {mode:'DIRECT_V2',baseUrl:'https://legacy.example.invalid',
    v3BaseUrl:'https://v3.example.invalid',routeModes:{overview:'DIRECT_V2'}};
  assert.equal(transport.selectMode(config,{role:'admin'},'overview'),'DIRECT_V2');
  assert.equal(transport.selectMode(config,{role:'member'},'overview'),'GAS');
  let value = fixture(), request;
  const client = transport.create({config,timeoutMs:1000,retryDelayMs:0,
    getAuthEnvelope:async () => ({provider:'firebase',idToken:'synthetic-token'}),
    diagnostics:{requestId:()=> 'synthetic-request',start:(_class,action) => assert.equal(action,'kazOs.overview.get')},
    fetchImpl:async (url,options) => {
      request = {url,method:options.method,cache:options.cache};
      return {ok:true,status:200,json:async()=>value};
    }});
  assert.equal(await client.overview(),value);
  assert.deepEqual(request,{url:'https://v3.example.invalid/v2/read/overview',method:'GET',cache:'no-store'});
  value = {...fixture(),raw_payload_stored:true};
  await assert.rejects(client.overview(),/OVERVIEW_CONTRACT_INVALID/);
  value = fixture();
  Object.assign(sandbox,{
    PALURU_READ_TRANSPORT_V2_CONFIG:config,
    activeMembershipContext:{role:'admin'},
    firebaseAuthService:{getAuthEnvelope:async()=>({provider:'firebase',idToken:'synthetic-token'})},
    isViewAllowed_:() => true, fetch:async()=>({ok:true,status:200,json:async()=>value}),
    transportDiagnostics_:()=>({requestId:()=> 'synthetic-request'}),
    createHomeControlError:code=>Error(code), KAZ_OS_READ_TIMEOUT_MS:1000,KAZ_OS_READ_RETRY_DELAY_MS:0,
  });
  const app = fs.readFileSync('app.js','utf8');
  vm.runInContext(app.slice(app.indexOf('function selectedKazOsReadTransport_('),
    app.indexOf('async function callAuthenticatedShopping_('))
    + app.slice(app.indexOf('async function callAuthenticatedKazOsOverview_('),
      app.indexOf('async function callAuthenticatedKazOsAutonomousWork_(')),sandbox);
  assert.equal(await sandbox.callAuthenticatedKazOsOverview_(),value);
  sandbox.activeMembershipContext.role = 'member';
  await assert.rejects(sandbox.callAuthenticatedKazOsOverview_(),/FORBIDDEN/);
});
test('quiet zero, partial, null, dependency freshness, section order', () => {
  const {KazOverview:api} = setup(), host = new Node('main'), value = fixture();
  api.render(host,value,now);
  assert.deepEqual(headings(host),['判断待ち','依頼の回収状況','今日の変化']);
  assert.match(host.textContent,/判断待ちなし.*0件.*まだありません/s);
  assert(!all(host).some(n => n.className?.includes('overview-attention')));
  value.owner.partial = true;
  value.requests.reported.count = null;
  api.render(host,value,now);
  assert.match(host.textContent,/--件.*一部確認中/);
  assert.match(host.textContent,/報告済み（24時間）.*--件.*件数未確認/);
  value.owner.count = 7;
  value.owner.items = [{title:'架空の判断',ask:'選択',url:null}];
  api.render(host,value,now);
  assert(all(host).some(n => n.className?.includes('overview-attention')));
  value.sources.audit.at = iso(-90);
  value.sources.activity.at = iso(5);
  value.sources.incidents.at = null;
  api.render(host,value,now);
  assert.match(host.textContent,/90分前.*未更新/);
  assert.match(host.textContent,/7件以上.*未更新.*ほか 6件/s);
  assert.match(host.textContent,/未更新 依頼受付.*未受領.*--件.*実行中.*0件/s);
  assert.match(host.textContent,/今日の変化.*未更新.*--件/);
  assert(!all(host).some(n => n.className?.includes('overview-attention')));
  assert(!host.textContent.includes('まだありません'));
});
function navigation({read, dashboard, plan, ai, candidate = true} = {}) {
  const sandbox = setup(), host = new Node('main'), listeners = new Map(), windowListeners = new Map();
  const view = { classList:{contains:() => true},setAttribute(){},addEventListener(){} };
  const work = {id:'synthetic-work',title:'架空の次の行動',state:'DOING',next_action:'資料を読む'};
  const snapshot = {status:'CURRENT',generated_at:iso(0),
    sources:Object.fromEntries(['work','today','calendar'].map(key => [key,{status:'current',valid_until:iso(60)}])),
    work:[work],today:{now:candidate ? [{id:work.id,plan_start:iso(-1),plan_end:iso(60)}] : [],next:[],scheduled:[],confirmations:[]}};
  let nightReads = 0;
  Object.assign(sandbox,{location:{hash:'#kaz-os/today'},setTimeout:() => 1,clearTimeout(){},
    KazWorkTimeFit:{reason:()=>'確認済みの優先順',availability:()=>({confirmed:false,windows:[]})},
    document:{...sandbox.document,hidden:false,getElementById:id => id === 'kazPersonalContent' ? host : id === 'kazOsView' ? view : null,
      querySelectorAll:()=>[],addEventListener:(name,handler)=>listeners.set(name,handler)},
    window:{addEventListener:(name,handler)=>windowListeners.set(name,handler),scrollTo(){}},
  });
  load(sandbox,'features/kaz-os/autonomous-work.js');
  load(sandbox,'features/kaz-os/navigation.js');
  listeners.get('paruru:authenticated')({detail:{
    context:{role:'admin',allowedViews:['kaz-os']},
    kazOsOverviewApi:read || (async () => fixture()),
    kazOsTodayApi:plan || (async () => null),
    kazOsV3DashboardApi:dashboard || (async () => snapshot),
    kazOsAiProgressStatusApi:async () => ({status:'not_recorded'}),
    kazOsAiEngineApi:ai || (async () => ({judgments:[]})),
    kazOsAutonomousWorkApi:async () => {nightReads++;},
  }});
  return {sandbox,host,listeners,windowListeners,nightReads:()=>nightReads};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('overview failure does not suppress the existing selection; today never contains night or action controls', async () => {
  const env = navigation({read:async () => {throw Error('fixture unavailable');}});
  await tick();
  assert.match(env.host.textContent,/概要を取得できませんでした.*--件/s);
  assert.deepEqual(headings(env.host),['判断待ち','依頼の回収状況','今日の変化','次にやること']);
  assert.equal(all(env.host).find(n => n.className === 'overview-next').href,'#kaz-os/work/synthetic-work');
  assert.equal(env.nightReads(),0);
  assert.doesNotMatch(env.host.textContent,/AIが進めた仕事|今、何をする？|候補なし/);
});
test('zero candidate and loading leave next section absent; overview can arrive before planner', async () => {
  const pending = () => new Promise(()=>{});
  const loading = navigation({dashboard:pending,plan:pending});
  await tick();
  assert.match(loading.host.textContent,/判断待ちなし/);
  assert(!headings(loading.host).includes('次にやること'));
  const empty = navigation({candidate:false});
  await tick();
  assert(!headings(empty.host).includes('次にやること'));
  const aiLoading = navigation({ai:pending});
  await tick();
  assert(!headings(aiLoading.host).includes('次にやること'));
  const failed = navigation({dashboard:async () => { throw Error('synthetic'); }});
  await tick();
  assert.match(failed.host.textContent,/次にやること.*候補を確認できませんでした/s);
  const overviewLoading = navigation({read:pending});
  await tick();
  assert(headings(overviewLoading.host).includes('次にやること'));
});
test('late read cannot populate a navigated, locked or hidden view', async () => {
  for (const change of [
    env => {env.sandbox.location.hash='#kaz-os/work/synthetic-work';},
    env => env.listeners.get('kaz-os:locked')(),
    env => {env.sandbox.document.hidden=true;env.listeners.get('visibilitychange')();},
  ]) {
    let finish;
    const env = navigation({read:()=>new Promise(resolve=>{finish=resolve;}),dashboard:()=>new Promise(()=>{})});
    change(env);
    finish(fixture());
    await tick();
    assert(!env.host.textContent.includes('判断待ちなし'));
  }
});
test('night work before the scheduled start is quiet; once started unknown stays visible', async () => {
  const sandbox = setup();
  load(sandbox,'features/kaz-os/autonomous-work.js');
  for (const [hour,status,lost] of [['20','scheduled'],['23','unknown'],['20','scheduled',true]]) {
    const host = new Node('main');
    const view = {schema_version:'kaz-autonomous-view-v1',raw_payload_stored:false,status:'no_results',
      run:null,as_of:'2026-12-22T'+hour+':30:00+09:00',night_runs:[],partial_progress:[],
      night_attempts:[],night_execution:{day:'2026-12-22',status,reason:null},...(lost ? {partial_progress_unavailable:true} : {})};
    await sandbox.KazAutonomousWork.append(host,{read:async()=>view,current:()=>true});
    const brief = all(host).find(n => n.dataset.autonomousBrief);
    if (status === 'scheduled' && !lost) {
      assert.match(host.textContent,/開始前/);
      assert.doesNotMatch(host.textContent,/未確認/);
      assert.equal(brief.dataset.tone,undefined);
    } else {
      assert.match(host.textContent,/未確認/);
      assert.equal(brief.dataset.tone,'warn');
    }
  }
});

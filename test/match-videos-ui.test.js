'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../features/match-videos/page.js'),'utf8');
const context={Blob,Uint8Array,Date,URL};vm.runInNewContext(source,context);const ui=context.PaluruMatchVideos;
function row(id,extra={}) {return {id,tournamentId:'fixture-cup-a',tournamentLabel:'架空大会A',matchId:'fixture-match-a',matchLabel:'架空チーム同士',matchDate:null,postedAt:'2026-01-10',partLabel:'架空前半',classificationStatus:'match_identified',...extra};}
test('only shared non-null tournament and match IDs group parts; known opponent is not match identity',()=>{
  const data=ui.normalizePayload({items:[row('fixture-1'),row('fixture-2',{partLabel:'架空後半'}),
    row('fixture-3',{matchId:null}),row('fixture-4',{matchId:null}),row('fixture-5',{tournamentId:'fixture-cup-b'})]});
  const catalog=ui.buildCatalog(data.items),a=catalog.tournaments[0],b=catalog.tournaments[1];
  assert.equal(a.matches.length,1);assert.equal(a.matches[0].parts.length,2);
  assert.equal(a.cards.filter(c=>c.kind==='single').length,2);
  assert.equal(a.cards.filter(c=>c.kind==='single').every(c=>c.parts.length===1),true);
  assert.equal(b.matches[0].parts.length,1,'same match id in a different cup is separate');
});
test('legacy rows (no additive fields) keep dates, unknown status and duplicate problems explicit',()=>{
  const result=ui.normalizePayload({items:[row('fixture-upload'),row('fixture-upload'),row('fixture-unknown',{classificationStatus:'unknown-new-value'})]});
  assert.equal(result.items.length,2);assert.equal(result.invalidCount,1);
  assert.equal(result.items[0].matchDate,null);assert.equal(result.items[1].status,'unclassified');
  assert.equal(result.items[0].direct,false);assert.equal(result.items[0].watchUrl,null);assert.equal(result.items[0].thumbUrl,null);
  assert.equal(ui.parseMatchDate('2026-02-30'),null);
  assert.doesNotMatch(ui.formatPostedAt('2026-01-10'),/00:00|09:00/);
  assert.equal(ui.normalizeStatus('tournament_only'),'tournament_only');assert.equal(ui.normalizeStatus('match_identified'),'match_identified');
});
test('unsafe links never become a YouTube destination',()=>{
  for(const url of ['javascript:alert(1)','https://youtube.com.invalid.example/watch?v=fixture','https://www.youtube.com/redirect?q=fixture','https://user:pass@www.youtube.com/watch?v=fixture','http://www.youtube.com/watch?v=fixture'])assert.equal(ui.safeWatchUrl(url),null);
  assert.equal(ui.linkFromResponse({other:'synthetic'}),null);
});
test('image MIME and signature must agree; SVG and oversize data are rejected',async()=>{
  const png=Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0]);
  assert.equal(await ui.validateImageBlob(new Blob([png],{type:'image/png'})),'image/png');
  assert.equal(await ui.validateImageBlob(new Blob([png],{type:'image/jpeg'})),null);
  assert.equal(await ui.validateImageBlob(new Blob(['<svg/>'],{type:'image/svg+xml'})),null);
  assert.equal(await ui.validateImageBlob(new Blob([new Uint8Array(ui.LIMITS.thumbBytes+1)],{type:'image/png'})),null);
});
test('component has no network, persistence, embedding or HTML injection primitives',()=>{
  assert.doesNotMatch(source,/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|caches\s*\.|\.innerHTML\s*=|createElement\(['"]iframe/);
});

/* ---------- compact (direct) mode: minimal fake DOM, fictional data only ---------- */
class N {
  constructor(tag,doc){this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.parentNode=null;this.dataset={};this.attrs={};this.listeners={};this.className='';this._t='';}
  get textContent(){return this._t+this.children.map(c=>c.textContent).join('');}
  set textContent(v){this.replaceChildren();this._t=String(v);}
  append(...ns){for(const n of ns){if(n.isFrag){const kids=[...n.children];n.children=[];this.append(...kids);continue;}
    if(n.parentNode)n.parentNode.children.splice(n.parentNode.children.indexOf(n),1);n.parentNode=this;this.children.push(n);}}
  appendChild(n){this.append(n);return n;}
  replaceChildren(...ns){for(const c of this.children)c.parentNode=null;this.children=[];this._t='';this.append(...ns);}
  setAttribute(k,v){this.attrs[k]=String(v);}
  addEventListener(t,f){(this.listeners[t]??=[]).push(f);}
  dispatch(t){for(const f of this.listeners[t]||[])f({type:t});}
  focus(){this.ownerDocument.activeElement=this;}
  contains(n){for(let x=n;x;x=x.parentNode)if(x===this)return true;return false;}
  get isConnected(){let x=this;while(x.parentNode)x=x.parentNode;return !!x.isRoot;}
  get options(){return this.children.filter(c=>c.tagName==='OPTION');}
  all(pred){const out=[],walk=n=>{for(const c of n.children){if(pred(c))out.push(c);walk(c);}};walk(this);return out;}
}
const observers=[];
class FakeIO{constructor(cb){this.cb=cb;this.targets=new Set();observers.push(this);}
  observe(t){this.targets.add(t);}unobserve(t){this.targets.delete(t);}disconnect(){this.targets.clear();}
  fire(ts){this.cb(ts.map(target=>({target,isIntersecting:true})));}}
const domCtx={Blob,Uint8Array,Date,URL,IntersectionObserver:FakeIO,setTimeout,clearTimeout,Promise};
vm.runInNewContext(source,domCtx);const dui=domCtx.PaluruMatchVideos;
const vid=i=>'fx'+String(i).padStart(9,'0');
const W=v=>'https://www.youtube.com/watch?v='+v,T=v=>'https://i.ytimg.com/vi/'+v+'/mqdefault.jpg';
const tick=()=>new Promise(r=>setTimeout(r,5));
function directRows(n){return Array.from({length:n},(_,i)=>{const v=vid(i);
  const t=i%5===4?null:'fixture-cup-'+(i%2),m=t&&i%3!==0?'fixture-match-'+(i%4):null;
  return {id:'fixture-'+i,tournamentId:t,tournamentLabel:t?'架空大会'+(i%2):null,matchId:m,matchLabel:m?'架空試合'+(i%4):null,
    matchDate:null,postedAt:'2026-01-10',partLabel:'架空'+i,classificationStatus:m?'match_identified':t?'tournament_only':'unclassified',
    watchUrl:W(v),thumbnailUrl:T(v)};});}
function mount(items,extra={}){
  const doc={activeElement:null};doc.createElement=t=>new N(t,doc);doc.createDocumentFragment=()=>Object.assign(new N('#f',doc),{isFrag:true});
  const host=new N('div',doc);host.isRoot=true;const calls={read:0,link:0,thumb:0};
  const view=dui.create({root:host,read:extra.read||(async()=>{calls.read++;return {items};}),
    getLink:async()=>{calls.link++;return W(vid(999));},readThumbnail:async id=>{calls.thumb++;return extra.readThumbnail?.(id) ?? null;}});
  view.setSession({authenticated:true,allowed:true});
  return {host,view,calls,io:observers.at(-1),
    anchors:()=>host.all(n=>n.tagName==='A'),imgs:()=>host.all(n=>n.tagName==='IMG'),
    slots:()=>host.all(n=>n.className==='mv-thumb'),buttons:t=>host.all(n=>n.tagName==='BUTTON'&&n.textContent.startsWith(t))};
}
function expandAll(m){for(let b;(b=m.buttons('さらに表示')[0]);)b.dispatch('click');}

function fixtureCatalog() {
  const fixtures = [
    ['2026-12-11', '架空動画 1', 'A', '古い試合'],
    [null, '日付なし ②', null, null],
    ['2026-12-13', '架空動画 ③', 'B', '新しい試合'],
    ['2026-12-12', '架空動画 1', 'B', '古い試合'],
    ['2026-12-13', '架空動画 ①', 'B', '新しい試合'],
    ['2026-12-13', '架空動画 ② 後半', 'B', '新しい試合'],
    ['2026-12-13', '架空動画 ② 前半', 'B', '新しい試合'],
    ['2026-12-11', '架空動画 10', 'A', '古い試合'],
    ['2026-12-11', '架空動画 2', 'A', '古い試合'],
    ['2026-12-14', '架空大会のみの動画', 'A', null],
    ['2026-12-12', '架空練習戦の動画', null, '練習戦'],
    [null, '日付なし ①', null, null],
    ['2026-12-11', '番号なしの動画B', 'A', '古い試合'],
    ['2026-12-11', '番号なしの動画A', 'A', '古い試合']
  ];
  return directRows(fixtures.length).map((item, i) => {
    const [date, title, cup, match] = fixtures[i];
    return {
      ...item,
      matchDate: i === 4 ? null : date,
      playedOn: i === 4 ? date : undefined,
      partLabel: title,
      tournamentId: cup,
      tournamentLabel: cup ? '架空大会' + cup : null,
      matchId: match,
      matchLabel: match,
      classificationStatus: match ? 'match_identified' : cup ? 'tournament_only' : 'unclassified'
    };
  });
}

const withClass = (root, name) => root.all(node => node.className.split(' ').includes(name));
const texts = nodes => nodes.map(node => node.textContent);

test('chronological is the default and lists dates newest first, with numbered same-day videos and undated catalog order', async () => {
  const items = fixtureCatalog();
  const m = mount(items);
  await m.view.open();
  assert.equal(m.buttons('時系列')[0].attrs['aria-pressed'], 'true');
  assert.equal(m.buttons('試合別')[0].attrs['aria-pressed'], 'false');
  assert.ok(m.host.all(n => n.name === 'matchVideosTournament')[0].parentNode.hidden);
  assert.deepEqual(texts(m.host.all(n => n.tagName === 'H2')), [
    '2026/12/14', '2026/12/13', '2026/12/12', '2026/12/11', '日付不明'
  ]);
  assert.deepEqual(m.anchors().map(a => a.href), [9, 4, 6, 5, 2, 3, 10, 0, 8, 7, 12, 13, 1, 11].map(i => items[i].watchUrl));
  const labels = texts(withClass(m.host, 'mv-part-label'));
  const contexts = texts(withClass(m.host, 'mv-part-meta'));
  assert.equal(contexts[labels.indexOf('架空動画 ①')], '架空大会B / 新しい試合');
  assert.equal(contexts[labels.indexOf('架空大会のみの動画')], '架空大会A');
  assert.equal(contexts[labels.indexOf('架空練習戦の動画')], '練習戦');
  assert.equal(contexts[labels.indexOf('日付なし ①')], '未分類');
  assert.equal(withClass(m.host, 'mv-status')[0].textContent, '動画 全' + items.length + '本');
});

test('match mode shows newest tournaments and matches, counts and unassigned rows using the same catalog', async () => {
  const items = fixtureCatalog();
  const m = mount(items);
  await m.view.open();
  const toggle = m.buttons('試合別')[0];
  toggle.dispatch('click');
  assert.equal(toggle.attrs['aria-pressed'], 'true');
  const [cupB, cupA, unassigned] = withClass(m.host, 'mv-tournament');
  assert.deepEqual(texts(withClass(m.host, 'mv-tournament-title')), ['架空大会B', '架空大会A', '大会未分類の動画']);
  assert.match(withClass(cupB, 'mv-tournament-meta')[0].textContent, /動画 5本/);
  assert.match(withClass(cupA, 'mv-tournament-meta')[0].textContent, /試合未確定 1本.*動画 6本/);
  assert.match(withClass(unassigned, 'mv-tournament-meta')[0].textContent, /動画 3本/);
  assert.deepEqual(texts(withClass(cupB, 'mv-match-title')), ['新しい試合', '古い試合']);
  assert.deepEqual(texts(withClass(cupB, 'mv-match-count')), ['動画 4本', '動画 1本']);
  assert.deepEqual(texts(withClass(cupB, 'mv-part-label')).slice(0, 4), [
    '架空動画 ①', '架空動画 ② 前半', '架空動画 ② 後半', '架空動画 ③'
  ]);
  assert.match(cupA.textContent, /架空大会のみの動画/);
  assert.deepEqual(texts(withClass(unassigned, 'mv-part-label')), ['架空練習戦の動画', '日付なし ②', '日付なし ①']);
  assert.deepEqual(texts(withClass(unassigned, 'mv-match-count')), ['動画 1本', '動画 1本', '動画 1本']);
  assert.equal(m.anchors().length, items.length);
  assert.equal(withClass(m.host, 'mv-status')[0].textContent, '動画 全' + items.length + '本');

  const tSelect = m.host.all(n => n.name === 'matchVideosTournament')[0];
  const mSelect = m.host.all(n => n.name === 'matchVideosMatch')[0];
  assert.equal(tSelect.parentNode.hidden, false);
  tSelect.value = 't0';
  tSelect.dispatch('change');
  assert.equal(m.anchors().length, 5);
  mSelect.value = 'm1';
  mSelect.dispatch('change');
  assert.equal(m.anchors().length, 1);
  assert.equal(withClass(m.host, 'mv-status')[0].textContent, '動画 全' + items.length + '本 · 絞り込み 1本');

  m.buttons('時系列')[0].dispatch('click');
  assert.ok(tSelect.parentNode.hidden && mSelect.parentNode.hidden);
  assert.equal(m.anchors().length, items.length);
  assert.equal(withClass(m.host, 'mv-status')[0].textContent, '動画 全' + items.length + '本');
  toggle.dispatch('click');
  assert.equal(m.anchors().length, 1, 'match filter is kept in memory when switching modes');
  m.io.fire(m.slots());
  await tick();
  assert.deepEqual(m.calls, { read: 1, link: 0, thumb: 0 });
});

test('titles with only half markers order front before back within a day and a match', async () => {
  const items = [
    row('fixture-back', { matchDate: '2026-12-13', partLabel: '架空後半' }),
    row('fixture-front', { matchDate: '2026-12-13', partLabel: '架空前半' })
  ];
  const m = mount(items);
  await m.view.open();
  assert.deepEqual(texts(withClass(m.host, 'mv-part-label')), ['架空前半', '架空後半']);
  m.buttons('試合別')[0].dispatch('click');
  assert.deepEqual(texts(withClass(m.host, 'mv-part-label')), ['架空前半', '架空後半']);
  assert.deepEqual(m.calls, { read: 1, link: 0, thumb: 0 });
});

test('opponent derivation keeps original names and notes while normalizing only the grouping key', () => {
  assert.deepEqual({ ...ui.deriveOpponent('　vs 架空Ａ 高校（要確認）　') }, {
    kind: 'school', key: '架空A', name: '架空Ａ 高校', note: '要確認'
  });
  for (const label of ['VS架空A高等学校', 'ｖｓ　架空Ａ高', 'ＶＳ架空A']) {
    assert.equal(ui.deriveOpponent(label).key, '架空A');
  }
  assert.equal(ui.deriveOpponent('VS 架空A高校 (架空注記)').note, '架空注記');
  assert.equal(ui.deriveOpponent('vs架空A高校部').key, '架空A高校部');
  assert.deepEqual({ ...ui.deriveOpponent(' 紅白戦　') }, {
    kind: 'red-white', key: '紅白戦', name: '紅白戦', note: ''
  });
  for (const label of [null, '', '架空A高校', 'vs（要確認）']) {
    assert.equal(ui.deriveOpponent(label).name, '対戦相手不明');
  }
});

function opponentFixture() {
  const fixtures = [
    ['2026-10-12', '旧', 'VS架空Ａ高', '架空動画 ①'],
    ['2026-12-13', '新', 'vs架空A高校（要確認）', '架空動画 ② 後半'],
    ['2026-12-13', '新', 'vs架空A高校', '架空動画 ② 前半'],
    ['2026-12-13', '新', 'vs架空A高校', '架空動画 ①'],
    ['2026-12-15', '新', '紅白戦', '架空紅白戦'],
    [null, null, null, '架空未分類'],
    ['2026-12-16', '旧', '架空親善試合', '架空対戦表記なし'],
    ['2026-12-11', '旧', 'vs架空B高等学校', '架空B動画']
  ];
  return directRows(fixtures.length).map((item, i) => {
    const [date, cup, matchLabel, partLabel] = fixtures[i];
    return { ...item, matchDate: date, tournamentId: cup, tournamentLabel: cup && '架空大会' + cup,
      matchId: cup && 'fixture-opponent-match-' + i, matchLabel, partLabel };
  });
}

test('opponent mode groups across dates and tournaments, with all videos counted and special groups last', async () => {
  const items = opponentFixture();
  const catalog = ui.buildCatalog(ui.normalizePayload({ items }).items);
  assert.equal(catalog.opponents.reduce((sum, group) => sum + group.cards.length, 0), catalog.videoCount);
  assert.equal(catalog.videoCount, items.length);
  const m = mount(items);
  await m.view.open();
  assert.deepEqual(texts(withClass(m.host, 'mv-modes')[0].children), ['時系列', '試合別', '対戦相手別']);
  m.buttons('対戦相手別')[0].dispatch('click');
  assert.deepEqual(withClass(m.host, 'mv-modes')[0].children.map(b => b.attrs['aria-pressed']), ['false', 'false', 'true']);
  assert.ok(m.host.all(n => n.tagName === 'SELECT' && n.name !== 'matchVideosOpponent').every(n => n.parentNode.hidden));
  assert.deepEqual(texts(withClass(m.host, 'mv-tournament-title')), ['架空A高校', '架空B高等学校', '紅白戦', '対戦相手不明']);
  assert.deepEqual(texts(withClass(m.host, 'mv-tournament-meta')), [
    '動画 4本 · 12/13・10/12 · 架空大会新・架空大会旧',
    '動画 1本 · 12/11 · 架空大会旧',
    '動画 1本 · 12/15 · 架空大会新',
    '動画 2本 · 12/16・日付不明 · 架空大会旧'
  ]);
  assert.deepEqual(m.anchors().map(a => a.href), [3, 2, 1, 0, 7, 4, 6, 5].map(i => items[i].watchUrl));
  assert.deepEqual(texts(withClass(m.host, 'mv-opponent-note')), ['要確認']);
  assert.equal(withClass(m.host, 'mv-status')[0].textContent, '動画 全8本');
});

test('opponent dropdown: all first, read schools in reading order, unread after, specials last; selection newest first', async () => {
  // Synthetic names and readings only. The reading order deliberately differs from the code-point order of the names.
  const reading = { '架空A高校': 'んんん', '架空B高等学校': 'あああ' };
  const items = opponentFixture().map(item => {
    const key = (item.matchLabel || '').includes('架空A') ? '架空A高校' : (item.matchLabel || '').includes('架空B') ? '架空B高等学校' : null;
    return { ...item, opponentReading: key ? reading[key] : null };
  });
  items.push({ ...items[7], id: 'fixture-unread', matchLabel: 'vs架空C高校', matchDate: '2026-12-01', opponentReading: null,
    watchUrl: 'https://www.youtube.com/watch?v=fx000000099', thumbnailUrl: 'https://i.ytimg.com/vi/fx000000099/mqdefault.jpg' });
  const m = mount(items);
  await m.view.open();
  const select = m.host.all(n => n.name === 'matchVideosOpponent')[0];
  assert.equal(select.parentNode.children[0].textContent, '対戦相手');
  assert.equal(select.parentNode.hidden, true);
  assert.equal(m.host.all(n => n.type === 'search').length, 0, 'no free-text search');
  m.buttons('対戦相手別')[0].dispatch('click');
  assert.equal(select.parentNode.hidden, false);
  assert.deepEqual(texts(select.options), ['すべての対戦相手（9本）', '架空B高等学校（1本）', '架空A高校（4本）', '架空C高校（1本）', '紅白戦（1本）', '対戦相手不明（2本）']);
  const headings = () => texts(withClass(m.host, 'mv-tournament-title'));
  assert.deepEqual(headings(), ['架空B高等学校', '架空A高校', '架空C高校', '紅白戦', '対戦相手不明']);
  const choose = i => { select.value = select.options[i].value; select.dispatch('change'); };
  choose(2);
  assert.deepEqual(headings(), ['架空A高校']);
  assert.deepEqual(m.anchors().map(a => a.href), [3, 2, 1, 0].map(i => items[i].watchUrl), 'newest match first');
  choose(4);
  assert.deepEqual(headings(), ['紅白戦']);
  choose(5);
  assert.deepEqual(headings(), ['対戦相手不明']);
  assert.equal(withClass(m.host, 'mv-status')[0].textContent, '動画 全9本');
  choose(0);
  assert.equal(headings().length, 5);
  m.io.fire(m.slots());
  m.buttons('試合別')[0].dispatch('click');
  assert.equal(select.parentNode.hidden, true);
  m.buttons('時系列')[0].dispatch('click');
  m.buttons('対戦相手別')[0].dispatch('click');
  assert.equal(m.anchors().length, 9);
  await tick();
  assert.deepEqual(m.calls, { read: 1, link: 0, thumb: 0 });
});

test('a school is ordered by reading only with one confirmed reading; invalid or conflicting readings are not guessed', () => {
  const mk = (id, label, r, date) => row(id, { matchLabel: label, matchDate: date, opponentReading: r });
  const items = [mk('f1', 'vs架空甲', 'こう', '2026-01-01'), mk('f2', 'vs架空乙', 'おつ', '2026-01-02'),
    mk('f3', 'vs架空丙', 'へい', '2026-01-03'), mk('f4', 'vs架空丙', 'ひのえ', '2026-01-04'),
    mk('f5', 'vs架空丁', 'テイ', '2026-01-05'), mk('f6', 'vs架空戊', 'ぼ', '2026-01-06'), mk('f7', 'vs架空戊', null, '2026-01-07')];
  const order = [...ui.buildCatalog(ui.normalizePayload({ items }).items).opponents.map(o => o.title)];
  assert.deepEqual(order.slice(0, 2), ['架空乙', '架空甲']);
  assert.deepEqual(new Set(order.slice(2)), new Set(['架空丙', '架空丁', '架空戊']), 'conflict / non-hiragana / partially unread stay after');
});

test('pagination shows special group headings and keeps their videos reachable', async () => {
  const school = directRows(22).map(item => ({ ...item, matchLabel: 'vs架空A高校' }));
  const items = [...school, row('fixture-red', { matchLabel: '紅白戦' }), row('fixture-unknown', { matchLabel: null })];
  const m = mount(items);
  await m.view.open();
  m.buttons('対戦相手別')[0].dispatch('click');
  assert.deepEqual(texts(withClass(m.host, 'mv-tournament-title')), ['架空A高校', '紅白戦', '対戦相手不明']);
  assert.equal(withClass(m.host, 'mv-part').length, 20);
  expandAll(m);
  assert.equal(withClass(m.host, 'mv-part').length, items.length);
  m.io.fire(m.slots());
  await tick();
  assert.deepEqual(m.calls, { read: 1, link: 0, thumb: 0 });
});

test('switching to opponent mode drops queued legacy thumbnail reads', async () => {
  const items = Array.from({ length: 5 }, (_, i) => row('fixture-legacy-' + i, { matchLabel: 'vs架空A高校' }));
  let release;
  const inFlight = new Promise(resolve => { release = resolve; });
  const m = mount(items, { readThumbnail: () => inFlight });
  await m.view.open();
  m.io.fire(m.slots());
  await tick();
  assert.equal(m.calls.thumb, ui.LIMITS.thumbConcurrency);
  m.buttons('対戦相手別')[0].dispatch('click');
  m.io.fire(m.slots());
  release(null);
  await tick();
  assert.deepEqual(m.calls, { read: 1, link: 0, thumb: ui.LIMITS.thumbConcurrency });
});

test('empty catalog shows the received count of zero', async () => {
  const m = mount([]);
  await m.view.open();
  assert.equal(withClass(m.host, 'mv-status')[0].textContent, '動画 全0本');
});

test('direct field validation: strict canonical watch URL and same-id mqdefault only',()=>{
  const v=vid(1);
  assert.equal(dui.directVideoId(W(v)),v);
  for(const bad of ['http://www.youtube.com/watch?v='+v,'https://youtube.com/watch?v='+v,'https://youtu.be/'+v,W(v)+'&t=1',
    W('short'),'https://www.youtube.com.example/watch?v='+v,' '+W(v),null,42])assert.equal(dui.directVideoId(bad),null);
  assert.equal(dui.directThumbUrl(T(v),v),T(v));
  for(const bad of [T(vid(2)),'http://i.ytimg.com/vi/'+v+'/mqdefault.jpg','https://img.youtube.com/vi/'+v+'/mqdefault.jpg',
    'https://i.ytimg.com/vi/'+v+'/hqdefault.jpg',T(v)+'?x=1'])assert.equal(dui.directThumbUrl(bad,v),null);
  const [ok,badWatch,badThumb,legacy]=dui.normalizePayload({items:[
    {id:'a',watchUrl:W(v),thumbnailUrl:T(v)},{id:'b',watchUrl:'javascript:alert(1)',thumbnailUrl:T(v)},
    {id:'c',watchUrl:W(v),thumbnailUrl:T(vid(3))},{id:'d'}]}).items;
  assert.deepEqual([ok.direct,ok.watchUrl,ok.thumbUrl],[true,W(v),T(v)]);
  assert.deepEqual([badWatch.direct,badWatch.watchUrl,badWatch.thumbUrl],[true,null,null]);
  assert.deepEqual([badThumb.direct,badThumb.watchUrl,badThumb.thumbUrl],[true,W(v),null]);
  assert.equal(legacy.direct,false);
});

test('51 direct rows: ordinary anchors at once, zero per-item API calls on load and click, viewport-only images',async()=>{
  const m=mount(directRows(51));await m.view.open();expandAll(m);
  assert.equal(m.calls.read,1);
  const anchors=m.anchors();assert.equal(anchors.length,51);
  for(const a of anchors){assert.match(a.href,/^https:\/\/www\.youtube\.com\/watch\?v=fx\d{9}$/);
    assert.equal(a.target,'_blank');assert.equal(a.rel,'noopener noreferrer');assert.equal(a.referrerPolicy,'no-referrer');}
  assert.equal(m.buttons('リンクを取得').length,0);
  for(const a of anchors)a.dispatch('click');await tick();
  assert.equal(m.anchors().length,51,'direct anchors are not single-use');
  assert.equal(m.calls.link,0);assert.equal(m.calls.thumb,0);
  assert.equal(m.imgs().length,0,'no image before intersection');
  const slots=m.slots();assert.equal(slots.length,51);
  m.io.fire(slots.slice(0,2));
  const imgs=m.imgs();assert.equal(imgs.length,2);
  for(const img of imgs){assert.match(img.src,/^https:\/\/i\.ytimg\.com\/vi\/fx\d{9}\/mqdefault\.jpg$/);
    assert.equal(img.loading,'lazy');assert.equal(img.decoding,'async');assert.equal(img.referrerPolicy,'no-referrer');}
  imgs[0].dispatch('error');
  assert.equal(m.imgs().length,1);assert.equal(slots[0].dataset.thumb,'none');assert.equal(m.anchors().length,51);
  assert.equal(m.calls.thumb,0);
});

test('present-but-invalid fields fail closed and never fall through to legacy APIs',async()=>{
  const v=vid(7);
  const m=mount([{id:'fixture-x',tournamentId:null,matchId:null,classificationStatus:'unclassified',watchUrl:'http://www.youtube.com/watch?v='+v,thumbnailUrl:T(v)},
    {id:'fixture-y',tournamentId:null,matchId:null,classificationStatus:'unclassified',watchUrl:W(v),thumbnailUrl:T(vid(8))}]);
  await m.view.open();
  assert.equal(m.anchors().length,1);assert.equal(m.buttons('リンクを取得').length,0);
  m.io.fire(m.slots());assert.equal(m.imgs().length,0);
  await tick();assert.equal(m.calls.link,0);assert.equal(m.calls.thumb,0);
});

test('legacy rows without additive fields keep click-time getLink',async()=>{
  const m=mount([row('fixture-legacy')]);await m.view.open();
  assert.equal(m.anchors().length,0);
  m.buttons('リンクを取得')[0].dispatch('click');await tick();
  assert.equal(m.calls.link,1);assert.equal(m.anchors().length,1);
  m.view.close();
});

test('filters, logout, close and late reads clear direct URL-bearing DOM',async()=>{
  const m=mount(directRows(51));await m.view.open();
  m.buttons('試合別')[0].dispatch('click');
  const tSelect=m.host.all(n=>n.name==='matchVideosTournament')[0];
  tSelect.value='t0';tSelect.dispatch('change');expandAll(m);
  const inCup0=directRows(51).filter(r=>r.tournamentId==='fixture-cup-0').length;
  assert.equal(m.anchors().length,inCup0);
  m.view.setSession({authenticated:false,allowed:false});
  assert.equal(m.anchors().length+m.imgs().length,0);assert.doesNotMatch(m.host.textContent,/youtube|ytimg/);
  let release;const late=mount([],{read:()=>new Promise(r=>{release=r;})});
  const p=late.view.open();late.view.close();release({items:directRows(3)});await p;
  assert.equal(late.anchors().length,0);assert.equal(late.view.getState().state,'closed');
});

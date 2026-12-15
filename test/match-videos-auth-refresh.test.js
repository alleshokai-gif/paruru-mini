'use strict';
// kaz-context#540: the match-video page is an ordinary PALURU family page. It has
// no sign-in or permission screen of its own; a token refresh or any read error
// never turns into a video-only login card.
// Real page.js + integration.js on a minimal fake DOM; fictional data only.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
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
  focus(){this.ownerDocument.activeElement=this;}
  contains(n){for(let x=n;x;x=x.parentNode)if(x===this)return true;return false;}
  get isConnected(){let x=this;while(x.parentNode)x=x.parentNode;return !!x.isRoot;}
  get options(){return this.children.filter(c=>c.tagName==='OPTION');}
}
class IO{observe(){}unobserve(){}disconnect(){}}
const tick=()=>new Promise(r=>setTimeout(r,5));
const err=code=>Object.assign(new Error(code),{code});
const items=[{id:'fixture-1',tournamentId:null,tournamentLabel:null,matchId:null,matchLabel:null,matchDate:'2026-01-10',
  postedAt:'2026-01-10',partLabel:'架空動画',classificationStatus:'unclassified',
  watchUrl:'https://www.youtube.com/watch?v=fx000000001',thumbnailUrl:'https://i.ytimg.com/vi/fx000000001/mqdefault.jpg'}];
function boot(){
  const doc={activeElement:null,hidden:false};doc.createElement=t=>new N(t,doc);
  doc.createDocumentFragment=()=>Object.assign(new N('#f',doc),{isFrag:true});
  const host=new N('div',doc);host.isRoot=true;const events=new Map();
  doc.getElementById=id=>id==='matchVideosRoot'?host:{classList:{contains:()=>true}};
  doc.addEventListener=(n,f)=>events.set(n,f);doc.dispatchEvent=()=>{};
  const ctx={Blob,Uint8Array,Date,URL,IntersectionObserver:IO,setTimeout,clearTimeout,Promise,document:doc,
    window:{addEventListener(){}},CustomEvent:class{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../features/match-videos/page.js'),'utf8'),ctx);
  let view;const create=ctx.PaluruMatchVideos.create;
  ctx.PaluruMatchVideos=Object.assign({},ctx.PaluruMatchVideos,{create:o=>(view=create(o))});
  vm.runInNewContext(fs.readFileSync(require.resolve('../features/match-videos/integration.js'),'utf8'),ctx);
  const auth=read=>events.get('paruru:authenticated')({detail:{context:{role:'guardian',allowedViews:['home']},matchVideosApi:read}});
  const authAs=(context,read)=>events.get('paruru:authenticated')({detail:{context,matchVideosApi:read}});
  const open=()=>events.get('match-videos:opened')({detail:{}});
  const all=pred=>{const out=[],walk=n=>{for(const c of n.children){if(pred(c))out.push(c);walk(c);}};walk(host);return out;};
  return {text:()=>host.textContent,links:()=>all(n=>n.tagName==='A').map(a=>a.href||a.attrs.href),
    retry:()=>all(n=>n.tagName==='BUTTON'&&n.textContent==='もう一度読み込む')[0].listeners.click[0]({type:'click'}),
    auth,authAs,open,lock:()=>events.get('kaz-os:locked')(),state:()=>view.getState().state};
}
function deferred(){let resolve,reject;const p=new Promise((a,b)=>{resolve=a;reject=b;});return {p,resolve,reject};}

const NO_VIDEO_AUTH_CARD=/ログインが必要|閲覧権限/;

test('token-refresh re-announcement during a read keeps the list',async()=>{
  const b=boot(),first=deferred();
  b.auth(()=>first.p);b.open();await tick();
  assert.equal(b.state(),'loading');
  b.auth(async()=>({items}));            // same member, new token -> new membership object
  first.reject(err('UNAUTHENTICATED'));  // an old read failing late
  await tick();
  assert.equal(b.state(),'ready');assert.doesNotMatch(b.text(),NO_VIDEO_AUTH_CARD);
});

test('opened while PALURU restores its session: loading, then the list (no login card)',async()=>{
  const b=boot();b.open();await tick();
  assert.equal(b.state(),'loading');assert.doesNotMatch(b.text(),NO_VIDEO_AUTH_CARD);
  b.auth(async()=>({items}));await tick();
  assert.equal(b.state(),'ready');
});

test('any read error is an ordinary retryable error, never a video-only auth card',async()=>{
  for(const code of ['UNAUTHENTICATED','AUTHENTICATION_REQUIRED','FORBIDDEN','HOME_CONTROL_UNAVAILABLE','MATCH_VIDEOS_TIMEOUT']){
    const b=boot();let calls=0;
    b.auth(async()=>{if(++calls===1)throw err(code);return {items};});b.open();await tick();
    assert.equal(b.state(),'error',code);assert.doesNotMatch(b.text(),NO_VIDEO_AUTH_CARD);
    b.retry();await tick();
    assert.equal(b.state(),'ready',code+' retry');
  }
});

test('PALURU lock clears the list; late rows are discarded',async()=>{
  const b=boot(),first=deferred();
  b.auth(()=>first.p);b.open();await tick();
  b.lock();first.resolve({items});await tick();
  assert.equal(b.state(),'closed');
});

test('list shows direct YouTube links',async()=>{
  const b=boot();b.auth(async()=>({items}));b.open();await tick();
  assert.equal(b.state(),'ready');
  assert.deepEqual(b.links(),['https://www.youtube.com/watch?v=fx000000001']);
});

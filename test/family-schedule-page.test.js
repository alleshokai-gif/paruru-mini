'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),source=fs.readFileSync(path.join(root,'features/family-schedules/page.js'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
function data(){return {schemaVersion:'family-schedule.snapshot.v1',period:'2026-11',freshness:'current',generatedAt:'2026-10-31T00:00:00Z',validUntil:'2099-12-01T00:00:00Z',sources:[{sourceId:'test'}],organizations:[{organizationId:'org-a',name:'Example A'},{organizationId:'org-b',name:'Example B'}],events:[
 {eventId:'event-2',sourceId:'source',revision:1,memberId:'child-a',organizationId:'org-a',date:'2026-11-02',title:'Preparation',timeStatus:'not_listed',updatedAt:'2026-10-31T00:00:00Z'},
 {eventId:'event-1',sourceId:'source',revision:2,memberId:'child-a',organizationId:'org-a',date:'2026-11-02',title:'Practice',startTime:'15:20',endTime:'18:00',timeStatus:'specified',updatedAt:'2026-10-31T00:00:00Z'},
 {eventId:'event-3',sourceId:'source',revision:1,memberId:'child-b',organizationId:'org-b',date:'2026-11-01',title:'Event',timeStatus:'undecided',updatedAt:'2026-10-31T00:00:00Z'}]};}
test('home contains only the launch entry; independent view preserves legacy home content',()=>{
 const home=html.slice(html.indexOf('<section id="homeView"'),html.indexOf('<section id="familySchedulesView"'));
 assert(!home.includes('familySchedulePanel'));assert(home.includes('todayParuru'));assert(home.includes('homeMemoQuick'));assert(home.includes('homeFeatureLauncher'));
 assert.match(html,/<section id="familySchedulesView"[^>]+data-view="family-schedules"/);
 assert.match(fs.readFileSync(path.join(root,'features/navigation/config.js'),'utf8'),/id: "family-schedules"[^\n]+view: "family-schedules"/);
});
test('member and organization filters combine; chronological sort preserves same-day activities and stable edit references',()=>{
 const c={};vm.createContext(c);vm.runInContext(source,c);const api=c.PALURUFamilySchedules,s=data(),original=s.events.map(e=>e.eventId);
 assert.deepEqual(Array.from(api.selectEvents(s),e=>e.eventId),['event-3','event-1','event-2']);
 assert.equal(api.selectEvents(s,{memberId:'child-a',organizationId:'org-a'}).length,2);
 assert.equal(api.selectEvents(s,{memberId:'child-a',organizationId:'org-b'}).length,0);
 assert.deepEqual(s.events.map(e=>e.eventId),original);
 assert.equal(api.eventReference(s.events[1]).revision,2);assert(!('sourceFileId' in api.eventReference(s.events[1])));
});
test('new read-only page inherits home and existing API roles, without new server permissions',()=>{
 const c={appAuthenticationState:'active_member',activeMembershipContext:{role:'admin',allowedViews:['home']}};vm.createContext(c);
 const start=app.indexOf('function isViewAllowed_(viewName)'),end=app.indexOf('\nfunction getViewNavigationItems_',start);vm.runInContext(app.slice(start,end),c);
 for(const role of ['admin','guardian','self_record']){c.activeMembershipContext.role=role;assert.equal(c.isViewAllowed_('family-schedules'),true);}
 c.activeMembershipContext.allowedViews=['inbox'];assert.equal(c.isViewAllowed_('family-schedules'),false);
 c.activeMembershipContext.allowedViews=['home'];c.activeMembershipContext.role='';assert.equal(c.isViewAllowed_('family-schedules'),false);
 assert.equal(c.isViewAllowed_('home'),true);assert.equal(c.isViewAllowed_('kaz-os'),false);
});
function pageHarness(search='?scheduleMonth=2026-11') {
 class El {
   constructor(tag) {
     this.tag=tag;this.children=[];this.value='';this.listeners={};this.dataset={};this.attributes={};
   }
   append(...e){this.children.push(...e);}
   replaceChildren(...e){this.children=e;}
   add(e){this.children.push(e);}
   get options(){return this.children;}
   addEventListener(n,f){this.listeners[n]=f;}
   setAttribute(n,value){this.attributes[n]=value;}
 }
 const elements=new Map(['Panel','Period','MonthControl','Month','Status','List','Member','Organization','Reload','Back'].map(n=>['familySchedule'+n,new El()]));
 const listeners={}, classes=new Set();
 const document={
   documentElement:{classList:{add:n=>classes.add(n),contains:n=>classes.has(n)}},
   getElementById:id=>elements.get(id),createElement:tag=>new El(tag),
   querySelectorAll:()=>[{value:'child-a',textContent:'Child A'},{value:'child-b',textContent:'Child B'}],
   addEventListener:(n,f)=>listeners[n]=f,dispatchEvent(){}
 };
 let clock=Date.now();
 const c={document,Date:class extends Date{static now(){return clock;}},URL,URLSearchParams,Option:class{constructor(label,value){this.textContent=label;this.value=value;}},location:{search},localStorage:{getItem:()=>'',setItem(){}},CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail;}}};
 vm.createContext(c);vm.runInContext(source,c);
 const article=id=>elements.get('familyScheduleList').children.find(row=>row.dataset.eventId===id);
 async function open() {
   const pending=[];
   listeners['family-schedules:opened']({detail:{waitUntil:p=>pending.push(p)}});
   await Promise.all(pending);
 }
 return {elements,listeners,classes,article,open,advanceClock:ms=>{clock+=ms;}};
}
test('home authentication performs no family read; opening page loads once, filters locally, and clears on lock',async()=>{
 const {elements,listeners,article,open,advanceClock}=pageHarness();
 let calls=0;
 listeners['paruru:authenticated']({detail:{familyScheduleApi:async()=>{
   calls++;
   const snapshot=data();
   snapshot.universityCoverage={lastSuccessAt:'2026-01-01T00:00:00Z'};
   snapshot.events.push({...snapshot.events[2],eventId:'exam',title:'Exam',schoolType:'university',
     status:'cancelled',changeNote:'終日・試験・休講',timeStatus:'not_listed'});
   snapshot.events.push({...snapshot.events[2],eventId:'extra-class',title:'Extra Class',schoolType:'university',
     status:'planned',changeNote:'授業・補講',startTime:'09:00',endTime:'10:30',timeStatus:'specified'});
   return snapshot;
 }}});assert.equal(calls,0);
 await open();assert.equal(calls,1);
 assert.match(article('exam').children[2].textContent,/終日.*休講.*大学ポータルの前回取得分/);
 assert.match(article('extra-class').children[2].textContent,/09:00〜10:30.*補講/);
 await open();assert.equal(calls,1);
 advanceClock(61000);await open();assert.equal(calls,2);
 elements.get('familyScheduleMember').value='child-a';elements.get('familyScheduleMember').listeners.change();assert.equal(calls,2);assert.equal(elements.get('familyScheduleList').children.filter(e=>e.className==='family-schedule-event').length,2);
 listeners['kaz-os:locked']();assert.equal(elements.get('familyScheduleList').children.length,0);
});

const linkContext=vm.createContext({URL});
vm.runInContext(source,linkContext);
const {normalizeEventLinks}=linkContext.PALURUFamilySchedules;

test('event link normalization rejects unsafe URLs and malformed fields',()=>{
 const base='https://links.example/';
 const atLimit=base+'a'.repeat(500-base.length);
 const invalid=[
   'javascript:alert(1)', 'data:text/html,a', 'http://links.example/', '//links.example/',
   'https://name@links.example/', 'https://name:password@links.example/', 'https://@links.example/',
   'https://links.example:443/', 'https://links.example:8443/', 'https://links.example:/',
   'https://localhost/', 'https://localhost./', 'https://sub.localhost./', 'https://hostname/',
   'https://127.0.0.1/', 'https://127.1/', 'https://0x7f000001/', 'https://[::1]/',
   'https://links.example\\@elsewhere.example/', 'https://links.\nexample/', 'https://',
   atLimit+'a'
 ];
 assert.equal(normalizeEventLinks([...invalid.map(url=>({url})),null,{},base,{url:42}]).length,0);
 for(const value of [undefined,null,base,{url:base}]) assert.equal(normalizeEventLinks(value).length,0);
 assert.equal(normalizeEventLinks([{url:atLimit}])[0].url,atLimit);
});

test('valid links keep input order, deduplicate canonical URLs and number repeated labels up to 20',()=>{
 const links=[
   {url:'https://www.links.example',kind:'video'},
   {url:'https://WWW.links.example/',kind:'page'},
   {url:'https://www.links.example/second',kind:'video'},
   {url:'https://links.example/live',kind:'live'},
   {url:'https://links.example/draw',kind:'document'},
   {url:'https://links.example/result',kind:'result'},
   {url:'https://links.example/event',kind:'page'},
   {url:'https://links.example/a',kind:'__proto__'},
   {url:'https://links.example/b',kind:'constructor'},
   ...Array.from({length:20},(_,i)=>({url:`https://links.example/page/${i}`,kind:'page'}))
 ];
 const result=normalizeEventLinks(Object.freeze(links.map(Object.freeze)));
 assert.equal(result.length,20);
 assert.equal(result[0].url,'https://www.links.example/');
 assert.equal(result[0].hostname,'links.example');
 assert.deepEqual(Array.from(result.slice(0,8),link=>link.label),[
   '試合の動画 1','試合の動画 2','試合の配信','対戦表・資料','試合結果','大会のページ 1','関連リンク 1','関連リンク 2'
 ]);
 assert.equal(result[19].url,'https://links.example/page/11');
 assert.equal(result[19].label,'大会のページ 13');
});

test('links sit below the event summary, with an accessible external anchor and no empty link group',async()=>{
 const {listeners,article,open}=pageHarness();
 const snapshot=data();
 snapshot.events[0].links=[{url:'https://www.links.example/watch',kind:'video'}];
 snapshot.events[2].links=[{url:'http://links.example/'}];
 listeners['paruru:authenticated']({detail:{familyScheduleApi:async()=>snapshot}});
 await open();

 const row=article('event-2');
 assert.deepEqual(row.children.map(el=>el.tag),['span','h3','p','div','details']);
 const group=row.children[3];
 assert.equal(group.className,'family-schedule-links');
 assert.equal(group.children.length,1);
 const [anchor]=group.children;
 assert.equal(anchor.tag,'a');
 assert.deepEqual(anchor.attributes,{
   href:'https://www.links.example/watch',
   target:'_blank',
   rel:'noopener noreferrer',
   referrerpolicy:'no-referrer',
   'aria-label':'試合の動画 links.example（外部リンク、新しいタブで開きます）'
 });
 assert.deepEqual(anchor.children.map(el=>el.textContent),['試合の動画','links.example']);
 for(const id of ['event-1','event-3']){
   assert.deepEqual(article(id).children.map(el=>el.tag),['span','h3','p','details']);
 }
});

test('signage renders the schedule without interactive links',async()=>{
 const {listeners,classes,article,open}=pageHarness('?scheduleMonth=2026-11&familyScheduleSignage=1');
 const snapshot=data();
 snapshot.events[0].links=[{url:'https://links.example/watch',kind:'video'}];
 listeners['paruru:authenticated']({detail:{familyScheduleApi:async()=>snapshot}});
 await open();
 assert(classes.has('family-schedule-signage'));
 assert.deepEqual(article('event-2').children.map(el=>el.tag),['span','h3','p','details']);
});

test('Tokyo anchored periods include month, year and leap boundaries',()=>{
 const c={};vm.createContext(c);vm.runInContext(source,c);const api=c.PALURUFamilySchedules;
 const range=api.dateWindow('7','2026-11','2026-10-31');assert.equal(range.from,'2026-10-31');assert.equal(range.to,'2026-11-06');
 assert.deepEqual(Array.from(api.windowMonths(range)),['2026-10','2026-11']);
 assert.equal(api.dateWindow('30','','2026-12-31').to,'2027-01-29');
 assert.deepEqual(Array.from(api.windowMonths(api.dateWindow('30','','2027-01-31'))),['2027-01','2027-02','2027-03']);
 assert.equal(api.dateWindow('month','2028-02','2028-02-20').to,'2028-02-29');
 assert.equal(api.selectEvents(data(),{from:'2026-11-02',to:'2026-11-02'}).length,2);
 assert.equal(api.selectEvents(data(),{from:'2026-11-03'}).length,0);
 assert.match(source,/period.value=requested\?'month':'7'/);
});

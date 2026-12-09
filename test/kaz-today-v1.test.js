'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createHarness} = require('./fixtures/kaz-progress-harness');

const root=process.env.PALURU_TEST_ROOT || path.resolve(__dirname,'..'), baseRoot=process.env.PALURU_BASE_ROOT;

const item=(id,workId,title,state,priority,projectName,planStart=null,planEnd=null,placement=null)=>({
  id,
  work_id:workId,
  title,
  state,
  project_id: projectName === 'PALURU'
    ? '00000000-0000-0000-0000-000000000001'
    : '00000000-0000-0000-0000-000000000002',
  project_name:projectName,
  priority,
  estimate_min:30,
  deadline:null,
  scheduled:null,
  action_type:'ACTION',
  next_action:'Next action',
  blocker:'',
  source:'CHATGPT',
  source_revision:new Date().toISOString(),
  plan_start:planStart,
  plan_end:planEnd,
  placement,
});

const snapshot=()=>({
  schema_version:'kaz-today-plan-v1',
  origin:'real_operational_sources',
  mode:'read_only',
  fixture_only:false,
  policy:{
    version:'dynamic-daily-planning-v1',
    dynamic_daily_planning:true,
    calendar_used:true,
    availability_used:true,
    energy_used:false,
    ui_scoring_allowed:false,
  },
  sources:{
    work_items:{
      status:'ok',fetch_status:'SUCCESS',complete:true,
      fetched_at:new Date().toISOString(),
      valid_until:new Date(Date.now()+900000).toISOString(),
      source_revision:'observation-sha256:work',
      projects_source_revision:'observation-sha256:projects',
      snapshot_ref:'observation-sha256:work',
      scope:'Notion Work Items · read-only',
      record_count:3,
    },
    calendar:{
      status:'ok',complete:true,
      fetched_at:new Date().toISOString(),
      valid_until:new Date(Date.now()+900000).toISOString(),
      source_revision:'observation-sha256:calendar',
      scope:'Family Calendar · transient read-only planning input',
    }
  },
  today:{
    now:{kind:'single',items:[item('00000000-0000-0000-0000-000000000101','WI-14','Current work','DOING','HIGH','PALURU',
      new Date(Date.now()+60000).toISOString(),new Date(Date.now()+1860000).toISOString(),'POLICY_ORDER')],
      basis:['state=DOING','explicit_priority','availability']},
    next:{kind:'single',items:[
      item('00000000-0000-0000-0000-000000000102','WI-18','Next A','READY','CRITICAL','Kaz OS',
        new Date(Date.now()+3600000).toISOString(),new Date(Date.now()+5400000).toISOString(),'POLICY_ORDER'),
    ],basis:['availability','explicit_deadline','review_or_acceptance','explicit_priority']},
    waiting:[],
    waiting_count:0,
    availability:[{start:new Date().toISOString(),end:new Date(Date.now()+7200000).toISOString()}],
    calendar_state:{classification_revision_current:true,unknown_count:1,known_none_count:1,
      unknown:[{event_ref:'event-abc',reason:'UNANSWERED'}]},
    unplaced_explicit_estimate_count:0,
    missing_estimate_count:1,
    active_count:3,
    done_count:0,
    cancelled_count:0,
    needs_choice:false,
    limitations:['energy_not_used','missing_estimate_not_inferred','ui_scoring_not_used','unknown_calendar_not_treated_as_free'],
  },
  writes:{notion:0,calendar:0,context:0},
});

const snapshotV2=()=>{
  const base=snapshot();
  const decorate=w=>({...w,planning_preference:null,waiting_reason:null});
  const nowItems=base.today.now.items.map(decorate), nextItems=base.today.next.items.map(decorate);
  return {
    schema_version:'kaz-today-plan-v2',origin:'real_operational_sources',mode:'read_only',fixture_only:false,
    planning_date:new Date(Date.now()+9*3600000).toISOString().slice(0,10),timezone:'Asia/Tokyo',
    policy:{version:'dynamic-daily-planning-v2',dynamic_daily_planning:true,calendar_used:true,availability_used:true,
      human_preference_used:true,daily_estimate_used:true,energy_used:false,ui_scoring_allowed:false,duration_inference_allowed:false},
    sources:base.sources,
    today:{now:{...base.today.now,items:nowItems},next:{...base.today.next,items:nextItems},
      scheduled:[...nowItems,...nextItems],waiting:[],waiting_count:0,not_fit_today:[],not_fit_today_count:0,
      availability:base.today.availability,calendar_state:base.today.calendar_state,preference_count:0,daily_estimate_count:0,
      missing_estimate_count:0,active_count:3,done_count:0,cancelled_count:0,needs_input:true,
      limitations:['energy_not_used','missing_estimate_not_inferred','ui_scoring_not_used','automatic_carry_over_not_used','unknown_calendar_not_treated_as_free']},
    writes:{notion:0,calendar:0,context:0},
  };
};

let data=snapshot(), fail=false, checks=0;
const h=createHarness({
  root,baseRoot,
  provider:()=>{throw Error('UNRELATED_SOURCE');},
  todayProvider:()=>{if(fail)throw Error('PRIVATE ERROR');return data;},
});
const call=(device='admin-local',extra={})=>h.call(h.body(device,{action:'kazOs.today.get',...extra}));
function test(name,fn){fn();checks++;}

test('both TODAY versions preserve optional Work metadata and healthy plan rows',()=>{
  for(const fixture of [snapshot,snapshotV2]){
    const value=fixture();
    const clean=h.ctx.sanitizeKazOsToday_(value);
    assert(!Object.hasOwn(clean.today,'migrated_count'));
    value.sources.work_items.quarantined=[{work_id:'WI-438',code:'STATUS_MAPPING_REQUIRED',page_id:'PRIVATE'}];
    value.sources.work_items.migrated_count=1;
    value.today.migrated_count=2;
    const r=h.ctx.sanitizeKazOsToday_(value);
    assert.deepEqual(r.today.now,clean.today.now);
    assert.deepEqual(JSON.parse(JSON.stringify(r.sources.work_items.quarantined)),[{work_id:'WI-438',code:'STATUS_MAPPING_REQUIRED'}]);
    assert.equal(r.sources.work_items.migrated_count,1);
    assert.equal(r.today.migrated_count,2);
  }
});

test('owner receives Dynamic Daily Planning and no invented score or energy',()=>{
  data=snapshot();data.raw_private='PRIVATE';data.today.now.items[0].raw_instruction='PRIVATE';
  const r=call();
  assert(r.success);
  assert.equal(r.data.schema_version,'kaz-today-plan-v1');
  assert.equal(r.data.origin,'real_operational_sources');
  assert.equal(r.data.today.now.kind,'single');
  assert.equal(r.data.today.next.kind,'single');
  assert.equal(r.data.policy.dynamic_daily_planning,true);
  assert.equal(r.data.policy.calendar_used,true);
  assert.equal(r.data.policy.availability_used,true);
  assert.equal(r.data.policy.energy_used,false);
  assert.equal(r.data.policy.ui_scoring_allowed,false);
  assert.equal(r.data.today.calendar_state.unknown_count,1);
  assert.deepEqual(r.data.writes,{notion:0,calendar:0,context:0});
  assert(!JSON.stringify(r).includes('PRIVATE'));
  assert(!JSON.stringify(r).includes('"score"'));
});

test('non-owner and role spoof cannot read TODAY source',()=>{
  for(const device of ['child-local','guardian-local','other-local']){
    const before=h.stats().reads;
    const r=call(device,{role:'admin',homeId:'local-home',memberUserId:'father'});
    assert.equal(r.success,false);
    assert.equal(r.data,null);
    assert.equal(h.stats().reads,before);
  }
});

test('kill switch denies before TODAY read',()=>{
  h.props.KAZ_OS_LIVE_ENABLED='false';
  const before=h.stats().reads,r=call();
  assert.equal(r.error.code,'KAZ_NOT_CONNECTED');
  assert.equal(h.stats().reads,before);
  h.props.KAZ_OS_LIVE_ENABLED='true';
});

test('failed TODAY read is not empty and hides raw exception',()=>{
  fail=true;
  const r=call();
  assert.equal(r.data,null);
  assert.equal(r.error.code,'KAZ_SOURCE_FAILED');
  assert(!JSON.stringify(r).includes('PRIVATE'));
  fail=false;
});

test('TODAY sanitizer rejects write claims malformed planning slots and unsafe calendar state',()=>{
  data=snapshot();data.writes.notion=1;assert.equal(call().success,false);
  data=snapshot();data.today.now.kind='single';data.today.now.items=[];assert.equal(call().success,false);
  data=snapshot();data.today.availability[0].end=data.today.availability[0].start;assert.equal(call().success,false);
  data=snapshot();data.today.calendar_state.unknown[0].reason='FREE_BY_AI';assert.equal(call().success,false);
});

test('gateway derives /v1/today and POSTs bounded transient planning input',()=>{
  data=snapshot();
  h.props.KAZ_OS_PROJECTS_READ_URL='https://reader.invalid/v1/projects';
  h.ctx.getKazOsProgressReadToken_=()=> 'synthetic-reader-token-01234567890123456789';
  let calls=0,observedPayload=null;
  h.ctx.UrlFetchApp.fetch=(url,options)=>{
    calls++;
    assert.equal(url,'https://reader.invalid/v1/today');
    assert.equal(options.method,'post');
    assert.equal(options.contentType,'application/json');
    assert.equal(options.followRedirects,false);
    observedPayload=JSON.parse(options.payload);
    return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(snapshot())};
  };
  h.ctx.Utilities.formatDate=(date,timezone,format)=>{
    assert.equal(timezone,'Asia/Tokyo');
    assert.equal(format,'yyyy-MM-dd');
    return new Date(date.getTime()+9*3600000).toISOString().slice(0,10);
  };
  vm.runInContext(fs.readFileSync(path.join(root,'gas/KazOsToday.js'),'utf8'),h.ctx);
  h.ctx.buildKazOsCalendarCapture_=()=>({selection:{},horizon:{},fetched_at:'x',response:{events:[]},connector_receipt:{}});
  h.ctx.buildKazOsWorkBusyToday_=date=>({status:'empty',source:null,generated_at:null,date,intervals:[]});
  const result=h.ctx.sanitizeKazOsToday_(h.ctx.readKazOsToday_());
  assert.equal(result.schema_version,'kaz-today-plan-v1');
  assert.deepEqual(Object.keys(observedPayload).sort(),['calendar_capture','classifications','planning','work_busy']);
  assert.equal(observedPayload.work_busy.status,'empty');
  assert.deepEqual(observedPayload.classifications,{items:[]});
  assert.equal(observedPayload.planning.timezone,'Asia/Tokyo');
  assert(/^\d{4}-\d{2}-\d{2}$/.test(observedPayload.planning.planning_date));
  assert.deepEqual(observedPayload.planning.preferences,[]);
  assert.deepEqual(observedPayload.planning.daily_estimates,[]);
  assert.equal(calls,1);
  assert.equal(h.stats().writes,0);
});

test('TODAY planning evidence outage degrades to empty evidence instead of failing the read',()=>{
  h.ctx.Utilities.formatDate=()=> '2026-10-05';
  h.ctx.isKazOsInboxAnswerEnabled_=()=>true;
  h.ctx.readKazOsDecisionLedger_=()=>{throw Error('LEDGER_DOWN');};
  const result=h.ctx.buildKazOsTodayPlanningEvidence_();
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{
    timezone:'Asia/Tokyo',planning_date:'2026-10-05',preferences:[],daily_estimates:[]
  });
});

test('TODAY sanitizer accepts bounded V2 sections and preserves NOW/NEXT limits',()=>{
  const fixture=snapshotV2();
  const slot={start:'2026-09-15T16:00:00+09:00',end:'2026-09-15T16:30:00+09:00',duration_min:30,
    suggestions:[{...fixture.today.now.items[0],estimate_min:30}]};
  fixture.sources.work_busy={status:'ok'};
  fixture.today.company_free_windows=[slot];
  fixture.today.calendar_free_windows=[slot];
  const result=h.ctx.sanitizeKazOsToday_(fixture);
  assert.equal(result.schema_version,'kaz-today-plan-v2');
  assert.equal(result.policy.duration_inference_allowed,false);
  assert.equal(result.today.now.items.length,1);
  assert.equal(result.today.next.items.length,1);
  assert.deepEqual(result.today.not_fit_today,[]);
  assert.equal(result.today.company_free_windows[0].suggestions[0].estimate_min,30);
  assert.equal(result.today.calendar_free_windows[0].duration_min,30);
  fixture.today.company_free_windows[0].suggestions[0].estimate_min=60;
  assert.throws(()=>h.ctx.sanitizeKazOsToday_(fixture));
});

test('V2 TODAY fixture exposes all five Human-facing planning sections',()=>{
  const v=snapshotV2();
  const a={...v.today.scheduled[0],placement:'ADOPTED_SCHEDULE',plan_start:new Date(Date.now()+7200000).toISOString(),plan_end:new Date(Date.now()+9000000).toISOString()};
  const b={...v.today.scheduled[0],id:'00000000-0000-0000-0000-000000000103',work_id:'WI-19',title:'Estimate wait',plan_start:null,plan_end:null,placement:'ESTIMATE_REQUIRED',waiting_reason:'ESTIMATE_REQUIRED',estimate_min:null};
  const c={...v.today.scheduled[0],id:'00000000-0000-0000-0000-000000000104',work_id:'WI-20',title:'Not fit',plan_start:null,plan_end:null,placement:'NO_AVAILABLE_SLOT',waiting_reason:null};
  v.today.scheduled=[a];v.today.waiting=[b];v.today.waiting_count=1;v.today.not_fit_today=[c];v.today.not_fit_today_count=1;v.today.missing_estimate_count=1;
  const result=h.ctx.sanitizeKazOsToday_(v);
  assert.equal(result.today.now.items.length,1);
  assert.equal(result.today.next.items.length,1);
  assert.equal(result.today.scheduled.length,1);
  assert.equal(result.today.waiting[0].waiting_reason,'ESTIMATE_REQUIRED');
  assert.equal(result.today.not_fit_today[0].placement,'NO_AVAILABLE_SLOT');
  assert.equal(result.today.not_fit_today_count,1);
});

test('TODAY sanitizer keeps V1 readable during rolling V2 deploy',()=>{
  data=snapshot();
  const result=h.ctx.sanitizeKazOsToday_(data);
  assert.equal(result.schema_version,'kaz-today-plan-v1');
});

test('dispatcher explicitly exposes TODAY read and keeps generic Kaz writes denied',()=>{
  const source=fs.readFileSync(path.join(root,'gas/Code.js'),'utf8');
  assert(source.includes("action === 'kazOs.today.get'"));
  assert(!source.includes("String(action).indexOf('kazOs.') === 0) {\n      return kazOsProgress_(body);"));
});

test('PWA exposes Dynamic TODAY time context without UI score',()=>{
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  const nav=fs.readFileSync(path.join(root,'features/kaz-os/navigation.js'),'utf8');
  const personal=fs.readFileSync(path.join(root,'features/kaz-os/personal.js'),'utf8');
  const order=['data-kaz-page="today"','data-kaz-page="work"','data-kaz-page="projects"','data-kaz-page="capa"'].map(x=>html.indexOf(x));
  assert(order.every(i=>i>=0));
  assert(order.every((v,i)=>i===0||order[i-1]<v));
  assert(!html.includes('data-kaz-page="inbox"'));
  assert(app.includes('buildMemoCredentialPayload("kazOs.today.get")'));
  assert(app.includes('kazOsTodayApi: callAuthenticatedKazOsToday_'));
  assert(nav.includes("location.hash !== '#kaz-os/today'"));
  assert(personal.includes("selection.page === 'today'"));
  assert(personal.includes('WorkBusyとFamily Calendarの空き時間を別々に表示'));
  assert(personal.includes('Dynamic Daily Planning v1の判定範囲'));
  assert(personal.includes('Dynamic Daily Planning v2の判定範囲'));
  assert(personal.includes("const t = data.today, v2 = data.schema_version === 'kaz-today-plan-v2'"));
  for(const lane of ["part('NOW')","part('NEXT')","part('SCHEDULED')","part('WAITING')","part('NOT FIT TODAY')"])assert(personal.includes(lane));
  assert(personal.includes('今日の3つ'));
  assert(personal.includes('INBOXで分数を答えると配置できます'));
  assert(personal.includes('Human preference'));
  assert(personal.includes('Daily Estimate'));
  assert(!personal.includes('UI scoreはまだ使っていません'));
});

test('V2 retains configured non-working day, priority-only NEXT, and safe diagnostics',()=>{
  const v=snapshotV2();
  const hint={start:'2026-11-02T09:00:00+09:00',end:'2026-11-02T11:45:00+09:00',availability_confirmed:false};
  v.today.now={kind:'none',items:[],basis:[]};
  v.today.next.items[0]={...v.today.next.items[0],plan_start:null,plan_end:null,estimate_min:null,
    placement:'ESTIMATE_REQUIRED',next_policy_window:hint};
  v.today.work_time={company_hours_configured:true,company_day_kind:'non_working_day',
    company_hours:[{start:'09:00',end:'11:45'},{start:'12:30',end:'17:30'}],next_company_window:hint};
  v.today.candidate_diagnostics={total_count:66,eligible_count:16,terminal_count:35,waiting_state_count:2,
    adopted_schedule_count:0,deferred_preference_count:0,not_actionable_state_count:13,
    estimate_required_count:8,no_slot_count:8,unassigned_count:0,placed_count:0,
    deadline_count:0,scheduled_count:0,blocker_text_count:6,
    state_counts:{DOING:2,READY:14,HUMAN_REVIEW:2,BACKLOG:12,IDEA:1,DONE:27,CANCELLED:8},
    domain_counts:{company:4,personal:62},eligible_domain_counts:{company:2,personal:14},
    dependency_status:'not_in_work_projection'};
  const result=h.ctx.sanitizeKazOsToday_(v);
  assert.equal(result.today.work_time.company_day_kind,'non_working_day');
  assert.equal(result.today.candidate_diagnostics.total_count,66);
  assert.equal(result.today.next.items[0].plan_start,null);
  assert.equal(result.today.next.items[0].estimate_min,null);
  assert.equal(result.today.next.items[0].next_policy_window.availability_confirmed,false);
  v.today.next.items[0].next_policy_window={...hint,availability_confirmed:true};
  assert.throws(()=>h.ctx.sanitizeKazOsToday_(v));
  v.today.next.items[0].next_policy_window=hint;
  v.today.work_time.company_hours_configured=false;
  assert.throws(()=>h.ctx.sanitizeKazOsToday_(v));
});

console.log(`kaz-today-v1: ${checks}/${checks} PASS`);

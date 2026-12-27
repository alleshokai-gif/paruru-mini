'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const start=source.indexOf('async function callAuthenticatedFamilySchedule_(');
const end=source.indexOf('\nasync function ',start+10);
const shoppingStart=source.indexOf('async function callAuthenticatedShopping_(');
const shoppingEnd=source.indexOf('\n// Same authenticated',shoppingStart);
const calls=[];
const context={appAuthenticationState:'active_member',activeMembershipContext:{role:'admin',allowedViews:['home']},
  refreshMembershipFeatures_:undefined,
  firebaseAuthService:{getAuthEnvelope:async()=>({provider:'firebase',idToken:'synthetic-only'})},
  PALURU_READ_TRANSPORT_V2_CONFIG:{familySchedulesBaseUrl:'https://synthetic.invalid',v3BaseUrl:'https://synthetic.invalid'},
  crypto:require('node:crypto'),AbortController,setTimeout,clearTimeout,
  createHomeControlError:code=>Object.assign(new Error(code),{code}),
  fetch:async(url,opts)=>{calls.push({url,opts});return{ok:true,json:async()=>({schemaVersion:'synthetic'})};}};
context.globalThis=context;vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('function isViewAllowed_('), source.indexOf('function getViewNavigationItems_(')) + source.slice(start,end) + source.slice(shoppingStart,shoppingEnd),context);
(async()=>{
  await context.callAuthenticatedFamilySchedule_({period:'2026-11',memberId:'synthetic-child'});
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://synthetic.invalid/v2/read/family-schedules');
  assert.equal(calls[0].opts.cache,'no-store');assert.equal(calls[0].opts.headers.Authorization,'Bearer synthetic-only');
  assert.equal(JSON.parse(calls[0].opts.body).memberId,'synthetic-child');
  context.activeMembershipContext.role='';
  await assert.rejects(()=>context.callAuthenticatedFamilySchedule_({period:'2026-11'}),{code:'FORBIDDEN'});
  await assert.rejects(()=>context.callAuthenticatedShopping_('list'),{code:'FORBIDDEN'});
  assert.equal(calls.length,1);
  context.activeMembershipContext.features={'family-schedules':true,shopping:true,'match-videos':true};
  await context.callAuthenticatedFamilySchedule_({period:'2026-11'});
  await context.callAuthenticatedShopping_('list');
  assert.deepEqual(calls.slice(1).map(call=>call.url),['https://synthetic.invalid/v2/read/family-schedules','https://synthetic.invalid/v2/family/shopping']);
  context.activeMembershipContext.features.shopping=false;
  context.activeMembershipContext.features['family-schedules']=false;
  await assert.rejects(()=>context.callAuthenticatedFamilySchedule_({period:'2026-11'}),{code:'FORBIDDEN'});
  await assert.rejects(()=>context.callAuthenticatedShopping_('list'),{code:'FORBIDDEN'});
  assert.equal(calls.length,3);
  delete context.activeMembershipContext.features;
  context.activeMembershipContext.role='admin';context.fetch=async()=>({ok:false});
  await assert.rejects(()=>context.callAuthenticatedFamilySchedule_({period:'2026-11'}),{code:'FAMILY_SCHEDULE_UNAVAILABLE'});
  console.log('PASS family snapshot direct auth, no GAS, role gate, no-store and no fallback');
})().catch(e=>{console.error(e);process.exitCode=1;});

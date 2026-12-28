'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class Range {
  constructor(sheet, row, column, rows, columns) { this.sheet = sheet; this.row = row; this.column = column; this.rows = rows; this.columns = columns; }
  getValues() { return Array.from({ length: this.rows }, (_, r) => Array.from({ length: this.columns }, (_, c) => this.sheet.values[this.row - 1 + r]?.[this.column - 1 + c] ?? '')); }
  setValues(values) {
    this.sheet.spreadsheet.writeCount += 1;
    if (this.sheet.spreadsheet.failOnWrite === this.sheet.spreadsheet.writeCount || this.sheet.spreadsheet.failOnWrites.includes(this.sheet.spreadsheet.writeCount)) throw new Error('simulated sheet failure');
    values.forEach((row, r) => row.forEach((value, c) => {
      if (!this.sheet.values[this.row - 1 + r]) this.sheet.values[this.row - 1 + r] = [];
      this.sheet.values[this.row - 1 + r][this.column - 1 + c] = value;
    }));
    return this;
  }
}

class Sheet {
  constructor(spreadsheet, headers) { this.spreadsheet = spreadsheet; this.values = [headers.slice()]; }
  getLastColumn() { return this.values.reduce((max, row) => Math.max(max, row.length), 0); }
  getLastRow() { return this.values.length; }
  getRange(row, column, rows, columns) { return new Range(this, row, column, rows, columns); }
  getDataRange() { return new Range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
}

class Spreadsheet {
  constructor() { this.sheets = {}; this.writeCount = 0; this.failOnWrite = 0; this.failOnWrites = []; }
  getSheetByName(name) { return this.sheets[name] || null; }
}

const homeHeaders = ['homeId', 'memberUserId', 'displayName', 'role', 'status', 'createdAt', 'updatedAt'];
const deviceHeaders = ['deviceId', 'homeId', 'memberUserId', 'status', 'assignedBy', 'assignedAt', 'updatedAt'];

function add(sheet, headers, values) { sheet.values.push(headers.map((header) => values[header] || '')); }
function expectCode(fn, code) {
  try { fn(); } catch (error) { assert.strictEqual(String(error && error.code), String(code)); return; }
  assert.fail(`expected ${code}`);
}
function find(sheet, headers, key, value) { return sheet.values.slice(1).map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] || '']))).filter((row) => row[key] === value); }

function setup(options = {}) {
  const spreadsheet = new Spreadsheet();
  spreadsheet.sheets.Home_Members = new Sheet(spreadsheet, homeHeaders);
  spreadsheet.sheets.Device_Memberships = new Sheet(spreadsheet, deviceHeaders);
  add(spreadsheet.sheets.Home_Members, homeHeaders, { homeId: 'home-a', memberUserId: 'father', displayName: '父', role: options.adminRole || 'admin', status: 'active' });
  add(spreadsheet.sheets.Device_Memberships, deviceHeaders, { deviceId: 'admin-device', homeId: options.adminDeviceHome || 'home-a', memberUserId: 'father', status: 'active' });
  if (options.duplicateTargetDevice) {
    add(spreadsheet.sheets.Device_Memberships, deviceHeaders, { deviceId: 'target-device', homeId: 'home-a', memberUserId: 'father', status: 'disabled' });
    add(spreadsheet.sheets.Device_Memberships, deviceHeaders, { deviceId: 'target-device', homeId: 'home-a', memberUserId: 'father', status: 'disabled' });
  }
  if (options.existingSecondSon) add(spreadsheet.sheets.Home_Members, homeHeaders, {
    homeId: 'home-a', memberUserId: 'second_son', displayName: options.secondSonDisplayName || '次男',
    role: options.secondSonRole || 'self_record', status: options.secondSonStatus || 'active', createdAt: 'existing-created', updatedAt: 'existing-updated',
  });
  if (options.duplicateSecondSon) add(spreadsheet.sheets.Home_Members, homeHeaders, { homeId: 'home-a', memberUserId: 'second_son', displayName: '次男', role: 'self_record', status: 'active' });
  if (options.existingSecondSonDevice) add(spreadsheet.sheets.Device_Memberships, deviceHeaders, { deviceId: 'son-device-a', homeId: 'home-a', memberUserId: 'second_son', status: options.existingSecondSonDeviceStatus || 'active', assignedBy: 'pairing_approval:existing-son' });
  if (options.targetDeviceMember) add(spreadsheet.sheets.Device_Memberships, deviceHeaders, {
    deviceId: 'son-phone',
    homeId: options.targetDeviceHome || 'home-a',
    memberUserId: options.targetDeviceMember,
    status: options.targetDeviceStatus || 'active',
    assignedBy: options.targetDeviceAssignedBy || 'pairing_approval:op-son',
    assignedAt: options.targetDeviceAssignedAt || 'old-assigned-at',
    updatedAt: options.targetDeviceUpdatedAt || 'old-updated-at',
  });
  const registry = { devices: { 'admin-device': { status: 'active' } } };
  const context = {
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
    verifyHomeControlRegistryDevice_(deviceId, credential, suppliedRegistry) {
      assert.strictEqual(suppliedRegistry, registry, 'must use supplied Registry while lock is held');
      if (deviceId !== 'admin-device' || credential !== 'credential') throw Object.assign(new Error('UNAUTHORIZED_DEVICE'), { code: 'UNAUTHORIZED_DEVICE' });
    },
    verifyHomeControlDevicePairing_(_deviceId, credential) {
      if (credential !== 'pairing') throw Object.assign(new Error('UNAUTHORIZED_DEVICE'), { code: 'UNAUTHORIZED_DEVICE' });
      return { handled: true, authorized: true };
    },
    Error, String, Object, Array,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gas', 'HomeMemberPolicy.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gas', 'HomeMembershipService.js'), 'utf8'), context);
  context.provisionMembershipFromApprovalTemplateWithinRegistryLock_ = function(actor, deviceId, templateName, operationId, now, diagnostics, approvalContext) {
    const policy = context.getHomeMemberPolicyByApprovalTemplate_(templateName);
    return context.provisionMembershipIdentityWithinRegistryLock_(actor, deviceId, policy.memberUserId, policy.displayName, operationId, now, diagnostics, approvalContext);
  };
  return { spreadsheet, registry, api: context };
}

function adminActor(api, registry) { return api.resolveMembershipApprovalAdminWithinRegistryLock_('admin-device', 'credential', registry, {}, '2026-07-26T12:00:00+09:00'); }
function pairingApprovalContext(deviceId, requestId) {
  return { requestKind: 'pairing', registryDeviceStatus: 'pending', requestDeviceId: deviceId, requestId };
}

{
  const { spreadsheet, registry, api } = setup();
  const result = api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'father-phone', 'father_add_device', 'op-father', '2026-07-26T12:00:00+09:00');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(result)), { memberUserId: 'father', role: 'admin', deviceId: 'father-phone', status: 'active' });
  assert.strictEqual(find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'father').length, 1);
  assert.strictEqual(find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'father-phone')[0].status, 'active');
}

{
  const { spreadsheet, registry, api } = setup();
  const actor = adminActor(api, registry);
  api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(actor, 'son-phone', 'second_son_initial', 'op-son', '2026-07-26T12:00:00+09:00', { userId: 'spoofed', role: 'admin', homeId: 'spoofed', capabilities: ['home.control'] });
  const son = find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'second_son')[0];
  const device = find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'son-phone')[0];
  assert.deepStrictEqual({ homeId: son.homeId, role: son.role, deviceHomeId: device.homeId, memberUserId: device.memberUserId }, { homeId: 'home-a', role: '', deviceHomeId: 'home-a', memberUserId: 'second_son' });
}

{
  const { spreadsheet, registry, api } = setup();
  const result = api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'daughter-phone', 'eldest_daughter_initial', 'op-daughter', '2026-09-14T12:00:00+09:00');
  const daughter = find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'eldest_daughter')[0];
  const device = find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'daughter-phone')[0];
  assert.deepStrictEqual(JSON.parse(JSON.stringify(result)), { memberUserId: 'eldest_daughter', role: '', deviceId: 'daughter-phone', status: 'active' });
  assert.deepStrictEqual({ displayName: daughter.displayName, role: daughter.role, deviceHomeId: device.homeId, memberUserId: device.memberUserId, status: device.status }, { displayName: '長女', role: '', deviceHomeId: 'home-a', memberUserId: 'eldest_daughter', status: 'active' });
}

expectCode(() => { const { registry, api } = setup({ adminRole: 'self_record' }); adminActor(api, registry); }, 'FORBIDDEN');
{
  const { spreadsheet, registry, api } = setup({ existingSecondSon: true, existingSecondSonDevice: true });
  const existingHomeRow = JSON.stringify(find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'second_son')[0]);
  const result = api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'op-son', '2026-07-26T12:00:00+09:00');
  assert.strictEqual(result.status, 'active');
  assert.strictEqual(find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'second_son').length, 1);
  assert.strictEqual(JSON.stringify(find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'second_son')[0]), existingHomeRow, 'existing Home_Member must not be rewritten');
  assert.strictEqual(find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'son-device-a')[0].status, 'active');
  assert.strictEqual(find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'son-phone')[0].status, 'active');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(api.resolveAuthenticatedActor_('son-device-a', 'pairing'))), { homeId: 'home-a', memberUserId: 'second_son', role: 'self_record', deviceId: 'son-device-a' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(api.resolveAuthenticatedActor_('son-phone', 'pairing'))), { homeId: 'home-a', memberUserId: 'second_son', role: 'self_record', deviceId: 'son-phone' });
}

{
  const { spreadsheet, registry, api } = setup({ existingSecondSon: true, existingSecondSonDevice: true, existingSecondSonDeviceStatus: 'disabled' });
  api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'op-son-clean-baseline', '2026-07-26T12:00:00+09:00');
  const sonMembers = find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'second_son');
  const sonDevices = find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'memberUserId', 'second_son');
  assert.strictEqual(sonMembers.length, 1, 'second_son Home_Member must remain unique');
  assert.strictEqual(sonDevices.filter((row) => row.deviceId === 'son-device-a' && row.status === 'disabled').length, 1, 'old second_son device changed');
  assert.strictEqual(sonDevices.filter((row) => row.deviceId === 'son-phone' && row.status === 'active').length, 1, 'new second_son device was not activated');
  assert.strictEqual(sonDevices.filter((row) => row.status === 'active').length, 1, 'second_son must have exactly one active device from the clean baseline');
}

{
  const now = '2026-08-25T12:34:56+09:00';
  const { spreadsheet, registry, api } = setup({
    existingSecondSon: true,
    targetDeviceMember: 'second_son',
    targetDeviceStatus: 'disabled',
    targetDeviceAssignedBy: 'pairing_approval:old-operation',
  });
  const beforeRows = spreadsheet.sheets.Device_Memberships.getLastRow();
  const approvalContext = pairingApprovalContext('son-phone', 'new-operation');
  const result = api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(
    adminActor(api, registry), 'son-phone', 'second_son_initial', 'new-operation', now, null, approvalContext
  );
  const device = find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'son-phone')[0];
  assert.strictEqual(result.status, 'active');
  assert.strictEqual(spreadsheet.sheets.Device_Memberships.getLastRow(), beforeRows, 're-registration appended a membership row');
  assert.deepStrictEqual(
    { homeId: device.homeId, memberUserId: device.memberUserId, status: device.status, assignedBy: device.assignedBy, assignedAt: device.assignedAt, updatedAt: device.updatedAt },
    { homeId: 'home-a', memberUserId: 'second_son', status: 'active', assignedBy: 'pairing_approval:new-operation', assignedAt: now, updatedAt: now }
  );
  assert(approvalContext.reRegistrationSnapshot, 're-registration snapshot was not exposed to the Registry commit lifecycle');
}

for (const options of [
  { targetDeviceMember: 'father', targetDeviceStatus: 'disabled', targetDeviceAssignedBy: 'pairing_approval:old-operation' },
  { targetDeviceMember: 'second_son', targetDeviceHome: 'other-home', targetDeviceStatus: 'disabled', targetDeviceAssignedBy: 'pairing_approval:old-operation' },
  { targetDeviceMember: 'second_son', targetDeviceStatus: 'active', targetDeviceAssignedBy: 'pairing_approval:old-operation' },
]) {
  expectCode(() => {
    const { registry, api } = setup(Object.assign({ existingSecondSon: true }, options));
    api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(
      adminActor(api, registry), 'son-phone', 'second_son_initial', 'new-operation', '2026-08-25T12:34:56+09:00', null,
      pairingApprovalContext('son-phone', 'new-operation')
    );
  }, 'MEMBERSHIP_CONFLICT');
}

for (const invalidContext of [
  { requestKind: 'membership', registryDeviceStatus: 'active', requestDeviceId: 'son-phone', requestId: 'new-operation' },
  { requestKind: 'pairing', registryDeviceStatus: 'active', requestDeviceId: 'son-phone', requestId: 'new-operation' },
  { requestKind: 'pairing', registryDeviceStatus: 'pending', requestDeviceId: 'other-phone', requestId: 'new-operation' },
  { requestKind: 'pairing', registryDeviceStatus: 'pending', requestDeviceId: 'son-phone', requestId: 'other-operation' },
]) {
  expectCode(() => {
    const { registry, api } = setup({
      existingSecondSon: true,
      targetDeviceMember: 'second_son',
      targetDeviceStatus: 'disabled',
      targetDeviceAssignedBy: 'pairing_approval:old-operation',
    });
    api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(
      adminActor(api, registry), 'son-phone', 'second_son_initial', 'new-operation', '2026-08-25T12:34:56+09:00', null, invalidContext
    );
  }, 'MEMBERSHIP_CONFLICT');
}

expectCode(() => {
  const { spreadsheet, registry, api } = setup({
    existingSecondSon: true,
    targetDeviceMember: 'second_son',
    targetDeviceStatus: 'disabled',
    targetDeviceAssignedBy: 'pairing_approval:old-operation',
  });
  add(spreadsheet.sheets.Device_Memberships, deviceHeaders, {
    deviceId: 'son-phone', homeId: 'home-a', memberUserId: 'second_son', status: 'disabled', assignedBy: 'pairing_approval:old-operation',
  });
  api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(
    adminActor(api, registry), 'son-phone', 'second_son_initial', 'new-operation', '2026-08-25T12:34:56+09:00', null,
    pairingApprovalContext('son-phone', 'new-operation')
  );
}, 'MEMBERSHIP_NOT_FOUND');

expectCode(() => {
  const { registry, api } = setup({
    existingSecondSon: true,
    secondSonStatus: 'disabled',
    targetDeviceMember: 'second_son',
    targetDeviceStatus: 'disabled',
    targetDeviceAssignedBy: 'pairing_approval:old-operation',
  });
  api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(
    adminActor(api, registry), 'son-phone', 'second_son_initial', 'new-operation', '2026-08-25T12:34:56+09:00', null,
    pairingApprovalContext('son-phone', 'new-operation')
  );
}, 'MEMBERSHIP_CONFLICT');

{
  const { spreadsheet, registry, api } = setup({
    existingSecondSon: true,
    targetDeviceMember: 'second_son',
    targetDeviceStatus: 'disabled',
    targetDeviceAssignedBy: 'pairing_approval:old-operation',
    targetDeviceAssignedAt: 'old-assigned-at',
    targetDeviceUpdatedAt: 'old-updated-at',
  });
  const before = find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'son-phone')[0];
  const verify = api.verifyActivatedDeviceMembershipForReRegistration_;
  api.verifyActivatedDeviceMembershipForReRegistration_ = () => { throw Object.assign(new Error('simulated read-back failure'), { code: 'MEMBERSHIP_CONFLICT' }); };
  expectCode(() => api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(
    adminActor(api, registry), 'son-phone', 'second_son_initial', 'new-operation', '2026-08-25T12:34:56+09:00', null,
    pairingApprovalContext('son-phone', 'new-operation')
  ), 'MEMBERSHIP_CONFLICT');
  api.verifyActivatedDeviceMembershipForReRegistration_ = verify;
  const after = find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'son-phone')[0];
  assert.deepStrictEqual(after, before, 'read-back failure did not restore the complete disabled membership row');
}

{
  const { spreadsheet, registry, api } = setup({
    existingSecondSon: true,
    targetDeviceMember: 'second_son',
    targetDeviceStatus: 'disabled',
    targetDeviceAssignedBy: 'pairing_approval:old-operation',
  });
  api.verifyActivatedDeviceMembershipForReRegistration_ = () => { throw Object.assign(new Error('simulated read-back failure'), { code: 'MEMBERSHIP_CONFLICT' }); };
  spreadsheet.failOnWrite = 2;
  expectCode(() => api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(
    adminActor(api, registry), 'son-phone', 'second_son_initial', 'new-operation', '2026-08-25T12:34:56+09:00', null,
    pairingApprovalContext('son-phone', 'new-operation')
  ), 'MEMBERSHIP_ROLLBACK_PENDING');
}

{
  const { spreadsheet, registry, api } = setup({ existingSecondSon: true, secondSonStatus: 'disabled' });
  api.provisionMembershipIdentityWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son', '次男', 'op-son', '2026-07-26T12:00:00+09:00');
  const son = find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'second_son')[0];
  assert.deepStrictEqual({ status: son.status, role: son.role }, { status: 'active', role: 'self_record' }, 'registration must preserve role while reactivating identity');
}
expectCode(() => { const { registry, api } = setup({ existingSecondSon: true, duplicateSecondSon: true }); api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'op-son', '2026-07-26T12:00:00+09:00'); }, 'MEMBERSHIP_NOT_FOUND');
{
  const { spreadsheet, registry, api } = setup({ existingSecondSon: true, secondSonRole: 'admin' });
  api.provisionMembershipIdentityWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son', '次男', 'op-son', '2026-07-26T12:00:00+09:00');
  assert.strictEqual(find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'second_son')[0].role, 'admin', 'registration overwrote an existing privileged role');
}
expectCode(() => { const { registry, api } = setup({ existingSecondSon: true, targetDeviceMember: 'father' }); api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'op-son', '2026-07-26T12:00:00+09:00'); }, 'MEMBERSHIP_CONFLICT');
expectCode(() => { const { registry, api } = setup({ duplicateTargetDevice: true }); api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'target-device', 'father_add_device', 'op-father', '2026-07-26T12:00:00+09:00'); }, 'MEMBERSHIP_NOT_FOUND');
expectCode(() => { const { registry, api } = setup({ adminDeviceHome: 'home-b' }); adminActor(api, registry); }, 'FORBIDDEN');

{
  const { spreadsheet, registry, api } = setup();
  spreadsheet.failOnWrite = 3; // Home member, disabled device membership, then active device membership.
  assert.throws(() => api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'op-retry', '2026-07-26T12:00:00+09:00'));
  const son = find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'second_son')[0];
  const device = find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'son-phone')[0];
  assert.strictEqual(son.status, 'disabled', 'failed new member must not remain active');
  assert.strictEqual(device.status, 'disabled', 'failed device membership must not become active');
  spreadsheet.failOnWrite = 0;
  assert.strictEqual(api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'op-retry', '2026-07-26T12:00:00+09:00').status, 'active');
  expectCode(() => api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'other-operation', '2026-07-26T12:00:00+09:00'), 'MEMBERSHIP_CONFLICT');
}

for (const failurePoint of [1, 2, 3]) {
  const { spreadsheet, registry, api } = setup();
  spreadsheet.failOnWrite = failurePoint;
  assert.throws(() => api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', `op-write-${failurePoint}`, '2026-07-26T12:00:00+09:00'));
  spreadsheet.failOnWrite = 0;
  assert.strictEqual(api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', `op-write-${failurePoint}`, '2026-07-26T12:00:00+09:00').status, 'active', `write ${failurePoint} must resume only with the same operation`);
}

{
  const { spreadsheet, registry, api } = setup();
  spreadsheet.failOnWrite = 2; // disabled father device membership exists; activation fails.
  assert.throws(() => api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'father-phone', 'father_add_device', 'op-father-retry', '2026-07-26T12:00:00+09:00'));
  assert.strictEqual(find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'father-phone')[0].status, 'disabled');
  assert.strictEqual(find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'father')[0].status, 'active');
  spreadsheet.failOnWrite = 0;
  assert.strictEqual(api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'father-phone', 'father_add_device', 'op-father-retry', '2026-07-26T12:00:00+09:00').status, 'active');
}

{
  const { spreadsheet, registry, api } = setup();
  spreadsheet.failOnWrite = 3;
  assert.throws(() => api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'op-device-bound', '2026-07-26T12:00:00+09:00'));
  spreadsheet.failOnWrite = 0;
  expectCode(() => api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'other-phone', 'second_son_initial', 'op-device-bound', '2026-07-26T12:00:00+09:00'), 'MEMBERSHIP_CONFLICT');
}

{
  const { spreadsheet, registry, api } = setup();
  const actor = adminActor(api, registry);
  api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(actor, 'father-phone', 'father_add_device', 'op-idempotent', '2026-07-26T12:00:00+09:00');
  const counts = [spreadsheet.sheets.Home_Members.getLastRow(), spreadsheet.sheets.Device_Memberships.getLastRow()];
  assert.strictEqual(api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(actor, 'father-phone', 'father_add_device', 'op-idempotent', '2026-07-26T12:00:00+09:00').status, 'active');
  assert.deepStrictEqual([spreadsheet.sheets.Home_Members.getLastRow(), spreadsheet.sheets.Device_Memberships.getLastRow()], counts, 'completed operation must be idempotent');
}

{
  const { spreadsheet, registry, api } = setup();
  spreadsheet.failOnWrites = [3, 4]; // active device write fails, then rollback of the new Home member fails.
  expectCode(() => api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'op-rollback', '2026-07-26T12:00:00+09:00'), 'MEMBERSHIP_ROLLBACK_PENDING');
  assert.strictEqual(find(spreadsheet.sheets.Device_Memberships, deviceHeaders, 'deviceId', 'son-phone')[0].status, 'disabled');
  assert.strictEqual(find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', 'second_son')[0].status, 'active');
  spreadsheet.failOnWrite = 0;
  spreadsheet.failOnWrites = [];
  assert.strictEqual(api.provisionMembershipFromApprovalTemplateWithinRegistryLock_(adminActor(api, registry), 'son-phone', 'second_son_initial', 'op-rollback', '2026-07-26T12:00:00+09:00').status, 'active');
}

for (const identity of [
  ['father', '父'], ['mother', '母'], ['eldest_son', '長男'],
  ['eldest_daughter', '長女'], ['second_son', '次男'], ['youngest_daughter', '次女'],
]) {
  const { spreadsheet, registry, api } = setup();
  const result = api.provisionMembershipIdentityWithinRegistryLock_(
    adminActor(api, registry), `device-${identity[0]}`, identity[0], identity[1], `op-${identity[0]}`, '2026-09-15T12:00:00+09:00'
  );
  const member = find(spreadsheet.sheets.Home_Members, homeHeaders, 'memberUserId', identity[0])[0];
  assert.strictEqual(result.status, 'active');
  assert.strictEqual(member.role, identity[0] === 'father' ? 'admin' : '', `${identity[0]} received a roster role during registration`);
}

for (const identity of [['unknown', '不明'], ['mother', '父']]) {
  expectCode(() => {
    const { registry, api } = setup();
    api.provisionMembershipIdentityWithinRegistryLock_(adminActor(api, registry), 'invalid-device', identity[0], identity[1], 'op-invalid', '2026-09-15T12:00:00+09:00');
  }, 'INVALID_MEMBER_IDENTITY');
}

{
  const { api } = setup();
  const views = JSON.parse(JSON.stringify(api.getEffectiveMemberAllowedViews_('youngest_daughter', '')));
  const sharedWrites = ['calendar.family.create', 'calendar.family.edit_own', 'calendar.family.delete_own', 'pet.health.record', 'family.inbox.submit'];
  for (const role of ['', 'self_record']) {
    const capabilities = api.getEffectiveMemberCapabilities_('youngest_daughter', role);
    for (const cap of ['home.read', 'calendar.family.read', 'health.self.record', 'memo.self.create', 'pet.health.read', 'family.inbox.read']) {
      assert(capabilities.includes(cap), cap);
    }
    for (const cap of [...sharedWrites, 'home.control', 'health.supervision.read', 'family.inbox.review']) {
      assert(!capabilities.includes(cap), cap);
    }
  }
  for (const [member, role] of [['youngest_daughter', 'admin'], ['youngest_daughter', 'guardian'], ['eldest_daughter', 'self_record']]) {
    const capabilities = api.getEffectiveMemberCapabilities_(member, role);
    assert(sharedWrites.every(cap => capabilities.includes(cap)));
  }
  assert.deepStrictEqual(views, ['home', 'inbox', 'nurse-okan', 'popio-health', 'bus']);
}

console.log('PASS identity-only membership provisioning, role preservation, operation-bound retry, fail-closed conflicts, and rollback recovery');

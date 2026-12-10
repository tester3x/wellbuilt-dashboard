import { chatBirthMatches, exactChatLoadCount, protectedChatAssignmentMode, autoModeApplies, autoWellCapacity, autoWellHasConflict } from '../chatDispatchAssignment';

const row = { companyId: 'company-a', requestedByDriverId: 'driver-a',
  requestedType: 'Production Water', requestedWell: 'Gabriel 7', status: 'needs_resolution' };
const birth = { request: row, companyId: 'company-a', driverId: 'driver-a',
  jobTypeId: 'pw', wellName: 'Gabriel 7', ndicWellName: 'Gabriel 7 NDIC', loadCount: 1 };

test('unconfigured or malformed protected settings default to manual', () => {
  expect(protectedChatAssignmentMode('company-a', undefined)).toBe('manual');
  expect(protectedChatAssignmentMode('company-a', { mode: 'auto' })).toBe('manual');
  expect(protectedChatAssignmentMode('company-a', {schemaVersion: 1, companyId: 'company-b', mode: 'auto', enabledBy: 'admin'})).toBe('manual');
  expect(protectedChatAssignmentMode('company-a', {schemaVersion: 1, companyId: 'company-a', mode: 'auto', enabledBy: 'admin'})).toBe('auto');
});

test('legacy single request and explicit exact loads are supported', () => {
  expect(exactChatLoadCount(row)).toBe(1);
  expect(exactChatLoadCount({...row, requestedLoadCount: 3, quantityIntent: 'exact'})).toBe(3);
  expect(chatBirthMatches(birth)).toBe(true);
  expect(chatBirthMatches({...birth, request: {...row, requestedWell: '  gabriel 7 NDIC '}})).toBe(true);
});

test.each(['clarify', 'shift_fit', 'unknown'])('never assigns unresolved %s quantity even if a number is supplied', intent => {
  expect(exactChatLoadCount({...row, quantityIntent: intent, requestedLoadCount: 1})).toBeNull();
  expect(chatBirthMatches({...birth, request: {...row, quantityIntent: intent, requestedLoadCount: 1}})).toBe(false);
});

test.each([null, 0, 21, 1.5, '1'])('refuses invalid explicit quantity %p', count => {
  expect(exactChatLoadCount({...row, requestedLoadCount: count})).toBeNull();
});

test('fails closed on tenant, requester, type, count, status and well mismatch', () => {
  expect(chatBirthMatches({...birth, companyId: 'foreign'})).toBe(false);
  expect(chatBirthMatches({...birth, driverId: 'other'})).toBe(false);
  expect(chatBirthMatches({...birth, jobTypeId: 'service'})).toBe(false);
  expect(chatBirthMatches({...birth, wellName: 'Gabriel 6', ndicWellName: ''})).toBe(false);
  expect(chatBirthMatches({...birth, loadCount: 2})).toBe(false);
  expect(chatBirthMatches({...birth, request: {...row, status: 'cancelled'}})).toBe(false);
  expect(chatBirthMatches({...birth, request: {...row, status: 'assigned'}})).toBe(true);
});

test('trusted staff can correct the quantity while automated birth still requires an exact match', () => {
  expect(chatBirthMatches({...birth, loadCount: 2, staffQuantityOverride: true})).toBe(true);
  expect(chatBirthMatches({...birth, loadCount: 2})).toBe(false);
  for (const loadCount of [0, 1.5, 21, '2']) {
    expect(chatBirthMatches({...birth, loadCount, staffQuantityOverride: true})).toBe(false);
  }
  expect(chatBirthMatches({...birth, loadCount: 2, staffQuantityOverride: true,
    request: {...row, status: 'superseded'}})).toBe(false);
});

const stamp = (ms: number) => ({toMillis: () => ms});
const settings = {schemaVersion: 1, companyId: 'company-a', mode: 'auto', enabledBy: 'admin', updatedAt: stamp(2000)};
test('mode changes cannot retroactively assign old requests', () => {
  expect(autoModeApplies('company-a', settings, {...row, createdAt: stamp(1999)})).toBe(false);
  expect(autoModeApplies('company-a', settings, {...row, createdAt: stamp(2000)})).toBe(true);
  expect(autoModeApplies('company-a', {...settings, mode: 'manual'}, {...row, createdAt: stamp(2001)})).toBe(false);
  expect(autoModeApplies('company-a', settings, row)).toBe(false);
});

const nowMs = Date.parse('2026-12-09T22:00:00Z');
const config = {bottomLevel: 3, tankHeight: 20, bblPerFoot: 60};
const status = {currentLevel: '9', lastPullBottomLevel: "8'0", lastPullDateTimeUTC: '2026-12-09T20:00:00Z', flowRate: '2:00:00'};
const capacity = {config, status, planningLoadBbls: 180, nowMs};
test('inventory requires real geometry, fresh reading and configured load size', () => {
  expect(autoWellCapacity(capacity)).toEqual({availableLoads: 2, basisMs: nowMs-7200000});
  expect(autoWellCapacity({...capacity, planningLoadBbls: undefined})).toBeNull();
  expect(autoWellCapacity({...capacity, config: {...config, bblPerFoot: undefined}})).toBeNull();
  expect(autoWellCapacity({...capacity, status: {...status, lastPullDateTimeUTC: '2026-12-08T20:00:00Z'}})).toBeNull();
  expect(autoWellCapacity({...capacity, status: {...status, lastPullDateTimeUTC: '2026-12-10T20:00:00Z'}})).toBeNull();
  expect(autoWellCapacity({...capacity, status: {...status, flowRate: 'Unknown'}})).toBeNull();
  expect(autoWellCapacity({...capacity, status: {...status, lastPullBottomLevel: "8'12"}})).toBeNull();
});
test('down, pipeline, and freshwater wells do not auto-dispatch production water', () => {
  expect(autoWellCapacity({...capacity, config: {...config, isDown: true}})).toBeNull();
  expect(autoWellCapacity({...capacity, config: {...config, routeType: 'freshwater'}})).toBeNull();
  expect(autoWellCapacity({...capacity, config: {...config, pipelineOperation: {mode: 'running'}}})).toBeNull();
  expect(autoWellCapacity({...capacity, status: {...status, wellDown: true}})).toBeNull();
});
test('competing active well assignments and stale completed jobs hold the request', () => {
  const target = {companyId: 'company-a', wellName: 'Gabriel 7', ndicWellName: 'Gabriel 7 NDIC', dispatchId: 'current', basisMs: 2000};
  const other = {id: 'other', companyId: 'company-a', wellName: ' Gabriel 7 NDIC ', status: 'pending', jobTypeId: 'pw'};
  expect(autoWellHasConflict([other], target)).toBe(true);
  expect(autoWellHasConflict([{...other, companyId: 'foreign'}], target)).toBe(false);
  expect(autoWellHasConflict([{...other, id: 'current'}], target)).toBe(false);
  expect(autoWellHasConflict([{...other, status: 'completed', assignedAt: stamp(2001)}], target)).toBe(true);
  expect(autoWellHasConflict([{...other, status: 'completed', assignedAt: stamp(1999)}], target)).toBe(false);
  expect(autoWellHasConflict([{...other, status: 'completed'}], target)).toBe(true);
});

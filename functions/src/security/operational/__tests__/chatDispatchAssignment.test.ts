import { chatBirthMatches, exactChatLoadCount, protectedChatAssignmentMode } from '../chatDispatchAssignment';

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

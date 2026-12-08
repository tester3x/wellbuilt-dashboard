import { authorizeMultiHaulJoin } from '../multiHaulJoin';
import { conflictingCommitment } from '../driverCommitment';
import type { ImmutableRevisionEnvelope } from '../jobPacketRevisionStore';
import type { DispatchBinding } from '../dispatchPacketPin';

const binding: DispatchBinding = { packageId: 'water', packetRevision: 3, contentHash: 'hash', policyHash: 'policy' };
function fixture() {
  const caller = { companyId: 'company', driverId: 'driver' };
  const anchorInvoice = { ...caller, dispatchId: 'anchor', haulGroupId: 'invoice-anchor', status: 'open', wellName: 'Gabriel 5', hauledTo: 'Hydro Clear' };
  const anchorDispatch = { ...caller, ...binding, invoiceDocId: 'invoice-anchor', jobTypeId: 'pw',
    builderOwnership: { kind: 'driver', actorId: 'driver' }, wellName: 'Gabriel 5',
    hauledTo: 'Hydro Clear', status: 'in_progress' };
  const anchorBirth = { ...caller, dispatchId: 'anchor' };
  const record = { wellName: 'Gabriel 4', hauledTo: 'Hydro Clear', haulGroupId: 'invoice-anchor' };
  const envelope = { jobTypes: [{ jobTypeId: 'pw', capabilities: ['multiHaul'] }],
    capabilities: [{ capabilityId: 'multiHaul' }] } as ImmutableRevisionEnvelope;
  return { groupId: 'invoice-anchor', dispatchId: 'child', caller, anchorInvoice, anchorDispatch,
    anchorBirth, record, jobTypeId: 'pw', binding, envelope };
}

test('bound open anchor authorizes a distinct pickup, with only its active family exempted from commitment conflict', () => {
  const input = fixture();
  expect(authorizeMultiHaulJoin(input)).toEqual({ ok: true, anchorDispatchId: 'anchor' });
  const jobs = [{ id: 'anchor', ...input.anchorDispatch }];
  const reservation = { ...input.caller, dispatchId: 'child', source: 'driver' as const,
    verifiedHaulGroupId: input.groupId, verifiedHaulAnchorId: 'anchor' };
  expect(conflictingCommitment(jobs, reservation)).toBeNull();
  expect(conflictingCommitment([...jobs, { ...jobs[0], id: 'unrelated', haulGroupId: undefined }], reservation)).toBe('unrelated');
});

test.each([
  (f: ReturnType<typeof fixture>) => { f.anchorInvoice.status = 'closed'; },
  (f: ReturnType<typeof fixture>) => { f.anchorInvoice.companyId = 'other'; },
  (f: ReturnType<typeof fixture>) => { f.anchorInvoice.driverId = 'other'; },
  (f: ReturnType<typeof fixture>) => { f.anchorInvoice.haulGroupId = 'other'; },
  (f: ReturnType<typeof fixture>) => { f.anchorDispatch.companyId = 'other'; },
  (f: ReturnType<typeof fixture>) => { f.anchorDispatch.status = 'completed'; },
  (f: ReturnType<typeof fixture>) => { f.anchorDispatch.invoiceDocId = 'other'; },
  (f: ReturnType<typeof fixture>) => { f.anchorBirth.driverId = 'other'; },
  (f: ReturnType<typeof fixture>) => { f.anchorDispatch.contentHash = 'other'; },
  (f: ReturnType<typeof fixture>) => { f.record.hauledTo = 'Other disposal'; },
  (f: ReturnType<typeof fixture>) => { f.record.wellName = 'Gabriel 5'; },
  (f: ReturnType<typeof fixture>) => { (f.envelope.jobTypes[0].capabilities as string[]).splice(0); },
])('unrelated, stale, closed or ungranted trips cannot join', change => {
  const f = fixture(); change(f);
  expect(authorizeMultiHaulJoin(f).ok).toBe(false);
});

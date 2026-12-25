import { fail, type StoreResult } from './jobPacketRevisionStore';
import {
  canonicalWellFromRecord,
  evaluateCreateIfAbsent,
  evaluateWellAuthorized,
  parseDispatchId,
  rejectCallerAuthorityFields,
  resolveCanonicalJobType,
  stampDispatchBinding,
  type BirthIdentity,
  type AuthorizedWellCatalog,
  type DispatchBinding,
} from './dispatchPacketPin';
import type { ImmutableRevisionEnvelope } from './jobPacketRevisionStore';

export const CREATE_DRIVER_DISPATCH_CALLABLE = 'createDriverDispatchIfAbsent';

export const DRIVER_DISPATCH_CREATE_ALLOWLIST = Object.freeze([
  'ticketSeriesId',
  'invoiceSeriesId',
  'wellName',
  'ndicWellName',
  'operator',
  'jobType',
  'jobTypeId',
  'serviceType',
  'waterTemperature',
  'disposal',
  'hauledTo',
  'driverFirstName',
  'driverPlanId',
  'driverPlanSlot',
  'driverPlanCount',
  'priority',
  'notes',
  'projectId',
  'splitGroupId',
  'haulGroupId',
  'splitSequence',
  'splitTotal',
  'bbls',
  'isHeavyWater',
] as const);

export function driverMayJoinProject(project: Record<string, unknown> | null, caller: { companyId: string; driverId: string }, record: Record<string, unknown>): boolean {
  if (!project || project.status !== 'active' || project.companyId !== caller.companyId) return false;
  const roster = [
    ...(Array.isArray(project.dayDriverIds) ? project.dayDriverIds : []),
    ...(Array.isArray(project.nightDriverIds) ? project.nightDriverIds : []),
    ...(Array.isArray(project.dayDriverHashes) ? project.dayDriverHashes : []),
    ...(Array.isArray(project.nightDriverHashes) ? project.nightDriverHashes : []),
  ];
  if (!roster.includes(caller.driverId)) return false;
  if (typeof project.operatorName === 'string' && project.operatorName.trim() &&
      typeof record.operator === 'string' && project.operatorName.trim().toLowerCase() !== record.operator.trim().toLowerCase()) return false;
  return true;
}

export function pickDriverCreateFields(record: Record<string, unknown>): StoreResult<{ fields: Record<string, unknown> }> {
  if (record.haulGroupId !== undefined && (typeof record.haulGroupId !== 'string'
      || !/^[A-Za-z0-9_-]{1,120}$/.test(record.haulGroupId))) return fail('invalid_haul_group');
  if (record.waterTemperature !== undefined && record.waterTemperature !== 'hot' && record.waterTemperature !== 'cold') return fail('invalid_water_temperature');
  for (const key of ['ticketSeriesId', 'invoiceSeriesId']) {
    if (record[key] !== undefined && (typeof record[key] !== 'string' || !/^[a-f0-9]{64}$/.test(record[key] as string)))
      return fail('invalid_number_series', key);
  }
  const rejected = rejectCallerAuthorityFields(record);
  if (!rejected.ok) return rejected;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (record[key] === undefined) continue;
    if (!(DRIVER_DISPATCH_CREATE_ALLOWLIST as readonly string[]).includes(key)) {
      return fail('unexpected_field', key);
    }
    out[key] = record[key];
  }
  return { ok: true, fields: out };
}

export function materializeDriverCreate(input: {
  caller: { driverId: string; companyId: string };
  fields: Record<string, unknown>;
  jobTypeId: string;
  binding: DispatchBinding;
}): Record<string, unknown> {
  return {
    ...input.fields,
    jobTypeId: input.jobTypeId,
    jobType: input.jobTypeId === 'pw' ? 'pw' : 'service',
    driverId: input.caller.driverId,
    companyId: input.caller.companyId,
    driverHash: input.caller.driverId,
    source: 'driver',
    builderOwnership: { kind: 'driver', actorId: input.caller.driverId },
    assignedBy: 'driver',
    status: 'pending',
    loadCount: 1,
    loadsCompleted: 0,
    priority: typeof input.fields.priority === 'number' ? input.fields.priority : 0,
    ...input.binding,
  };
}

export function evaluateDriverDispatchBirth(input: {
  dispatchId: unknown;
  caller: { driverId: string; companyId: string } | null;
  existing: Record<string, unknown> | null;
  record: Record<string, unknown>;
  envelope: ImmutableRevisionEnvelope;
  companyCustomJobTypes?: unknown[];
  wellCatalog?: AuthorizedWellCatalog;
}): StoreResult<{ result: 'create' | 'already_exists'; fields?: Record<string, unknown>; identity?: BirthIdentity }> {
  const id = parseDispatchId(input.dispatchId);
  if (!id.ok) return id;
  if (!input.caller?.driverId || !input.caller.companyId) return fail('unauthenticated_driver');
  const picked = pickDriverCreateFields(input.record);
  if (!picked.ok) return picked;
  const requestedJobType = (typeof picked.fields.jobTypeId === 'string' && picked.fields.jobTypeId.trim())
    ? picked.fields.jobTypeId.trim()
    : picked.fields.jobType;
  const jobType = resolveCanonicalJobType(requestedJobType, input.envelope.jobTypes, input.companyCustomJobTypes);
  if (!jobType.ok) return jobType;
  if (picked.fields.haulGroupId !== undefined && (!jobType.capabilities?.includes('multiHaul')
      || !input.envelope.capabilities.some(grant => grant.capabilityId === 'multiHaul')))
    return fail('multi_haul_not_authorized');
  // Preserve the governed job label (and the one hourly PW service variant)
  // without letting a caller invent an unrelated billing subtype.
  if (picked.fields.serviceType !== undefined) {
    const subtype = picked.fields.serviceType;
    const publishedLabel = input.envelope.jobTypes.find(jt => jt.jobTypeId === jobType.jobTypeId)?.label;
    const customLabel = input.companyCustomJobTypes?.map(raw => {
      if (typeof raw === 'string') return { id: raw.toLowerCase().replace(/[\s_]+/g, '-'), label: raw };
      if (!raw || typeof raw !== 'object') return null;
      const entry = raw as { id?: unknown; label?: unknown };
      if (typeof entry.label !== 'string') return null;
      return { id: typeof entry.id === 'string' ? entry.id : entry.label.toLowerCase().replace(/[\s_]+/g, '-'), label: entry.label };
    }).find(entry => entry?.id === jobType.jobTypeId)?.label;
    const allowed = jobType.jobTypeId !== 'pw' &&
      ((jobType.jobTypeId === 'service-work' && subtype === 'Production Water') ||
        subtype === publishedLabel || subtype === customLabel);
    if (!allowed) return fail('invalid_service_type');
  }
  const well = canonicalWellFromRecord(picked.fields);
  const catalog = input.wellCatalog;
  const catalogMatch = catalog && evaluateWellAuthorized(well.wellName, well.ndicWellName, catalog.names, catalog.ambiguous);
  const aliasKey = (name: string) => name.toLowerCase().replace(/\s+/g, ' ').trim();
  const outsideScope = catalog?.otherCompanyNames?.some(name => aliasKey(name) === aliasKey(well.wellName));
  // Older clients repeat free text in ndicWellName. Only the server may
  // classify it as a billing site. Physical pickup/split identities stay on
  // the catalog path, including hourly production water.
  const serviceSite = jobType.baseJobTypeId === 'service-work'
    && picked.fields.serviceType !== 'Production Water'
    && picked.fields.splitGroupId === undefined
    && picked.fields.splitSequence === undefined
    && picked.fields.splitTotal === undefined
    && well.wellName.length > 0 && typeof picked.fields.wellName === 'string'
    && picked.fields.wellName.length <= 160 && !/[\u0000-\u001f\u007f]/.test(picked.fields.wellName)
    && (picked.fields.ndicWellName === undefined || typeof picked.fields.ndicWellName === 'string')
    && (!well.ndicWellName || well.ndicWellName === well.wellName)
    && (input.existing
      ? input.existing.locationKind === 'service_site'
      : catalogMatch?.ok === false && catalogMatch.reason === 'well_unauthorized' && !outsideScope);
  if (serviceSite) {
    well.ndicWellName = '';
    picked.fields.ndicWellName = '';
    picked.fields.locationKind = 'service_site';
  }
  const binding = stampDispatchBinding(input.envelope);
  const identity: BirthIdentity = {
    companyId: input.caller.companyId,
    driverId: input.caller.driverId,
    jobTypeId: jobType.jobTypeId,
    binding,
    well,
  };
  const replay = evaluateCreateIfAbsent({ existing: input.existing, expected: identity });
  if (!replay.ok) return replay;
  if (replay.result === 'already_exists' && input.existing?.haulGroupId !== picked.fields.haulGroupId)
    return fail('haul_replay_mismatch');
  if (replay.result === 'already_exists') return { ok: true, result: 'already_exists', identity };
  return {
    ok: true,
    result: 'create',
    identity,
    fields: materializeDriverCreate({
      caller: input.caller,
      fields: picked.fields,
      jobTypeId: jobType.jobTypeId,
      binding,
    }),
  };
}

/** An ordinary self-start is distinct from a drawer plan or multi-stop job. */
export function isIndependentImmediateDriverDispatch(fields: Record<string, unknown>): boolean {
  return fields.source === 'driver' && !fields.projectId && !fields.splitGroupId && !fields.haulGroupId
    && fields.splitSequence === undefined && fields.splitTotal === undefined
    && fields.driverPlanId === undefined && fields.driverPlanSlot === undefined && fields.driverPlanCount === undefined;
}

/** A verified drawer plan can wait independently, even while work is underway. */
export function isIndependentDriverPlan(dispatchId: string, fields: Record<string, unknown>): boolean {
  const { driverPlanId, driverPlanSlot, driverPlanCount } = fields;
  return typeof driverPlanId === 'string' && /^[a-z0-9]{1,24}$/.test(driverPlanId)
    && typeof driverPlanSlot === 'number' && Number.isInteger(driverPlanSlot)
    && typeof driverPlanCount === 'number' && Number.isInteger(driverPlanCount)
    && driverPlanSlot >= 1 && driverPlanSlot <= driverPlanCount && driverPlanCount <= 20
    && dispatchId === `dplan_${driverPlanId}_${String(driverPlanSlot).padStart(2, '0')}`
    && !fields.projectId && !fields.splitGroupId && !fields.haulGroupId
    && fields.splitSequence === undefined && fields.splitTotal === undefined;
}

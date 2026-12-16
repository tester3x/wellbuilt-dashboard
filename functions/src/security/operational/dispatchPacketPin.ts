/**
 * Exact packet-revision pinning for governed dispatch birth.
 * Selectors are not authority. Binding fields are an inseparable group.
 */
import {
  PACKAGE_ID_RE,
  canonicalJson,
  fail,
  revisionDocId,
  snapshotPlain,
  validateStoredRevisionForBinding,
  type ImmutableRevisionEnvelope,
  type JobTypeEntry,
  type StoreResult,
} from './jobPacketRevisionStore';

export const PACKET_REF_KEYS = Object.freeze(['packageId', 'revision'] as const);

export const DISPATCH_BINDING_KEYS = Object.freeze([
  'packageId',
  'packetRevision',
  'contentHash',
  'policyHash',
] as const);

export const CALLER_REJECT_AUTHORITY_KEYS = Object.freeze([
  'builderOwnership',
  'companyId',
  'contentHash',
  'policyHash',
  'packetRevision',
  'implementedEffects',
  'schemaVersion',
  'hashSchemaVersion',
  'hashAlgorithm',
  'publishedByUid',
  'status',
] as const);

export type PacketRef = { packageId: string; revision: number };

export type DispatchBinding = {
  packageId: string;
  packetRevision: number;
  contentHash: string;
  policyHash: string;
};

export async function loadVerifiedRevisionFromData(
  exists: boolean,
  data: Record<string, unknown> | undefined,
  companyId: string,
  packetRef: PacketRef,
): Promise<StoreResult<{ envelope: ImmutableRevisionEnvelope; revisionDocId: string }>> {
  const docId = revisionDocId(companyId, packetRef.packageId, packetRef.revision);
  if (!exists) return fail('revision_not_found', 'packetRef');
  const validated = validateStoredRevisionForBinding(data || {}, {
    companyId,
    packageId: packetRef.packageId,
    revision: packetRef.revision,
  });
  if (!validated.ok) return validated;
  return { ok: true, envelope: validated.envelope, revisionDocId: docId };
}

export function parsePacketRef(raw: unknown): StoreResult<{ packetRef: PacketRef }> {
  if (raw === undefined || raw === null) return fail('packet_ref_required', 'packetRef');
  const snapped = snapshotPlain(raw, 'packetRef');
  if (!snapped.ok) return snapped;
  if (snapped.value === null || typeof snapped.value !== 'object' || Array.isArray(snapped.value)) {
    return fail('packet_ref_must_be_object', 'packetRef');
  }
  const obj = snapped.value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!(PACKET_REF_KEYS as readonly string[]).includes(key)) return fail('unknown_field', `packetRef.${key}`);
  }
  if (typeof obj.packageId !== 'string' || !PACKAGE_ID_RE.test(obj.packageId)) {
    return fail('malformed_id', 'packetRef.packageId');
  }
  if (obj.revision === 'latest') return fail('latest_rejected', 'packetRef.revision');
  if (typeof obj.revision !== 'number' || !Number.isInteger(obj.revision) || obj.revision < 1 || obj.revision > Number.MAX_SAFE_INTEGER) {
    return fail('invalid_revision', 'packetRef.revision');
  }
  return { ok: true, packetRef: { packageId: obj.packageId, revision: obj.revision } };
}

export function rejectCallerAuthorityFields(record: Record<string, unknown>): StoreResult<{ ok: true }> {
  const snapped = snapshotPlain(record, 'record');
  if (!snapped.ok) return snapped;
  if (snapped.value === null || typeof snapped.value !== 'object' || Array.isArray(snapped.value)) {
    return fail('record_must_be_object', 'record');
  }
  const obj = snapped.value as Record<string, unknown>;
  for (const key of CALLER_REJECT_AUTHORITY_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      return fail('caller_authority_field', key);
    }
  }
  if (Object.prototype.hasOwnProperty.call(obj, 'packageId') && obj.packageId !== undefined) {
    return fail('caller_package_id_not_authority', 'packageId');
  }
  if (Object.prototype.hasOwnProperty.call(obj, 'packetRef')) {
    return fail('packet_ref_not_in_record', 'packetRef');
  }
  return { ok: true };
}

export function stampDispatchBinding(envelope: ImmutableRevisionEnvelope): DispatchBinding {
  return {
    packageId: envelope.packageId,
    packetRevision: envelope.revision,
    contentHash: envelope.contentHash,
    policyHash: envelope.policyHash,
  };
}

export function readDispatchBinding(job: Record<string, unknown> | null): {
  complete: boolean;
  partial: boolean;
  binding: Partial<DispatchBinding>;
} {
  if (!job) return { complete: false, partial: false, binding: {} };
  const binding: Partial<DispatchBinding> = {};
  if (typeof job.packageId === 'string' && job.packageId.trim()) binding.packageId = job.packageId.trim();
  if (typeof job.packetRevision === 'number' && Number.isInteger(job.packetRevision)) {
    binding.packetRevision = job.packetRevision;
  }
  if (typeof job.contentHash === 'string' && job.contentHash.trim()) binding.contentHash = job.contentHash.trim();
  if (typeof job.policyHash === 'string' && job.policyHash.trim()) binding.policyHash = job.policyHash.trim();
  const present = DISPATCH_BINDING_KEYS.filter((k) => binding[k] !== undefined).length;
  return { complete: present === DISPATCH_BINDING_KEYS.length, partial: present > 0 && present < DISPATCH_BINDING_KEYS.length, binding };
}

export function dispatchBindingsEqual(a: DispatchBinding, b: DispatchBinding): boolean {
  const ca = canonicalJson(a);
  const cb = canonicalJson(b);
  return ca.ok && cb.ok && ca.json === cb.json;
}

export const ALLOWED_CUSTOM_FAMILIES: readonly string[] = Object.freeze(['pw', 'service-work']);

export type ResolvedJobTypeInfo = {
  jobTypeId: string;
  baseJobTypeId: string;
  isCustom: boolean;
  capabilities?: readonly string[];
  lifecycleShape?: 'pickup_dropoff' | 'onsite_only';
  payBasis?: 'per_bbl' | 'hourly';
};

export function resolveCanonicalJobType(
  requested: unknown,
  jobTypes: readonly JobTypeEntry[],
  customJobTypes?: unknown[],
): StoreResult<ResolvedJobTypeInfo> {
  if (typeof requested !== 'string' || !requested.trim()) return fail('job_type_required', 'jobType');
  const id = requested.trim();
  const matches = jobTypes.filter((jt) => jt.jobTypeId === id);
  if (matches.length === 1) {
    return {
      ok: true,
      jobTypeId: matches[0].jobTypeId,
      baseJobTypeId: matches[0].jobTypeId,
      isCustom: false,
      capabilities: matches[0].capabilities,
      lifecycleShape: 'pickup_dropoff',
    };
  }
  if (matches.length > 1) return fail('ambiguous_job_type', 'jobType');
  const labelHits = jobTypes.filter((jt) => jt.label === id);
  if (labelHits.length) return fail('job_type_label_only', 'jobType');

  // Check company custom job types if provided
  if (Array.isArray(customJobTypes) && customJobTypes.length > 0) {
    for (const rawEntry of customJobTypes) {
      if (!rawEntry) continue;
      const entryObj = typeof rawEntry === 'object' && !Array.isArray(rawEntry) ? (rawEntry as Record<string, unknown>) : null;
      const entryLabel = entryObj && typeof entryObj.label === 'string' ? entryObj.label.trim() : (typeof rawEntry === 'string' ? rawEntry.trim() : '');
      if (!entryLabel) continue;
      const entrySlug = (entryObj && typeof entryObj.id === 'string' && entryObj.id.trim())
        ? entryObj.id.trim()
        : entryLabel.toLowerCase().replace(/[\s_]+/g, '-');

      // Reject if caller supplied the display label directly instead of the canonical slug
      if (id.toLowerCase() === entryLabel.toLowerCase() && id !== entrySlug) {
        return fail('job_type_label_only', 'jobType');
      }

      if (id === entrySlug) {
        // Reject if custom job type attempts to impersonate a built-in canonical ID
        if (jobTypes.some((jt) => jt.jobTypeId === entrySlug)) {
          return fail('canonical_collision', 'jobType');
        }

        // Matched company custom job type
        const baseId = entryObj && typeof entryObj.baseJobTypeId === 'string' && entryObj.baseJobTypeId.trim()
          ? entryObj.baseJobTypeId.trim()
          : 'service-work';

        // Base family must be an allowed governed family
        if (!ALLOWED_CUSTOM_FAMILIES.includes(baseId)) {
          return fail('unknown_job_type', 'baseJobTypeId');
        }

        const baseMatch = jobTypes.find((jt) => jt.jobTypeId === baseId);
        if (!baseMatch) {
          return fail('unknown_job_type', 'baseJobTypeId');
        }

        const lifecycleShape: 'pickup_dropoff' | 'onsite_only' = entryObj?.lifecycleShape === 'onsite_only' ? 'onsite_only' : 'pickup_dropoff';
        const customCaps = Array.isArray(entryObj?.capabilities) && entryObj.capabilities.length > 0
          ? entryObj.capabilities.map((c) => String(c).trim()).filter(Boolean)
          : (lifecycleShape === 'onsite_only' ? ['lifecycle'] : ['lifecycle', 'pickup']);

        const payBasis: 'per_bbl' | 'hourly' | undefined =
          entryObj?.payBasis === 'per_bbl' || entryObj?.payBasis === 'hourly'
            ? entryObj.payBasis
            : undefined;

        return {
          ok: true,
          jobTypeId: entrySlug,
          baseJobTypeId: baseId,
          isCustom: true,
          capabilities: customCaps,
          lifecycleShape,
          ...(payBasis ? { payBasis } : {}),
        };
      }
    }
  }

  return fail('unknown_job_type', 'jobType');
}

export type AuthorizedWellCatalog = {
  names: readonly string[];
  ambiguous: readonly string[];
  otherCompanyNames?: readonly string[];
};

/**
 * Canonical well allowlist from RTDB well_config.
 * Keys are short names; ndicName / wellName fields are aliases.
 * well_config is a globally shared Liquid Gold pool and typically has no
 * companyId; if a record carries a nonempty companyId it is tenant-bound.
 */
export function collectAuthorizedWellNames(
  catalog: unknown,
  actingCompanyId?: string,
): StoreResult<AuthorizedWellCatalog> {
  if (catalog === undefined || catalog === null) {
    return { ok: true, names: [], ambiguous: [] };
  }
  if (typeof catalog !== 'object' || Array.isArray(catalog)) {
    return fail('malformed_well_catalog', 'well_config');
  }
  const proto = Object.getPrototypeOf(catalog);
  if (proto !== Object.prototype && proto !== null) {
    return fail('malformed_well_catalog', 'well_config');
  }
  const byNorm = new Map<string, string>();
  const ambiguous = new Set<string>();
  const otherCompanyNames = new Set<string>();
  for (const key of Object.getOwnPropertyNames(catalog)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return fail('malformed_well_catalog', key);
    }
    const rec = (catalog as Record<string, unknown>)[key];
    if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) {
      return fail('malformed_well_catalog', key);
    }
    const obj = rec as Record<string, unknown>;
    const label = typeof obj.wellName === 'string' ? obj.wellName.trim() : '';
    const ndic = typeof obj.ndicName === 'string' ? obj.ndicName.trim() : '';
    const aliases = [key.trim(), label, ndic].filter(Boolean);
    const recordCompany = typeof obj.companyId === 'string' ? obj.companyId.trim() : '';
    if (recordCompany && recordCompany !== actingCompanyId?.trim()) {
      for (const alias of aliases) otherCompanyNames.add(alias.toLowerCase());
      if (typeof obj.ndicWellName === 'string' && obj.ndicWellName.trim())
        otherCompanyNames.add(obj.ndicWellName.trim().toLowerCase());
      continue;
    }
    if (!aliases.length) return fail('malformed_well_catalog', key);
    for (const alias of aliases) {
      const norm = alias.toLowerCase();
      const owner = byNorm.get(norm);
      if (owner && owner !== key) ambiguous.add(norm);
      else byNorm.set(norm, key);
    }
  }
  const names: string[] = [];
  for (const [norm] of byNorm) {
    if (!ambiguous.has(norm)) names.push(norm);
  }
  return { ok: true, names, ambiguous: [...ambiguous].sort(),
    ...(otherCompanyNames.size ? { otherCompanyNames: [...otherCompanyNames] } : {}) };
}

export function evaluateWellAuthorized(
  wellName: string,
  ndicWellName: string,
  authorizedNames: readonly string[],
  ambiguousNames: readonly string[] = [],
): StoreResult<{ wellName: string }> {
  const well = wellName.trim();
  const ndic = ndicWellName.trim();
  if (!well && !ndic) return fail('well_required', 'wellName');
  const wanted = [well, ndic].filter(Boolean).map((n) => n.toLowerCase());
  const ambiguous = new Set(ambiguousNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  if (wanted.some((n) => ambiguous.has(n))) return fail('well_alias_ambiguous', 'wellName');
  if (!authorizedNames.length) return fail('well_scope_unavailable', 'wellName');
  const scope = authorizedNames.map((n) => n.trim().toLowerCase()).filter(Boolean);
  const ok = wanted.some((n) => scope.includes(n));
  if (!ok) return fail('well_unauthorized', 'wellName');
  return { ok: true, wellName: well || ndic };
}

export type AuthoritativeWell = {
  key: string;
  wellName: string;
  ndicWellName: string;
  companyId?: string;
};

/**
 * Server-authoritative well resolution against RTDB well_config.
 *
 * In well_config:
 * - key is the short name (e.g. 'Gabriel 5', 'Python', 'Thor 1')
 * - wellName is display/catalog name (falls back to key if omitted/empty)
 * - ndicName is the canonical NDIC identity (e.g. 'GABRIEL 5-28-33H', 'PYTHON 1')
 * - companyId scopes ownership; if absent/empty, well belongs to shared Liquid Gold pool ('liquid-gold')
 *
 * Rules:
 * 1. Caller may provide wellName (short name or catalog name) and/or ndicWellName.
 * 2. Matches against well_config keys and properties.
 * 3. Tenant isolation: cross-company wells are excluded; shared Liquid Gold pool wells are accessible across tenants.
 * 4. If both wellName and ndicWellName provided, must resolve to same record; mismatch fails with well_alias_mismatch:target.
 * 5. If matched record has no non-empty ndicName, fails closed with missing_ndic_identity:ndicWellName.
 * 6. If no accessible well matches, fails closed with target_well_not_found:target.
 */
export function resolveAuthoritativeWell(
  catalog: unknown,
  selector: { wellName?: unknown; ndicWellName?: unknown },
  actingCompanyId?: string,
): StoreResult<{ well: AuthoritativeWell }> {
  if (catalog === undefined || catalog === null) {
    return fail('target_well_not_found', 'target');
  }
  if (typeof catalog !== 'object' || Array.isArray(catalog)) {
    return fail('malformed_well_catalog', 'well_config');
  }
  const proto = Object.getPrototypeOf(catalog);
  if (proto !== Object.prototype && proto !== null) {
    return fail('malformed_well_catalog', 'well_config');
  }

  const reqWell = typeof selector.wellName === 'string' ? selector.wellName.trim() : '';
  const reqNdic = typeof selector.ndicWellName === 'string' ? selector.ndicWellName.trim() : '';
  if (!reqWell && !reqNdic) {
    return fail('target_well_not_found', 'target');
  }

  type WellEntry = {
    key: string;
    wellName: string;
    ndicWellName: string;
    companyId: string;
  };

  const accessible: WellEntry[] = [];

  for (const key of Object.getOwnPropertyNames(catalog)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return fail('malformed_well_catalog', key);
    }
    const rec = (catalog as Record<string, unknown>)[key];
    if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) {
      return fail('malformed_well_catalog', key);
    }
    const obj = rec as Record<string, unknown>;
    const recordCompany = typeof obj.companyId === 'string' ? obj.companyId.trim() : '';
    if (recordCompany) {
      const actor = typeof actingCompanyId === 'string' ? actingCompanyId.trim() : '';
      if (!actor || recordCompany !== actor) {
        continue; // Tenant boundary: cross-company well is excluded
      }
    }

    const displayWellName = typeof obj.wellName === 'string' && obj.wellName.trim()
      ? obj.wellName.trim()
      : key.trim();
    const ndicName = typeof obj.ndicName === 'string' && obj.ndicName.trim()
      ? obj.ndicName.trim()
      : (typeof obj.ndicWellName === 'string' && obj.ndicWellName.trim() ? obj.ndicWellName.trim() : '');

    accessible.push({
      key: key.trim(),
      wellName: displayWellName,
      ndicWellName: ndicName,
      companyId: recordCompany || 'liquid-gold',
    });
  }

  function matchesTerm(entry: WellEntry, term: string): boolean {
    const norm = term.toLowerCase();
    if (entry.key.toLowerCase() === norm) return true;
    if (entry.wellName.toLowerCase() === norm) return true;
    if (entry.ndicWellName && entry.ndicWellName.toLowerCase() === norm) return true;
    return false;
  }

  function findHits(term: string): StoreResult<{ hits: WellEntry[] }> {
    const hits = accessible.filter((e) => matchesTerm(e, term));
    const uniqueKeys = new Map<string, WellEntry>();
    for (const h of hits) {
      uniqueKeys.set(h.key, h);
    }
    const unique = [...uniqueKeys.values()];
    if (unique.length > 1) {
      return fail('well_alias_ambiguous', 'target');
    }
    return { ok: true, hits: unique };
  }

  let chosen: WellEntry | null = null;

  if (reqWell && reqNdic) {
    const wellResult = findHits(reqWell);
    if (!wellResult.ok) return wellResult;
    const ndicResult = findHits(reqNdic);
    if (!ndicResult.ok) return ndicResult;

    const wellHit = wellResult.hits[0] || null;
    const ndicHit = ndicResult.hits[0] || null;

    if (!wellHit && !ndicHit) {
      return fail('target_well_not_found', 'target');
    }
    if (!wellHit || !ndicHit || wellHit.key !== ndicHit.key) {
      return fail('well_alias_mismatch', 'target');
    }
    chosen = wellHit;
  } else if (reqWell) {
    const wellResult = findHits(reqWell);
    if (!wellResult.ok) return wellResult;
    if (!wellResult.hits.length) {
      return fail('target_well_not_found', 'target');
    }
    chosen = wellResult.hits[0];
  } else {
    const ndicResult = findHits(reqNdic);
    if (!ndicResult.ok) return ndicResult;
    if (!ndicResult.hits.length) {
      return fail('target_well_not_found', 'target');
    }
    chosen = ndicResult.hits[0];
  }

  if (!chosen.ndicWellName) {
    return fail('missing_ndic_identity', 'ndicWellName');
  }

  return {
    ok: true,
    well: {
      key: chosen.key,
      wellName: chosen.wellName,
      ndicWellName: chosen.ndicWellName,
      companyId: chosen.companyId,
    },
  };
}

export type WellIdentity = {
  wellName: string;
  ndicWellName: string;
};

export type BirthIdentity = {
  companyId: string;
  driverId: string;
  jobTypeId: string;
  binding: DispatchBinding;
  well: WellIdentity;
  ticketSeriesId?: string;
  invoiceSeriesId?: string;
  splitGroupId?: string;
  splitSequence?: number;
  splitTotal?: number;
  projectId?: string;
};

export function readCanonicalWell(job: Record<string, unknown> | null): StoreResult<{ well: WellIdentity }> {
  if (!job) return fail('missing_well_identity', 'wellName');
  if (typeof job.wellName !== 'string') return fail('missing_well_identity', 'wellName');
  if (typeof job.ndicWellName !== 'string') return fail('missing_well_identity', 'ndicWellName');
  return {
    ok: true,
    well: { wellName: job.wellName.trim(), ndicWellName: job.ndicWellName.trim() },
  };
}

export function wellsEqual(a: WellIdentity, b: WellIdentity): boolean {
  return a.wellName === b.wellName && a.ndicWellName === b.ndicWellName;
}

export function canonicalWellFromRecord(record: Record<string, unknown>): WellIdentity {
  return {
    wellName: typeof record.wellName === 'string' ? record.wellName.trim() : '',
    ndicWellName: typeof record.ndicWellName === 'string' ? record.ndicWellName.trim() : '',
  };
}

export function evaluateCreateIfAbsent(input: {
  existing: Record<string, unknown> | null;
  expected: BirthIdentity;
}): StoreResult<{ result: 'create' | 'already_exists' }> {
  if (!input.existing) return { ok: true, result: 'create' };
  const existing = input.existing;
  const bind = readDispatchBinding(existing);
  if (!bind.complete || bind.partial) return fail('conflict', 'binding');
  const existingBind = bind.binding as DispatchBinding;
  if (!dispatchBindingsEqual(existingBind, input.expected.binding)) return fail('conflict', 'binding');
  const company = typeof existing.companyId === 'string' ? existing.companyId.trim() : '';
  const driver = typeof existing.driverId === 'string' ? existing.driverId.trim() : '';
  // jobType is a display family ("service"); jobTypeId is the canonical packet
  // identity ("service-work") used when this dispatch was created.
  const jobType = typeof existing.jobTypeId === 'string' && existing.jobTypeId.trim()
    ? existing.jobTypeId.trim()
    : (typeof existing.jobType === 'string' ? existing.jobType.trim() : '');
  if (company !== input.expected.companyId) return fail('conflict', 'companyId');
  if (driver !== input.expected.driverId) return fail('conflict', 'driverId');
  if (jobType !== input.expected.jobTypeId) return fail('conflict', 'jobType');
  const existingWell = readCanonicalWell(existing);
  if (!existingWell.ok) return fail('conflict', existingWell.field || 'well');
  if (!wellsEqual(existingWell.well, input.expected.well)) {
    const field = existingWell.well.wellName !== input.expected.well.wellName ? 'wellName' : 'ndicWellName';
    return fail('conflict', field);
  }
  // A retry may only acknowledge the exact child and explicit series selected
  // by its original birth. Defaults can change later, so omitted series on a
  // legacy replay retain the stored selection instead of re-resolving it.
  for (const field of ['ticketSeriesId', 'invoiceSeriesId', 'splitGroupId', 'splitSequence', 'splitTotal', 'projectId'] as const) {
    const wanted = input.expected[field];
    if (wanted !== undefined && existing[field] !== wanted) return fail('conflict', field);
  }
  return { ok: true, result: 'already_exists' };
}

export function verifyDispatchPinsAgainstEnvelope(
  dispatch: Record<string, unknown>,
  envelope: ImmutableRevisionEnvelope,
  expectedCompanyId: string,
  companyCustomJobTypes?: unknown[],
): StoreResult<{ binding: DispatchBinding; resolvedJobType: ResolvedJobTypeInfo }> {
  const bound = requireCompleteBinding(dispatch);
  if (!bound.ok) return bound;
  const company = typeof dispatch.companyId === 'string' ? dispatch.companyId.trim() : '';
  if (!company || company !== expectedCompanyId) return fail('revision_tenant_mismatch', 'companyId');
  if (envelope.companyId !== expectedCompanyId) return fail('revision_tenant_mismatch', 'companyId');
  const expected = stampDispatchBinding(envelope);
  if (!dispatchBindingsEqual(bound.binding, expected)) {
    if (bound.binding.packageId !== expected.packageId) return fail('revision_package_mismatch', 'packageId');
    if (bound.binding.packetRevision !== expected.packetRevision) return fail('revision_mismatch', 'packetRevision');
    if (bound.binding.contentHash !== expected.contentHash) return fail('content_hash_mismatch', 'contentHash');
    return fail('policy_hash_mismatch', 'policyHash');
  }
  const candidate = typeof dispatch.jobTypeId === 'string' && dispatch.jobTypeId.trim()
    ? dispatch.jobTypeId.trim()
    : dispatch.jobType;
  const jobType = resolveCanonicalJobType(candidate, envelope.jobTypes, companyCustomJobTypes);
  if (!jobType.ok) return jobType;
  return { ok: true, binding: bound.binding, resolvedJobType: jobType };
}

export function rejectBindingMutation(
  existing: Record<string, unknown>,
  record: Record<string, unknown>,
): StoreResult<{ ok: true }> {
  const current = readDispatchBinding(existing);
  if (current.partial) return fail('partial_authority_group', 'binding');
  for (const key of DISPATCH_BINDING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined) {
      return fail('binding_immutable', key);
    }
  }
  if (current.complete) {
    for (const key of DISPATCH_BINDING_KEYS) {
      if (existing[key] === undefined || existing[key] === null) return fail('partial_authority_group', key);
    }
  }
  return { ok: true };
}

export function requireCompleteBinding(existing: Record<string, unknown> | null): StoreResult<{ binding: DispatchBinding }> {
  const read = readDispatchBinding(existing);
  if (read.partial) return fail('partial_authority_group', 'binding');
  if (!read.complete) return fail('unbound_dispatch', 'binding');
  return { ok: true, binding: read.binding as DispatchBinding };
}

export const DRIVER_DISPATCH_UPDATE_ALLOWLIST = Object.freeze([
  'status',
  'notes',
  'loadsCompleted',
  'invoiceDocId',
  'invoiceNumber',
  'driverStage',
  'prePickupHardPause',
  'driverDest',
  'stageUpdatedAt',
  'driverLat',
  'driverLng',
  'driverGpsAt',
  'hauledTo',
  // WB T's close outbox includes measured totals plus display context. The
  // callable persists only the measured fields; context cannot rewrite the
  // assigned driver, well, operator, or package.
  'completedAt',
  'totalBBL',
  'ticketNumber',
  'driver',
  'truckNumber',
  'wellName',
  'operator',
  'invoicingMode',
] as const);

const DRIVER_UPDATE_TRANSITIONS: Record<string, readonly string[]> = {
  accepted: ['in_progress', 'paused', 'completed'],
  in_progress: ['paused', 'completed', 'pending'],
  paused: ['in_progress', 'completed'],
};

export function evaluateExistingDispatchDriverUpdate(input: {
  existing: Record<string, unknown> | null;
  caller: { driverId: string; companyId: string };
  patch: Record<string, unknown>;
}): StoreResult<{ ok: true }> {
  if (!input.existing) return fail('cannot_create', 'dispatchId');
  const bound = requireCompleteBinding(input.existing);
  if (!bound.ok) return bound;
  const company = typeof input.existing.companyId === 'string' ? input.existing.companyId.trim() : '';
  const driver = typeof input.existing.driverId === 'string' ? input.existing.driverId.trim() : '';
  if (company !== input.caller.companyId) return fail('wrong_company');
  if (driver !== input.caller.driverId) return fail('other_driver');
  const bindGate = rejectBindingMutation(input.existing, input.patch);
  if (!bindGate.ok) return bindGate;
  for (const key of Object.keys(input.patch)) {
    if (input.patch[key] === undefined) continue;
    if (!(DRIVER_DISPATCH_UPDATE_ALLOWLIST as readonly string[]).includes(key)) {
      return fail('unexpected_field', key);
    }
  }
  const prev = typeof input.existing.status === 'string' ? input.existing.status.trim().toLowerCase() : '';
  if (input.patch.prePickupHardPause !== undefined &&
    (input.patch.prePickupHardPause !== true || input.patch.driverStage !== 'paused'
      || typeof input.patch.stageUpdatedAt !== 'number' || input.patch.status !== undefined)) {
    return fail('invalid_pre_pickup_hard_pause');
  }
  const next = typeof input.patch.status === 'string' ? input.patch.status.trim().toLowerCase() : prev;
  const loadCount = Number(input.existing.loadCount ?? 1);
  const loadsStarted = Number(input.existing.loadsCompleted ?? 0);
  const linkedInvoiceId = typeof input.existing.invoiceDocId === 'string' ? input.existing.invoiceDocId.trim() : '';
  const cycleToNextLoad = input.patch.status === 'pending' && ['in_progress', 'pending'].includes(prev)
    && Number.isInteger(loadCount) && loadCount > 1
    && Number.isInteger(loadsStarted) && loadsStarted >= 1 && loadsStarted < loadCount
    && linkedInvoiceId !== '' && input.patch.invoiceDocId === linkedInvoiceId;
  if (input.patch.status === 'pending' && !cycleToNextLoad) return fail('invalid_multi_load_cycle');
  const completionFields = ['completedAt', 'totalBBL', 'ticketNumber', 'driver',
    'truckNumber', 'wellName', 'operator', 'invoicingMode'];
  if (completionFields.some(key => input.patch[key] !== undefined)) {
    // Older WB Tickets builds persist a close payload before they know whether
    // this was the final load. A guarded cycle may carry those fields, but the
    // callable discards them when it writes the next pending load.
    if (next !== 'completed' && !cycleToNextLoad) return fail('completion_fields_require_completed_status');
    if (input.patch.completedAt !== undefined &&
      (typeof input.patch.completedAt !== 'number' || !Number.isFinite(input.patch.completedAt) ||
        input.patch.completedAt < 0 || input.patch.completedAt > 1e15)) {
      return fail('invalid_completed_at', 'completedAt');
    }
    if (input.patch.totalBBL !== undefined &&
      (typeof input.patch.totalBBL !== 'number' || !Number.isFinite(input.patch.totalBBL) ||
        input.patch.totalBBL < 0 || input.patch.totalBBL > 1e6)) {
      return fail('invalid_total_bbl', 'totalBBL');
    }
    if (input.patch.ticketNumber !== undefined &&
      !((typeof input.patch.ticketNumber === 'string' && input.patch.ticketNumber.length <= 64) ||
        (typeof input.patch.ticketNumber === 'number' && Number.isSafeInteger(input.patch.ticketNumber) && input.patch.ticketNumber >= 0))) {
      return fail('invalid_ticket_number', 'ticketNumber');
    }
    for (const key of ['driver', 'truckNumber', 'wellName', 'operator', 'invoicingMode']) {
      if (input.patch[key] !== undefined &&
        (typeof input.patch[key] !== 'string' || input.patch[key].length > 200)) {
        return fail('invalid_completion_context', key);
      }
    }
  }
  if (input.patch.driverStage !== undefined &&
    !['en_route_pickup', 'on_site_pickup', 'en_route_dropoff', 'on_site_dropoff', 'paused', 'completed'].includes(String(input.patch.driverStage))) {
    return fail('invalid_driver_stage', 'driverStage');
  }
  if (input.patch.driverDest !== undefined &&
    (typeof input.patch.driverDest !== 'string' || input.patch.driverDest.length > 200)) {
    return fail('invalid_driver_destination', 'driverDest');
  }
  if (input.patch.stageUpdatedAt !== undefined &&
    (typeof input.patch.stageUpdatedAt !== 'number' || !Number.isFinite(input.patch.stageUpdatedAt))) {
    return fail('invalid_stage_timestamp', 'stageUpdatedAt');
  }
  for (const key of ['driverLat', 'driverLng'] as const) {
    if (input.patch[key] !== undefined &&
      (typeof input.patch[key] !== 'number' || !Number.isFinite(input.patch[key]) ||
        Math.abs(input.patch[key] as number) > (key === 'driverLat' ? 90 : 180))) {
      return fail('invalid_driver_coordinate', key);
    }
  }
  if (input.patch.driverGpsAt !== undefined &&
    (typeof input.patch.driverGpsAt !== 'string' || input.patch.driverGpsAt.length > 64)) {
    return fail('invalid_driver_gps_time', 'driverGpsAt');
  }
  if (input.patch.hauledTo !== undefined &&
    (typeof input.patch.hauledTo !== 'string' || input.patch.hauledTo.length > 200)) {
    return fail('invalid_hauled_to', 'hauledTo');
  }
  if (['completed', 'cancelled', 'canceled', 'void'].includes(prev)) return fail('terminal_state', prev);
  if (typeof input.patch.status === 'string') {
    const allowed = DRIVER_UPDATE_TRANSITIONS[prev] || [];
    if (next !== prev && !allowed.includes(next)) return fail('invalid_transition', `${prev}->${next}`);
  }
  return { ok: true };
}

export function parseDispatchId(raw: unknown): StoreResult<{ dispatchId: string }> {
  if (typeof raw !== 'string' || !raw.trim()) return fail('dispatch_id_required', 'dispatchId');
  const dispatchId = raw.trim();
  if (dispatchId.length > 128 || dispatchId.includes('/')) return fail('invalid_format', 'dispatchId');
  return { ok: true, dispatchId };
}

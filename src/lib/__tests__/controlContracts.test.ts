/**
 * Dashboard control-contract tests.
 *
 * A rendered button is not "working" merely because a callable is deployed —
 * the chain control→handler→callable→payload→capability→response/error UI must
 * hold. These tests mechanically catch the failure classes called out in the
 * button-recovery packet: missing/wrong callable names, legacy rules-denied
 * direct writes, dead/no-op buttons, and regressions of the governed baseline.
 *
 * Run: node --test --experimental-strip-types src/lib/__tests__/controlContracts.test.ts
 *
 * Pure static analysis over source + a committed snapshot of the deployed
 * callable inventory. No Firebase, no network, no production calls.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../', import.meta.url)); // .../src/
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const DEPLOYED: { names: string[] } = JSON.parse(read('./deployedCallables.json'));
const deployedSet = new Set(DEPLOYED.names);

/**
 * Callables the Dashboard invokes that are NOT deployed. Each is BLOCKED on a
 * backend/security dependency owned outside the Dashboard lane. When a backend
 * deploys one, this list must shrink (a test below enforces that).
 */
const KNOWN_BLOCKED_MISSING: Record<string, string> = {
  listEquipmentInspectionReports: 'BLOCKED: full DVIR viewer is disabled by NEXT_PUBLIC_DVIR_FULL_REPORTS_ENABLED; backend rollout is pending.',
  getEquipmentInspectionReport: 'BLOCKED: full DVIR viewer is disabled by NEXT_PUBLIC_DVIR_FULL_REPORTS_ENABLED; backend rollout is pending.',
  getEquipmentInspectionEvidenceReadUrl: 'BLOCKED: full DVIR viewer is disabled by NEXT_PUBLIC_DVIR_FULL_REPORTS_ENABLED; evidence rollout is pending.',
  listWatchdogReviews: 'BLOCKED: tested remote review endpoint awaits explicit production deployment approval.',
  decideWatchdogReview: 'BLOCKED: tested remote review decision endpoint awaits explicit production deployment approval.',
  staffIngestDashboardPull: 'BLOCKED: exported in source, but absent from the 2026-09-23 production Functions inventory; deploy and verify this named callable before treating +Add Pull as working.',
  updateSpillNotificationPolicy: 'BLOCKED: deploy the spill-notification-policy callable (no deployed target).',
  staffBackfillDieselPrices: 'BLOCKED: deploy a governed diesel-backfill callable (only triggerDieselFetch/weeklyDieselPriceFetch exist).',
  staffRetireLegacyDriverLogin: 'BLOCKED: driver-identity lane (Laptop ChatGPT) — deploy retire-legacy-login callable.',
  staffHydrateCanonicalIdentity: 'BLOCKED: driver-identity lane (Laptop ChatGPT) — deploy hydrate-canonical-identity callable.',
  listNumberSeries: 'BLOCKED: WB-T managed numbering callable is absent from the live Functions inventory; do not enable Dashboard series controls yet.',
  setNumberSeriesCustomerDefault: 'BLOCKED: WB-T managed numbering callable is absent from the live Functions inventory; customer defaults cannot be saved yet.',
  setNumberSeriesDefault: 'BLOCKED: WB-T managed numbering callable is absent from the live Functions inventory; company defaults cannot be saved yet.',
  manageNumberSeries: 'BLOCKED: WB-T managed numbering callable is absent from the live Functions inventory; no new series can be opened yet.',
};

/** Callable names reached via a constant/adapter, not a string literal in the httpsCallable call. */
const KNOWN_INDIRECT_CALLABLES = ['adminSubmitPullEdit', 'createOwnerCompany'];

function walkTsx(dir: string): string[] {
  const out: string[] = [];
  for (const ent of readdirSync(dir, { withFileTypes: true, recursive: true }) as Array<{ name: string; parentPath?: string; path?: string; isFile(): boolean }>) {
    if (!ent.isFile()) continue;
    if (!/\.(ts|tsx)$/.test(ent.name)) continue;
    if (ent.name.endsWith('.test.ts') || ent.name.endsWith('.test.tsx')) continue;
    const base = (ent.parentPath ?? ent.path ?? dir);
    out.push(`${base}/${ent.name}`);
  }
  return out;
}

function scanCallableLiterals(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const re = /httpsCallable\s*(?:<[^>]*>)?\s*\(\s*[^,]+,\s*'([^']+)'\s*(?:\)|,)/g;
  for (const file of walkTsx(SRC)) {
    const body = readFileSync(file, 'utf8');
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      const name = m[1];
      if (!found.has(name)) found.set(name, []);
      found.get(name)!.push(file.replace(SRC, 'src/'));
    }
  }
  return found;
}

test('every httpsCallable name is DEPLOYED or explicitly BLOCKED (catches missing/wrong names)', () => {
  const called = scanCallableLiterals();
  const unknown: string[] = [];
  for (const name of called.keys()) {
    if (deployedSet.has(name)) continue;
    if (name in KNOWN_BLOCKED_MISSING) continue;
    unknown.push(name);
  }
  assert.deepEqual(unknown, [], `Callable(s) neither deployed nor documented-blocked: ${unknown.join(', ')}`);
});

test('indirect (adapter/constant) callables are deployed', () => {
  for (const name of KNOWN_INDIRECT_CALLABLES) {
    assert.ok(deployedSet.has(name), `${name} must be in the deployed inventory`);
  }
});

test('BLOCKED-missing callables are genuinely absent from the deployed inventory (shrink list when backend ships)', () => {
  for (const name of Object.keys(KNOWN_BLOCKED_MISSING)) {
    assert.ok(!deployedSet.has(name), `${name} is now deployed — remove it from KNOWN_BLOCKED_MISSING and wire/verify the control.`);
  }
});

// ── governed baseline must not regress (live 2b52c0cc) ───────────────────────

test('BASELINE: governed pull edit wired to adminSubmitPullEdit; no client packets/incoming write', () => {
  const core = read('../pullEditCore.ts');
  const wrap = read('../pullEdit.ts');
  assert.match(core, /ADMIN_PULL_EDIT_CALLABLE\s*=\s*'adminSubmitPullEdit'/);
  assert.ok(!/set\s*\(\s*ref\s*\(/.test(wrap) && !/packets\/incoming\/\$\{/.test(wrap), 'pullEdit must not direct-write packets/incoming');
});

test('BASELINE: governed pull delete wired to staffDeletePull (via core constant)', () => {
  assert.match(read('../pullDeleteCore.ts'), /DELETE_PULL_CALLABLE\s*=\s*'staffDeletePull'/);
  assert.match(read('../pullDelete.ts'), /DELETE_PULL_CALLABLE/, 'wrapper uses the core constant');
  // no direct-database fallback in the wrapper
  assert.ok(!/set\s*\(\s*ref\s*\(/.test(read('../pullDelete.ts')), 'pullDelete must not direct-write RTDB');
});

test('Phase-2 adapter cores target DEPLOYED callables (delete/dispatch/dismiss)', () => {
  const grab = (rel: string, re: RegExp): string => {
    const m = re.exec(read(rel));
    assert.ok(m, `${rel} must declare its callable constant`);
    return m![1];
  };
  const names = [
    grab('../pullDeleteCore.ts', /DELETE_PULL_CALLABLE\s*=\s*'([^']+)'/),
    grab('../staffWriteDispatchCore.ts', /STAFF_WRITE_DISPATCH_CALLABLE\s*=\s*'([^']+)'/),
    grab('../dismissDispatchCore.ts', /DISMISS_DISPATCH_CALLABLE\s*=\s*'([^']+)'/),
  ];
  assert.deepEqual(names, ['staffDeletePull', 'staffWriteDispatch', 'dismissDispatch']);
  for (const n of names) assert.ok(deployedSet.has(n), `${n} must be in the deployed inventory`);
});

test('BASELINE: Photo Review approve wired to reviewDispatchPhoto; tab present', () => {
  assert.match(read('../../app/photo-review/page.tsx'), /reviewDispatchPhoto/);
  assert.match(read('../tabs.ts'), /id:\s*'photo-review'/);
});

// ── Add Well: governed, payload-compatible, NO direct-write fallback ─────────

test('Add Well: staffCreateWellConfig sends the exact create-only contract {op:create,wellName,config}', () => {
  const adapter = read('../staffWriteWellConfig.ts');
  // create adapter → op:'create'
  const createBlock = adapter.slice(adapter.indexOf('staffCreateWellConfig'), adapter.indexOf('staffUpdateWellConfig'));
  assert.match(createBlock, /httpsCallable\([^,]+,\s*'staffWriteWellConfig'\)/);
  assert.match(createBlock, /op:\s*'create'/);
  assert.match(createBlock, /wellName:/);
  assert.match(createBlock, /config:/);
});

test('Add Well: handler has NO direct-write fallback to well_config', () => {
  const admin = read('../../app/admin/page.tsx');
  const start = admin.indexOf('const handleAddWell');
  const body = admin.slice(start, admin.indexOf('const handleUpdateWell', start));
  assert.ok(start >= 0 && body.length > 0, 'handleAddWell must exist');
  assert.ok(!/set\s*\(\s*ref\s*\(\s*db\s*,\s*`?well_config/.test(body), 'handleAddWell must not direct-write well_config');
  assert.match(body, /staffCreateWellConfig\(/);
});

// ── Save Changes: CONTRACT-BLOCKED (op:update vs create-only server) ─────────

test('CONTRACT GAP: Save Changes sends op:update but deployed staffWriteWellConfig is create-only (BLOCKED)', () => {
  const adapter = read('../staffWriteWellConfig.ts');
  const updateBlock = adapter.slice(adapter.indexOf('staffUpdateWellConfig'));
  assert.match(updateBlock, /op:\s*'update'/, 'update adapter sends op:update');
  assert.ok(deployedSet.has('staffWriteWellConfig'), 'target callable is deployed (but create-only)');
  // Documented dependency: backend must add op:update support (or a staffUpdateWellConfig callable).
  // When that ships, add an emulator/contract verification and reclassify Save Changes to WORKING.
});

// ── +Add Pull: rules-denied direct write, no governed dashboard target (BLOCKED) ─

test('+Add Pull uses governed staffIngestDashboardPull, not a client RTDB write', () => {
  const modal = read('../../components/AddPullModal.tsx');
  assert.match(modal, /staffIngestDashboardPull/);
  assert.doesNotMatch(modal, /set\s*\(\s*ref\s*\([^)]*packets\/incoming/);
});

// ── REPAIRED this branch (fix/dashboard-button-runtime-20260913) ─────────────
// These controls write company fields the DEPLOYED firestore.rules allow
// (companies update permitted for authenticated callers on non-protected keys;
// doeRegion + the settings toggles are NOT in protectedCompanyKeys()). The
// defect was UI-side: failures were swallowed to console / a fake success was
// shown. Each guard below pins the honest behavior so it cannot regress. A
// passing guard is SOURCE-VERIFIED, not a WORKING claim — full click-through
// needs a live callable (= production) and a DOM runner, neither available here.

function sliceHandler(body: string, startMarker: string, endMarker: string): string {
  const start = body.indexOf(startMarker);
  assert.ok(start >= 0, `handler ${startMarker} must exist`);
  const end = body.indexOf(endMarker, start + startMarker.length);
  return body.slice(start, end > start ? end : body.length);
}

test('REPAIR: billing DOE region change surfaces failures (no swallow)', () => {
  const billing = read('../../app/billing/page.tsx');
  const h = sliceHandler(billing, 'const handleRegionChange', '\n  };');
  assert.match(h, /updateCompanyFields\(/, 'writes via updateCompanyFields (rules-allowed field-merge)');
  assert.match(h, /setError\(/, 'a failed region save must be surfaced via setError, not swallowed');
});

test('REPAIR: admin "Add Route" no longer fakes a persisted create', () => {
  const admin = read('../../app/admin/page.tsx');
  const h = sliceHandler(admin, 'const handleAddRoute', '\n  };');
  assert.ok(!/"[^"]*"\s*\+\s*['"] created['"]/.test(h) && !/`Route "\$\{routeName\}" created`/.test(h),
    'must not claim the route was "created" — routes persist only when a well is assigned');
  assert.match(h, /staged/, 'must tell the operator the route is staged until a well is assigned');
});

test('REPAIR: OperationsCard surfaces write failures for every control', () => {
  const card = read('../../components/settings/OperationsCard.tsx');
  // Single governed write path + a visible error surface.
  assert.match(card, /const saveField\s*=/, 'all controls route through one saveField helper');
  assert.match(card, /setError\(/, 'failures set an error message');
  assert.match(card, /role="alert"/, 'the error message is rendered');
  // No control may swallow to console with no user-visible surface.
  assert.ok(!/catch\s*\(\s*err\s*\)\s*\{\s*console\.error\([^)]*\);\s*\}/.test(card),
    'no bare catch→console.error-only remains');
});

test('REPAIR: PhotosCard surfaces write failures for every control', () => {
  const card = read('../../components/settings/PhotosCard.tsx');
  assert.match(card, /role="alert"/, 'the error message is rendered');
  // three write handlers, each must set the error state in its catch
  const setErrCount = (card.match(/setError\(/g) || []).length;
  assert.ok(setErrCount >= 3, `each of the 3 write handlers must surface errors (found ${setErrCount} setError calls)`);
});

// ── REPAIRED Phase 3 (fix/dashboard-settings-controls-20260913) ──────────────
// Company-settings writes go through a DIRECT updateCompanyFields (companies/{id})
// that the deployed rules allow for ANY authenticated caller on non-protected
// keys — so the client capability gate is the ONLY capability enforcement. These
// guards pin that gate. (The absence of server-side capability enforcement on
// these direct writes is a rules-lane matter, out of Dashboard scope.)

test('GATE: OperationsCard requires canEdit — controls disabled + handler guarded', () => {
  const card = read('../../components/settings/OperationsCard.tsx');
  assert.match(card, /canEdit:\s*boolean/, 'canEdit is a required prop');
  assert.match(card, /const saveField[\s\S]{0,120}if \(!canEdit\) return;/, 'saveField hard-guards on canEdit');
  assert.match(card, /const locked = !canEdit/, 'derives a locked flag');
  assert.match(card, /disabled=\{locked \|\|/, 'controls are disabled when locked');
  assert.match(card, /View-only/, 'shows a view-only notice');
  assert.match(card, /from '@\/lib\/companySettingsCore'/, 'payloads come from the tested core builders');
});

test('GATE: PhotosCard requires canEdit — controls disabled + handlers guarded', () => {
  const card = read('../../components/settings/PhotosCard.tsx');
  assert.match(card, /canEdit:\s*boolean/, 'canEdit is a required prop');
  const guards = (card.match(/if \(!canEdit\) return;/g) || []).length;
  assert.ok(guards >= 3, `all 3 write handlers hard-guard on canEdit (found ${guards})`);
  assert.match(card, /disabled=\{locked \|\|/, 'inputs/toggle disabled when locked');
  assert.match(card, /parsePositivePhotoInt/, 'uses the tested int parser');
});

test('GATE: settings page passes manageCompany to Operations + Photos cards', () => {
  const page = read('../../app/settings/page.tsx');
  assert.match(page, /<OperationsCard[^>]*canEdit=\{hasCapability\(user, 'manageCompany'/, 'OperationsCard gated by manageCompany');
  assert.match(page, /<PhotosCard[^>]*canEdit=\{hasCapability\(user, 'manageCompany'/, 'PhotosCard gated by manageCompany');
});

test('GATE: billing DOE region requires editBilling — select disabled + handler guarded', () => {
  const billing = read('../../app/billing/page.tsx');
  assert.match(billing, /const canEditBilling = hasCapability\(user, 'editBilling'/, 'derives editBilling capability');
  const h = sliceHandler(billing, 'const handleRegionChange', '\n  };');
  assert.match(h, /if \(!canEditBilling\) return;/, 'region handler hard-guards on editBilling');
  assert.match(billing, /disabled=\{!canEditBilling\}/, 'region select disabled without editBilling');
  assert.match(h, /buildDoeRegion\(/, 'payload comes from the tested core builder');
});

test('Phase-3 core builders exist and are used by the controls', () => {
  const core = read('../companySettingsCore.ts');
  for (const fn of ['runCompanyFieldWrite', 'buildBooleanToggle', 'buildInvoicingMode', 'buildDoeRegion', 'parsePositivePhotoInt', 'buildMinPhotoCount']) {
    assert.match(core, new RegExp(`export (async )?function ${fn}|export const ${fn}`), `${fn} exported from core`);
  }
});

// ── AUDIT Phase 4B (audit/dashboard-controls-20260913) gate + honesty guards ──
// Confirmed Dashboard-side defects repaired during the exhaustive audit. These
// pin the client capability gates / honest-UI states so they cannot regress.
// They are containment, not closure — the underlying writes remain server-
// exposed (rules-lane follow-up).

test('AUDIT: photo-review mutate gate is capability-based (not a role denylist)', () => {
  const p = read('../../app/photo-review/page.tsx');
  assert.match(p, /canMutate = canView && hasCapability\(user, 'createDispatch'/, 'canMutate uses createDispatch capability');
  assert.ok(!/user\.role !== 'viewer'/.test(p), 'the old single-role denylist is gone');
  // pagination uses the raw server count, not the client-filtered count
  assert.match(read('../dispatchPhotoReview.ts'), /unfilteredCount:data\.items\.length/);
  assert.match(p, /const serverCount = data\.unfilteredCount/);
  assert.match(p, /setHasMore\(serverCount >= limit\)/);
});

test('AUDIT: performance/route surfaces read failures (no silent empty state)', () => {
  const p = read('../../app/performance/route/page.tsx');
  assert.match(p, /const \[loadError, setLoadError\]/);
  assert.match(p, /classifiedReadFailure\('route performance'/);
  assert.match(p, /Retry/);
});

test('AUDIT: TicketDetailModal load has a catch (no permanent spinner)', () => {
  const p = read('../../components/TicketDetailModal.tsx');
  assert.match(p, /\}\)\.catch\(\(err\) => \{/, 'Promise.all chain has a .catch');
  assert.match(p, /setLoadError/);
});

test('AUDIT: home module cards are capability-gated', () => {
  const p = read('../../app/page.tsx');
  for (const cap of ['viewMobile', 'viewTickets', 'viewBilling', 'viewPayroll']) {
    assert.ok(p.includes(`hasCapability(user, '${cap}'`), `home card gated by ${cap}`);
  }
});

test('AUDIT: billing Save/Delete price gated by editBilling', () => {
  const p = read('../../app/billing/page.tsx');
  assert.match(p, /const handleSavePrice[\s\S]{0,80}if \(!canEditBilling\) return;/, 'Save Price guarded');
  assert.match(p, /disabled=\{savingPrice \|\| !newPrice \|\| !canEditBilling\}/, 'Save Price button gated');
  assert.ok(/if \(!canEditBilling\) return;\s*\n\s*if \(!confirm\(`Delete price entry/.test(p), 'Delete price handler guarded');
});

test('AUDIT: payroll money mutations gated by approvePayroll + errors surfaced', () => {
  const p = read('../../app/payroll/page.tsx');
  assert.match(p, /const canApprovePayroll = hasCapability\(user, 'approvePayroll'/);
  const guards = (p.match(/if \(!canApprovePayroll\) return;/g) || []).length;
  assert.ok(guards >= 4, `all 4 deduction/bonus handlers guarded (found ${guards})`);
  // dead buttons disabled, not silent no-ops
  assert.ok(!/onClick=\{\(\) => \{\/\* TODO/.test(p), 'no empty TODO onClick remains');
});

test('AUDIT: dispatch Projects/chat direct-writes gated by createDispatch', () => {
  const p = read('../../app/dispatch/page.tsx');
  assert.match(p, /const guardCreateDispatch = \(\) =>/, 'message-returning project guard exists');
  const guards = (p.match(/if \(!guardCreateDispatch\(\)\) return;/g) || []).length;
  assert.ok(guards >= 4, `project handlers guarded (found ${guards})`);
  assert.match(p, /\{canCreateDispatch && \(\s*<button\s+onClick=\{\(\) => setShowAddPullModal\(true\)\}/, '+Add Pull entry gated');
});

test('AUDIT: mobile +Add Pull entry gated by createDispatch', () => {
  const p = read('../../app/mobile/page.tsx');
  assert.match(p, /const canAddPull = hasCapability\(user, 'createDispatch'/);
  assert.match(p, /\{canAddPull && \(/);
});

test('AUDIT: every mutation settings card has a canEdit gate + is passed one', () => {
  const cards = [
    'CompanyProfileCard', 'PackagesCard', 'CustomJobTypesCard', 'InvoiceConfigCard',
    'LevelReportsCard', 'OilCompaniesCard', 'RateSheetsCard', 'BillingConfigCard',
    'TicketTemplateCard', 'PayConfigCard', 'PayrollTemplateCard', 'BrandingCard',
    'SWDDirectoryCard', 'JsaCard', 'OperationsCard', 'PhotosCard',
  ];
  const page = read('../../app/settings/page.tsx');
  for (const c of cards) {
    const src = read(`../../components/settings/${c}.tsx`);
    assert.match(src, /canEdit/, `${c} declares a canEdit gate`);
    // Find the card's render line and assert it is passed a manageCompany/editBilling gate.
    const line = page.split('\n').find((l) => l.includes(`<${c} `) || l.includes(`<${c}\n`) || l.trimStart().startsWith(`<${c}`));
    assert.ok(line, `${c} is rendered on the settings page`);
    assert.ok(
      line!.includes(`canEdit={hasCapability(user, 'manageCompany'`) ||
      line!.includes(`canEdit={hasCapability(user, 'editBilling'`),
      `${c} is passed a manageCompany/editBilling canEdit gate`,
    );
  }
});

// ── AUDIT Phase 4C — closing repairs (gates before adapter, honest errors) ────
test('AUDIT-4C: billing projection + config mutations all guard editBilling before writing', () => {
  const p = read('../../app/billing/page.tsx');
  const guards = (p.match(/if \(!canEditBilling\) return;/g) || []).length;
  assert.ok(guards >= 7, `region/save/delete/generate/markSent/recordPayment/backfill all guarded (found ${guards})`);
});

test('AUDIT-4C: chat mutations gated (viewChat surface, sendChat sends, manageCompany profiles)', () => {
  const page = read('../../app/chat/page.tsx');
  assert.ok(page.includes("const canViewChat = hasCapability(user, 'viewChat'"));
  assert.ok(page.includes("const canSendChat = hasCapability(user, 'sendChat'"));
  assert.ok(page.includes("const canManageProfiles = hasCapability(user, 'manageCompany'"));
  assert.ok(page.includes('if (!canViewChat)'), 'page-level view gate');
  // handler guards call hasCapability inline; render gates use the derived consts
  assert.ok((page.match(/if \(!hasCapability\(user, 'sendChat'/g) || []).length >= 4, 'send/DM/group/archive guarded');
  assert.ok((page.match(/if \(!hasCapability\(user, 'manageCompany'/g) || []).length >= 5, 'monitor-profile CRUD guarded');
  assert.ok(page.includes('&& canSendChat'), 'send affordances render-gated');
  const sidebar = read('../../components/chat/ChatSidebar.tsx');
  assert.ok(sidebar.includes("const canSendChat = hasCapability(user, 'sendChat'"));
  assert.ok(sidebar.includes('if (!canViewChat)'), 'sidebar view gate');
});

test('AUDIT-4C: admin destructive well/route writes guard capability + no longer silently fail', () => {
  const p = read('../../app/admin/page.tsx');
  assert.ok(p.includes("const canManageWells = hasCapability(user, 'manageWells'"));
  assert.ok(p.includes("const canManageRoutes = hasCapability(user, 'manageRoutes'"));
  // delete-well handler: capability guard + a try/catch (was silent)
  const delWell = p.slice(p.indexOf('const executeDeleteWellWithAction'));
  const delWellBody = delWell.slice(0, delWell.indexOf('\n  };') + 4);
  assert.ok(/if \(!canManageWells\)/.test(delWellBody), 'delete-well guarded');
  assert.ok(/catch/.test(delWellBody), 'delete-well has try/catch');
  const delRoute = p.slice(p.indexOf('const executeDeleteRouteWithAction'));
  const delRouteBody = delRoute.slice(0, delRoute.indexOf('\n  };') + 4);
  assert.ok(/if \(!canManageRoutes\)/.test(delRouteBody), 'delete-route guarded');
  assert.ok(/catch/.test(delRouteBody), 'delete-route has try/catch');
});

test('AUDIT-4C: GPS recording + equipment + branding + seed controls gated', () => {
  const gps = read('../../components/admin/GpsRoutesTab.tsx');
  assert.ok(gps.includes("const canManageRoutes = hasCapability(user, 'manageRoutes'"));
  assert.ok((gps.match(/if \(!canManageRoutes\)/g) || []).length >= 1);
  const equip = read('../../components/admin/EquipmentTab.tsx');
  assert.ok(equip.includes("const canManageEquipment = hasCapability(user, 'manageEquipment'"));
  assert.ok(/if \(!canManageEquipment\)/.test(equip), 'equipment mutations guarded');
  const comp = read('../../components/admin/CompaniesTab.tsx');
  assert.ok(comp.includes("const canManageCompany = hasCapability(user, 'manageCompany'"));
  assert.ok(/if \(!canManageCompany\)/.test(comp), 'branding save guarded');
  const seed = read('../../components/settings/JobTypeRnDCard.tsx');
  assert.ok(/const canSeed = isPlatformAdmin\(user\)/.test(seed), 'seed gated to platform admin');
  assert.ok(/if \(!canSeed\)/.test(seed) && /confirm\(/.test(seed), 'seed guarded + confirm');
});

// ── Phase 5A — governed company-write migration (platform-admin path) ────────
test('5A: CompaniesTab routes platform company-field writes through adminUpdateCompanySafe', () => {
  const c = read('../../components/admin/CompaniesTab.tsx');
  // helper routes by caller class: platform → governed callable, tenant → direct
  assert.match(c, /const writeCompanyFields = async \(companyId: string, fields: Record<string, unknown>\) =>/);
  assert.match(c, /if \(isWbAdmin\) \{\s*await adminService\.updateCompanySafe\(\{ companyId, fields \}\);/);
  // the 5 migrated controls use the helper (2 operators + rate + pay + tier)
  assert.ok((c.match(/writeCompanyFields\(/g) || []).length >= 5, 'helper used at 5 migrated call sites');
  // migrated fields are no longer written by a raw direct updateDoc
  assert.ok(!/updateDoc\(doc\(firestore, 'companies', companyId\), \{\s*assignedOperators:/.test(c), 'operators not direct-written');
  assert.ok(!/updateDoc\(doc\(firestore, 'companies', rateSheetCompany\.id\)/.test(c), 'rate sheet not direct-written');
  assert.ok(!/updateDoc\(doc\(firestore, 'companies', payConfigCompany\.id\)/.test(c), 'pay config not direct-written');
  assert.ok(!/updateDoc\(doc\(firestore, 'companies', company\.id\), \{ tier \}\)/.test(c), 'tier not direct-written');
  // saveCompany platform edit still governed
  assert.match(c, /adminService\.updateCompanySafe\(\{ companyId: id, fields: data \}\)/);
});

// ── Dispatch priority/TTP consistency (fix/dashboard-dispatch-priority-ttp) ───
test('Dispatch TTP is height-first (no OVERDUE; via classifyWell)', () => {
  const page = read('../../app/dispatch/page.tsx');
  assert.match(page, /from '@\/lib\/dispatchPriority'/, 'priority helpers extracted to a testable lib');
  assert.match(page, /\{formatTTP\(well, asOfMs\)\}/, 'TTP cell renders formatTTP(well, asOfMs)');
  const lib = read('../dispatchPriority.ts');
  // formatTTP must NOT emit OVERDUE and must derive from classifyWell.
  const ft = lib.slice(lib.indexOf('export function formatTTP'), lib.indexOf('// ─── Prediction Model'));
  assert.ok(!/OVERDUE/.test(ft), 'formatTTP must not emit OVERDUE');
  assert.match(ft, /classifyWell\(/, 'formatTTP derives from classifyWell');
  for (const fn of ['classifyWell', 'formatTTP', 'getWellPrediction', 'formatNextPull']) {
    assert.match(lib, new RegExp(`export function ${fn}`), `${fn} exported from dispatchPriority`);
  }
});

// ── WB‑M vc58 parity actionable queue wiring (one shared asOfMs estimate) ────
test('Dispatch actionable queue is WB‑M-parity (classifyWell) + Current Level (Est.) on one 30s clock', () => {
  const page = read('../../app/dispatch/page.tsx');
  assert.match(page, /matchesView|wellBucket|classifyWell/, 'parity helpers imported');
  // queueView initializes from the URL (reload restoration) but DEFAULTS to needs-pull.
  assert.match(page, /const \[queueView, setQueueView\] = useState<QueueView>\(\(\) => \{/, 'queueView has an initializer');
  assert.match(page, /\? v : 'needs-pull'/, 'default view = needs-pull');
  assert.match(page, /matchesView\(w, queueView, asOfMs/, 'queue filtered by primary view at the shared asOfMs');
  assert.match(page, /classifyWell\(w, asOfMs, \{ assigned/, 'rows classified at the shared asOfMs with assignment');
  assert.match(page, />Current Level \(Est\.\)<\/th>/, 'Level column relabeled Current Level (Est.)');
  assert.match(page, /const c = classifyWell\(well, asOfMs\)/, 'Level cell uses classifyWell at asOfMs');
  // ONE shared client clock via the shared ticker (foreground/resume-aware); the
  // level projection advances off this single asOfMs with no per-30s Firebase writeback.
  assert.match(page, /const asOfMs = useSharedNow\(\)/, 'shared client clock (useSharedNow) present');
  assert.match(page, /import \{ useSharedNow \} from '@\/lib\/useSharedNow'/, 'shared ticker imported');
  // absolute predicted ready time drives the sort (not raw height/age)
  assert.match(page, /predictedReadyAtMs \?\? Number\.POSITIVE_INFINITY/, 'sorted by absolute predicted ready time');
  // cold-start guard: counts gated on readiness
  assert.match(page, /const queueReady = !loading && !dataLoading && !statusUnavailable && wells\.length > 0/, 'cold-auth count guard present');
  assert.match(page, /queueReady && viewCounts\[v\] > 0/, 'queue counts hidden until ready');
  assert.ok(!/priorityFilter/.test(page), 'legacy time-first priority filter removed');
  for (const label of ['Needs Pull', 'Next 24h', 'All Wells', 'Needs Data']) {
    assert.ok(page.includes(label), `view control has ${label}`);
  }
  const lib = read('../dispatchPriority.ts');
  for (const fn of ['classifyWell', 'wellBucket', 'matchesView', 'hasValidPrediction', 'formatAge', 'inchesToLevel']) {
    assert.match(lib, new RegExp(`export function ${fn}`), `${fn} exported`);
  }
});

// ── Live-status lifecycle + failure semantics (fix/dashboard-livestatus-lifecycle) ─
test('Dispatch live-status: governed-primary source-selection (zero forbidden RTDB), cold-auth gate, honest UNAVAILABLE', () => {
  const page = read('../../app/dispatch/page.tsx');
  // Governed callable is the chosen source; the direct-client RTDB status
  // subscription (claim-gated, denied for dashboard email users) is NOT attempted.
  assert.match(page, /adminGetWellPool\(viewedCompanyId\)/, 'uses company-scoped governed adminGetWellPool for status');
  assert.match(page, /mergeWellPool\(/, 'merges governed well status');
  assert.ok(!/subscribeToWellStatusesUnified/.test(page), 'no direct-client RTDB status subscription attempted');
  // Cold-start: wait for auth before any read.
  assert.match(page, /if \(loading\) return;/, 'read waits for auth readiness');
  assert.match(page, /\}, \[user, loading, operatingCompanyId\]\);/, 'effect tracks selected company as well as auth');
  // Failure semantics: queue-level UNAVAILABLE, never fabricated needs-data.
  assert.match(page, /const \[statusUnavailable, setStatusUnavailable\] = useState\(false\)/);
  assert.match(page, /setStatusUnavailable\(true\)/, 'governed-source failure → UNAVAILABLE');
  assert.match(page, /Live well status unavailable/, 'honest unavailable message (not "No wells")');
  assert.match(page, /!statusUnavailable/, 'counts gated on status availability');
  assert.ok(!/wellResponsesFromCatalog\(\(catalog\.wellConfig/.test(page), 'no catalog-only fallback');
  // Bounded retry only because the governed source can become authorized after
  // token restoration; deterministic cleanup.
  assert.match(page, /if \(attempts < 2\)/, 'bounded governed retry (not for a permanently forbidden path)');
  assert.match(page, /cancelled = true;/, 'deterministic cleanup');
  assert.match(page, /pool\.canViewWellPool === false/, 'honors server no-entitlement flag');
});

test('Dispatch Priority badge stays one line (responsive)', () => {
  const page = read('../../app/dispatch/page.tsx');
  assert.match(page, />Priority<\/th>/);
  assert.match(page, /min-w-\[88px\]/, 'Priority column has a minimum width');
  assert.match(page, /inline-block whitespace-nowrap px-1\.5 py-0\.5 text-\[10px\] font-bold rounded \$\{priority\.color\}/, 'badge is one-line (whitespace-nowrap)');
});

// ── Data-contract: governed merge enriches the classifier inputs ──────────
test('Well-pool merge carries the height-first classifier inputs (target/level/gain/timestamp)', () => {
  const core = read('../../lib/wellPoolCore.ts');
  // The pull-height target must be derived on the governed path (its absence
  // made every well VERIFY:missing_target in production).
  assert.match(core, /calcTankAtLevel\(/, 'derives pull-height target from geometry');
  assert.match(core, /tankAtLevel,/, 'roster rows carry the derived target');
  // Level, gain and observation timestamp overlaid from outgoing status.
  assert.match(core, /currentLevelInches:/, 'numeric level for the classifier');
  assert.match(core, /windowBblsDay:/, 'validated gain carried');
  assert.match(core, /bbls24hrs:/, 'AFR gain carried');
  assert.match(core, /timestampUTC:/, 'observation timestamp for freshness');
  // Left-join base is the full configured catalog (roster preserved).
  assert.match(core, /wellResponsesFromCatalog\(wellConfig\)\.map/, 'merge left-joins over full catalog');
  // wells.ts must NOT re-declare the merge (single source of truth in the core).
  const wells = read('../../lib/wells.ts');
  assert.ok(!/export function mergeWellPool/.test(wells), 'mergeWellPool lives only in the firebase-free core');
  assert.match(wells, /from '\.\/wellPoolCore'/, 'wells imports from the core');
  assert.match(wells, /export \{[^}]*\bwellResponsesFromCatalog\b[^}]*\bmergeWellPool\b[^}]*\};/, 'wells re-exports the core merge');
});

// ── Assign gating agrees with the documented eligibility policy ───────────
test('Row Assign gating: DOWN is deliberately dispatchable (confirm required, status never faked); NEEDS DATA / NO GAIN require an explained "Assign anyway" confirmation', () => {
  const page = read('../../app/dispatch/page.tsx');
  // DOWN is identified but NOT hard-blocked — the old assignBlocked=down gate is gone.
  assert.match(page, /const isDownWell = priority\.state === 'down';/, 'DOWN identified (not hard-blocked)');
  assert.ok(!/const assignBlocked = priority\.state === 'down';/.test(page), 'legacy DOWN hard-block removed');
  assert.match(page, /const assignOverride = priority\.state === 'verify' \|\| priority\.state === 'no-gain';/, 'verify/no-gain are overrides');
  assert.match(page, /const assignWarn = assignOverride \|\| isDownWell;/, 'DOWN + overrides both warn');
  // Assign button only disables during multi-select — never solely because a well is DOWN.
  assert.match(page, /disabled=\{selectedWells\.size > 0\}/, 'Assign button not disabled for DOWN alone');
  // DOWN stays out of bulk select-all / checkbox so it is never swept into a batch unwarned.
  assert.match(page, /const bulkSelectBlocked = isDownWell;/, 'DOWN excluded from bulk selection');
  assert.match(page, /q\.priority\.state !== 'down'/, 'select-all excludes DOWN');
  // Understandable override treatment — not a bare "Assign*".
  assert.match(page, /assignWarn \? 'Assign anyway' : 'Assign'/, 'warned wells read "Assign anyway"');
  assert.ok(!/'Assign\*'/.test(page), 'no bare Assign* label remains');
  // The exact verification reason is surfaced, and DOWN/override assignment requires confirmation.
  assert.match(page, /verifyReasonText\(priority\.reason\)/, 'shows the exact verification reason');
  assert.match(page, /is marked DOWN/, 'DOWN confirmation explains the deliberate override');
  assert.match(page, /window\.confirm\(/, 'DOWN/override assignment requires confirmation');
  // Requirement #4: dispatch NEVER mutates/falsifies wellDown.
  assert.ok(!/wellDown\s*[:=]\s*(?:true|false)/.test(page), 'dispatch never writes wellDown');
});

test('verifyReasonText maps every WB‑M-parity reason code to human text', () => {
  const src = read('../../lib/dispatchPriority.ts');
  assert.match(src, /export function verifyReasonText/);
  for (const code of ['missing_baseline', 'missing_timestamp', 'missing_target', 'no_flow_data']) {
    assert.match(src, new RegExp(`case '${code}':`), `${code} has explanatory text`);
  }
});

// ── Classifier exposes WB‑M-parity reason codes for genuinely-incomplete states ───
test('classifyWell emits reason codes (missing_baseline/missing_timestamp/missing_target/no_flow_data)', () => {
  const src = read('../../lib/dispatchPriority.ts');
  assert.match(src, /reason\?: string;/, 'WellClassification carries a reason');
  assert.match(src, /reason: 'missing_baseline'/);
  assert.match(src, /reason: 'missing_timestamp'/);
  assert.match(src, /reason: 'missing_target'/);
  assert.match(src, /reason: 'no_flow_data'/);
});

// ── CP3: detachable panes never leak customer data via the URL ────────────
test('DetachablePane opens a same-origin BLANK window (no data in URL) and falls back to docked', () => {
  const c = read('../../components/DetachablePane.tsx');
  // window.open with an empty URL — the child is about:blank, so no customer
  // data (well names, selections) is ever placed in a query string.
  assert.match(c, /window\.open\(\s*''/, 'child window opened with an empty URL');
  assert.ok(!/window\.open\([^)]*\?/.test(c), 'no query string passed to window.open');
  // Popup blocked → do not lose the pane; revert to docked.
  assert.match(c, /if \(!child\)/, 'guards a blocked/failed popup');
  assert.match(c, /onDock\(\)/, 'blocked popup reattaches (docks)');
  // Shared React subtree via a portal → selection stays wired to the Builder.
  assert.match(c, /createPortal\(children, container\)/, 'portals the live subtree (shared state)');
  assert.match(c, /copyStyles\(/, 'copies stylesheets into the child window');
});

test('Dispatch wires detachable Well Queue + Active Jobs with a persisted dock preference', () => {
  const page = read('../../app/dispatch/page.tsx');
  assert.match(page, /import \{ DetachablePane \} from '@\/components\/DetachablePane'/);
  // Both panes are detachable.
  assert.match(page, /title="Well Queue"/, 'Well Queue is detachable');
  assert.match(page, /title="Active Jobs"/, 'Active Jobs is detachable');
  // Dock preference persisted locally (per-viewer convenience, never customer data).
  assert.match(page, /wb\.dispatch\.queueDetached/, 'queue dock preference key');
  assert.match(page, /wb\.dispatch\.jobsDetached/, 'jobs dock preference key');
  assert.match(page, /localStorage\.setItem\('wb\.dispatch\.queueDetached'/, 'persists queue dock preference');
  // Pop Out / Reattach affordances present.
  assert.match(page, /Pop Out/, 'Pop Out control present');
  assert.match(page, /Reattach/, 'Reattach control present');
});

// ── Needs Pull global physical priority, in-place reassign, physical-demand split ──────
test('Dispatch Needs Pull: global physical priority sort, in-place reassign, physical-demand split', () => {
  const page = read('../../app/dispatch/page.tsx');
  // Assigned rows are detected, carry in-place Reassign control (no disabled Assign, no checkbox).
  assert.match(page, /const isAssigned = !!assignment;/, 'row detects assignment');
  assert.match(page, /openReassignInPlace\(assignment!\.job\)/, 'assigned row uses in-place Reassign');
  assert.match(page, /Reassign \$\{well\.wellName\} to another driver/, 'accessible Reassign label/title');
  // Unified global physical sort (compareQueueRows) — physical urgency is never demoted by assignment.
  assert.match(page, /\.sort\(compareQueueRows\)/, 'queue sorted by global physical priority');
  assert.match(page, /pwLifecycle/, 'uses the shared lifecycle helper');
  // In-place reassign updates the SAME dispatch (never mints a duplicate) + accepted confirm.
  assert.match(page, /reassignMode === 'in_place'/, 'in-place reassign branch');
  assert.match(page, /staffUpdateDispatch\(reassignJob\.id,\s*\{/, 'in-place updates existing dispatch id');
  assert.match(page, /job\.status === 'accepted'/, 'accepted reassign requires confirmation');
  // Counts: physical-demand total + Unassigned/Assigned split.
  assert.match(page, /needsPullSplit\.total/, 'primary count = physical demand (both groups)');
  assert.match(page, /needsPullSplit\.unassigned\} Unassigned/, 'exposes Unassigned split');
  assert.match(page, /needsPullSplit\.assigned\} Assigned/, 'exposes Assigned split');
});

// ── Shared well-level projection contract (fix/dashboard-wbm-well-status-live-levels) ──
test('one shared bounded clock (useSharedNow): interval + foreground/resume recompute + clean teardown', () => {
  const hook = read('../useSharedNow.ts');
  assert.match(hook, /setInterval\(tick, intervalMs\)/, 'single interval ticker');
  assert.match(hook, /addEventListener\('visibilitychange'/, 'recomputes on visibility change');
  assert.match(hook, /window\.addEventListener\('focus', tick\)/, 'recomputes on focus/resume');
  assert.match(hook, /tick\(\);\s*\n\s*return \(\) => \{/, 'catches up immediately on mount');
  assert.match(hook, /clearInterval\(id\)/, 'clears the interval on unmount');
  assert.match(hook, /removeEventListener\('visibilitychange'/, 'removes visibility listener');
  assert.match(hook, /removeEventListener\('focus', tick\)/, 'removes focus listener');
});

test('the ONE shared projection is the only current-level source (no compounding baseline)', () => {
  const proj = read('../wellLevelProjection.ts');
  // Baseline is the raw last-pull bottom ONLY — never a fallback to currentLevel.
  assert.match(proj, /parseFeetDecimal\(well\.lastPullBottomLevel\)/, 'baseline = raw last-pull bottom');
  assert.ok(!/parseFeetDecimal\(well\.currentLevel/.test(proj), 'never baselines on currentLevel (no compounding)');
  // classifyWell and projectWellLevel share the SAME input resolver.
  assert.match(read('../dispatchPriority.ts'), /wbmInputsFromWell\(well\)/, 'queue uses shared input resolver');
});

test('one shared timer per page, NONE per row (/mobile + /well)', () => {
  for (const rel of ['../../app/mobile/page.tsx', '../../app/well/page.tsx']) {
    const page = read(rel);
    const calls = (page.match(/useSharedNow\(/g) || []).length;
    assert.equal(calls, 1, `${rel}: exactly one shared ticker`);
    assert.ok(!/setInterval\(/.test(page), `${rel}: no ad-hoc per-page/per-row setInterval`);
  }
  const mobile = read('../../app/mobile/page.tsx');
  // Leaf rows read the shared instant via context — they do NOT run their own timer.
  assert.match(mobile, /const asOfMs = useContext\(NowContext\)/, 'rows consume the shared clock via context');
});

test('/mobile + /well read the governed pool, never the forbidden RTDB path', () => {
  for (const rel of ['../../app/mobile/page.tsx', '../../app/well/page.tsx']) {
    const page = read(rel);
    assert.match(page, /useGovernedWellPool\(\)/, `${rel}: governed source`);
    assert.ok(!/subscribeToWellStatusesUnified/.test(page), `${rel}: no unified RTDB subscription`);
    assert.ok(!/onValue\(/.test(page), `${rel}: no direct RTDB onValue read`);
    assert.match(page, /projectWellLevel\(/, `${rel}: renders the shared projection`);
  }
});

test('Assign + Reassign modals project the LIVE pool well and show "--" when governed data is absent', () => {
  const page = read('../../app/dispatch/page.tsx');
  // Reassign: resolve live well by name; null → '--' (not the copied reassignJob.currentLevel).
  assert.match(page, /wells\.find\(w => w\.wellName === reassignJob\.wellName\)/, 'reassign resolves live well');
  assert.match(page, /const proj = liveWell \? projectWellLevel\(liveWell, asOfMs\) : null/, 'reassign projects live or null');
  // Assign: each selected well (or the single target) resolves against the live pool.
  assert.match(page, /assignTarget\.wellName, loads: 0/, 'single assign target enters the shared details view');
  assert.match(page, /Array\.from\(selectedWells, \(\[name, loads\]\) => \(\{ name, loads \}\)\)/, 'every checked well gets its own details');
  assert.match(page, /max-h-\[min\(30vh,260px\)\] overflow-y-auto/, 'details scroll when many wells are selected');
  assert.match(page, /wells\.find\(w => w\.wellName === name\) \?\? null/, 'each chosen well resolves live or null');
  // Neither modal renders the raw copied currentLevel as the "current" value anymore.
  assert.ok(!/reassignJob\.currentLevel \|\| '--'/.test(page), 'reassign no longer shows copied currentLevel as level');
  assert.ok(!/assignTarget\.currentLevel \|\| '--'/.test(page), 'assign no longer shows stored currentLevel as level');
});

test('Queue selections carry their operator into PW and survive builder operator changes', () => {
  const page = read('../../app/dispatch/page.tsx');
  assert.match(page, /Operator: \{operatorForBuilderWell\(well\.wellName, allOperatorWells, well\.ndicName\) \|\| 'Not linked in well directory'\}/, 'each queue row identifies its own operator');
  assert.match(page, /setSelectedWells\(next\);\s*syncQueueSelectionOperator\(next\)/, 'queue selection updates builder operator');
  assert.match(page, /operators\.every\(name => name\.toLowerCase\(\) === first\.toLowerCase\(\)\)/, 'only a common operator is preselected');
  assert.match(page, /if \(builderTab !== 'pw'\) setSelectedWells\(new Map\(\)\)/, 'PW operator changes keep checked wells');
});

test('governed well-pool hook: authorized source only, honest unavailable, bounded refresh', () => {
  const hook = read('../useGovernedWellPool.ts');
  assert.match(hook, /adminGetWellPool\(user\.companyId \|\| operatingCompanyId\)/, 'governed callable receives the selected company');
  assert.match(hook, /mergeWellPool\(/, 'governed merge contract');
  assert.match(hook, /canViewGovernedWellPool\(user, operatingCompanyId\)/, 'selected-company entitlement gate');
  assert.match(hook, /setStatusUnavailable\(true\)/, 'honest UNAVAILABLE on genuine failure');
  assert.ok(!/onValue\(/.test(hook), 'no forbidden RTDB onValue read');
  assert.ok(!/subscribeToWellStatusesUnified/.test(hook), 'no unified RTDB subscription fallback');
});

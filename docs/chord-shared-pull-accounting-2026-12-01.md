# Chord shared-bank pull accounting — December 1, 2026

Status: implemented, compiled and replay-tested; NOT deployed or enabled. No live policy, history, loads, dispatch messages or receipts changed.

## Scope and retained evidence

Only ICEMAN FED CTB and MAVERICK FED CTB can opt in. Every canonical load keeps its packet identity, driver, barrels, top, original reported bottom, completion time and receipt. Shared accounting is a separate derived ledger/current projection, never a replacement load or a rewritten historical bottom. Reported drops are not additional withdrawals. Existing other-well processing is unchanged.

Prospective activation requires `well_config/<well>/sharedPullAccounting = {version: 1, enabled: true, enabledAt: <future ISO cutoff>, rateMinutesPerFoot: <reviewed frozen estimate>}`. Missing/invalid policy is inert. A production activation must use a fresh cutoff, not the replay cutoff. Do not replay or resend historical packets. Do not enable inferred outside withdrawals for these banks while this mode is active.

## Accounting and uncertainty

Distinct completions within a conservative 45-minute gap are *possible* overlapping/continuous activity, not proof of exact pump times. Groups are recomputed from unique canonical packet IDs in timestamp/ID order. Quiet gaps start another observation group. Missing/uncertain quantities break the sequence, conflicting duplicate IDs fail closed, and unbroken activity over two hours requires review instead of an indefinitely guessed baseline.

The starting observation is the first completion's reported top. The model assumes its top was taken at loading start; that is unverified. It uses an explicitly estimated 12–15 minute loading envelope per 140 bbl (scaled by that load's barrels). Production spans that initial loading envelope plus elapsed time to the last completion, ONCE. All group load barrels are subtracted ONCE. Later truck tops and identical bottoms cannot reset the shared balance. Same-time initial tops widen the estimate range. The midpoint is a derived estimate, not a newly measured bottom; metadata retains the range, policy rate, bank calibration and member IDs. Loading starts and durations are not represented as observed timestamps.

Ordinary posts from either pad are not verified quiet measurement windows. In this opt-in mode their individual rates, inventory-balance rates, overnight/window rates and prediction-accuracy samples cannot train production. The reviewed frozen rate is retained for estimates. Automatic learning from these ordinary posts stays held; a future verified quiet-window workflow is still needed before relearning can safely resume. Timing/rate assumptions must not be described as validation of a driver's bottom.

Shared projections reject newer watermarks and lost-membership updates. Near-time late arrivals can retain their individual load without regressing the latest projection; existing exact-ID and cross-key duplicate guards remain first. No polling, schedules, extra LG loads or historical repair job is introduced.

## Validation

- Functions TypeScript compilation passed.
- 55 focused tests across seven suites passed: unique loads, production once, same-time and reversed delivery, retries, conflicting duplicate, missing quantity, quiet separation, stale membership, current-only projection writes, frozen inventory/legacy AFR and suppression of outside-hauler inference.
- Read-only replay of current canonical receipts preserved 17 Iceman and four Maverick loads, all 21 identities/quantities, in 14 and two candidate groups respectively. Latest 140 + 140 Iceman pair totaled 280 bbl and used 13–16 minutes of production for its one-minute completion separation. History SHA256 before/after matched for both wells. Replay used the current saved rate solely as a frozen comparison assumption, not evidence it was accurately learned.
- Private evidence: `C:/dev/release-artifacts/chord-shared-accounting-replay-20261201.json` and `chord-shared-accounting-functions-final-20261201.log`. Raw customer posts and identities are outside Git.
- Broad suite found 14 failures across eight pre-existing suites (adminDashboardCatalog, addSplitLeg, wellPerformanceDrilldown, jobPacketRevisionStore, incomingVersionPublish, dashboardReadWriteClosure, dashboardWriteInventory, shiftAuthorityMigration). Re-running those eight with pre-change processor source supplied in memory reproduced all 14 failures (145 other assertions passed). The new AFR dependency was added to the existing wiring test fixture; its four checks now pass. No guard or test was removed/weakened to publish.

## Release disposition

Hold deployment and prospective activation until the existing backend failures and release scope are reviewed. Intended runtime release is scoped to dashboard processIncomingPull and recordOutsideHaulerWithdrawal; refreshFlowWindow is bundled with the processor. No Hosting, rules, other functions, mobile app, watchdog worker, signed record or old packet deployment/repair is part of this change. Reconcile remote source again before any eventual release; do not claim these checks establish an already-live fix.

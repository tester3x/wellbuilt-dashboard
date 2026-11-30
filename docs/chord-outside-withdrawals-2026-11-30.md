# Chord inferred outside withdrawals

Scope: ICEMAN FED CTB and MAVERICK FED CTB only. Estimates are separate,
unverified inventory discrepancies, never confirmed hauls or LG loads.

Implementation: `recordOutsideHaulerWithdrawal` reacts to new processed
observations. Disabled unless an explicit per-well policy is enabled in
`outside_withdrawal_policies/{well}`. Policies freeze a pre-activation production
rate and bank calibration; the estimator never learns a rate from its own
results. No schedule or polling. Non-Chord events return without database reads.

Balance: previous measured top + expected inflow - previous reported withdrawal
- current measured top. The current endpoint's withdrawal is excluded because
its top precedes that withdrawal. Consecutive observations avoid overlapping
intervals and subtract posted quantities once. Missing quantity, uncertain time,
down/pipeline barriers, simultaneous measurements and long intervals block
inference. Measured gauge-only observations have zero posted withdrawal.

Only model discrepancies above the noise envelope produce a record. Bounds are
explicit sensitivity allowances, not statistical confidence. Unverified tank
calibration stays unverified. No rounding to truck capacity, inferred load count,
driver, hauler identity, ticket or exact withdrawal time.

The only write target is `outside_hauler_withdrawals/{well}/{identity}`. Stable
endpoint identity plus a create-if-absent transaction make retries idempotent.
There are no writes to incoming/processed/outgoing packets, production,
performance, well status, canonical jobs, tickets, flow configuration or signed
records. Existing flow math and driver estimates remain unchanged. The ledger
is evidence for review; it does not yet add a mobile history row or dispatch
notification. Original endpoints and frozen assumptions remain in each record;
later corrections require review rather than silently rewriting that evidence.

Validation before activation:
- Functions TypeScript build passed.
- 46 tests passed across inference/trigger, flow-window and inventory-production
  suites, including disabled scope, no backfill, retry failure and no feedback.
- Read-only replay of eight post-activation Chord reports: one possible Maverick
  discrepancy, no Iceman discrepancy. No historical result submitted or resent.
  Real report data and replay details are stored outside Git under
  `C:/dev/release-artifacts/chord-outside-withdrawal-replay-20261130.json`.

Deployment scope: only the new trigger. Rules, Hosting, intake, photo fallback,
phone apps and existing processors are not released by this task. To stop
recording new estimates, set only the two policies' `enabled` fields false;
preserve the evidence ledger. A prospective cutoff prevents historical backfill.

Release receipt: source `adc662804b15d09bf916eafa34d6ecfd7e93190f` committed
and pushed. Only `dashboard:recordOutsideHaulerWithdrawal` deployed; Cloud
Functions independently reported ACTIVE, generation 1/version 1, updated
2026-11-30T17:37:34.656909389Z. Both policies were enabled and read back with a
prospective cutoff of 2026-11-30T17:37:52.909Z. Both estimate ledgers were empty
at activation, verifying no replay/backfill was published. Private deployment
and policy receipts are under `C:/dev/release-artifacts/chord-outside-withdrawal-*`.
The first live inferred discrepancy remains to be observed; no synthetic live
report was created to force it.

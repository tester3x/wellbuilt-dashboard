# Single-well dispatch channel intake

Mike authorized the existing channel-based watchdog for two new dispatch pads.
Their WhatsApp reporters do not require WB driver accounts. The existing
unbound-report path preserves author/channel provenance with null driver ID;
it never creates a ticket, invoice, timesheet entry or signed record.

Default-well policy supplies the sole channel well for unnamed structured
top/bottom/barrel posts. Explicit unknown/conflicting names and conversational
traffic are not converted into loads. New per-channel requireWrittenBarrels
holds incomplete quantities instead of invoking the existing provisional
barrel estimator/defaults. Existing channels retain their prior behavior.
Existing separately scoped timed gauge reporters can report a zero-barrel
level check without a WB account; explicit time and sender scope still apply.

Tank setup status/note are added to the existing authorized well-config
projection so the already installed Mobile156 can display the unverified
notice. No access predicate, raw-data permission, flow math or rules changed.

Activation is prospective using a fresh per-channel cutoff. Previously captured
messages are not replayed, and no inferred outside-hauler withdrawal is
submitted as a load. New reported levels may show an inventory change, but a
drop alone does not prove volume, timing or hauler identity. Complete-capture
inventory production must not be assumed on these shared sites.

Synthetic tests exercise both single-well scopes, null driver ownership,
same-message idempotency and missing-barrel refusal. Field identity/calibration,
sender details and exact activation receipts are private artifacts outside Git.

## Verified release

Code9f3454e2 added the opt-in written-volume guard and unverified metadata
projection. Only ingestWatchdogPullV2 and getDriverWellConfig were deployed.
Code8a63380e additionally holds foreign standalone well names appearing after
gauges before a single-well default can apply; only ingestWatchdogPullV2 was
redeployed.95 tests passed across actual intake, parser, timed gauge reporter
and WB-M scope suites. Functions TypeScript compiled.

Both installed receivers retain runtime baseb4156bba with the reviewed compiled
parser patch8a63380e, SHA256
d767783661a0b9358b4e1dae3779379a783efd44ae005a98d7b6bfec36babe30.
Backup was patched/reconnected before primary. Exact old parser and queue
backups were retained privately. Pre-activation undelivered Chord rows were
marked before_activation while each receiver was stopped; no canonical pull
was edited or retried. Both returned Connected/unpaused/Ready.

The final channel activation cutoff is2026-11-30T05:44:23.499Z
(November29,11:44:23PM Central). Full structured posts require actual written
barrels. Existing narrowly scoped timed gauge reporters still need stated time,
but never WB accounts. Unknown tank facts remain explicitly unverified.
No inferred outside-hauler load, driver account, ticket or receipt was fabricated.
No flow calculation, rules, Hosting, photo fallback or phone application changed.
The first valid post after activation still needs a real canonical receipt check;
synthetic tests and enabled configuration are not a live-delivery pass.

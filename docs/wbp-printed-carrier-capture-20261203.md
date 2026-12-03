# Printed-carrier capture — source checkpoint

Mike approved replacing driver pairing with one WBP setting: **Save tickets to
WellBuilt**. The default is off. Turning it on needs no WB account, company picker,
pairing code or manual unknown-carrier review. Every supported capture is grouped
by its ticket's printed Carrier. The raw name is preserved. Group keys normalize
only Unicode compatibility, case and whitespace; LLC, punctuation and aliases are
not guessed or stripped. Missing Carrier is a local capture error, never a guessed
company or a review item; printing remains usable.

Native installations create a private random write-only credential automatically.
The new `register` HTTP action is idempotent for the same installation secret and
grants no company membership, archive read or billing authority. Secrets are stored
only hashed on the server. Global registration and per-installation capture limits
bound admission. New `carrierCapture` writes private `wbp_archive_carriers` groups,
immutable revisions and durable receipts. Source provenance remains explicitly
`printed-carrier-unverified`: neither a driver switch nor text on a ticket proves
company ownership or an actual physical pull. WB M delivery stays disabled.

Capture can begin offline. The native first-enabled time is saved before capture
and supplied when the installation first connects. This is a client-asserted
capture boundary, not a pickup/work timestamp. Explicit captures made after opt-in
are admitted even if their job started earlier; no past tickets are scanned or
backfilled automatically. Source timestamps remain unchanged. Legacy company-paired
queue entries and endpoints remain supported without silently rerouting old records.
The new switch defaults off even for previously paired installations until a user
opts in to carrier-based capture. Off pauses new capture and pending uploads without
deleting queued data; an already-sent request may still return its receipt.

Unknown carriers simply have private groups; there is no exception-review queue.
Dashboard access is a separate verified company-onboarding task. A server-owned
`wbp_carrier_access/{carrierKey}` grant is required. Company staff cannot self-claim a
group by typing its name. `wbpBindCarrierAccess` requires the existing cryptographic
platform-admin claim, enabled platform-admin record, a real selected company and an
explicit declaration that account authorization was verified. Existing grants cannot
be transferred to another account through this operation. No automatic legal-entity
matching is claimed. Separate names can have separate verified grants; no records
are moved or merged. `wbpListCarrierAccess` and carrier-filtered searches expose only
the selected account's granted groups. Legacy paired searches remain available.
Reconciliation PDF, CSV, XLSX, XML and JSON exports retain a separate Printed carrier
field. The PDF table was rendered and visually checked with synthetic short/long
carrier names and unknown barrels; account IDs never replace the printed name.

Rollout is pending: `WBP_CARRIER_CAPTURE_ENABLED` defaults off. New access callables
are marked pending deployment in the control-contract inventory rather than falsely
listed as deployed. Existing live dashboard/native273/iOS105 still use the previous
flow. Do not deploy the new dashboard before deploying and verifying its access
endpoints, refreshing their inventory and enabling the new capture gate deliberately.
No security rules, operational tickets, billing data or well math changed here.

Validation includes carrier identity golden vectors, first-offline capture,
in-progress jobs, missing carriers, automatic new groups/no review records,
deduplication, wrong-secret rejection, private-read denial, verified grant-only
search and cross-account reassignment denial. Dashboard Chromium tests cover native
navigation, removal of driver pairing controls, exact verified account scope and
staff/no-company gates. Android tests/lint and TypeScript/Next build pass. New Swift
golden/queue tests are prepared for the next explicitly approved iOS cloud build;
they have not been compiled or device-tested on this Windows laptop.

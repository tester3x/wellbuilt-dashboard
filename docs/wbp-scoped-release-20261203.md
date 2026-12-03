# WBP scoped register release

Approved by Mike on December 3, 2026. Release branch starts at the current approved
Hosting checkpoint and includes only WBP register/export commits. Unreleased Admin,
well-form and shared-pull accounting changes remain preserved on
`release/dashboard-pw-exception-scoped-20261119` at `83211d05`; they are excluded.

Only the four new WBP endpoints are selected for Functions deployment. Existing
pull processing, billing, authentication claims and security rules are not deployed
or modified. Live Firestore rules were retrieved read-only before activation:
`projects/wellbuilt-sync/rulesets/472aae4d-a76c-4d76-8e65-6b6bf40dc08a`, source
`security/demo-viewer/firestore.rules`. WBP namespaces have no client grants and
fall through to `allow read, write: if false`. Native access is company-bound via
the server API. `WBP_REGISTER_ENABLED=true` is configured in the ignored local
Functions environment for this authorized deployment; no secret is committed.

Company staff create an expiring single-use pairing code from Tickets → WBP Ticket
Register. Driver enrollment is explicit and forward-only. Reprints share an
authoritative company/provider/ticket/load identity; immutable revisions retain
corrections. The API echoes the native delivery token only after durable admission.
Ticket summaries are never treated as verified physical pull segments, and this
release does not deliver them into WB M. Actual pickup is not substituted with job
start. Missing measurements remain unknown. No operational/billing records are
created, completed or edited by deployment.

Tests: focused archive/model/HTTP/metadata suite (34), client register/exports (11),
and canonical Hosting preflight. Deployment success and live byte verification are
separate evidence recorded after completion. Real device enrollment and offline
kill/relaunch checks remain for Mike's next stop; optional QR/scanner remains later.

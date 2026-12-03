# WBP forward-only register — source checkpoint, not activated

Mike's scope: record loads that go through WBP after each driver's enrollment. No historical backfill or completeness claim for nonparticipants. Search by well, destination/API, driver/ticket and an explicit date/time window. Export a reconciliation list and known barrel total; missing quantities must remain unknown. Recording is not proof paper was turned in or a billing approval.

## Implemented in source

- `functions/src/wbp/archiveService.ts`: company-bound device pairing/revocation, credential hash validation, transactional current-load and immutable revision writes, company-scoped paged search. Native drivers need no WB account. Existing trusted staff authority gates staff access.
- `archiveModel.ts`: forward-only enrollment, idempotent reprints, preservation of known fields across stage updates, tenant identity, destination/API matching and incomplete totals.
- `/tickets/wbp`: reusable company-scoped register component with pickup/destination/API search, explicit time basis and IANA zone, DST ambiguity refusal, pagination before export and CSV/XLSX/XML/JSON/PDF exports. The dashboard route is a starting surface, not a decision against a future WBP portal.
- Reconciliation PDF contains the selected window, coverage label, load count, known subtotal/incomplete notice and matched ticket list. CSV/XLSX/XML/JSON retain the window/time-basis metadata.
- Optional general pull fields: `destinationName`, `destinationId`, `destinationApiNumber`. API values are strings. Existing canonical processing already preserves passthrough metadata. No WB M reader or flow math changed.

## Gates and remaining work

`WBP_REGISTER_ENABLED` defaults off. Nothing in this checkpoint deploys or activates it. No live capture, customer ticket write, paper print or device install occurred.

The native capture/outbox transport, driver-facing pairing UI, field extraction at every supported print path, and iOS integration still need implementation and end-to-end tests. Before activation, verify the server-only Firestore namespaces against the authoritative deployed rules and prove offline retry, revocation and authorization with emulators/devices. Current service tests use an in-memory transactional store, not a Firestore emulator. Do not describe them as live exactly-once proof.

WB M delivery remains separate and off; use the existing incoming pull queue only after measured fields and verified mapping are available. Missing actual pickup time must not become job start.

## QR agreement

Reuse TicketTime's existing `WBT2:` compact contract from WB T (`modules/print/compactTicketQr.ts`) and its literal TicketTime golden fixture. It has 12 fixed slots and TicketTime rejects extra slots. Do not invent another format or label WBP source data as authenticated WB T work. No printed credentials, driver hashes, pay rates or signatures.

WBP's requested print-QR setting must default OFF. Its producer/setting is pending, not included in the installed Android272 or iOS104. QR matching/scanner is a proposed additional consumer: scan paper to mark receipt within a scoped reconciliation session, with duplicate/out-of-window/ambiguous matches flagged. It must not delete archive records or change billing. TicketTime continues its existing reviewed import/pay-rule path.

## Validation

Functions and Dashboard TypeScript compile. Archive/intake/service/destination tests pass (32 focused tests at this checkpoint), client register/export tests pass (11). The synthetic reconciliation report was rendered and visually checked. WB T destination projection/wiring test and retired-code guard pass; Android WBP destination tests/lint pass. The new Swift destination test is staged in EAS gates but has not run on this Windows laptop. No cloud build was started.

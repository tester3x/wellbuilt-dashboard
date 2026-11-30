# Chord screen-photo intake

User authorized adapting Iceman and Maverick WhatsApp reports to WB M while
preserving unknown quantities and avoiding fabricated LG loads.

New evidence: the Iceman panel shows three independently different tank levels
and distinct total/oil/saltwater readings in decimal feet. An equalized-bank
conversion is not justified. The sender named Adam is distinct from the Kahuna
driver with a confirmed fixed-load default. No quantity default is transferable.

Changes: exact Chord channel IDs retain prospective screen photos as
observation-only photo-review items rather than silently ingesting empty text.
Well is channel-scoped, quantities and calibration remain null, automatic load
submission disabled. Existing original-photo upload is reused. Completed
observation-only uploads do not poll indefinitely for a nonexistent load receipt.
Historical photos are not replayed at installation. Text intake is unchanged.

Validation: 9 Chord/photo-inbox tests passed, server syntax check and diff check
passed. No customer images or messages committed. No new cloud function or
rules deployment required for this worker-only change. Chord photos are still
review-only. The subsequent local reader described below extracts individual
tank measurements; a WB M per-tank projection is not yet implemented. Do not
describe this as automatic single-level or load delivery.

Live safety adjustment: only Iceman's outside-withdrawal policy was disabled and
read back false, with the geometry reason retained. Maverick policy, text
deliveries, existing estimates, flow calculations, jobs and signed records were
not modified. Private receipt:
`C:/dev/release-artifacts/iceman-inference-geometry-hold-20261130.json`.

Rollout pending: both ROG and HP home-network SSH addresses timed out from the
laptop's current network. Worker source is committed/pushed but not installed.
Resume with source/runtime reconciliation and HP-first rollout when reachable;
preserve both worker queues and do not replay historical photo posts. Verify
the next new photo reaches review exactly once without any load submission.

## Per-tank reader follow-up

Local Tesseract reader anchors its crops to recognized SW tank IDs and level
labels. Color-channel and resolution passes suppress monitor moire. Repeated
readings must agree; total level additionally needs consistent oil/saltwater
readings (with display rounding tolerance). Missing labels, glare, unknown
layouts and conflicting measurements stay unknown/reviewable. Decimal feet
remain decimal feet. Never calculate a missing field from other readings.

Worker intake serializes OCR, caches results across duplicate polls/restarts,
preserves original image digest and HD media identity, and uploads the original
plus per-tank observation fields only after local processing settles. No OCR
cloud calls, auto-load submission, bbl defaults, bank averaging, or flow writes.
Failed reads go to review rather than starting a polling/OCR loop.

Actual-photo validation: two downloaded Iceman originals were inspected and
processed offline. Thirteen accepted numeric fields matched the visual reading;
five ambiguous fields remained null. No wrong accepted fields. Four complete
tank sets and two partial/review tank sets. Original files, hashes and detailed
results remain outside Git in Downloads/release-artifacts. A real Maverick
screen photo was not available in the inspected history; its actual layout
remains unverified. The common reader applies only when tank IDs/layout are
recognized, otherwise preserving the image for review.

Validation: 23 passing worker/reader/photo tests; three existing private Dwyer
image fixture tests skipped because their files were not supplied to that run.
Server syntax and diff checks passed. ROG/HP installation remains deferred to
home Wi-Fi as requested; no live measurements or loads were submitted in tests.

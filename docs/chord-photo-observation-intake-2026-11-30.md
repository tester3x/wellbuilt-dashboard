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
review-only: automatic per-tank OCR and WB M per-tank projection are not yet
implemented. Do not describe this as automatic photo-level delivery.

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

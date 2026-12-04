# WBT correction photo association protection — December 3, 2026

Scoped backend dependency of Mike's WBT split field repairs: upsertDriverInvoice must honor the stored pickupLocationCorrections detachedPhotoRefs journal. Late photo upload or stale close payloads enrich detachedPhotos with durable metadata, not reattach those images to the corrected ticket. Normal/new photos, other split invoices and storage originals are untouched. Existing driver/company/custody/terminal protections execute before this merge. No client-provided journal replaces the stored authority on this endpoint.

The pure correctionPhotoHandling implementation is byte-identical to WB T's functions/src/correctionPhotoHandling.ts. Tests execute the actual upsert callable against fake transactions, including foreign-owner denial; original audit and independent arrays remain unchanged. Functions TypeScript passes. Deploy only dashboard:upsertDriverInvoice; no Hosting/rules/other function change. No live split record is used by tests or manually modified.

Deployment verified: only dashboard:upsertDriverInvoice was updated; ACTIVE at
2026-12-04T00:16:51.255701478Z (December 3 local time). Downloaded deployed
source archive and byte-compared invoiceOps.ts and correctionPhotoHandling.ts
to committed source746b404d; both matched. Evidence: private
C:/dev/release-artifacts/wbt-field-fixes-20261203/dashboard-deploy.log,
backend-active.json and backend-source-proof.json. No Hosting/rules/other
function deployment or live invoice/ticket/photo mutation was performed.

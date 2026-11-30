# Dispatch live board — local review, no deployment

Requested scope: turn the approved three-pane concept into a working local
layout, preserving dispatch permissions and production/service/split workflows.
No Hosting, Functions, rules, APK, phone, or production data changes authorized
by this review task. The driver's open job was not accessed or modified.

Desktop (1240px+ and 650px+ high) shows wells left, driver/job workspace center,
and the same assignment form right. Narrow screens retain mounted panes and
focused navigation. Wider split/water/project editors temporarily use the center
and right columns; drafts remain in the existing React state. Existing pop-out
and reattach affordances remain. Complex split fields are not duplicated.

Well rows are compact cards with original priority, coverage, readings, source
age, bulk selection and Assign/Reassign/View handlers. A notice highlights
readings older than 48 hours without altering prediction, eligibility or order.
Production well details are collapsible. Submit actions use a sticky footer.

The driver roster reuses canonical driver resolution, governed shift status,
createDispatch capability and existing predispatch day-off checks. It only
selects drivers into the existing PW/SW form. “On shift without an active job”
does not claim legal driving availability. Outside-driver management is a
disclosure; existing load-transfer presentation remains outside it.

Local validation:
- TypeScript and diff checks passed.
- 85 existing dispatch/authority/identity/service/split tests passed; one
  historical superseded test skipped.
- Real Dispatch React page bundled for a local-only fixture with synthetic
  approved drivers, wells, shifts and an existing active job. Firebase SDK
  calls are replaced locally, CSP disallows connections, and browser routing
  rejects any non-local request. Zero external requests and zero browser errors.
- Actual production handler emitted one two-load assignment. Actual service
  handler emitted one service assignment. Actual split handler emitted A/B/C
  with three unique dispatch IDs, one group ID, and planned 120/35/85 BBL data.
- Desktop 1600×1000 and 1280×720 show all panes without page-wide overflow;
  Fold 344×740 switches panes while preserving a draft. Viewer controls disabled.
- AST comparison against `42778bf5` confirms submitPWDispatch,
  submitBulkDispatch, submitServiceWork, cancelServiceWork, openAssignModal and
  cancelPWDispatch remain unchanged.

Reproduce isolated UI review from the registered repository:
`node tools/dispatch-board-preview.cjs` (localhost port 4177), then
`node tools/test-dispatch-board.cjs`. No WB login or production writes occur.
Preview bundle and screenshots stay outside Git in `C:/dev/release-artifacts/`.
The preview uses the actual Dispatch page with a simplified local header and
local fake Firebase; it is not an end-to-end production-backend test. Transfer,
external-driver, water-order and Add Pull ancillary components are stubbed in
that fixture; production/service/split form controls and submission logic are real.

Deployment remains held for Mike's visual review. No claim of a live UI pass.

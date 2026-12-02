# Administration well/route workspace — December 1, 2026

Registered laptop home C:/dev/dashboard-current-20261004; branch release/dashboard-pw-exception-scoped-20261119. Starting checkpoint5ddf3758 preserved, including pending Chord backend work. This change edits no Functions, rules, claims, jobs, inspections or live operational records. Local design review only; no deployment.

Mike clarified that whoever signs up to WB should be able to set up and maintain their own wells/routes. This is a product requirement, not authorization to expose the legacy Liquid Gold well pool to every account. Current tenantScope and staffWriteWellConfig restrict that global pool; there is no general customer-owned produced-water namespace yet. The current layout pass does not claim to enable customer self-maintenance. Follow-up needs a company/account-owned catalog and routes with server-enforced ownership and explicit delegated capabilities, company-local identifiers, separate status/history and adapter integration. Preserve existing LG identifiers and signed/history data; no blanket global permission grant or inferred ownership from assignedOperators/My Routes.

## Layout delivered

- Catalog overview and editing/view-only badge; existing capability and tenant gates retained.
- Keyboard-accessible well and route selections, clear searches/empty states, readable bank BBL/ft precision and feet/inches display only; calculation/storage unchanged.
- Add/edit well sections: identity/route, tanks/loading, water/safety; controls stay mounted, existing state/callbacks retained.
- Selected record identity and route membership chips. Save remains separate from collapsed removal options; original confirmation modals remain authoritative.
- Responsive layout, fixed category navigation and scoped form/input styling; no database effects added by layout.

## Preview and checks

http://127.0.0.1:4178 — actual Admin React page, saved catalog snapshot, local Firebase substitutes. Read-only notice, mutation SDK refusal and disabled write controls; CSP connect-src none. Snapshot is not live. Does not sign into production or alter permissions. Other Admin sections are not acceptance-tested by this preview; focus is Wells and Route Groups.

Run with WB_ADMIN_PREVIEW=1, WB_DISPATCH_PREVIEW_SNAPSHOT pointing to a private saved snapshot, WB_DISPATCH_PREVIEW_DIR outside Git, PORT=4178, node tools/dispatch-board-preview.cjs. Test node tools/test-admin-workspace-preview.cjs against that local server. Original Dispatch preview mode retained.

Passing: TypeScript; Administration navigation capability matrix and exact pre-render state/effects/handlers retention; actual-page Playwright checks for keyboard selection, grouped fields, empty search, hidden removal controls, read-only Save, route membership, desktop/mobile overflow and fixed navigation with no external requests. Local screenshots/logs C:/dev/release-artifacts/admin-setup-* (not committed).

Older tools/test-addWellSubmit.mjs reports50 pass/2 failures; test-updateWellConfig.mjs35 pass/3 failures. All five identical failures reproduced on untouched5ddf3758 page source using read-only in-memory fs interception, no alternate checkout/file restore. Assertions expect old inflight/disabled strings, client rename writes and old callable authorization/create implementation. Not labeled passing and not weakened here.

Full Next build status recorded separately after the scoped commit. No Hosting/backend/rules release or real-data mutation in this task.

## Build and final preview status

Exact code/build source96bc10ed, committed and pushed. npm run build completed successfully (Next16 webpack, TypeScript, static export). Fresh built CSS copied into isolated preview; actual-page Playwright and retained-navigation/capability/layout tests passed again. Settings Administration permission test also passes. No uncommitted runtime source or unrelated backend changes. Preview continues locally at4178, no production writes/network. Source is built locally and pushed; NOT deployed. Customer/account-owned well/route isolation remains outstanding functional work, not implemented or enabled by this presentation pass.

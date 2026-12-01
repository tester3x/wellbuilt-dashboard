# Dispatch release and Settings organization — December 1, 2026

Dispatch source 73db5392a4e38a8b92339d807c5e0ac0de0388cd was deployed through the certified Hosting runner. All release gates passed and 430 exported live files byte-matched. The approved checkpoint advanced normally. Existing production data/permissions/handlers remain live; the real-data snapshot preview remains a separate read-only local tool. No jobs or signed records were operated during this release.

Settings now groups the existing 22 card instances under Company, Field work, Safety & shifts, Billing & rates, Payroll, and Access & advanced. Existing authorization conditions and save props are preserved. Categories use hidden panels so navigation retains drafts. Rate-sheet creation navigates to Custom Job Types in Field work. Independent-only Settings remains its existing focused two-card page.

Validation: TypeScript passed. Actual Settings page navigation with isolated card stubs passed six categories, retained draft, the rate-sheet shortcut, widths 344/768/1280/1536, and zero external requests. Card props and card count were compared against the preceding source. No company settings were saved. This regression is required by the Hosting preflight.

Settings deployment completed from faf8961e819fa8f8c4d1161331740bee64579fab through the certified runner. All preflight gates passed; 430 live files byte-matched and the approved checkpoint advanced. Read-only browser verification under the Liquid Gold owner account confirmed Company and Field work category navigation and retained live card content. No setting was saved. Full local logs are retained outside Git in release-artifacts/dispatch-layout-release-20261201.log and settings-layout-release-20261201.log.

## Fixed Settings desktop frame

The prior sticky category nav allowed the whole page/title to scroll before sticking. Desktop Settings now occupies the available viewport with the app header, page title and category column anchored. The card column owns vertical scrolling. Phone and short-height layouts retain normal page scrolling. Existing mounted panels, permission props, draft retention and save handlers are unchanged. The required navigation test scrolls a tall card column and asserts unchanged sidebar/title positions and zero window scroll; TypeScript and diff checks passed.

Fixed-frame release verified from 3d2973138c47dd1452596edf71632c6a4081810c: full Hosting preflight passed and all 430 live artifacts byte-matched. Approved checkpoint advanced normally. No company settings or jobs were changed. Private release log: release-artifacts/settings-fixed-frame-release-20261201.log.

Removed the redundant Company Settings/company-name page header; operating company remains identified by AppHeader. Removed the category instruction footer and tightened category spacing so the six-item sidebar fits on a 1280x720 laptop with a 140px application header. Actual-page navigation regression verifies no sidebar overflow, no redundant title, retained fixed sidebar/card scrolling, preserved card count/permissions/drafts and rate shortcut. TypeScript passed; no settings values changed.

Sidebar-fit release deployed from efb678cb5b241de12466ec111bce6b900c42fb4f. All preflight gates passed and all 430 live artifacts byte-matched; shared approved checkpoint advanced normally. No settings values or jobs were changed. Private log: release-artifacts/settings-sidebar-fit-release-20261201.log.

## Administration navigation

Moved Admin, Admin Tools (Truth Debug, Truth RAG, WB Diagnostics), and Location Review from AppHeader into Settings > Administration. Existing predicates, destination URLs, pending-driver indication, review count reads and scoped fallback are retained in AdministrationLinks. Company selection, identity, chat, notifications, sign-out and main app tabs remain in AppHeader. Review polling now runs only while the Administration component is mounted in Settings, not on every Dashboard page.

Users who already had a moved link but lack viewSettings get an Administration-only Settings route and Settings tab entry; they do not load company settings cards. Independent-only/free workspaces retain restricted navigation. Platform staff can reach administration without first selecting a company. No capability definitions, backend authorization, identity, signed records or job logic changed.

Validation: actual capability matrix rendering passed for platform IT, company admin, dispatcher, manager, viewer, company-bound IT, Independent Dispatch and free workspaces. Actual Settings page tests preserve 22 existing card instances/permission props, draft retention and the rate shortcut, now covering seven groups and no sidebar scrollbar at laptop dimensions. Header guardrails verify removed tools stay out of the header, all ten responsive widths, and restricted workspaces. TypeScript and diff checks passed. New administration regression is a required Hosting gate.

Administration release deployed from 5d96e5d07e003bc08c1c0d9204eaba7887b7513f. Full preflight and all 430 live artifact byte checks passed; approved checkpoint advanced. An earlier lock-acquisition attempt failed without a surviving remote lock; a second run stopped before upload on a transient DNS failure in the mocked Independent Dispatch WhatsApp-share test. That test passed standalone, and the subsequent full normal runner completed without bypassing checks or clearing a lock. No jobs, company settings, signed records, rules or backend functions changed. Private successful log: release-artifacts/settings-administration-release-final-20261201.log.

## Administration layout follow-up — December 1

Removed the Admin Tools disclosure: Truth Debug, Truth RAG and WB Diagnostics appear directly in Administration under their existing capability and platform-only gates. Admin and Location Review retain their existing gates and badges.

Reworked /admin into a stable section sidebar and separate scrolling content area. Wells and routes retain list/editor panes, with collapsible creation forms that remain mounted. Phone widths use normal vertical scrolling. Existing state, effects, mutation handlers, query-tab routing and protected tab gates are unchanged.

Validation before release: TypeScript passed; actual navigation capability matrix passed; retained handler check passed; responsive shell, fixed sidebar and mounted draft checks passed at 344/768/1280/1536 widths; Settings' 22 existing card contracts and drafts passed. Tests use fixtures without live writes. Hosting verification is recorded after release. No jobs, shift history or signed inspections changed.

Release verified: source 662a05f1c2c219644c77baf89344c8f004948039 at 12/01/2026 18:18:25; all 430 exported artifacts matched live bytes. First attempt passed application checks but failed acquiring the remote lock; no lock remained and a dry-run push passed. The normal full runner retry succeeded and released its own lock. Chrome confirmed the real well list/editor, collapsed Add New Well after selection, all nine permitted sections, and directly visible Admin/Truth Debug/Truth RAG/WB Diagnostics/Location Review links without Admin Tools. No form saved or records changed.

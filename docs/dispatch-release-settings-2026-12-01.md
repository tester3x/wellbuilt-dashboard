# Dispatch release and Settings organization — December 1, 2026

Dispatch source 73db5392a4e38a8b92339d807c5e0ac0de0388cd was deployed through the certified Hosting runner. All release gates passed and 430 exported live files byte-matched. The approved checkpoint advanced normally. Existing production data/permissions/handlers remain live; the real-data snapshot preview remains a separate read-only local tool. No jobs or signed records were operated during this release.

Settings now groups the existing 22 card instances under Company, Field work, Safety & shifts, Billing & rates, Payroll, and Access & advanced. Existing authorization conditions and save props are preserved. Categories use hidden panels so navigation retains drafts. Rate-sheet creation navigates to Custom Job Types in Field work. Independent-only Settings remains its existing focused two-card page.

Validation: TypeScript passed. Actual Settings page navigation with isolated card stubs passed six categories, retained draft, the rate-sheet shortcut, widths 344/768/1280/1536, and zero external requests. Card props and card count were compared against the preceding source. No company settings were saved. This regression is required by the Hosting preflight.

Settings deployment completed from faf8961e819fa8f8c4d1161331740bee64579fab through the certified runner. All preflight gates passed; 430 live files byte-matched and the approved checkpoint advanced. Read-only browser verification under the Liquid Gold owner account confirmed Company and Field work category navigation and retained live card content. No setting was saved. Full local logs are retained outside Git in release-artifacts/dispatch-layout-release-20261201.log and settings-layout-release-20261201.log.

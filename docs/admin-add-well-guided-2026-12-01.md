# Add Well setup cleanup — December 1, 2026

Registered laptop home and active Dashboard branch retained from55d7c2f4. Scope: local Add Well design/behavior and validation. No Functions, rules, claims, live well creation, job/history changes or deployment.

## Changes

One page: Find the official well; Make it yours; Tank setup; optional Water and safety. Top Add well shortcut scrolls directly to setup, and the directory list has bounded height on mobile.

Official results require explicit selection and show name/operator/state/API. Removed automatic close-enough selection and all-operator well preload. New indexed name-prefix lookup debounces350ms, limits20, coalesces/caches repeats (100-query session bound), guards stale results and retries failed requests. State filters apply to those20; refine the prefix or browse operators for other/inactive results. Existing missing edit linkage uses bounded exact lookup instead of preloading everything.

The suggested display name is distinct from the official link. Personalized names survive changed selections; an explicit suggestion button is available. Operator-browser choices remain drafts until Confirm; Cancel preserves the prior link/name. Existing permanent WB key/name policy remains explained and unchanged.

Tank capacity/height start empty instead of silently assuming400bbl/20ft. Count means connected tanks; capacity/height are per tank. Capacity and diameter modes show per-tank/combined capacity and BBL/ft. Switching back preserves entered plate capacity. Diameter uses decimal feet and existing cylinder/rounding math. New-well payload preserves decimal capacity/height instead of parseInt truncation; tank count must be a positive whole number. No existing calibration or learned-flow formula changed. H2S defaults Unknown.

Operational adapters, authority and route/save/delete handlers retained; only custom-name UI ownership resets after successful create. No general tenant access expansion. Customer-owned catalogs remain separate outstanding structural work.

## Validation and preview

Focused tests cover name ownership, unknown dimensions, tank totals, decimal payloads, fractional count rejection and actual bounded/coalesced/retryable query. Actual-page browser checks cover explicit choice, changing wells, browser Cancel, personalized names, sizing modes/totals, disabled preview Create, sticky action style, responsive widths and no external requests. Administration permission matrix and retained operational handlers pass. TypeScript passes.

Read-only local preview: http://127.0.0.1:4178. Uses saved catalog plus clearly marked synthetic search examples; mutation SDK refuses writes and CSP blocks external connections. No real wells created. Private logs/screenshots: C:/dev/release-artifacts/add-well-guided-*.

Legacy test-addWellSubmit reports49pass/3fail. Two assertions already failed before this work (freshwater inflight branch and obsolete disabled-expression string). Third expects inline sticky classes; shared admin-save-bar CSS and actual browser computed-style check now cover sticky placement. Assertions were not weakened to hide failures. Earlier unrelated legacy update-suite failures remain documented separately.

Exact code/build source fc47bb59, committed/pushed. Local npm run build passed (Next webpack compilation, TypeScript and static export); tree stayed clean. Rebuilt the isolated preview with fresh exported CSS and reran actual-page browser acceptance successfully. No Hosting/backend release, real well creation or operational record changes. Preview remains available at4178; production remains unchanged.

# WBP register entry and company context

Mike reported that the WBP Ticket Register entry did nothing and the Operators list
did not contain Liquid Gold Trucking. Live Chrome inspection confirmed the hauling
company was already selected as Liquid Gold Trucking LLC in the header. Operators
is a separate oil-company customer filter. The Tickets page incorrectly still said
"Select a company" despite a valid company selection.

The live client-side Next link failed to navigate from `/tickets/` to the register;
direct document navigation to `/tickets/wbp/` successfully loaded the authenticated
page. The static Hosting fallback serves HTML at the RSC-style `/tickets/wbp.txt`
path. The new entry uses a native anchor to the canonical trailing-slash route,
avoiding reliance on Next client routing for this page. No global router or Hosting
rewrites were changed.

Tickets and the register now name the selected hauling company and distinguish
it from oil-company customers. Register enrollment is disabled until a company is
selected. Company labels and pairing results remain scoped to the selected company;
existing access checks and server authority are unchanged.

The retained real-React/Chromium regression verifies native document navigation,
company labels, exact pairing-call scope, missing-company and permission gates
using synthetic local data only. The canonical preflight now runs it and includes
the new route in authenticated responsive rendering checks. No account, pairing,
ticket, billing or well record was changed during diagnosis.

# Monthly rental billing

## Confirmed behavior — 2 December 2026, Malaysia

Rental invoices are generated monthly at the configured Malaysia time (currently
09:00), starting on the first eligible day, with Sunday and the existing holiday
rules preserved. The daily task cron runs generation; reviewer dashboard visits
also recover a missed current-month pack. Rental does not depend on utility meter
confirmation. Tenancies continue to 31 December 9999 until Kevin supplies an end
date, as confirmed separately. Preserve historical immutable packs.

Fikri and Kevin verify in either order, then James approves. This incident does
not change reviewers, recipients, signatures, numbering or approval order.

## December incident and repair

Production lacked service_role SELECT on billing_preview_settings and INSERT on
billing_preview_runs. The existing unattended generator therefore could not read
the schedule or save December rental invoices. Migration
20261202063559_restore_rental_automation_service_access restores the necessary
server grants while retaining all browser grants and RLS policies.

Manual rental submission also failed in its preliminary full settings save. That
path reconstructed and rewrote approximately 4.1 MB of unrelated utility photos.
Rental changes now use an invoker RPC to update only tenancies, with the original
optimistic revision check and caller attribution. Rental generation reads only
rental/schedule fields. Utilities and their photos/readings remain unchanged.

Successful submission shows history and the review link immediately; it does not
wait for another overview load. Existing packs are returned before validating
current settings and are never overwritten. Network requests stop waiting after
30 seconds, instructing the operator to inspect history before resubmitting;
there is no automatic financial resubmission. Phone delivery is queued by the
existing trigger and dispatched after the HTTP response. The initial month comes
from the current Malaysia clock, replacing the hardcoded November default.

## Verified production recovery

The migration was applied successfully on 2 December. Readback confirmed required
server grants, anonymous denial and invoker RPC execution. Opening the existing
reviewer dashboard then generated exactly one December rental pack:
2d5b84e2-c565-402d-9ee3-11577a90f498, issued 1 December, six invoices totalling
RM6,200. The signed-in history and actual review page showed Pending Fikri and
Kevin Verification with all six original invoice numbers. No verification,
approval or billing email was created by recovery.

## Validation and release status

70 focused tests passed across seven files, including actual PostgreSQL role
grants/RLS, concurrent generation uniqueness, rental-only save preservation,
stale revisions, prior saved packs, month defaults, timeouts and existing utility
photo flows. TypeScript, changed-file lint and production build passed. Source
release evidence is recorded in the project baseline after deployment. A future
scheduled monthly cron run and physical handset behavior are not claimed as
observed by this incident repair.

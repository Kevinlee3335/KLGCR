# UTMSPACE Block A & B portal

## Confirmed scope (2026-12-15 Malaysia)
The formal entry is /utmspace on the existing KLGCR origin, with the separate
utmspace_viewer role. The four navigation destinations are Dashboard, Maintenance Jobs,
Check-out Rooms (dashboard and progress table) and Room Summary Status. Every
page is read-only. On desktop the Dashboard has two equal rows of five cards
above the live, filterable A/B room Maintenance Jobs table. The standalone
Maintenance Jobs route remains a compatible shortcut. Each of the ten Dashboard cards opens its own on-demand,
read-only AB record list at the exact /utmspace/activity route; a zero count
opens an empty state, not a dead card. Both named external users are username-only; their credentials
are issued privately and never recorded in Git or migrations. Existing
checkout_viewer accounts and the previous /checkout-summary experience are
unchanged.

Dashboard follows the management dashboard's Malaysia-date intake, job and
appointment semantics but counts only explicit A/B block records. Completion
Photos, finance, servicing and internal navigation are not exposed. The job
list is deliberately restricted to room locations, with validated aliases,
safe categories, staff/status/times, pagination and filters; no tenant contact
data, free-text notes or photos are returned. Therefore dashboard aggregate
counts for block-specific common-area jobs can differ from the room-only list.
Dashboard detail lists use the exact metric predicates, including the same
Malaysia-local day, completed intake and distinct no-show job semantics. They
show approved references, normalized room, canonical Level/Wing or generic location, category,
status, staff/priority and applicable timestamps, never resident details,
private free text or photographs. The separate Maintenance Jobs list remains
room defects only. Maintenance Jobs and the ten Dashboard detail lists link
canonical record references and applicable room numbers to the corresponding
read-only Defect Form at /utmspace/defect. The form loads exactly the same
complaint or job identity, never a room-based guess, and independently
checks the active A/B viewer and allowed list context. It shows operational
status, assigned staff, timestamps, linked A/B references and safe approved
defect detail; unapproved text, photos, private contact data and internal
notes are not returned. Existing Admin forms and privileges are not shared.

The 15 December status timeline extension shows the actual current status
and chronological, timestamped lifecycle history in the same read-only Defect
Form. Only fixed operational event/status labels from real saved workflow
history and recorded lifecycle dates are used; private notes, evidence, actor
identities and internal procurement details are not returned. An earlier
completion never overrides the authoritative current status after a reopen.
If a metric record no longer matches the selected list, its existing context
guard still applies. The lower duplicate Progress panel and job Related
Complaint panel are omitted; meaningful nonduplicate scheduled dates remain
in the principal details, and complaint appointment/linked-job details remain.

Current-batch checkout status and progress use the same authoritative records,
repair/cleaning/painting classification and pending-material override as
management. In the Check-out Progress Table the room/reference links to the
exact current-batch A/B checkout record and its read-only status timeline.
Repair, painting, housekeeping and readiness use current source statuses and
recorded workflow history, not inferred dated milestones. Missing dates remain
unrecorded and work that is not required is not labelled completed. Each room
also shows its individual recorded defect register (including cleaning and
UTMSPACE reference-only items). Item wording uses the approved operational
projection; unknown or unapproved free text is withheld without hiding the item
or its status. Repair completion follows actual stored item state. Cleaning
completion follows the same effective room-cleaning rule as Admin, with no
invented item completion date. UTMSPACE reference-only findings remain separate
from KLG repair counts and are not asserted to be completed. The existing
checkout timeline RPC, current-batch A/B restrictions and automatic refresh
apply to this register as well. The A/B summary uses the existing summary renderer/projection
without C/D navigation, editing, source photo or record-detail links.
The UTMSPACE summary uses the full available workspace beside the navigation,
with a route-specific, read-only wide matrix layout at desktop widths and
horizontal table scrolling when a narrow phone screen requires it. Existing
admin/staff inspection layout remains unchanged. Every UTMSPACE page refreshes
automatically when visible each minute and on returning/focus, including the
Summary iframe. The manual refresh button and notice are omitted only in the
UTMSPACE portal. No business-data copy.

## Boundary checks
- Every page requires a verified active utmspace_viewer profile.
- Middleware exact-path and method allowlist blocks admin, staff, unrelated APIs
  and arbitrary server actions. Logout and own account password changes remain.
- Existing PostgREST request hook permits own profile reads and only the seven
  role-guarded projected RPCs (metrics, activity, room jobs, checkout, defect detail,
  defect timeline and checkout timeline). Restrictive RLS policies deny all other base
  business tables and storage for these identities, including disabled ones.
- Projection functions do not accept arbitrary block scope; their private data
  access is explicitly gated, and the checkout private progress view is not
  granted to API roles. No new provider credentials or mail recipients.
- When changing canonical dashboard metric or checkout progress definitions,
  update the corresponding A/B projections and verify the parity regression
  tests. Do not replace these projections with direct browser table reads.
- Provision only after role migrations and exact production release verification.
  Use normal Admin > Users workflow; record access audit without passwords.

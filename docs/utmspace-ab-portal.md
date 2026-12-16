# UTMSPACE Block A & B portal

## Confirmed scope (2026-12-16 Malaysia)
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
appointment semantics, but ordinary complaints must originate from a recorded
Google Form intake (complaints.source = google_form) and be explicitly in
Block A or B. Jobs and appointments must link to that eligible source
complaint in the same block. Inspection-generated records (including fire
inspection), internal/manual, cleaning, Flex, other and unlinked records are
not exposed. A genuine Google Form complaint categorized as Fire Safety is
still eligible; the exclusion is determined by intake provenance, not by
matching category or description text. Apply this same source gate to every
ordinary Dashboard metric and drill-down, the embedded and standalone
Maintenance Jobs lists, the direct Defect Form, its timeline and related
records. The separate all-site Completion Photos dashboard, finance, servicing
and internal navigation are not exposed. Authorized record-specific evidence is
visible only on the corresponding detail page as described below. The job list remains deliberately restricted to room locations,
with validated aliases, safe categories, staff/status/times, pagination and
filters; no tenant contact data, free-text notes or photos are returned.
Therefore eligible Google Form dashboard aggregates for block-specific
common-area locations can differ from the room-only list.
Dashboard detail lists use the exact metric predicates, including the same
Malaysia-local day, completed intake and distinct no-show job semantics. They
show approved references, normalized room, canonical Level/Wing or generic location, category,
status, staff/priority and applicable timestamps, never resident details,
private free text or photographs. The separate Maintenance Jobs list remains
room defects only. Maintenance Jobs and the ten Dashboard detail lists link
canonical record references and applicable room numbers to the corresponding
read-only Defect Form at /utmspace/defect. The form loads exactly the same
complaint or job identity, never a room-based guess, and independently
checks the active A/B viewer, Google Form provenance and allowed list
context. It shows operational status, assigned staff, timestamps, linked
eligible A/B references and safe approved defect detail; unapproved text,
private contact data and internal notes are not returned. Authorized
record-specific evidence is loaded through a separate restricted projection. Admin data
loaders, write controls, and privileges are not shared.

The status timeline shows the actual current status and chronological,
timestamped lifecycle history in the same read-only Defect Form. The
16 December actor-name extension displays actual operational staff/Admin
display names as supported by the recorded workflow history (actor/performed
by, assigned to and previous assignee where explicitly recorded). Use only
fixed operational event/status labels, actual recorded lifecycle dates and
authoritative recorded actor/assignment facts; never attribute an old event
to a current assignee, infer an unknown performer, fabricate a name or date,
expose a resident/tenant identity, or return private notes, unapproved evidence,
internal IDs, contact information or internal procurement details. An earlier completion
never overrides the authoritative current status after a reopen.
If a metric record no longer matches the selected list, its existing context
guard still applies. The lower duplicate Progress panel and job Related
Complaint panel are omitted; meaningful nonduplicate scheduled dates remain
in the principal details, and complaint appointment/linked-job details remain.

The subsequent 16 December presentation decision is to use Admin's existing
Maintenance Job Detail display conventions and reuse the Admin Job Activity
Timeline display component: full available workspace, dates and times on
separate lines, the same operational status labels and visible staff name
badges. Retain the authorized event-specific actor, recipient, previous
assignee and performer attribution. This is presentation reuse, not reuse of
Admin data loaders, unrestricted history payloads, internal notes, material
details or action controls; all existing UTMSPACE projections and read-only
authorization gates remain authoritative. The separately confirmed evidence
decision below supersedes the earlier exclusion of record-specific photos.

Current-batch checkout status and progress use the same authoritative records,
repair/cleaning/painting classification and pending-material override as
management. Kevin explicitly confirmed that UTMSPACE's uploaded PDF report
records must remain visible, including their detail findings, Check-out
Dashboard, Progress Table and Room Summary Status. The Google Form source
restriction applies only to ordinary complaints/jobs/appointments, never to
the checkout workflow or its imported PDF reports. In the Check-out Progress
Table the room/reference links to the exact current-batch A/B checkout record
and its read-only status timeline. The timeline displays actual recorded
operational actor/assignment/completion display names (Admin, Maintenance,
General Worker/Painting and Housekeeping/Cleaner as applicable), including
assigned to and previous assignee where recorded, with the same privacy and
no-invented-actor rules as the ordinary Defect Form. Repair, painting,
housekeeping and readiness use current source statuses and recorded workflow
history, not inferred dated milestones. Missing dates remain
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
The subsequent 16 December presentation decision is to use the Admin
Check-out Room detail layout and its History table presentation (Activity,
Staff, Date & Time, Notes). Reuse display components, while populating this
table only with the existing UTMSPACE-projected lifecycle events and safe
event-specific recorded operational names. Notes may communicate verified
assignment/previous assignee and performed/recorded-by attribution; never
display raw Admin history notes, raw IDs or unrelated internal evidence. Keep
the full existing authorized room progress, individual defect register,
historical chronology and actual current status, and keep the Admin and
UTMSPACE privilege/data-loading paths separate.
## Record-specific photo evidence (confirmed 16 December 2026)
The two A/B read-only accounts may view the original student-submitted
photo links on eligible Google Form defect/complaint forms, the corresponding
maintenance completion evidence, and original UTMSPACE PDF-imported
inspection photographs and recorded work-completion photographs on eligible
current-batch A/B checkout room detail pages. Reuse Admin photo presentation
and maintain actual photo provenance; do not attribute a photograph to an
invented lifecycle event. Original Google Form photos use their existing
Google Drive links and retain existing Google Drive permissions; this does
not change external file sharing. Private completion and checkout photos
are served from an authenticated same-origin evidence endpoint using the
current viewer context plus a service-only exact photo locator. Viewer metadata
contains no raw storage paths. Private no-store image delivery revalidates scope
and content; no public bucket, signed bearer link or arbitrary storage-path access. No photo upload, replacement, deletion or
other editing is available to the viewers. The previous exclusion of all
photos is superseded only for this restricted record-specific evidence.
Nothing grants access to internal inspection/fire-inspection records,
unrelated tenant data, other blocks, archived checkout batches or arbitrary
storage objects. Preserve the unseen/empty state where no evidence was
actually recorded; do not manufacture images or claim that unavailable
photos were uploaded.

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
- Existing PostgREST request hook permits own profile reads and only the approved
  role-guarded projected RPCs (metrics, activity, room jobs, checkout, defect detail,
  defect timeline, checkout timeline and the two scoped photo-evidence RPCs). Restrictive RLS policies deny all other base
  business tables and storage for these identities, including disabled ones.
- Projection functions do not accept arbitrary block scope; their private data
  access is explicitly gated. Ordinary complaint/job/appointment projections
  independently enforce the Google Form source scope, even for crafted
  direct references or linked records. The checkout private progress view
  is not granted to API roles; checkout scope remains current A/B batch
  regardless of ordinary intake source. Only the approved operational
  display-name attribution is projected, not raw staff IDs, contact details
  or private records. No new provider credentials or mail recipients.
- When changing canonical dashboard metric or checkout progress definitions,
  update the corresponding A/B projections and verify the parity regression
  tests. Do not replace these projections with direct browser table reads.
- Provision only after role migrations and exact production release verification.
  Use normal Admin > Users workflow; record access audit without passwords.

# UTMSPACE Block A & B portal

## Confirmed scope (2026-12-15 Malaysia)
The formal entry is /utmspace on the existing KLGCR origin, with the separate
utmspace_viewer role. The four destinations are Dashboard, Maintenance Jobs,
Check-out Rooms (dashboard and progress table) and Room Summary Status. Every
page is read-only. Both named external users are username-only; their credentials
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

Current-batch checkout status and progress use the same authoritative records,
repair/cleaning/painting classification and pending-material override as
management. The A/B summary uses the existing summary renderer/projection
without C/D navigation, editing, source photo or record-detail links. Refresh
on focus and every minute, plus manual refresh. No business-data copy.

## Boundary checks
- Every page requires a verified active utmspace_viewer profile.
- Middleware exact-path and method allowlist blocks admin, staff, unrelated APIs
  and arbitrary server actions. Logout and own account password changes remain.
- Existing PostgREST request hook permits own profile reads and only the three
  role-guarded projected RPCs. Restrictive RLS policies deny all other base
  business tables and storage for these identities, including disabled ones.
- Projection functions do not accept arbitrary block scope; their private data
  access is explicitly gated, and the checkout private progress view is not
  granted to API roles. No new provider credentials or mail recipients.
- When changing canonical dashboard metric or checkout progress definitions,
  update the corresponding A/B projections and verify the parity regression
  tests. Do not replace these projections with direct browser table reads.
- Provision only after role migrations and exact production release verification.
  Use normal Admin > Users workflow; record access audit without passwords.

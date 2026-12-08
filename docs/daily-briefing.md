# Daily Briefing

Confirmed by Kevin on 8 December 2026 (Asia/Kuala_Lumpur), based on the reviewed black/gold staff and Admin/James samples. The chosen title is **Daily Briefing**.

Every active signed-in account opens a role-specific briefing on its first visit of each Malaysia calendar day, on any page with the application shell or the dedicated Gym/UTMSPACE screen. A service-only account/date primary key prevents repeating the automatic modal on another browser or device. There is no dependency on cron or an LLM. The header entry reopens current data manually at any time; opening/closing never verifies, approves, assigns, sends or completes business work.

Sources are live pending records rather than unread arrival notifications. Complaint jobs and check-out room counts are separate. Room totals are deduplicated by Block + Room, exclude archived/deleted batches and completed/reference-only work, and retain employee ownership. Cleaner counts include actual unfinished handovers (`cleaning`), not completed cleaning awaiting Admin verification. There is no invented start-of-cleaning state: the current workflow records handover and completion, so the live briefing shows the true outstanding room total rather than manufacturing the Sample's illustrative Pending Cleaning / In Progress split.

- Admin: new complaint rooms and today-received complaints, check-out repairs/cleaning with Maintenance and Cleaner totals, material requests, daily tasks/appointments, Rental/Utilities payment review, Gym review when enabled, Unifi follow-up and current personal document verification.
- James: documents actually at his approval stage (billing packs, Gym reports, supplier quotations, servicing documents, Unifi and purchase orders).
- Maintenance: own complaint jobs, pending material, monitoring reviews, unfinished check-out repair rooms, own appointments/daily tasks/material requests.
- Cleaner: own handed-over unfinished check-out rooms and own daily tasks/appointments.
- Management Viewer: existing permitted operational counts only, no payment/verification/approval actions.
- Gym Patrol: existing permitted Active/Expired/Suspended member counts, read only.
- UTMSPACE: existing permitted current-batch unfinished reported work / Ready for Occupancy counts, read only.

The already established reviewer identities, both-verifier billing stage and either-verifier supplier/Unifi stages are reused. Document queue reads explicitly disable their existing rental-generation/push-maintenance fallback. The briefing itself cannot generate invoices or dispatch notifications. Unifi follow-up reuses existing invoice/receipt/sync health logic. Exact source errors appear as unavailable sections and do not masquerade as zero; incomplete briefings do not consume the daily record. Successful complete data is claimed before automatic display. A navigation/network interruption after that atomic claim can mean that the user needs to open the header entry manually that day.

The private authenticated endpoint checks an active, nondeleted profile; derives user and date on the server; rejects cross-origin/stale-date claims; returns no shared-cache response. Only this exact new endpoint is added to the restricted-viewer route allowlists. It exposes no general table access, original evidence, signature, contact, financial approval or mutation operation to those roles. Existing RLS/grants and business tables remain unchanged. `daily_briefing_views` is RLS enabled, inaccessible to anon/authenticated and grants only SELECT/INSERT to service_role.

While open, the briefing refreshes on focus/visibility, incoming-mail events, authorized realtime changes and a 30-second fallback. Closed briefings perform only the once/day eligibility check, without continually querying work queues. Counts are a time-stamped snapshot and links load the current underlying records. Phone-width CSS, native modal focus/Escape, scrolling and a persistent manual entry are included.

Release evidence is recorded separately after final tests and deployment; this document is not itself proof of a release.

## Outstanding room details — 8 December 2026

Kevin authorized completing the separate Check-out room counts and clickable lists. This extends the already released Daily Briefing; the earlier sample-only description is stale. Maintenance and Cleaner totals now link to dedicated outstanding-room views, rather than the entire room register. Admin can switch between the two work types and click each employee's count. Both the briefing and lists use one shared Block + Room deduplication and pending-work selection. The list links each room to its existing authorized detail page. The existing Check-out pages also link to these views.

Staff query scope is always derived from the signed-in profile; foreign work/assignee query parameters cannot widen it. Admin/Management Viewer use existing session permissions. UTMSPACE and Gym Patrol retain their existing restricted summaries. Reads page through all current nondeleted/nonarchived rooms; any failed page blocks partial totals. No schema, grants, RLS, completion, assignment, approval, finance, mail or evidence changes. Refresh reuses the existing focus/minute/manual control.

Unfinished handed-over cleaning is labelled **Pending Cleaning** in the new list. The existing workflow does not persist a separate cleaning-start event. This extension preserves the confirmed live-data rule and does not fabricate an In Progress split from an assignment. Creating a new start/stop cleaning workflow is outside this display-only extension.

Validation and release evidence are recorded after checks, separately from this requirement description.

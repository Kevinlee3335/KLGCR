# Cleaner handover gate

Confirmed by Kevin on 1 December 2026 (Malaysia): all Maintenance and General Worker work must be complete before Assign Cleaner. This supersedes the repair-count-only eligibility check. Both the individual room form and bulk assignments must enforce it; Mary/Fikri/Super Admin permissions remain unchanged.

Open operational repairs and painting tasks with Assigned or In Progress status block assignment. Completed and Cancelled painting tasks do not block it. Rooms without required repair/painting retain the confirmed direct-cleaner route. No work is automatically marked complete. The progress view and Housekeeping Queue exclude blocked rooms; the existing Dashboard uses the view's eligibility. Waiting rooms display Awaiting General Worker · Painting Not Completed. A room trigger rejects stale forms and direct updates, alongside the RPC checks. Parent-room locking in painting validation coordinates assignment with painting writes.

The B121 correction is limited to its exact reference and active unfinished-painting handover. It returns the premature assignment to verification, retains the original assignment event and all actual repair/painting evidence, and adds a correction event including the previous cleaner. It skips archived/deleted/ready rooms and any later recorded cleaning completion. No other room assignment is reset.

Validation: PostgreSQL integration tests cover active painting, both work streams, mixed bulk rollback, direct writes, unchanged permissions/view columns, original history/evidence, and idempotent B121 repair. Component tests cover hidden individual controls and disabled bulk choices. TypeScript and production build passed. Physical-phone and authenticated production clicks require separate observation.

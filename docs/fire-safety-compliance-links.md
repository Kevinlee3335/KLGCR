# Linked monthly fire safety checking

## Confirmed requirements — 2 December 2026 (Malaysia)

Kevin confirmed that every internal servicing check covered by the Fire Safety Inspections checklist must track **AB and CD independently for each month**. Completing AB displays **AB Completed** with its actual inspection date and removes AB from follow-up immediately, while CD remains pending. Completing CD works identically, including when Faiz finishes CD first. No completed group is reminded again that month. On the next month, each group becomes pending again. Saved drafts and default ticks are not completed inspections.

This supersedes the 30 November requirement to keep both groups in follow-up until both finish. Both completed checklists still settle the combined internal servicing cycle and retain its history and next due date. The next month's linked reminders begin in that month, avoiding immediate follow-up after completion near month-end. Ordinary external/certificate reminders keep their existing schedule.

The exact internal monthly records are **Emergency Exit Signage (KELUAR)**, **Fire Extinguisher & Hose Reel Room**, and **Routine Fire Fighting Inspection for 4 Blocks**. The last covers all four checklist categories: Hose Reel, Fire Extinguisher, Exit Sign and Emergency Light. This supersedes the previous exclusion of that internal routine record. Quarterly external **Fire Fighting Equipment Inspection**, supplier service reports, annual certificates and unrelated servicing items remain separate. General lift motor room lighting is not equated with the emergency-light checklist.

The database resolves only unique exact monthly internal records with no supplier-evidence requirement; ambiguous matches are not guessed. CD equipment/routine completion requires catalogue version 2 including Hose Reel. Immutable, genuinely completed source inspections are reconciled into per-scope checking snapshots without inventing inspection or cycle history. The current month is shown even when no one has started, replacing the old latest-recorded-month display.

Dashboard and Servicing detail reuse the same status component. Follow-up rows, counts and notification summaries use one SQL projection, so a completed group is excluded consistently. Inspection saves invalidate the affected Dashboard, Servicing and inspection pages. Findings marked X retain their original separate Defect Forms; checking completion does not certify repairs. Source saves, dependent complaints and future cycle settlement retain the existing atomic transaction.

## Dashboard display — 14 December 2026 (Malaysia)

Once both AB and CD have completed an internal monthly inspection and its linked cycle is settled, the Dashboard removes its status card from Cert & Servicing Follow-up for the rest of the month. The Servicing record still shows the checking dates and cycle history. The Dashboard shows the next inspection cycle when the next Malaysia calendar month starts, using the existing due dates. Partially completed checks and unresolved linked cycles remain visible for follow-up.

Validation/release: see the PR for actual test results. No production inspection is completed for testing. Development checks are distinct from production deployment and signed-in online verification.

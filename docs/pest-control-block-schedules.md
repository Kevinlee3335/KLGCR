# Pest Control block schedules and scheduled compliance status

Confirmed by Kevin on 8 December 2026 (Asia/Kuala_Lumpur).

- Split only Pest Control Activity into two independent servicing records, Block AB and Block CD. AB keeps 18 December 2026; CD is scheduled for 19 December 2026.
- Existing notes explicitly identify the 3 November completion as CD. Keep the original record/cycle IDs, completed history and original schedule audit with CD. Create AB with no invented last completion. Use the existing save/schedule RPCs and append provenance notes. `scripts/ops/split-pest-control-blocks.sql` checks the observed source and rejects changed or already-split data atomically.
- Across Cert & Servicing list/detail/Dashboard and reminder summaries, a saved schedule overrides the reminder date. Future schedules display Scheduled. An open cycle becomes Overdue on its scheduled Malaysia calendar day, including when a time was supplied. An unscheduled cycle keeps existing due-date behavior. Cancellation restores original due-date reminders. Neither scheduling nor this change completes work or changes the original due date.
- Preserve ordinary reminder milestones (month before, 15 days, daily within three days) using the scheduled date. Future scheduled items outside those milestones do not count as overdue follow-ups. Preserve same-month AB/CD fire checking exclusion and all evidence/RLS rules.
- The approved shared Excel Pest Control heading carries both block dates and remarks. Each block remains separately editable and completable in the application. No formal email or attachment delivery is triggered by these changes.

Validation: focused UI/status/report and PGlite tests cover independent dates, the scheduled-day boundary, cancellation, completion exclusion, stale/duplicate split rejection, audit history and fire scope permissions/regressions. Release and hosted verification evidence is recorded in the project baseline after deployment.

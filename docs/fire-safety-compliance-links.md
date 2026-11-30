# Linked monthly fire safety checking

Confirmed 30 November 2026: completing fire safety checking updates the related **internal** monthly Cert & Servicing records. Findings marked X become separate repair work; checking completion never certifies their repair.

The reviewed records are **Emergency Exit Signage (KELUAR)** and **Fire Extinguisher & Hose Reel Room**. The migration resolves each through its unique exact title, monthly servicing type and empty supplier-evidence requirements, then keeps an explicit record-ID mapping. It does not broadly match fire-related text. Routine Fire Fighting Inspection, quarterly MFE service reports, annual certificates and unrelated records remain on their existing workflows.

Both Block A & B and Block C & D must complete the same report month. The combined extinguisher/hose-reel record additionally requires CD catalogue version 2, which includes the original CD hose-reel checklist. Previous CD completions retain version 1 and cannot satisfy that coverage. No historical completion is backfilled. Inspection completion dates must belong to the report month.

The database records immutable scope/date/inspector snapshots, completes the eligible open internal cycle, preserves that cycle in history and creates the next monthly cycle. The next due date uses the source schedule's day in the next report month, with calendar-month clamping. A historical checklist cannot close a later scheduled cycle or replace later recorded progress. Added invoice or supplier-document requirements keep the compliance cycle open.

The Dashboard's existing Cert & Servicing Follow-up panel shows each block's checking date or pending state, the overall checking-completed date, next due date, checklist links and a link to the saved cycle history. Its overdue and upcoming counts continue to count actual open compliance cycles. The new month may legitimately appear as Upcoming after the old cycle is settled.

Completion, linked-cycle writes and dependent Defect Form generation must share the source save transaction. A dependent failure rolls the new completion back; no partially successful source completion is accepted. Server-side PDF archive processing remains a separate retryable operation.

Validation: focused database tests cover scope coverage, old CD versions, historical dates, monthly scheduling and leap years, retained X findings, source sealing, active-actor and browser permissions, evidence/invoice guards, transaction rollback and wrong-month dates. Dashboard tests cover completed dates/history after reminders disappear, pending scope visibility, unchanged overdue counts and read errors. Production release and signed-in visual validation are tracked separately.

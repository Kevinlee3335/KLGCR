# UTMSPACE PDF intake

The Admin Check-out Rooms page offers **Upload PDF · Create Defect Forms** alongside the existing Excel and manual entry routes. Select the report, review the room list and English wording, then create the selected rooms. Imported rooms use the existing maintenance assignment, rectification, housekeeping and batch history workflow.

## Supported report

The parser reads the detailed `REKOD KEROSAKAN BILIK` / `BUTIRAN & BUKTI PEMBAIKAN` UTMSPACE report, including exported subsets. Summary-only and scanned reports are rejected rather than imported as empty records. The current import scope is Block A and B; other blocks are explicitly reported as skipped. Limits are 300 MB / 250 PDF pages, 50 source defects and 20 evidence photos per room. Oversized rooms cannot be partially saved.

**Confirmed 30 November 2026 (Malaysia):** Kevin requested a maximum 300 MB source PDF after a 52 MB report exceeded the previous 50 MB limit. File selection, displayed guidance and the actual reader share the same 300 × 1024 × 1024-byte limit; exactly that size is allowed. This supersedes the 50 MB source-file limit only. PDFs are processed locally in the browser, so the original PDF does not pass through a Vercel request body. Existing page, decoded-image, total extracted-photo and per-room validation limits remain in place; raising the source-file ceiling does not bypass source completeness checks or create rooms automatically.

Malay items and findings use explicit English mappings. Compound findings and inventory quantities are retained. Unknown terms, conflicting details, completed source findings and reused source IDs require review in the preview. Original Malay, original actions/status, source PDF fingerprint, page and references remain in provenance. No source report status or After/Recheck photograph marks a KLGCR repair completed.

**Confirmed 30 November 2026 (Malaysia):** Kevin's manually entered wording in the report-preview screenshots is the default for the same source item and finding in future reports. These recognised combinations no longer need a translation confirmation solely for their wording:

| Original item | Original finding | Approved English |
| --- | --- | --- |
| Kebersihan Dinding | bersihkan | Wall stain |
| Kebersihan Siling | bersihkan | Ceiling moldy |
| Kipas | KIPAS KOTOR | Fan dirty |
| Tandas / Toilet | TANDAS KOTOR | Toilet dirty |
| Explicit WC / toilet bowl item | TANDAS KOTOR | WC dirty |

Matching ignores case and repeated whitespace. `bersihkan` is scoped to the two confirmed source items; it is not a general synonym for staining or mold. The floor screenshot contained no English wording, so `Kebersihan Lantai + bersihkan` has no newly approved translation. Kevin used **WC dirty** for a toilet-pan photograph and **Toilet dirty** for a whole-toilet photograph. The text parser cannot classify that photo context: it uses Toilet for a generic Tandas source item and WC for an explicit WC item; Admin can still edit both fields. Source conflicts, unsupported phrases, inventory inconsistencies and completed source statuses retain their existing review safeguards. `English translation required Bxxx` is an old placeholder, not an approved title; recognised combinations generate their English title and room number together.

### Saved English wording and display titles

**Confirmed 30 November 2026 (Malaysia):** Kevin reported that B510 still displayed **English translation required B510** after he had entered **wall stain** and **Poor ventilation**. The saved operational descriptions and source-description fields were correct; the editor had left the generated title unchanged, and the shared display formatter preferred that stale title. Editing a description now updates its generated title and room number, without retranslation or changing the saved description. A separately edited meaningful custom title is retained. This choice survives room collapse and Delete/Undo and resets for a new PDF. Descriptions already ending in the matching room number produce only one room suffix.

Shared import validation also normalizes placeholder titles submitted by older browser tabs; required blank-title/description validation remains. Saved Admin/staff registers, completion selectors, archived-room display, batch Details PDFs and source-photo captions reject placeholder titles and fall back to saved wording or their own source reference. Meaningful custom titles are preserved. Historical source records are not rewritten merely for display.

The complete active-batch audit covered 50 rooms and 273 reports. A guarded correction synchronized 56 titles in 30 rooms: 54 placeholders and two original generated titles that no longer matched Kevin's edited description (B108 Wall damp and B609 1 Chair missing). It also synchronized 41 matching photo captions, joining by defect, room, source reference and expected prior title. Thirty room history entries retain all previous/new title pairs. Original descriptions, source details, photos, assignments and status fields were unchanged; full-row hashes excluding only the intended title fields matched before and after. The active reports and photo captions then contained zero placeholder titles. B510 DF-2026-0836 displays **wall stain B510**, and DF-2026-0838 displays **Poor ventilation B510**. No wording was inferred anew from Malay.

Verification for title synchronization: 89 focused tests across the shared formatter/schema, preview, server actions, atomic database import, staff room view and batch PDFs passed, together with TypeScript and the final production build. Six additional PGlite scenarios exercised the exact guarded data-repair SQL: intended-title-only changes, precise photo association and custom-caption protection, repeat execution, stale-description rejection and archived/deleted/closing-batch guards. Rendered real-device appearance and a signed-in browser visit remain unperformed.

## Furniture ownership in the report preview

**Confirmed 30 November 2026 (Malaysia):** Show ownership next to each furniture report before Admin decides whether to keep it for maintenance or use **Delete report**. The reference is the supplied **BLOCK A - UTMSPACE ROOM INVENTORY (AUGUST 2025) Revised (1).pdf** and **BLOCK B - UTMSPACE ROOM INVENTORY (AUGUST 2025) (1).pdf**, already used by the approved A/B inspection checklist. The 424 room entries cover Divan, Mattress, Chair, Wardrobe and Bookshelf separately, with quantities for each owner. The imported reference matches every room and quantity in both source PDFs and `public/checkout-ab-inspection.html`.

| Reference for this room and item | Preview label |
| --- | --- |
| KLG quantity only | Under KLG |
| UTM SPACE quantity only | Under UTM SPACE |
| Both owners have this item type | KLG & UTM SPACE, with each owner's reference quantity |
| Missing room/reference or an unlisted furniture type such as Table | Ownership not recorded |
| Conflicting source entries identify different furniture/item types | Ownership needs review |

Use the original source item, block and room, not an edited English description or a whole-room ownership assumption. For example, B317 Wardrobe is UTM SPACE and B816 Wardrobe is KLG, whereas A103 Bookshelf has one reference item under each owner. Mixed ownership does not identify which physical item is damaged. The UI labels quantities as the 2025 inventory reference; they are not a new physical stock count. Non-furniture defects receive no furniture label. This is advisory: UTM SPACE findings remain included until Admin chooses to exclude them. Existing Delete/Undo, translation edits, source evidence, assignment rules and import validation remain in force. This change adds preview guidance without rewriting saved records or historical ownership.

## Cleaning-only rooms

**Confirmed 1 December 2026 (Malaysia):** A room containing only **Fan dirty, Toilet dirty, Floor dirty, WC dirty, Sink dirty, Curtain dirty, Floor trap dirty, Table dirty, Door dirty, Wardrobe dirty or Bed dirty**, with no other defect, goes directly to **Cleaning Only · Assign Cleaner**. This applies to future reports and the 50 currently imported rooms, expanding the five categories approved on 30 November and superseding the earlier eight-category decision on 1 December. The selected cleaner remains an explicit choice through the existing assignment controls and permissions; this rule does not choose a worker automatically.

Matching is case-insensitive and normalizes whitespace, with an optional final period/exclamation mark. Each complete finding must match the approved list; mold, leaking, clogged, broken, compound text, unknown wording and other items remain repair work. **Ceiling dirty becomes Ceiling moldy; Wall dirty becomes Wall stain. Both belong to Maintenance.** Source translation, completed preview edits, shared server validation and direct PDF RPC submissions apply these two exact wording corrections, retaining compound details, meaningful custom titles and original Malay. Door, Wardrobe and Bed dirty are included in the latest confirmed cleaner list. Mattress dirty remains outside this confirmed list. Original nonempty room notes are checked line by line as well as all individual defect rows, so missing or conflicting work cannot be silently bypassed.

Maintenance's checkout cards, Dashboard count, defect register, notes, history snapshots and photo evidence omit the eleven approved cleaning findings. Photo filtering happens before URL signing. Source-linked repair photos and generic repair-completion evidence remain; unattributed inspection photos in mixed rooms stay available to Admin. Cleaner lists and room access still require the actual cleaner assignment, and Admin retains the complete source and audit. Assigned historical-room links are preserved.

The immutable 1 December migrations expand the shared SQL predicate and audit the exact B419/B711/B712 routing change from Abdullah's rectification list to awaiting cleaner assignment, with no cleaner selected or work completed. Existing eight cleaner assignments are protected. The separate guarded wording repair targets the original import's 32 reviewed descriptions (19 ceiling, 13 wall), 22 room summaries and matching generated photo captions. Before/after history retains original records; source Malay, defect statuses, evidence files, custom captions and other assignments are preserved. A changed source plan or closing batch blocks the wording correction.

The preview, progress list/filter, individual assignment, bulk assignment, Housekeeping Queue, status Dashboard/report and batch Summary use the same rule. Mixed rooms keep maintenance for their real repair items and can proceed to cleaning only after those repairs and any active painting are complete. Original cleaning findings remain open in the source register; they are not fabricated as rectified repairs or removed. Maintenance is **Not required** for a pure cleaning room and is excluded from maintenance completion counts. Only the actual cleaner completion records cleaning completion and Ready for Occupancy. Cleaner completion, Super Admin completion and End Batch preserve the real-repair, painting and batch safeguards.

The new immutable migration `20261130074555_checkout_cleaning_only_routing.sql` updates the classification and related database guards without rewriting source rows. A read-only check before release found 50 active rooms, 273 source findings and 198 photos. Eight match the exact rule: **B416, B426, B603, B614, B708, B714, B809 and B812**; all were unassigned and awaiting inspection. The new eligibility calculation makes these available for Assign Cleaner while retaining every original finding and photo. Other rooms continue their applicable repair workflow.

**Confirmed 30 November 2026 (Malaysia):** Each individual source report in the PDF preview has **Delete report**, so Admin can exclude cleaning-only work before creating maintenance Defect Forms. **Undo** restores the item, edits, review confirmation and evidence until that room is saved/skipped. This supersedes the prior requirement to import every finding in an included room; source PDF completeness validation still runs before this deliberate selection. Exclusions use Block + Room + DF and affect selected-room/defect/photo totals, English review requirements, validation and the actual metadata/photo uploads together. Rooms with no remaining findings are excluded and cannot create empty forms. Deletion/Undo is locked while saving and for rooms with a completed outcome. Reading a new PDF resets exclusions. The original PDF, saved records, history and existing cleaner workflow are unchanged; excluding an item does not assign a cleaner automatically.

## Evidence and saving

The browser reads the PDF and extracts its actual embedded photographs at their embedded resolution. Before, After (including numbered captions), and Recheck are taken from the report captions. Unsafe photo associations fail visibly. PDF.js and its matching worker are served from the installed, pinned dependency; no third-party PDF service or CDN receives the report.

Individual photos upload to Admin-owned staging. `import_checkout_pdf_room` checks role, block/room, source references and every uploaded photo's path, size, MIME type and defect index, then atomically saves one room, its defects, photos and history. A photo failure creates no partial room. Retrying a partly completed report saves only remaining rooms.

The idempotency key is `Block:CanonicalRoom:DF`, because the source report reuses DF numbers across rooms. It is stable across exports and batches. The importer skips existing active room aliases (for example `A103`, `A-103`, `103`), preserves their assignments and progress, and never rewrites archived history. End Batch and import share the existing lifecycle transaction lock.

## Large reports and accuracy checks

Every included A/B room is independently reconciled against its own source header, declared Kerosakan count, DF table and detailed DF sections. Missing pages or references, malformed headers, contradictory locations and incomplete findings/status block the file before any room is created. The global room total is not a requirement for a deliberately extracted report: five complete room sections from a 75-room run remain valid. Unknown translations and source ambiguities still require explicit review.

The browser yields between pages and photographs and during pixel conversion so progress can paint and Cancel can be handled. Photo conversion retains the original embedded resolution and the same JPEG quality. Abort/error paths clear canvases and terminate the PDF reader. Progress reports actual pages and photo counts, not a fabricated completion percentage.

The report's Before/After/Recheck captions are reconciled separately against extracted photographs or their own nearby, same-column `Tiada gambar` placeholder. This prevents a PDF decoder's partial image result from being mistaken for a source report with no photograph. A placeholder from another defect or room cannot cover a missing image. The 24-million-pixel image limit remains in place; a missing/undecodable photo blocks the upload before forms are created.

Only expanded preview rooms mount their defect editors and photo elements; collapsing a room releases its preview URLs without losing its edits, review confirmations or saved outcome. Outstanding reviews are identified on the room summary. Before the first server action, every selected room passes the full import schema, preventing a predictable validation error in a later room from causing an avoidable partial batch.

Apply the immutable `20261127095849_checkout_pdf_report_import.sql` migration before releasing pages which select the provenance columns. No historical reports are automatically imported during migration or deployment. The user creates the chosen forms explicitly from the preview.

## Verification

### Cleaner visibility and confirmed wording — 1 December 2026

The data corrections resolve the reviewed source by file content, Block/room and active employee username; they do not embed generated record or profile IDs. Duplicate active room aliases in that source block reassignment. Final portability checks passed 46 database tests and TypeScript, including changed generated identities, missing/wrong source files and duplicate rooms. Application runtime files remain identical to the production build tested below.

The latest eleven-category checkout/staff suite passed all 439 tests across 49 files. TypeScript and the final production build also passed. Database scenarios cover the exact 32-row wording correction, 22 audit entries, 13 matching photo captions, custom/missing titles, stale plans, original-source preservation and idempotency; eleven-category routing includes guarded B419/B711/B712 reclassification, preservation of eight existing cleaner assignments and all completion/material/painting safeguards. Staff renderer checks cover assignment gating, filtered cards/Dashboard/notes, history and filtering before photo signing. No production job was completed for testing; signed-in production clicks and physical-phone appearance remain separate checks.

### Inspection Summary — 30 November 2026

PDF imports must appear in the current Room Inspection Summary alongside genuine manual checklists. The earlier Summary filtered on `inspection_checklist.b`; imported rooms have PDF provenance and defect rows but no manual checklist, so the 50 imported Block B rooms and their 273 reports were omitted.

The Summary reads the actual room block and keeps PDF reports as a separate display projection. It shows their room/report counts, original saved findings and links to the existing Defect Form and photographs. Only clearly identified source items map to matrix cells. Other findings stay listed in full; unreported checks remain unknown. Importing a defect-only report does not create a full inspection, confirm furniture ownership, infer Good checks or fabricate inspection/repair completion. Source reported dates are labelled as such rather than replaced by import dates.

The same projection/bridge behavior applies to AB and CD, with role-appropriate links. Current-batch filtering, refresh/End Batch clearing, original manual checklists, drafts, source reports, assignments and evidence remain independent. No database backfill or re-upload is required.

Validation: 321 checkout tests across 41 files, TypeScript and the production build passed. A read-only copy of the real active batch was exercised through the actual projection and AB Summary renderer: all 50 rooms and 273 findings rendered, the room-record counter was 50, and full-check completion remained zero. The input fixture was unchanged. An initial broad run alongside the build hit a DOM-test timeout; the isolated test and the complete suite with two test workers passed. These are controlled renderer checks, not a signed-in production browser or physical-phone run.

The ownership/confirmed-wording change passed 139 focused tests across translation, the ownership catalog, preview/edit/Delete/Undo behavior, PDF reading, validation and server action boundaries. The 424 catalog entries were independently compared with the two original supplied PDF tables with no differences, and a committed regression test checks all entries against the current inspection template. Ownership remains based on original item/room when Admin edits English, and one room's Delete/Undo cannot affect another room reusing the same DF number. These checks create no production records or emails.

The combined cleaning-only release passed 281 checkout tests across 37 files, including eight new database workflow regressions, plus TypeScript and the final production build. Database checks cover precise classification, source-note conflicts, unchanged view column names/types, assignment permissions, atomic bulk rollback, actual cleaner completion, mixed repair and painting safeguards, Super Admin audit, status reporting and batch closure with intact original findings/photos. The initial broad run encountered an incomplete test fixture during its construction; that fixture was corrected and the final eight-test suite passed independently. Rendered desktop/phone appearance and a signed-in production assignment/completion run remain separate from these automated checks; no real room, task completion or email is created merely for testing.

Focused tests cover parser/translation, room-scoped photo association, upload failure/retry, edited English/original Malay, review confirmation, authorization and atomic database creation. The supplied first-five-room report was additionally exercised through the actual extraction/encoding function: 5 rooms, 21 defects and 17 original-resolution JPEGs. The complete supplied report produced 61 A/B rooms, 196 defects and 164 A/B photos, with T06 explicitly excluded. Private source PDFs and photos are not committed.

The large-report follow-up additionally verified a generated 200-page report with 200 rooms and 600 defects, as well as 100/200-room lazy-preview tests. All real-report JPEGs were compared byte-for-byte with the pre-optimization output. Runtime measurements use PDF.js with a Node canvas adapter and do not represent on-site phone or network upload timings.

A negative test keeps all five real source rooms and their DF tables/details intact while changing one photograph's PDF dimensions above the image limit. Structural room checks still pass, and the independent photo-caption check correctly rejects that omitted photograph. No source PDF or test photograph is sent to production for this verification.

The 30 November size-limit change additionally covers 52 MB, exactly 300 MB and one byte above the limit at both the UI and reader gates. Actual PDF.js runs with a Node canvas adapter read complete synthetic reports padded with a valid unused binary stream to 54,525,952 and 314,572,800 bytes. Each retained its one room, one defect, one embedded photograph and correct full-file SHA-256 with no source-validation errors. This exercises the real file allocation, hashing and extraction path; the padded fixtures do not benchmark photo-heavy reports, phone memory, network upload timing or Kevin's actual 52 MB report. No test records or emails were created in production.

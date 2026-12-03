# Customer invoice upload and review

Confirmed requirement, 3 December 2026 (Asia/Kuala_Lumpur): an Admin uploads a combined HQ Accounts PDF once. Automatic reading identifies physical source pages, invoice types, printed tenant names, invoice numbers, month and totals. The application matches them to that month's James-approved invoices and registered recipients, prepares one PDF per tenant, and includes the approved previous/current meter photos and readings for Utilities. Kevin reviews the exact archived PDFs and recipients and explicitly sends the prepared tenant emails. Upload, analysis, draft preparation and preview never send mail.

This replaces routine manual page selection for combined-PDF intake. Manual correction remains available for exceptions. It does not change invoice generation, verification/approval, payment/receipt processing, schedules, gateway sender, access controls or the closed manually-sent month.

## Implementation

- Admin-only, same-origin, private/no-store analysis endpoint, bounded to the existing 4 MB request limit and 50 PDF pages. It reuses the configured Gemini model and central AI reservation/settlement ledger. Documents are untrusted extraction data; no instructions, email addresses or actions from the document are executed.
- Deterministic matching against approved server-side accounts. No fuzzy tenant matching or recipient inference. Explicit spelling variants are normalized consistently for pairing, and exact source pages remain visible in each review PDF.
- Unclear type, low confidence, duplicate/missing pages, duplicate invoice numbers, ambiguous approval, wrong month, missing companion invoice, amount differences, missing email and previously packaged accounts remain visible for review. An unresolved tenant is not silently delivered.
- Draft generation uses the existing private archive and atomic invoice/page uniqueness RPC. Previous/current meter photos and dated readings are mandatory before assembling a Utilities PDF. Invalid photo embedding fails preparation. Missing evidence is never emailed as a placeholder.
- New Utilities PDFs carry a completeness marker after all required photos embed successfully. An older unconfirmed Utilities draft without that marker must be discarded and rebuilt. An unmarked uncertain Utilities delivery is blocked from retry until the original Sent delivery is reconciled. Sent and uncertain deliveries retain their archived bytes and original idempotency key.
- Explicit batch confirmation sends separate tenant emails sequentially. A failed/uncertain delivery stops remaining sends. A fresh catalog read excludes sent/uncertain rows from the initial-send batch; delivery checks retain the existing retry/key behavior.
- Manual correction and individual preview/send/discard/history remain available. Existing month-based storage and service-role access remain unchanged; no migration is required.

## Verification and release status

Development only; not deployed. Focused matching, PDF evidence, endpoint access and component workflow tests cover automatic draft creation without email, human confirmation, uncertainty recovery, period changes, photo embedding, legacy-draft blocking and central AI accounting. On 3 December 2026, all 550 critical-flow and affected checks across 45 test files passed. Targeted ESLint passed; Next.js production build, including TypeScript validation, passed with pre-existing unrelated warnings. Publication and production verification remain pending.

The supplied real invoice scan has not been submitted to the application or external AI, archived as customer packages, or emailed as a test. Real provider extraction quality, production AI budget/account availability, signed-in desktop/mobile appearance and hosted gateway delivery remain unverified. No tenant email should be sent as a release test.

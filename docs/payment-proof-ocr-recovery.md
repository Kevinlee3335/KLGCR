# Payment proof reading recovery

Saved payment evidence can be re-read by an active Admin. Reading changes suggestions only; it never verifies a bank receipt, creates allocations, issues a Receipt or calls business email. Entered browser amount/date/reference and invoice selections remain in place, and explicit bank/company confirmations reset after a re-read.

Each request has an idempotency ID and a private server-only audit containing the original extraction and the new result. Concurrent requests serialize per message. Finishing locks the same message row used by payment verification and checks its original version and proof hash; an intervening verification/rejection or newer read makes the old result superseded. Expired running attempts can be acknowledged without repeating AI. Proof downloads must match the saved path, size, MIME magic and SHA-256.

The extractor keeps the existing model and shared AI allowance. It records safe HTTP/provider codes, response completion status and timestamps, never API keys, raw provider errors or image bytes. A temporary network/timeout/408/429/5xx failure can retry once, with bounded backoff and Retry-After handling. Permanent client errors are not retried. Failed reads remain manual-review items. A service failure no longer creates six additional assertions about unreadable payment fields; existing legacy warnings are also grouped by the UI, retaining explicit failed/pending-transfer warnings and the ordinary bank checks.

Historical failures that discarded provider response details cannot be retrospectively attributed to a specific quota/key/service cause. A fresh read supplies new observed evidence and must be distinguished from the original failure. Internal RM allowance is application accounting, not verified Google charges. No billing upgrade/reset is part of this repair.

Verification covers provider error/retry behavior, audit/concurrent-payment protection, idempotency/expiry, file integrity, active Admin and origin checks, legacy-warning grouping, and preservation of entered bank details. An authenticated production re-read is required before claiming live recovery.

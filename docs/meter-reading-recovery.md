# Meter photo recovery — confirmed 1 December 2026

Kevin authorized checking actual Google billing first, restoring automatic meter
reading, and re-reading this month's existing uploaded photographs. Existing
readings and confirmations must be preserved. No recharge or billing upgrade was
authorized. This confirmation supersedes leaving all failed OCR entries for
manual entry.

## Implementation

Meter OCR keeps the existing RM20 system safety ceiling. A temporary RM0.50 hold
is settled only when Google returns coherent positive token usage for the fixed
Gemini 3.5 Flash-Lite model. The internal estimate uses the official 1 December
rates (USD0.30/M input and USD2.50/M output, including thinking) and a conservative
RM5/USD conversion. This estimate is not a Google bill or balance. Missing,
incoherent or unknown usage retains the hold. Chat's existing accounting and the
shared ten-second and 30-attempt daily limits remain unchanged.

Historical settlement is an explicit service-only operation. The operator must
independently verify the original model, submit an exact request/state/token
manifest, and preserve original evidence. The migration performs no historical
reconciliation, reset or model attribution automatically.

The Admin-only `POST /api/utility-photos/retry` reuses one existing current-month
JPEG. It claims a durable request ID before OCR and atomically checks the exact
meter snapshot, source run, month and lease before saving an unconfirmed
suggestion. Any existing number (including zero), confirmation or newer edit is
kept. Duplicate request IDs do not invoke Google again. Private retry audit rows
retain the source run and safe failure category. Browser roles cannot access
the audit or accounting/retry RPCs.

The existing Utilities toolbar adds **Read missing readings** for Admins. It
processes missing entries sequentially, stops on service/accounting limits and
refreshes the saved results. Individual future uploads retain save-before-OCR.
Provider, configuration, accounting, timeout and malformed-response failures
have safe codes; raw provider messages, secrets and photographs are excluded
from logs.

## Release sequence and pending checks

1. Verify the account and actual billing for the existing API key. Prior setup
   records identify `Default Gemini Project` / `KLGCR-AI-Assistant-Test`, but do
   not identify its owner email or billing plan.
2. Apply both additive migrations and deploy the matching source. The existing
   website must not use the new accounting RPCs before they exist.
3. Independently attribute historical usage before any explicit reconciliation;
   never interpret an internal hold as actual Google spending.
4. Run recovery for the current month's missing entries. Recheck exact preserved
   photographs, prior values, confirmations and the resulting audit. Report
   successful suggestions separately from genuinely unclear photographs.

Status at preparation: local development/tests complete; actual account/billing
verification, hosted migrations, deployment and live backfill pending. No live
provider request, business verification, invoice, payment or email was made for
testing. Recorded production snapshot: 24 entries, three existing numbers and
21 missing numbers; this is an observation, not an immutable backfill count.

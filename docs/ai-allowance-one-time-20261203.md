# One-time internal AI allowance addition — 3 December 2026

Kevin explicitly selected a one-time additional RM20, retaining the cumulative allowance. He clarified that it should be used until exhausted, with no monthly refill or automatic renewal. The existing lifetime internal ceiling therefore changes from RM20 to RM40. The RM20 already reserved and all 40 historical request records remain unchanged. Existing per-request RM0.50 reservation, ten-second per-user spacing, rolling30requests/day, eligible identities, service-only function access and RLS remain.

This is NOT a Google top-up, prepaid balance, actual-cost calculation, subscription change or proof of Google spending. Google billing/account status remains unverified. A new RM20 internal allowance permits up to40additional shared AI reservations, including failures under the retained conservative policy. It is shared with the existing Assistant, meter OCR and payment-document reading; it does not represent40invoicepages or a guaranteed number of successful PDF uploads.

The production incident was the lifetime allowance being fully reserved at20/20, not a temporary rate limit. No request was recorded in the previous24hours; the last reservation was1December. A provider-only readiness check could return true despite that exhausted ledger. The repair validates the existing aggregate usage before provider readiness, preserves atomic POST reservation, and distinguishes persistent exhaustion, ten-second spacing, rolling daily limit and unavailable accounting. Failed reservations do not call Gemini, settle a request or create/send an invoice.

The migration changes only the known20limit literals in the existing reserve/usage definitions and the budget upper constraint. It guards the old policy and preserves all existing function definitions outside those literals, ACLs, security mode, search path, request records and reserved balance. It cannot repeatedly add allowance by rerunning.

Hosted before/after fingerprints, the observed starting totals and the check date/time are recorded privately in the project baseline so later usage and duration can be compared with that starting point. No live reservation or generation is used to test the increase.

No real customer PDF will be uploaded or emailed for release verification. Read-only usage/provider checks and disposable database regressions are used instead. Actual scanned-PDF extraction, successful real draft generation, tenant delivery and Google charges remain unverified until exercised independently.

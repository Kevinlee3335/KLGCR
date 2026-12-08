# Non Residence Gym expiry emails

## Confirmed scope — 8 December 2026 (Malaysia)

Kevin approved two automatic **Email** notices for Non Residence members who have not renewed: the first on the 1st and the final on the 15th. Both use the approved KLGCR Administration wording and include: “If you have already renewed your membership or returned your access card, please disregard this email.” The first includes the member's own renewal link and a QR code for that same page. The final states the actual month-end deadline for returning the access card and collecting the deposit, and that an unreturned card with an uncollected deposit will result in deposit forfeiture.

This replaces the old pre-expiry reminder for Non Residence members. Residence members retain the existing third-last-day reminder. Existing registration/approval/cancellation confirmations, official receipts, committee reports, supporting packs, deposits, refunds and WhatsApp contact links remain separate.

## Schedule and activation

- `/api/cron/gym-expiry-reminders` runs daily at **09:00 Asia/Kuala_Lumpur**, using the actual database date. New notices become due on the 1st or 15th; intervening daily runs recover safe pending work.
- An expiry of **30 November 2026** corresponds to first notice **1 December**, final notice **15 December**, and deadline **31 December 2026**. February and year changes use their actual calendar dates.
- The first stage may recover only from its due date through the 14th. The final stage may recover from the 15th through that month's last day. Later periods do not send an old cycle's overdue notice.
- `gym_expiry_reminder_settings.enabled_from` is initialized to the real Malaysia date when the migration is applied. Activation on **8 December 2026** does not back-send the missed 1 December notice. The next scheduled notice is the eligible 15 December final notice. It does not claim an earlier email was delivered.
- The existing protected membership cron continues its original reports, approval email retries, deposit-document retries and Residence reminders. Its recurring source selection now restricts pre-expiry reminders to Residence members. Queued old Non Residence `reminder` rows are skipped at delivery; their history is retained.

## Eligibility and genuine card returns

Eligibility is checked when queueing, claiming, preparing and immediately before sending. Candidates must be Non Residence members with the exact expired membership cycle. Residence, pending initial registrations, cancelled members, approved current/future renewals, recorded current-cycle access-card returns and completed current deposit refunds are excluded.

Relevant renewal payments or membership requests awaiting Admin review temporarily hold reminders. They do not become invented renewals or another request for payment. Rejected submissions can be reconsidered on a later run within the stage's delivery window. Unrelated historical requests do not block a later cycle indefinitely.

The system previously had no independent physical card-return record. An Admin can now record a genuine received card from the selected Non Residence profile, with date, optional note and explicit physical-receipt confirmation. The server supplies the actual signed-in actor; SQL checks active Admin permissions and records an immutable `access_card_returned` activity for that expiry cycle. Repeating the same recording reuses it. A return does not create a refund, Payment Voucher, receipt, payment or membership approval. Any cash refund still follows **Deposits & refunds**.

Old handwritten deposits do not require an invented Deposit Receipt. A missing modern deposit record is not proof that no deposit was collected. Existing refunded history is considered in relation to the latest deposit rather than permanently excluding a member who later genuinely deposits again.

**The approved forfeiture wording is a notice. This change does not automatically forfeit money, change held/refunded balances, generate financial documents or rewrite a member's previously accepted declaration.**

## Private renewal link and QR

The first email uses the existing private membership token and formal application origin. Its QR encodes the same personal renewal URL, not registration, a membership card or a payment QR. It is generated using the existing QR library on the application's own host; no third-party QR service receives the token. The image response uses private/no-store and no-referrer headers and exposes no member name or account record. HTML email bodies retain the approved black/gold layout and contact footer. These notices introduce no formal non-PDF attachment.

## Delivery integrity and status

The new queue is separate from `membership_emails`. A unique member/expiry/stage identity and stable `gym_expiry_<queue UUID>` delivery key prevent another notice being created by repeated cron requests. Frozen recipient, subject, text, HTML and UTF-8 digest are retained for retries. PostgreSQL, the worker and the existing Gmail gateway independently verify that digest.

Service-only claim/prepare/start/finish functions use UUID lease fencing and an attempt audit. A pre-send preparation failure can remain pending; once a network send may have started, missing confirmation becomes **uncertain**. It is never blindly changed back into a sendable attempt. Gateway status checks inspect the existing key without sending. A matching confirmed sender, recipient, digest, key and sent timestamp can resolve an uncertain row to sent; missing or uncertain evidence remains for review. Provider acknowledgement proves acceptance, not recipient Inbox delivery.

All new tables use RLS with no anon/authenticated direct table or function access. Admin status and card-return routes enforce the active role; mutations also require same-origin requests and bounded validated input. Read-only status returns schedule/counts and selected member history, without private renewal tokens or stored message envelopes. The optional **Check email connection** control probes capability only and cannot queue or send mail. It is not run on ordinary status reads.

## Validation and release evidence

Tests cover calendar and stage windows, activation without backfill, renewed/pending/cancelled/returned/refunded/legacy cases, leases and immutability, wrong-role grants, token/QR destination and privacy, exact approved wording, gateway duplicate and uncertainty behavior, read-only status and genuine card-return recording. Regressions retain Residence reminder generation and skip old Non Residence pre-expiry rows while preserving confirmation/PDF paths.

Run the affected suites, TypeScript, targeted ESLint and production build. Release the exact tested source and corresponding immutable migration; verify hosted grants/RLS and the actual Gmail gateway capability. Production checks must use real read-only state and must not manufacture future dates, payments, renewals, returns, refunds or member emails. Actual next scheduled execution and genuine recipient delivery are separate evidence. Record final release IDs, checks and remaining limits in `KLGCR_PROJECT_BASELINE.md`.

# James-approved billing email

Sender: klgcr.noreply@gmail.com. To: account1@keanlenggroup.com.
CC: klgcr.kevin@gmail.com, klgcr.fikri@gmail.com.

Approval creates a durable dispatch row in the same transaction. The approval API then attempts delivery. No message is sent before a valid James approval and signature exist. Sender/CC capability checks happen before delivery; this workflow does not fall back to another mailbox or provider. The immutable delivery key is reused for all retries, including recovery of an interrupted response.

The attachment is the original signed invoice pack as a self-contained HTML file, including the logo, signature and stored meter evidence. It can be viewed in a browser and printed/saved as PDF. It is not a server-generated PDF attachment.

## Existing Gmail gateway upgrade

Use the existing standalone Gmail gateway Apps Script project signed in as klgcr.noreply@gmail.com. Update only its `doPost` handler and add the constants and helper functions from `public/billing-mail/gateway.gs`. Preserve any form-submit handlers, other functions, project files and installed triggers. Do not overwrite a combined form-intake project wholesale.

If the project already defines `WEBSITE_EMAIL_SECRET`, retain that existing line; the updated handler supports it directly. Otherwise the Script Property `KLGCR_GMAIL_WEB_APP_SECRET` must equal the existing Vercel value of the same name. Retain the current shared secret; do not paste it into chat, commit it or expose it in the browser. The update file deliberately contains no secret.

Authorize MailApp sending and account-email access under klgcr.noreply@gmail.com. In Manage deployments, edit the current Web App deployment, choose a new version, Execute as Me (klgcr.noreply@gmail.com), access Anyone. Keep the existing /exec URL so current resident/member mail workflows continue to use it.

Billing → Invoice history → Check Gmail connection checks identity, CC, attachment and duplicate-prevention support without sending a test email. Existing transactional requests (`to`, `subject`, `text`, optional `html`) are supported by the new handler.

Do not substitute a `from` label, Reply-To value, or arbitrary Resend sender for Gmail authorization. The gateway checks the executing Google account before it will send.

## Delivery status

- pending: queued, or delivery has not started.
- blocked: gateway authorization/version is not ready; approval remains valid.
- sending: claimed by an in-flight delivery; stale claims can be checked after two minutes.
- sent: gateway returned a receipt for the exact sender, To, CC and delivery key.
- failed: preparation/rejection prevented a confirmed send.
- uncertain: response interrupted or gateway execution stopped. Use Send / check email to recover the existing receipt, not a new delivery key.

The gateway records `started` before sending and `sent` after success. A stored `started` record is never automatically resent. If it remains uncertain, the operator must inspect the noreply account's Sent mail and Apps Script execution history before any manual repair. Do not delete delivery records blindly.

No old approvals are emailed by the migration. An administrator may explicitly send an already-approved pack from its history row. No real recipient email is sent by the test suite.

## Connection diagnostics

The check acknowledges the click immediately, shows a visible result and a Malaysia-time timestamp, and aborts a stalled browser request after 25 seconds. Server checks distinguish missing website configuration, wrong sender, rejected shared secret, older deployment, incomplete capabilities, upstream HTTP errors, non-JSON authorization/error pages and timeouts. The capability request contains no recipient and sends no email.

The shared transactional helper used by Defect Form and Gym Member emails now requires the existing JSON `{ok:true}` acknowledgement; HTTP 200 with `{ok:false}` or an HTML error page is no longer counted as sent. Successful legacy `to/subject/text/html` requests remain unchanged.

## Unified official receipts and statements

Rental, utilities and newly approved Gym registration / renewal payments share
`KLGCR/YY0001` and the same transactional annual counter. Existing invoice numbers
and historic manually recorded receipt numbers are retained. No old payment is
silently renumbered. Payment proof is private; only Admin / Management can view it.

After deploying this change, update the **existing** Apps Script Web App using
`public/billing-mail/gateway.gs`. Preserve the existing `WEBSITE_EMAIL_SECRET`
constant (or its existing Script Property). Deploy a **New version** of the same
Web App, executing as `klgcr.noreply@gmail.com`, with the existing access settings
and URL. No website secret or URL change is needed. The original complaint,
Gym notification, billing-pack and PO handlers remain supported.

Invoice history now reports the Receipt PDF gateway connection. Until the gateway
is updated, payments and numbered Receipts remain saved; failed PDF emails remain
pending and can be checked/retried without issuing another receipt. Gym approvals
retain their pending email queue and attach the official receipt to the approval
email when delivery succeeds. Repeating a completed delivery key checks the saved
result rather than sending a duplicate message.

Select company, month(s), allocation amount(s), company email, payment date and
payment proof to confirm a rental / utilities payment. Partial payments and one
payment covering multiple monthly invoices are supported; overpayment and
cross-company allocation are rejected transactionally. Statements include all
approved invoices, collections and outstanding balances, independent of the
current month filter. No Statement action consumes a Receipt number.

## Customer invoice packages and incoming payments

Apply the customer invoice package and payment mail migrations in their repository order before releasing the application. They create private records and do not enqueue past invoices or issue receipts.

Update the existing noreply Web App using the gateway procedure above. Check that its `finance-capabilities` response includes `customerInvoicePdf` before confirming a real delivery. Reuse the existing deployment URL and shared secret.

In **Rental & Utilities → Customer invoice packages**, select the month and upload the official Accounts PDF. Match its pages to the approved company invoices, enter any missing registered email, and preview the result. The customer PDF uses the selected original Rental and Utilities pages followed by the Excel-style meter photos from the approved snapshot. Confirm the company, email and PDF to send the package automatically. An uncertain delivery can be checked with the same delivery key.

In **Payment Verification → Email connection**, create an installation key and download both importer files. Install the importer in a separate Apps Script project while signed in to the company inbox, `klgresidenceenquiry@gmail.com`. Follow the in-app instructions to set the two Script Properties, run `installPaymentMail()` once and authorize Gmail read-only access. Check that the application shows a successful mailbox check before relying on the Dashboard reminders.

For the November 2026 payment catch-up, choose **From 1 November 2026 (MYT)** under **First import** when creating the key. The importer includes payment mail received from midnight Malaysia time on 1 November and continues with new mail. Admin verifies deposits and checks any existing Receipt before issuing a new one.

The Dashboard lists pending payment emails for Admin. Verify the bank deposit against the original email, proof and approved invoices. The application saves the allocations and official Receipt together, then uses the noreply gateway to email the registered contact. A pending delivery can be checked from the same Receipt.


## Monthly payment supporting documents (2 December 2026)

Rental and Utilities use the approved Gym supporting-document format: naturally sorted receipt numbers, one A4 page per payment with payer/account and invoice details, original official Receipt and directly embedded payment proof. Genuine multi-page source documents retain continuation pages. No new Receipt is issued, signatures are never fabricated, and missing historical proof is explicitly labelled. In Payments & Statements select billing type and payment month, then **Monthly receipts & payment proofs PDF**. This covers all companies of that type for the selected actual collection month; the company invoice/statement filter is separate. A multi-invoice payment appears once by its original paid_on date. Access matches existing finance reads; all responses are private/no-store. Preparing/viewing/downloading never queues or sends mail. On 2 December 2026 Kevin authorized monthly automatic Rental/Utilities evidence email and the November catch-up; this supersedes the earlier hold on sending these two billing evidence reports. The existing invoice-pack approval email remains a separate workflow.


## Automatic monthly Rental and Utilities collections (confirmed 2 December 2026)

Every calendar month on the **1st at 09:00 Asia/Kuala_Lumpur**, send the previous actual payment month to **Joey, account1@keanlenggroup.com**, from **klgcr.noreply@gmail.com**. Rental and Utilities each receive a separate email and PDF. November 2026 is the first authorized collection period and is included as an explicit catch-up on 2 December. This replaces the prior do-not-send/awaiting-confirmation requirement for Rental and Utilities payment evidence only. It does not approve or resend any Gym report, customer invoice pack, supplier document or payment.

Each report includes every relevant original official receipt and its directly embedded payment proof, sorted by original receipt number. Filter by actual `paid_on`, not invoice period. Payments allocated across multiple invoice months appear once per billing type. A combined Rental/Utilities receipt remains the original complete receipt and proof in each relevant type's report; report amounts/totals use the actual allocation to that type, with the original combined total identified. Never fabricate signatures, issue a new receipt or count the combined full amount twice. Months with no collections receive a clear zero-payment PDF. Missing/invalid source evidence blocks sending and remains pending for repair.

The dedicated protected `/api/cron/billing-payment-evidence` worker runs daily at 09:00 MYT. Its first run after a month closes queues that month; later executions recover missed schedules and retry only the same durable delivery. It can catch up missing periods from November 2026. A service-only unique `(kind,month)` row, atomic expiring claim, fixed sender/recipient, immutable private PDF manifest/hash and stable `statement_<delivery-id>` gateway key prevent concurrent or repeated sends. Once sent, history and archived bytes remain immutable. If the response was interrupted, retry checks the same gateway acknowledgement; it never invents a new key. No existing business approval or original receipt delivery is changed.

Under **Invoice history → Payments & Statements**, selecting a type and month shows that report's actual Sent/Queued/Sending/Needs checking status and Malaysia send time. Viewing or checking status never sends. An active Admin can explicitly **Send / check email** for a closed month; read-only finance users can view status only. A current/future month waits until it closes. Browser sends require same-origin JSON confirmation; destinations cannot be supplied by the caller.

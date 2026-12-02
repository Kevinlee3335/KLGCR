# Membership module

## Confirmed changes — 2 December 2026 (Malaysia)

Kevin approved the membership Sample and requested production release. These requirements replace the cumulative, all-month Member list and the previous omission of members' own phone numbers and Non Residence student-card photographs:

- The Admin Member list defaults to the current Malaysia membership month. Year/month controls retain historical access. Each month's list includes new registrations and renewals for that membership month, based on payment `period_start`, including pending verification and approved payments; it does not filter solely by the original registration date. A member appears once per month. Existing search, status filters, hidden-record exclusions and history remain.
- Both Residence and Non Residence applicants must supply their own phone number, independently of the existing emergency contact.
- Non Residence applicants must upload a clear photograph of their own student card. The upload example is the approved blue UTM / Alex Tan card, using fictional details and an obvious SAMPLE mark. It is guidance only.
- Existing members must complete missing information when renewing: Residence requires a phone number; Non Residence requires both a phone number and a student-card photo. A modal prompts for the missing fields before the renewal proceeds. Once a field is saved, it is not requested again solely because another month begins. This applies to public renewal and private management-link renewal.
- Public renewal uploads/contact details are staged for the existing Admin verification, rather than immediately overwriting a member's saved profile. Student-card photographs remain private, visible to authorized Admin through temporary media links.
- Retain the approved pale-gold, gray and black styling, camera/upload controls, responsive layouts, existing fees, emergency contacts, deposits, payment verification, emails, permissions and numbering.

Implementation and release evidence is recorded with the associated pull request. Approval does not by itself mean deployment or a completed live transaction test.

This feature is prepared on a review branch. Do not enable public registration until the migration and sender configuration have been verified on the correct KLGCR project.

## Entry points

- Admin: `/admin/members` (active admin role required)
- Public registration: `/membership/register`
- Registration QR PNG: `/api/membership/qr?download=1`
- Private renewal / cancellation: `/membership/manage/<256-bit-random-token>`
- Shareable membership status card: `/membership/card/<uuid>` (reference/status/expiry only)

RM40 per calendar month for every member. Only outsiders pay an additional RM10 on initial registration. Initial registration is for the current calendar month; no proration. Review this policy before activation. Expired memberships renew for the current month; current/future memberships renew for the first uncovered month. Past-month receipts cannot be approved silently; reject with instructions to resubmit for the current month.

Every registration field is currently required for both member types, as requested. Outsiders who are not students may need an agreed convention for student ID / room fields before launch.

## Activation

1. Verify the database belongs to KLGCR (`zmypsakuyqpctbusrkps`). The connector available during implementation returned a different inactive project; no live database was changed.
2. Apply `supabase/migrations/20261016070407_membership_registration.sql` through the established migration process. It adds isolated tables and a private storage bucket; it does not change existing records. Run database advisors against the intended project after applying.
3. Set `NEXT_PUBLIC_APP_URL` to the actual HTTPS origin and generate a strong, stable `KLGCR_MEMBERSHIP_TOKEN_SECRET` (at least 32 random characters). Store it as a server-side secret. Losing/rotating it requires a management-link recovery migration: tokens are encrypted at rest and cannot be reconstructed from their hash.
4. Verify `SUPABASE_SERVICE_ROLE_KEY` is configured server-side for that same project.
5. Reuse the existing Gmail gateway (`KLGCR_GMAIL_WEB_APP_URL` / `KLGCR_GMAIL_WEB_APP_SECRET`). Verify the deployed Apps Script is owned by, or authorized to send as, **klgcr.noreply@gmail.com**. Test an actual confirmation and inspect its sender. This code cannot prove sender ownership from an endpoint URL. The existing Resend fallback also requires a verified sender; an arbitrary gmail.com address cannot simply be set as a Resend sender.
6. Set plain text `KLGCR_MEMBERSHIP_PAYMENT_INSTRUCTIONS` with the actual bank / payment instructions. No bank details have been invented. The page directs applicants to Management if this is absent.
7. Verify `CRON_SECRET` and the daily cron in `vercel.json` (09:00 Malaysia time, compatible with the existing Hobby plan). The cron authenticates its request, calculates dates in Asia/Kuala_Lumpur, and begins reminder queuing during the daily run on the third-last day of each month. It catches up through month end. Unique monthly reminder keys prevent repeated queuing, and renewed/cancelled members are skipped at delivery time.
8. Deploy the review branch to a test URL, set `KLGCR_MEMBERSHIP_ENABLED=true` there, then test the full checklist below. Production stays disabled until enabled explicitly.

## Checks before production

- Scan the registration QR with a phone and verify its origin matches that environment.
- Register resident and outsider test members: expected RM40 and RM50.
- Verify invalid/oversize receipt rejection and private storage access.
- Verify Admin receipt viewing, actual bank verification checkbox, rejection reason, re-upload, approval and duplicate approval handling.
- Confirm the approved member email arrives from the specified Gmail account, contains working management / registration links and a scannable member QR.
- Renew once and verify the correct calendar month, then test multiple months and year rollover.
- Cancel and confirm audit history remains, pending payments are rejected, the public card shows cancelled, and the blocking export contains the member.
- Test third-last-day reminders with renewed/unrenewed/cancelled fixtures and verify failed email retries. The durable queue provides at-least-once delivery: interruption after delivery but before saving its status can cause a duplicate email.
- Review private management-link handling. The pages use `no-referrer` and no indexing; management links are bearer credentials. Existing infrastructure/proxy access logs must redact these paths. QR cards do not contain these tokens or PII.
- Verify tablet/phone layout and live access checks. Local verification covers types/build and database behavior, not live browser → production database → Gmail delivery.

## Operational boundaries

Receipts are checked for supported file signatures and size. There is no OCR or bank transaction integration in this version. Admin must verify receipt contents, amount and actual receipt of funds.

The access-card integration is not available. Expired/cancelled members are identified dynamically and can be exported as a CSV, with formula injection protection. A physical card identifier is not collected in the requested fields, so Management must match the member/room to the access system. No claim is made that this module automatically blocks the door reader.

Member details, receipt paths, encrypted management tokens, audit entries and email queue tables have RLS enabled with no anon/authenticated grants or policies. Only the server-side service role accesses them. Privileged mutation functions use security invoker and explicitly revoke public execute. Admin identity is verified through the existing active profile check before service calls; database review additionally checks the actor's admin profile. Cancellation requires the private token and an explicit form confirmation. Registration/renewal use a persistent hourly IP limit and unique identity/email/month constraints. Review shared-campus NAT throughput before a large registration campaign.

Email queue batches are bounded and paginated with up to 20 concurrent deliveries and a four-minute processing budget. Failed messages are attempted at most once per run; leftovers are retried in the next daily run or by Admin. Pending delivery failures remain visible to Admin and are retried daily. A worker interruption is reclaimed after 15 minutes. A large registration/reminder run should be load-tested against Gmail quotas and function duration before launch.

## Testing form changes

Room/address is entered once: residents provide their room number, and outsiders provide their residential address / unit number in the same field. The server copies this into the existing address storage field for compatibility. Receipt upload is optional only in Vercel preview or local development. Production submissions still require a valid receipt. Missing test receipts are stored as null, stay pending verification and are labelled in Admin. This does not enable registration while database setup is incomplete.

## Live testing update — 17 October 2026

The three membership migrations have now been applied to the correct KLG CAMPUS RESIDENCE project (`zmypsakuyqpctbusrkps`). They create membership-specific tables only. Earlier notes about the connector showing a different project describe the original setup blocker and no longer apply.

Preview deployments enable real membership submissions by default unless `KLGCR_MEMBERSHIP_ENABLED=false` is explicitly set. Production remains disabled without explicit activation. Registration now atomically saves the application, payment-verification record and registration email queue entry, then attempts immediate delivery through the existing transactional email gateway. Mail status is visible on the private membership page. Mail delivery is not equivalent to payment approval: initial access stays pending until Admin approval.

A membership-only encryption key is generated in `membership_runtime`; this table has RLS and no public/authenticated grants. The server's service role can read it. This avoids copying authentication credentials or requiring a new Vercel secret just to test the feature. A configured `KLGCR_MEMBERSHIP_TOKEN_SECRET` continues to take precedence; do not add, remove or rotate an override after member links exist without migrating encrypted tokens.

Renewal and cancellation entry forms accept name and room number instead of requiring a copied management link. Renewal accepts a receipt (optional during preview testing). Requests disclose no matching member data or management token and cannot change membership until Admin review. Ambiguous/unmatched names remain in the review queue; they cannot be approved until details are resolved. Existing private email links still work as a convenience.

The exact original membership Rules A–D remain unavailable in the supplied material. Do not invent wording or replace these with fee reminders. Obtain the original four clauses before enabling an agreement checkbox for them.

## Payment QR source

The DuitNow payment code was decoded from the user's supplied bank stand photo on 17 October 2026. Merchant name is `K HOTEL SDN BHD`, currency code `458` (MYR), country `MY`, and no fixed amount is embedded. The original EMV CRC was verified. The regenerated SVG/PNG preserve the complete original 169-character payload; the PNG was decoded again and compared byte-for-byte with the original. No recipient or payment data was changed. Registration and renewal forms display the proper fee beside the QR and offer a PNG download before receipt upload.

## Original declaration recovered

The original `WhatsApp Image 2026-10-16 at 2.17.15 PM.jpeg` was located and visually read on 17 October 2026. Its four clauses (a–d) are transcribed in `src/lib/membership-declaration.ts` and displayed in full on New Registration. This supersedes the earlier note that the original wording was unavailable. New applicants must explicitly agree; registration records the clause text, version and server timestamp in an atomic `rules_accepted` activity entry. Existing member records are not retroactively marked as having agreed.

## Monthly payment evidence - confirmed 2 December 2026 (Malaysia)

Kevin approved `KLGCR_Monthly_Payment_Supporting_Documents_SAMPLE.pdf` and authorized implementation and production release. Every future monthly Payment List email to Joey (`account1@keanlenggroup.com`) must carry two PDF attachments: the existing James-approved list and its supporting documents. This replaces list-only delivery for the payment report; committee reports retain their existing attachment and approval flow.

The supporting PDF sorts by receipt number and shows each payment's name, date, room/member reference, amount, original official receipt and corresponding student-uploaded bank payment proof directly on A4. No link or separate login is needed to see those embedded documents. Ordinary single-page sources share one payment page; genuine multi-page sources retain all pages on clearly marked continuation sheets. The source receipt template, genuine signature and stamp are preserved. The student-card photograph is never payment proof.

Current-month preview uses the live collection-month ledger; a saved review and approved email use that report's exact snapshot row IDs. Official receipts resolve by ledger payment ID and `gym:<payment-id>`, never by name or a member's latest payment. Historical imports with no stored source documents are explicitly marked unavailable. Failed downloads, changed receipt references or invalid source documents stop PDF preparation rather than silently omit evidence. Already sent reports are not automatically resent.

Admin can use **Receipts & payment proofs PDF** beside the monthly list print action and **Receipts & payment proofs** in a saved payment review. Both endpoints retain private, no-store Admin authorization. Dates, recipients, monthly queue timing, fees, verification/approval steps and original source records are unchanged.

The existing noreply Apps Script Web App must include `gym-payments-capabilities` / `gym-payments-send` from `public/billing-mail/gateway.gs`. Deploy a new version of the same Web App; preserve its secret, URL, owner, access settings and unrelated handlers. The website checks capability before preparing a send. The gateway verifies two PDFs, SHA-256 hashes and the exact Accounts recipient, pins the manifest under the existing finance delivery key and rejects changed/uncertain retries. Files are rendered with deterministic metadata for stable retries. Aggregate encoded attachments are limited to 16,000,000 characters; oversized packages remain pending for review without sending a list-only email. Email bodies reuse the existing company template. A code deployment alone does not prove gateway readiness or actual email delivery.

## Full-month PDF and explicit supplemental email - 2 December 2026

Kevin requested November's actual 30-member supporting PDF for inspection and a **Send both PDFs to Joey** button to use afterwards. He explicitly instructed **do not send yet**. Viewing a list, checking status, previewing or downloading a PDF never queues this supplemental email.

The first authenticated full-November export exposed a size bug: embedding 30 separately generated original receipt PDFs duplicated the same 368KB letterhead. The builder now flushes embedded objects and reuses only byte-identical compressed PDF streams with identical dictionaries, rewriting references without changing original page text, vectors, images or layout. A 30-member regression retains every receipt and proof and stays below the existing limit. Genuine multi-page sources retain continuation pages.

For previously sent, James-approved monthly payment reports, Kevin/Fikri/James can explicitly confirm a supplemental two-PDF email to the fixed Accounts recipient. The original report approval and `sent_at` remain untouched. A separate service-only RLS delivery record freezes the saved approved snapshot and original delivery time; both PDFs are archived privately with pinned hashes before sending. One delivery UUID and the existing gateway idempotency mechanism prevent repeated sends. Cron retries only explicitly queued pending/stale work; uncertain sends require review. No existing month is queued automatically. The original send workflow for future monthly reports remains unchanged.

Migration: `20261202050644_gym_payment_evidence_deliveries.sql` (generated with the Supabase CLI). The private `gym-payment-evidence` bucket and table have no browser grants; queue and claim RPCs require the server service role, and queueing rechecks the named active Admin and genuine James approval. The live month and saved snapshot previews remain distinct. This release does not resend November until the user presses and confirms Send.

## Supporting PDF preview in the installed app - 2 December 2026

Kevin reported an empty black KLGCR Operations window after opening December's supporting PDF. The live December export was verified to contain all 24 payments/pages and all source documents; generation/download took about 30 seconds. The original button navigated straight to binary PDF, giving no status while waiting and depending on the browser/PWA native PDF viewer.

The original monthly button URL now opens an authenticated HTML preview with visible preparation status, errors/retry and download of the exact generated PDF. A same-origin PDF.js worker renders one page at a time into a responsive canvas, so the installed app need not launch its native PDF plugin. Live data stays at `/api/membership/payment-evidence/[month]`; saved-report previews still fetch their exact existing snapshot endpoint. Rental/Utilities exports and saved-payment preview buttons use the same viewer. Viewing/downloading never sends email or changes receipts/approvals. No third-party viewer or external evidence service is used. Actual monthly delivery bytes/layout and approval rules remain unchanged.

## Preserve issued Receipt PDFs and reuse monthly packages - 2 December 2026

Kevin clarified that a Receipt should be recorded as a PDF when first generated. Re-rendering every receipt on every monthly view is superseded. Gym approval and Rental/Utilities receipt delivery now save the exact original privately before sending; Receipt viewing, delivery retries and payment evidence use those stored bytes. An older receipt missing its stored PDF is backfilled once from its existing issued data/signature. No receipt numbers, business data or sent history are changed, and old emails are not resent.

Original artifacts use immutable originals/{receipt-id}/{source-hash}.pdf paths in the existing private gym-payment-evidence bucket. The identity includes actual Receipt render fields/signature and is independent of deployment; email status, proof path or later template deployment do not recreate an already-stored original. A genuine corrected source gets a new immutable path, preserving the earlier file. Only confirmed missing files are generated; other read failures block rather than replace an original. Concurrent requests reuse the durable winner with upsert disabled. A failed archive stays retryable and is not sent as an unsaved document.

Monthly live, saved-review, Rental and Utilities exports privately reuse their complete prepared PDF while their exact source fingerprint matches. An additive service-only read RPC hashes the actual snapshot, linked ledger/payment/receipt/deposit rows and bank-proof/deposit source object metadata, including exact object identity/version, excluding access timestamps. New/edited/deleted source evidence invalidates reuse; generated originals and report artifacts do not invalidate themselves. Sources are checked again after reading/building. A deployment identity separates renderer revisions; without one, persistent report reuse is disabled. Cache failure can fall back to full fresh preparation, never an unverifiable old file. Four bounded membership workers preserve original order and provenance while reducing first-time preparation delays. A private report cache write never queues mail or changes approvals. Existing approval, recipient and actual email timing rules remain unchanged.

Migration: 20261202064818_payment_evidence_private_reuse.sql. It adds only a STABLE SECURITY INVOKER read-only fingerprint function, revokes public/browser execution and grants only service_role. Existing private bucket and table permissions are retained. No source-row or email-queue migration is performed.


## Renewal review validation incident — 2 December 2026 (Malaysia)

Kevin requested correction of LEE MING JIAN / GYM26-50's pending renewal email to the original UTM address. Only changing email did not rematch the saved request. The request was subsequently linked to the unique existing member after exact full-name, normalized IC, ID type and corrected email checks; both changes are recorded in membership_activity. No approval, payment, validity extension or email was issued by these corrections.

The next review attempt failed. Hosted phone constraints and all three profile RPC/trigger definitions contained an overescaped phone regex, rejecting a valid +60 phone. The student's already-saved student-card and receipt uploads also used the unmatched request's temporary UUID directory. The old approval trigger required a member-ID directory, so merely linking the request could not make it reviewable.

Migration `20261202091106_membership_renewal_review_validation.sql` fixes phone validation using the escape-independent `[+]?` expression. It preserves Admin review and existing completed details. A staged student card can be accepted at approval only when the request's name, ID type, normalized identification and email match the linked member uniquely, the upload directory is a UUID belonging to no existing member, the card and receipt share that directory, and both original files exist in the appropriate private buckets. The stored approved card remains reusable on subsequent renewals. Foreign member paths, missing evidence or changed identities block approval and roll back payment/profile changes. No existing request is approved by the migration. Public/browser grants remain revoked; functions remain SECURITY INVOKER and service-role-only. This corrects technical validation, without replacing approved fees, expiry, reminders, approval or PDF rules.

Validation: 56 focused tests across 5 files passed; the final additional uniqueness guard passed all 13 profile database tests. TypeScript, targeted ESLint and production build passed, with existing unrelated build warnings. Migration applied to production on 2 December 2026. Read-only production checks confirmed the corrected three definitions and unchanged execution grants; this student's identity, phone and stored original evidence satisfy the new checks, the request remains pending and no December membership payment exists. Actual post-fix Admin approval and email delivery have not been exercised. The earlier public completion-popup report is not claimed reproduced or fixed by this database change.


## Inline student-card photos — confirmed 2 December 2026 (Malaysia)

Kevin requested student-card photos directly on the page instead of requiring a View student card click. This supersedes the earlier link-only presentation for student cards. The member detail, public renewal request review and payment verification reuse one preview: a responsive contained photo and click-to-enlarge link through the existing Admin-authenticated media endpoint. No raw storage paths are exposed, no bucket becomes public, and approval/contact/upload rules are unchanged. Images load as they approach view, preserving list responsiveness. Source implemented; release and authenticated production visual verification pending.

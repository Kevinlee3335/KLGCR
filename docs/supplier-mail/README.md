# Supplier email archive

Scope covers incoming Gmail messages in `klgresidenceenquiry@gmail.com` received on or after 2023-01-01 00:00 MYT from approved suppliers. The Sigma domain and existing MFE address remain supported. New suppliers use verified exact sender addresses maintained privately in Supabase. Attachments are PDF-only. Original mailbox messages are never altered.

## Installation

The ChatGPT Gmail connection is separate from a persistent KLGCR application connection. An administrator must sign in to KLGCR at `/documents/suppliers`, expand Gmail connection setup, create a key, and install the supplied Apps Script under the company Gmail account. The page contains script and manifest links and Script Property names. Run `install` once and authorize Google. The script uses the Gmail API read-only scope; its other scopes permit HTTPS uploads and its own time trigger. It checks new mail every 15 minutes and backfills historical pages within execution limits. No public web-app deployment is required.

To expand an existing connection, apply `20261112075230_supplier_mail_sender_registry.sql`, then insert supplier names and normalized exact sender addresses into `supplier_mail_suppliers` and `supplier_mail_sender_rules` using the private database connection. Deploy KLGCR with the matching intake route. In the original Apps Script project, replace `Code.gs` with the current `public/supplier-mail/sync.gs`, keep its existing script properties, and run `install` under the company Gmail account. The script keeps the existing trigger, reads the new sender rules through the authenticated intake endpoint, and replays historical pages when the rules change. The Documents setup panel shows the last successful scan separately from the last imported email.

Keys are generated only by an authenticated KLGCR admin; only SHA-256 hashes are stored server-side. The key belongs in the private Apps Script properties, never source control. Admins can revoke each connection independently. PDFs upload directly to private Supabase Storage through signed upload URLs; the archive finalizer verifies PDF signature, size and SHA-256 before creating a document entry. Same-company identical content is deduplicated, with source email associations retained. Oversized (>50 MB) or invalid PDF attachments are flagged in their email detail page.

## Data and access

Additive migration `20261027051233_supplier_mail_archive.sql`. No updates/deletes to existing business tables or `system_documents`. New tables and `supplier-mail` bucket are restricted to active admin/management accounts via the existing `is_management()` guard. The connection credential table intentionally has RLS with no client policies and no anon/authenticated grants: service-role routes only. Signed file links expire in 5 minutes. Email bodies are rendered as escaped plain text; formatted originals stay in Gmail. Read flags are per KLGCR user, independent of Gmail unread status.

File classification uses the attachment filename and may also use the subject if there is only one PDF. Management can change the folder. Quotations, invoices, service reports and agreements have separate folders. Unclear PDFs go to Other Documents. A servicing appointment stays there unless the message identifies a service report. This intake only reads incoming mail and archives files.

## Verification

`npm run typecheck`; targeted ESLint; `vitest run src/lib/supplier-mail src/app/api/supplier-mail/ingest/route.test.ts`; `next build`.

Database tests exercise management/staff isolation, private PDFs, per-user read status, and server-only credential storage. API tests cover missing/revoked tokens, mailbox/sender/date scope, retry-safe email insertion, content deduplication and corrupt PDF rejection. Apps Script tests cover Gmail scopes, bounded supplier/date searches, trigger setup and cursor retention on failure.

Still requires live acceptance after Google authorization: import actual historic emails and PDF content, verify folder/attachment counts, open the signed PDFs, and confirm a later supplier email is ingested. Mocked tests cannot establish that account consent, quotas and live upload behavior work.


## Supplier quotation approval (1 December 2026)

Incoming PDFs filed as Quotation expose review controls on both the company folder and source email page. Receiving or viewing a quotation never verifies it. Kevin or Fikri explicitly confirms agreement with the price; either single verification sends it to James. Only James can approve. An unchanged or unacceptable price can remain unverified while a revised PDF arrives; versions and original emails remain separate.

The review reuses compliance_cycle_documents, the review notification outbox and compliance_document_delivery. cycle_id is optional only for supplier-email quotations, so a quotation does not require a fabricated certificate/service record. Existing linked supplier quotations use the same single-verifier rule; uploads, invoices and service reports retain their prior verification requirements. New standalone reviews are created atomically on Verify, bind an actual PDF attachment to its selected source email, and serialize on that PDF row. The original verifying person/time remain visible; the other person's signature is never fabricated. Dashboard pending approvals for standalone quotations are shown to James.

James approval queues the reviewed PDF with the actual single verifier and James signature snapshots for the original sender's registered supplier address. The original source PDF is hash-verified and retained separately. Existing company Gmail delivery supplies the shared black/gold email template. Quotations do not copy invoice recipients. An immutable reviewed PDF and its actual attachment hash keep the delivery key stable across retries. The quotation-only cron checks pending and expired in-flight deliveries every 15 minutes. Sent, blocked, failed and uncertain states remain distinct; James can explicitly check/retry pending, blocked or failed delivery using the same key. An uncertain gateway result is not reported as sent.

Migration: 20261201053000_supplier_quotation_single_verification.sql. Only service-role server actions can advance reviews; management keeps read-only access under existing RLS. The migration does not verify or approve any unreviewed historical supplier PDF. No real supplier approval or email is created for tests.


## Inline quotation preview

The supplier source-email page automatically embeds each issue-free archived Quotation PDF using the same iframe and preview styling as Rental Payment verification. Before Verify it shows the original. Afterwards preview and Open PDF use the same reviewed derivative as email: the single verifier first, followed by James's signature only after his approval. It appears beside the review controls on wide screens and above them at narrower widths. Open original explicitly requests the preserved source file. Other document types retain their existing layout.

The same-origin preview GET validates the active management session, PDF ID and exact source-email attachment, Quotation folder and matching supplier. Unreviewed/original requests receive a short-lived private source URL. Reviewed requests validate source hash, snapshots, reviewer identities and times, then serve the private cached reviewed PDF. It may cache a derivative but never creates a review or changes verification, approval, mail delivery or original files. Missing/invalid review ink fails visibly instead of silently showing an unsigned PDF as approved. Responses use private no-store and no-referrer; no public bucket or broader access policy is required.

## Quotation signature snapshots and signed attachments (2 December 2026)

The approved quotation remains accessible from Documents & Reports → Suppliers → the supplier's Quotation folder → Open PDF. The list retains the source filename; Open original keeps the untouched supplier PDF. Reviewed derivatives are stored privately, not as duplicate source-document rows.

Signature layout v2 enlarges the actual ink within the original MFE form's blank signature area and adds the shared K HOTEL company seal next to James only after approval. Other supplier forms put the seal on their separate approval page. A new immutable artifact version preserves the previous signed PDFs and delivery receipts. Changing the preview layout does not queue, reset or resend an already sent delivery. Kevin explicitly requested **no further MFE resend** for this layout correction (2 December 2026).

Apply `20261202040742_supplier_quotation_signed_pdf.sql` with this application release. Review actions read only the acting user's personal signature under their existing owner-only authenticated session, then capture that snapshot atomically through the service-only signed quotation RPC. Existing review ink is restored only if its saved timestamp predates the genuine recorded action. Existing signatures, reviewer identities and timestamps cannot be replaced. Other document review policies are unchanged.

The approved MFE form uses its safe original blank middle verifier slot and right Buyer Acceptance slot. The renderer verifies template geometry and blank placement regions, preserving all original prices, terms and supplier ink. Unknown, shifted or occupied forms keep their original pages and append a review page. No placeholder or invented second verification is used. Private derivative paths bind the original source hash and actual review snapshots; retries use the same saved bytes, with the recipient and attachment hash/path pinned before contacting Gmail.

Already-sent unsigned quotations are never automatically resent by migration or viewing. An explicitly authorized correction uses the service-only `queue_supplier_quotation_signed_correction` RPC, preserves the original Sent receipt in append-only delivery history and queues the original approved row once. Correction mail identifies the signed attachment as replacing the earlier unsigned copy; successful signed receipts are retained separately. It neither repeats approval nor deletes the previous delivery evidence.

### Approval email connection checks

Approval and email delivery have separate states. After James approves, supplier quotations keep the same approved record and delivery key while waiting for the existing company Gmail gateway. The review card shows the saved connection error for pending delivery, and James can use **Retry email** after the connection is repaired. An active send cannot be retried from the card. Neither retries nor connection checks create another approval.

Before declaring supplier approval delivery ready, verify the **deployed** noreply Web App supports `compliance-capabilities`, confirms sender `klgcr.noreply@gmail.com`, and advertises `compliancePdf` and `idempotency`. An updated website or saved Apps Script editor alone does not update the existing Web App deployment. Preserve its URL, authorization, other handlers and existing delivery properties when publishing the new version. For a genuinely approved quotation, verify the delivery record is `sent` with the correct original supplier, then inspect the noreply Sent message and original PDF attachment. Do not submit a real approval just for testing.

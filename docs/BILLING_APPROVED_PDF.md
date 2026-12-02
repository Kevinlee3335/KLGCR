# Rental and Utilities approved invoice email

Confirmed by Kevin on 2 December 2026 (Malaysia): both Accounts invoice packs must be genuine PDFs, directly readable/printable in Gmail. This replaces the legacy HTML attachment and instructions to convert it manually.

The existing approved A4 templates, original invoices, meter evidence, authoritative James approval, verifier signatures and company seal are preserved. Rendering uses bundled Chromium and embedded local letterhead/fonts with scripts and network requests disabled. Both server and gateway reject HTML instead of silently falling back. An approved PDF must be readable and archived privately before sending. Retries reuse the immutable archived bytes; sent/uncertain delivery keys are retained and never cleared to force a resend. The gateway confirms the PDF SHA-256 in its receipt.

Existing To/CC, sender, approval order, tenant invoice-package processing and payment-evidence workflows remain unchanged. The new Admin-only Approved PDF action opens the same privately archived invoice pack without sending, using the existing canvas preview with paging and a download that reuses the prepared Blob. The connection diagnostic exposes only the public Apps Script deployment identifier, never a gateway credential.

A website deployment alone is insufficient: the existing configured Gmail Web App needs the version-3 billingPdf capability and PDF handler. Preserve its URL, account, access settings, secret and unrelated handlers. The website blocks billing delivery if the capability is absent. Already sent HTML emails are not rewritten or automatically resent.

Validation: 84 focused tests across 9 files passed, including actual complete Rental/Utilities Chromium PDFs, A4/page counts, damaged embedded images, invalid/renamed HTML, hash mismatch, private PDF preview authorization, archive-read failures, preparation failure with no send, fixed recipients, original approval and retry idempotency. The pre-existing billing-print-template date assertion expecting 3-Sept-26 still fails against its unchanged numeric-date implementation; this was observed separately and was not changed in this fix.

Release and signed-in production verification: pending at the time of this source record.

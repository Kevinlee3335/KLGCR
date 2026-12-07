# Unifi encrypted invoice intake

Confirmed by Kevin on 7 December 2026 (Asia/Kuala_Lumpur): automatically download and unlock incoming Unifi invoice PDFs using the supplier's documented default bill-password rule for the registered company K HOTEL SDN. BHD. The document password is distinct from the Webmail login credential. Do not log passwords.

The December originals INV2026120443458863 and INV2026120443503619 are password protected. Both were successfully decrypted and independently inspected: six source pages, first page only retained, RM369.95 each, due 25 December 2026. November's same-account email has an older layout without the password instructions; a comparison of its original attachment has not yet been completed. Do not generalize this to all Unifi accounts or a provider-wide rollout date.

## Implementation scope

- Keep the existing `pdf-lib` path for ordinary PDFs. When it cannot open a source and a valid ten-digit account is available from the Unifi bill subject, use pinned `@cantoo/pdf-lib` to decrypt with the confirmed supplier rule and copy page one into a fresh, unencrypted PDF.
- Retain text, graphics and existing annotation/action stripping. Do not render a screenshot or bypass encryption without decrypting.
- Validate extracted billing month, invoice number, account against the mail subject, due date and original received date before saving. Wrong password or mismatched metadata stops that attachment and preserves the controlled error state.
- Keep existing Inbox/Spam/Junk scanning, registered sender filtering, scheduled/manual synchronization and PDF size limits. Manual upload continues to accept unlocked PDFs.
- Preserve existing month/invoice-number and content-hash duplicate protection, database uniqueness/concurrent-import recovery, private storage, review stages and delivery keys. Import does not approve an invoice or email it to Accounts.
- The supplier original remains in Webmail; the existing system archive stores only page one. No schema, RLS, recipient, approval, payment or mail-gateway change.

## Checks on 7 December 2026

- 22 focused tests passed: synthetic RC4-encrypted input, correct/wrong/missing account, corrupt source, one-page readable output, deterministic bytes, old unencrypted format, subject/account mismatch, cross-folder deduplication, receipt synchronization, review and delivery database guards.
- Both actual December originals passed the final application extraction and metadata functions, produced deterministic first-page bytes, and reopened without passwords using an independent PDF reader. Actual originals and the temporary local integration test are not committed.
- TypeScript passed. Build, exact-source release and signed-in production synchronization evidence are recorded below when completed.

## Release

Pending production release and authenticated synchronization verification.

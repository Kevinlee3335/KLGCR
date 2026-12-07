# Clickable WhatsApp contacts

Confirmed by Kevin on 7 December 2026 (Asia/Kuala_Lumpur): make every displayed structured phone contact open WhatsApp on phones and computers, check the affected flows and deploy. This replaces plain-text phone presentation only. No WhatsApp API, automatic message, paid integration or account connection is needed.

## Audited scope

| Existing contact display | Integration |
| --- | --- |
| Admin complaint detail | Shared Reporter Information |
| Admin maintenance job detail | Shared Reporter Information |
| Maintenance staff job detail | Shared Reporter Information |
| Maintenance staff Dashboard appointments | Resident Phone |
| Maintenance staff appointment list | Phone Number |
| Membership Admin monthly member list | Member phone |
| Membership Admin member profile | Member phone and emergency contact |
| Membership Admin renewal/cancellation review | Submitted phone |
| Membership Admin payment review | Member phone |
| Gym patrol member detail | Existing emergency contact only |
| Rental & Utilities Tenant Registry | Tenant phone |
| Cert & Servicing record detail | Contact phone |
| Quotation customer form/saved record | Adjacent clickable phone; editable input retained |

The current source has no structured supplier phone/User Management phone or Check-in module. Supplier email bodies, uploaded PDFs, existing formal attachments, free text, invoice/account/reference numbers and export bytes are not scanned or rewritten. Phone inputs remain editable; new registration/renewal inputs collect the applicant's own phone and do not represent an existing contact to message. Existing contact access and queries are unchanged, including Gym patrol.

## Link behavior

- `WhatsAppPhoneLink` displays the original saved string and a small chat icon, in the approved gold/black palette.
- A plain `https://wa.me/<international digits>` anchor opens separately with `noopener noreferrer` and no referrer. Phones and computers use WhatsApp's normal app/Web choice and current signed-in account. Login or an extra Continue prompt may be required by WhatsApp/device settings. The recipient needs an active WhatsApp account.
- There is no prefilled message, Send action, form submit, API request, business email, approval, payment or database mutation.
- Malaysian national numbers starting with `0` become `60` plus the number without that initial `0` in the URL only. Existing `60`, `+60` and `0060` formats are supported. Other countries require explicit `+` or `00` country-code format rather than guessing.
- Missing/short/malformed numbers, email contacts, extensions, text/fax labels and slash/comma/newline compound contacts remain readable without an invented destination. A correctly formatted number is not proof it is registered on WhatsApp.
- Shared scoped number styling preserves the original font/weight inside existing detail grids and prevents the global small-label span rule from shrinking contact text.

## Validation and release record

The focused validation covers normalization, ambiguous contacts, safe external links, no automatic send/submit/save, and the actual affected maintenance/membership/registry/quotation renderers. TypeScript, affected ESLint, production build and desktop/390px phone-layout checks are required. Production verification must identify the exact deployment and inspect authenticated real contact links; build/HTTP 200 alone is insufficient. Physical handset WhatsApp launch is separate from browser layout/link verification.

Release results and any remaining verification limits are recorded in KLGCR_PROJECT_BASELINE.md. No schema/migration/RLS change is part of this feature.

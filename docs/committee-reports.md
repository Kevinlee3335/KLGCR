# Sports committee reports

Confirmed by Kevin on 1 December 2026 (Malaysia).

- Keep the original committee form and A4 portrait paper. Print actual member rows without fixed 24/36-row splits or blank padding. Repeat the list header when rows genuinely need another page; wrap long names. A 30-member November report with two recipients fits one page in the local Chromium A4 check.
- Select payment recipients by the **collection month**, including when a saved report is reopened later. Earlier months retain Muhammad Muhammad. November 2026 alone splits the saved committee payable using a 30.5-day basis: Muhammad 20 days and Salim Nura 10.5 days. For the confirmed RM480 payable, the payments are RM314.75 and RM165.25. From December 2026 onward, the full payable goes only to Salim Nura.
- Preserve the saved collection/payable, member/payment history and existing approval workflow. Round the first November share to cents and give the second recipient the remainder so both payments always balance with the saved payable.
- HTML previews, saved-report printing and actual review/approved email PDFs use `committeePayments` for the same recipient, bank and disbursement data. Monthly payment-list output is separate and unchanged.

## Private configuration required before release

Salim Nura's designated bank is RHB Bank. Set both server-only environment variables in Preview and Production before deploying this change:

- `KLGCR_COMMITTEE_SALIM_PASSPORT`
- `KLGCR_COMMITTEE_SALIM_ACCOUNT`

Use the exact passport and bank-account values from the confirmed remittance letter retained in the project records. They must not use a `NEXT_PUBLIC_` prefix or be committed to this public repository. Tests use dummy values. November and later rendering fails clearly when either value is absent, rather than silently showing the old account or incomplete instructions. Earlier reports do not require the new configuration.

## Validation and release state

Development and local checks completed; this change is not a production release. Focused tests cover month boundaries, cent balancing, absent configuration, HTML rows, actual PDF pagination/text/signatures, payment-list output and existing report/approval database behavior. Local Chromium A4 checks cover 0, 1, 24, 25, 30, 36, 37, 60 and 100 members in November and December. The two 30-member reports fit one page; larger lists continue naturally without losing names or padding empty rows. A signed-in production check is still required after a separately authorized release.

# Confirmed historical opening balances

Historical debts can be imported into the existing billing run/allocation ledger with immutable `historical_balance` provenance. This is separate from issuing or approving an invoice. No James approval, signature, new invoice number, Receipt, payment allocation or mail is created by import.

Only a trusted backend import can set the provenance, naming the confirming active Admin and the source. Ordinary browser inserts cannot create this status. Historical rows cannot be overwritten/deleted or enter invoice verification/approval. Their original account keys, billing kind and actual period preserve the existing payment locks, partial balance checks, duplicate checks and Receipt retry keys. Existing invoice approvals keep their previous rules.

Payment Verification, company invoice history and Statements include confirmed historical balances; Documents labels them as historical and shows their source. No invoice download is invented for a missing original. Legacy imports remain outside new invoice reviews, pending counts and customer invoice matching. The existing kind/period uniqueness constraint remains; inspect the whole period before importing, and never replace an existing pack to add historical debt.

Check scope: database tests exercise no-approval collection, partial settlement, overpayment refusal, idempotent retries, unapproved-invoice refusal, unauthorized import denial, immutable source and restricted metadata visibility. UI tests check selectable historical balances without posting payment or fabricating an invoice/approval. Hosted business verification must remain read-only until the actual Admin confirms a bank payment.

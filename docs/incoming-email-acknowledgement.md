# Incoming email acknowledgement
Confirmed by Kevin, 22 December 2026; team acknowledgement supersedes the per-recipient rule on 29 December 2026 (MYT).

- Opening an email still only views it. Admin may explicitly select Acknowledge on the original payment email, supplier email or Unifi receipt email. Clear the exact arrival notice for every Admin, retain the genuine first acknowledging Admin and timestamp in the private team audit, and cancel matching unaccepted retries. Existing accepted push records and earlier personal read flags stay intact.
- Supplier email dashboard rows hide only after explicit acknowledgement; previous automatic viewed/read flags do not imply acknowledgement. Original supplier emails and PDFs remain in Documents. Other Admins' reminders clear for the same source; a normal viewed/read flag is not a team acknowledgement.
- Payment Verify/Reject, Unifi receipt matching and invoice/document/quotation Verify/Approve retain their existing business rules and queues; acknowledgement does not issue receipts, confirm payment, submit review, approve or touch business status. The established supplier reply outbox still queues exactly one reply for eligible explicit supplier acknowledgement or genuine invoice approval; historical cleanup never queues replies.
- Unifi receipt notices open an exact receipt from Dashboard and the bell; original shared receipt archive remains navigable.
- Existing five-minute incoming mail checks and phone notification delivery for new arrivals are unchanged. An already in-flight/accepted phone alert cannot be recalled. Existing terminal payment review handling remains intact.
- Release requires schema migration and grant/RLS checks, typecheck/test/build and formal-domain verification. Backfill only genuine supplier acknowledged_at or explicit cancellation evidence, not old reads, historical suppression, or payment verification.


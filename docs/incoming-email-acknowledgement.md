# Incoming email acknowledgement
Confirmed by Kevin, 22 December 2026 (MYT).

- Opening an email still only views it. Admin may explicitly select Acknowledge on the original payment email, supplier email or Unifi receipt email. Clear only the exact current recipient's arrival notice, preserve source history and first acknowledgement, and cancel only that recipient's unaccepted retry.
- Supplier email dashboard rows hide only after explicit acknowledgement; previous automatic viewed/read flags do not imply acknowledgement. Original supplier emails and PDFs remain in Documents. Other Admins' reminders are independent.
- Payment Verify/Reject, Unifi receipt matching and invoice/document/quotation Verify/Approve retain their existing business rules and queues; acknowledgement does not issue receipts, confirm payment, submit review, approve, send mail or touch business status.
- Unifi receipt notices open an exact receipt from Dashboard and the bell; original shared receipt archive remains navigable.
- Existing five-minute incoming mail checks and phone notification delivery for new arrivals are unchanged. An already in-flight/accepted phone alert cannot be recalled. Existing terminal payment review handling remains intact.
- Release requires schema migration and grant/RLS checks, typecheck/test/build and formal-domain verification. Do not backfill old reads as acknowledgements.

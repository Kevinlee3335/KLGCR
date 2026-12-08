# Payment review Dashboard alerts

Confirmed scope: 8 December 2026, Malaysia time. Kevin reported that two already
verified payment emails remained in Dashboard's New incoming emails card.

Production investigation matched both arrival entity IDs to verified source rows
with existing Receipt IDs. The card filtered unread notifications only; payment
verification did not resolve the arrival notifications, and the notification
session subscribed only to INSERT events.

Completing payment review (verified, rejected or ignored) now marks matching
arrival notifications read for all recipients in the same transaction. Unaccepted
phone deliveries for that source are cancelled with their lease tokens invalidated.
Historical resolved sources are repaired by the migration. Pending verification,
needs-review and duplicate-proof review alerts retain their existing behavior.
Notification rows, read timestamps already present, financial records and source
payment records remain intact. Reading an alert still never verifies a payment.

The existing recipient-filtered notification subscription also handles UPDATE
events, merges them behind older in-flight fetches, and updates the Dashboard and
bell without sending another phone notification. Roles, RLS and mailbox schedules
are unchanged.

Local tests cover historical repair, multiple recipients, rollback, repeat status
updates, pending review, unrelated notices, lease cancellation, finance preservation,
cross-session realtime updates and stale-fetch recovery. Release and hosted checks
are recorded after completion; no synthetic production Verify/payment/mail is used.

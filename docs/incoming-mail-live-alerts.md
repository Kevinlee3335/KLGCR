# Incoming email and phone alerts

Kevin's confirmed scope, 7 December 2026 (MYT): every supported incoming email must enter its existing system workflow, update Dashboard and notify an authorized phone as soon as practical. This covers payment, supplier correspondence/documents and Unifi invoice/receipt intake. Reading failure must not silently suppress a payment reminder. Viewing or notifying never verifies, approves, pays or sends business email.

## Implemented system-side delivery

New finalized pending/needs-review and duplicate-proof payment emails, new supplier emails and new Unifi receipts atomically queue an Admin bell alert plus a private phone outbox. Source/recipient uniqueness prevents duplicate alerts on importer replay. Original documents, review stages and finance records are untouched. Old emails are not backfilled as new alerts. Unifi invoices retain their existing Kevin/Fikri review notifications and phone outbox.

Import handlers dispatch phone delivery after ingest; registration and a protected five-minute recovery cron retry pending phone alerts. Failed/absent/expired devices never count as accepted delivery. Claims expire, attempt timestamps remain and replacement tags limit duplicate visible notifications on uncertain retries. A provider acknowledgement is not proof of display on a physical phone. No notification body contains invoice amounts, account numbers, email body or attachment contents. Only active Admins receive arrival alerts; original approval audiences remain unchanged.

Dashboard consumes the existing per-user app_notifications realtime channel. Incoming alerts update the recent-unread email card and refresh the Dashboard, including supplier and Unifi sections. Payment reminders refresh on the same event. The service worker updates open windows when a mail push arrives. Reconnect refresh and existing payment polling remain recovery paths. Verification forms are not automatically refreshed or submitted.

## Receipt-time triggering: NOT CONNECTED

The existing Gmail importer is an Apps Script with a default Google Cloud project. True Gmail push requires a standard Cloud project, Pub/Sub topic/subscription, least-privilege Gmail publisher access, authenticated webhook verification, mailbox history cursor and watch renewal. Keep the existing polling cursor/trigger as fallback until actual watch notification, import and Dashboard/phone acceptance are demonstrated. The Gmail connector exposes no watch/Pub/Sub administration operation; plugin discovery found no available Google Cloud management connector. Browser console.cloud.google.com returned HTTP403/Site Unavailable on initial navigation and one reload on 7 December 2026. No Cloud project, permission, billing plan, OAuth grant, watch or trigger was changed. Do not label the system-side alert release as Gmail push completion.

Unifi currently reads project@keanlenggroup.com through IMAP at mail.keanlenggroup.com, independently of Gmail. Receipt-time operation requires a continuously running authenticated IMAP IDLE worker (or a verified provider delivery webhook), reconnect/checkpoint recovery and bounded calls into the existing private ingestion routines. A short-lived Vercel request or daily cron is not an always-connected IMAP listener. No new hosting purchase, mailbox forwarding or password export is authorized by this implementation.

Completion requires source-specific live receipt evidence, exactly-once business import, failed-read visibility, authorized Dashboard update, push-provider acknowledgement and actual device display where observable. Until those checks pass, report the remaining delay and each disconnected source plainly.

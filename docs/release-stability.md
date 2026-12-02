# Release stability

## Confirmed priority — 2 December 2026, Malaysia

Kevin reported repeated faults and made stability the immediate priority. Preserve
the approved business rules and working pages. Keep each change within its
confirmed scope, reuse existing components, and check related Dashboard, history,
reports and notifications. Apply shared fixes to corresponding AB/CD modules.
Do not use a stability repair to redesign unrelated flows or permissions.

The December rental incident showed why successful compilation alone is
insufficient: the unattended worker lacked real database privileges. The supplier
email incident separately showed that a website release does not publish the
existing Gmail Apps Script Web App. Both dependencies need explicit verification.

## Automated checks

`.github/workflows/critical-flow-check.yml` runs on relevant pull requests and
main-branch pushes. It installs the lockfile dependencies, checks TypeScript,
runs a focused regression suite, then builds the production application. It has
read-only repository permissions and requires no production database or email
secrets. Older runs for the same pull request or branch are cancelled.
The test run uses at most two workers and a 15-second per-test limit to allow
isolated PostgreSQL startup on shared runners without removing assertions.

The initial suite contains 137 tests across eleven files. It covers rental worker
role privileges and concurrent generation, rental submission and revision checks,
James-only billing approval and immutable signatures, mail capability and
duplicate-send rules, authenticated retry routes, meeting reminder service access,
original supplier PDF content
and genuine review ink, and membership registration/renewal contact requirements.
Test counts may change as coverage evolves. Keep new regression cases with the
existing affected suite and update the workflow when a new critical suite is
introduced. This focused selection does not represent a full-system test run.

PGlite tests construct isolated database roles and tables; gateway tests emulate
Google services. They establish expected behavior, not the hosted database or
deployed Google account state. The workflow creates a visible check; this change
does not configure GitHub branch-protection or required-check settings. Review
the result before merging and do not describe merely adding the workflow as an
enforced repository merge restriction.

## Release evidence required

1. Run the affected regression tests, TypeScript and production build on the exact
   source to be released. Include already-working related paths and any new test
   for the original fault. Report failing or unexecuted checks explicitly.
2. Confirm additive database migrations are applied once. Read back the actual
   service-role table/function privileges used by the worker and the existing
   user access/RLS rules. Use read-only inspection or isolated/rolled-back tests;
   a mocked successful database response is insufficient.
3. Confirm deployed cron paths and Malaysia-time schedules. Inspect each worker's
   outcome and relevant backlog/errors. An HTTP 200 from a combined route is not
   proof that all workers completed. Use pure date/month-boundary tests and
   uniqueness tests instead of creating future production invoices.
4. Check the deployed existing Gmail Web App identity and the capabilities needed
   by the affected billing, finance, supplier or PO flow. Preserve its URL, sender,
   existing authorization and other handlers. A saved editor file or passing
   local gateway test does not prove the published deployment was updated.
   Capability checks send no business email. For an already legitimate delivery,
   inspect its durable receipt and original Sent attachment before claiming that
   it was sent; do not approve a real document or send a test business message to
   obtain evidence.
5. Match the successful production deployment to the exact tested source. Verify
   the formal domain serves it, then open the authenticated affected workflow and
   its saved result/status. Check desktop and phone layouts when the UI changes.
   Do not issue real payments, fake approvals, duplicate invoices or new delivery
   keys just to test a release. Keep an existing saved item immutable when checking
   retries. Record the verified result, any limits, and superseded requirements in
   the maintained project records.

Use distinct statuses: locally implemented, tests passed, deployed, and production
flow verified. A future scheduled execution remains unobserved until it occurs.
If a release fails, preserve the error and saved business state, assess a scoped
fix or rollback, and do not hide the failure behind a successful build status.

## Inspection and permission repair — 2 December 2026

Read-only production checks found no critical database-health issue. The required
core worker table privileges and eight reviewed claim/generation RPC grants were
checked. One additional defect was confirmed: the scheduled meeting helper
directly reads calendar_events, but service_role lacked SELECT and would return
500 before creating reminders. Migration
20261202065951_restore_meeting_reminder_service_read was applied and read back:
server SELECT is restored; server calendar INSERT/UPDATE/DELETE and anonymous
SELECT remain denied. Existing browser grants and RLS are unchanged. Two actual
SQL/helper regression tests cover denial, recipient selection and duplicate
prevention. No production reminder was dispatched as a test, so the next real
scheduled delivery remains unobserved.

Existing billing, supplier document, purchase order, membership and Unifi email
queues had no pending, sending, failed or uncertain delivery rows at inspection.
Historical skipped membership notices remain distinct from failed deliveries.
Vercel runtime logs were read in the signed-in dashboard after connector access
failed: the available 30-minute sample contained the two pre-repair rental
generation errors and dependency URL deprecation warnings. This is a bounded
inspection, not proof that every module or historical execution is healthy.

## Known follow-up risks

The current cron routes share sequential work. For example, the daily task route
awaits compliance expiry work before rental generation, so a slow earlier worker
can delay the later one. Some combined routes catch individual worker failures
and log them while still returning another worker's successful result. These are
source-level coupling and reporting risks; they do not establish a new production
incident by themselves.

This change documents those risks and adds regression checks. It does not split
workers, change schedules, implement central health monitoring or add automatic
failure alerts. Such runtime changes need a separate scoped implementation and
verification. Continue checking actual worker outcomes in release review until
that work is implemented; do not claim proactive monitoring already exists.

# Actual PO deliveries — 10 December 2026 (Malaysia)

Kevin confirmed that actual goods received may exceed the PO quantity. This replaces the receiving ceiling on both the form and database RPC. The original PO and approved quantities remain unchanged: a 500 KG order can receive 575 KG, with 75 KG shown as excess.

The form shows saved excess and previews the cumulative excess before arrival. Over-delivery requires confirmation. PO history shows excess per item, and new receipt lines snapshot ordered quantity, previous received quantity, unit and the excess attributable to that delivery. Further deliveries remain available after full receipt. Existing historical receipts remain unchanged.

The receiver retains Admin authorization, row locks, revision checks, positive two-decimal quantity validation, PO-item membership checks, atomic stock/history/receipt updates and request-key idempotency. PO edits retain delivered items and cannot reduce their ordered quantities below the earlier applicable floor; keeping 500 ordered after 575 received is allowed. Google Sheet synchronization continues to send the current inventory balance, retaining pending/failed status and stock-safe retry.

Validation: 64 focused tests across the PO page, components, API, receiving database, stock sync, approvals, signatures, PDFs and dispatch; TypeScript and production build. Tests cover 500/575/75, decimals, later deliveries, unchanged PO, confirmation cancellation, rejected invalid/unknown/duplicate/stale inputs, receipt replay, stock/history, failed-sync retry and no second stock adjustment. The signature database test needed a 20-second test limit on this executor. Deployment and authenticated production checks are recorded in KLGCR_PROJECT_BASELINE.md after release. No actual delivery is submitted by validation.

Hosted migration: `20261210033818_po_actual_receiving`; source migration: `20261210114500_po_actual_receiving.sql`. Grants and RLS remain unchanged. Production stock and PO 2026-0030 were read only during checks.

# Monthly fire safety inspections

## Confirmed requirements

**2 December 2026 update:** AB/CD follow-ups and completion statuses are independent by month. The internal Routine Fire Fighting Inspection for 4 Blocks is now also linked to all four checklist categories. This supersedes the older exclusion and combined-only follow-up rule below. See [current linkage requirements](fire-safety-compliance-links.md).

### Earlier requirements — 30 November 2026 (Malaysia)

- Restore the Block A & B checklist beside Block C & D using the original October 2026 workbook. Preserve separate monthly records and PDF archives in Documents.
- Add Hose Reel to C & D using the supplied `HOSE REEL ROOM - CD.pdf`: C has 22, D has 23, total 45. This supersedes the earlier answer accepting C & D without Hose Reel. Existing equipment IDs and historical records stay intact.
- Link only the two internal monthly servicing records: **Emergency Exit Signage (KELUAR)** and **Fire Extinguisher & Hose Reel Room**. Do not link **Routine Fire Fighting Inspection**, quarterly external inspection, or annual certification.
- Both AB and CD must complete the same reporting month before the corresponding internal check is completed. The combined fire-extinguisher/hose-reel record requires the expanded CD checklist.
- Dashboard **Cert & Servicing Follow-up** displays the actual checking date and pending block group. Completing the required checks settles that internal cycle and opens its next monthly cycle; a later overdue monthly cycle remains a real reminder.
- An X means checking is complete and a fault was found. Each X creates an unassigned Defect Form with source month, block, floor, location, equipment and original remark. Admin then reviews and assigns maintenance to repair or replace it. Checking does not complete repairs.
- Saving a draft creates neither Defect Forms nor a servicing completion. Completion and linked database effects must commit atomically, without duplicate forms on retries. Existing source findings and inspection history remain available.
- AB is internal and sends no Flex email. Preserve the approved external Flex recipients, verification and three-page email pack. Include the new Hose Reel report in the expanded CD Documents archive and make it separately downloadable.

## Source discrepancies retained

The AB emergency-light worksheet prints a Block B total of 53 while its actual quantity cells sum to 54. The catalogue preserves the 54 source units, giving 115 emergency lights across AB and other areas. Three zero-equipment positions remain recorded explicitly.

## Release status

The integrated release passed 112 focused tests, TypeScript and a production build. Tests include all new migrations together, atomic rollback/retry, original fault assignment, PDF generation and preserved Flex email packaging. Publication and production activation are pending; no real production inspection has been completed for testing.

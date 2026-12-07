# Checkout defect status labels

Confirmed by Kevin on 7 December 2026 (Malaysia), including authorization to test and deploy: pending repairs display **Pending Repair**, pending housekeeping displays **Pending Cleaning**, and completed findings display **Done**. This replaces raw Open/Rectified presentation for operational findings. It changes neither stored statuses nor source reports, work scopes, assignments, progress rules, completion evidence or history.

The shared label function serves Admin, Maintenance and Cleaner room details, Summary finding details, archived batch room registers and newly generated full batch PDFs. Summary keeps its approved completion ticks and percentages; original UTMSPACE reference statuses remain source evidence. Existing archived/sent PDFs remain unchanged.

The defect card uses a content-sized status column and a flexible wrapping title column. Original report details span the card width so long report text cannot widen the badge. Badges remain the approved colors and fit their words on desktop and phone-width layouts.

Validation uses the actual Admin/staff page renderers, Summary and archive/PDF regressions, TypeScript, lint and production build. Database records and delivery paths are not mutated for this display-only change. Release and production verification are recorded in the project baseline.

Completed housekeeping follows the real room cleaning completion: a Ready for Occupancy room displays Done for its housekeeping findings even when the retained finding row still has the legacy open value. This is presentation only and matches Summary; open repairs are not fabricated as complete. Reopened Cleaning rooms return to Pending Cleaning.

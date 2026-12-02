# Public system links — confirmed 2 December 2026

Kevin requested an audit and replacement of old local navigation links with the formal KLGCR website: `https://klgcr-maintenance-system.vercel.app`.

The configuration example now uses the formal URL. Member registration, private management links, cards, email links and QR codes share the public origin resolver. Admin password-reset links and the general purchase-order PDF email link use the same protection. Missing configuration and old loopback addresses resolve to the formal website, so copying an old development setting cannot send unusable local links to members. Explicit hosted preview deployments retain their preview origin. Normal same-origin navigation, request-origin security checks and device connections are unchanged.

Source/public/template scans found no other local address literals used as system navigation. Read-only checks of saved application settings, billing settings, notifications and complaint photo links found no matching old local URLs. Previously sent messages and existing personal browser bookmarks are not rewritten. External Apps Script properties and the Supabase Auth Site URL were not inspected in this task.

Membership requirements were rechecked against current main and the deployed database: both types require the member's own phone at registration, and Non Residence additionally requires a private student-card photo. Both renewal entry points prompt for missing own phone, plus missing student card for Non Residence. Stored details are not requested again merely because another month starts. The approved UTM / Alex Tan upload guidance remains in use.

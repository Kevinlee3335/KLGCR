import {requireRole} from "@/lib/auth";
import {createClient} from "@/lib/supabase/server";
import {checkedUTMCheckoutSnapshot} from "@/lib/utmspace-checkout";
import {CheckoutStatusDashboard} from "@/components/checkout-status-dashboard";
import {UTMCheckoutProgress} from "@/components/utmspace-checkout-progress";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";
export const metadata = {title: "Check-out Rooms · Block A & B"};

export default async function Page() {
  await requireRole(["utmspace_viewer"]);
  const db = await createClient();
  const {data, error} = await db.rpc("utmspace_checkout_snapshot");
  const result = error ? null : checkedUTMCheckoutSnapshot(data);
  if (!result) return <p className="error" role="alert">Could not load current check-out status. Refresh to try again.</p>;
  const {report, progress} = result;
  const sources = progress.map(row => ({id: row.reference_no, defect_count: row.defect_count, can_assign_cleaner: row.can_assign_cleaner}));
  const pendingReferences = report.rooms.filter(row => row.maintenance_status === "Pending Material").map(row => row.reference_no);
  return <div className="checkout-overview">
    <CheckoutStatusDashboard report={report} sources={sources} cardsOnly/>
    <UTMCheckoutProgress rows={progress} pendingReferences={pendingReferences}/>
  </div>;
}

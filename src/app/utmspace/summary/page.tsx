import {requireRole} from "@/lib/auth";
import {createAdminClient} from "@/lib/supabase/admin";
import {CheckoutSummaryFrame} from "@/components/checkout-summary-frame";
import "./summary.css";
import {checkedCheckoutOccupancyException} from "@/lib/checkout-occupancy-exception";
import {isCheckoutOccupancyExceptionFinding} from "@/lib/checkouts";
import {importedCheckoutReport, checkoutFindingComplete, type CheckoutSummarySourceRow, type ImportedCheckoutReport} from "@/lib/checkout-imported-summary";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";
export const metadata = {title: "Room Summary Status · Block A & B"};

export default async function Page() {
  await requireRole(["utmspace_viewer"]);
  // This is the existing read-only Summary projection, constrained in the database
  // query and checked again before returning anything to the external browser.
  // No URL option can widen the scope to C/D.
  const db = createAdminClient(), reports: ImportedCheckoutReport[] = [];
  let failed = false;
  for (let offset = 0; ; offset += 500) {
    const {data, error} = await db.from("checkout_rooms")
      .select("id,status,room_no,created_at,prior_ready_at,occupancy_exception,utmspace_pdf_source,blocks!inner(code),checkout_defects(id,description,status,created_at,work_scope,utmspace_source_id,utmspace_pdf_source)")
      .is("deleted_at", null).is("batch_archived_at", null).in("blocks.code", ["A","B"])
      .order("created_at", {ascending: false}).order("id", {ascending: false}).range(offset, offset + 499);
    if (error) { failed = true; break; }
    for (const raw of data || []) {
      const row = raw as unknown as CheckoutSummarySourceRow;
      const occupancyException = row.status === "ready_for_occupancy" ? checkedCheckoutOccupancyException(row.occupancy_exception) : null;
      const block = (Array.isArray(row.blocks) ? row.blocks[0] : row.blocks)?.code;
      if (block !== "A" && block !== "B") { failed = true; break; }
      const roomNo = row.room_no.toUpperCase().replace(/[\s-]/g, "");
      const report = importedCheckoutReport(row) || {
        checkoutId: row.id, roomNo: roomNo.startsWith(block) ? roomNo : block + roomNo,
        block, roomStatus: row.status, ...(occupancyException?{occupancyException}:{}), createdAt: row.created_at, reportedDate: null, filename: null,
        defects: (row.checkout_defects || []).map(d => ({id: d.id, description: d.description, status: d.status, work_scope: d.work_scope, sourceId: null, originalItem: null, completed: checkoutFindingComplete(row.status,d,row.prior_ready_at)})),
      };
      // IDs are only used by the summary frame as row keys, not live detail links.
      const key = `f0000000-0000-4000-8000-${String(reports.length + 1).padStart(12, "0")}`;
      reports.push({...report, checkoutId: key, filename: null, reportedDate: null, defects: report.defects.map((finding,i) => ({...finding, id: `${key}-${i}`}))});
    }
    if (failed || !data || data.length < 500) break;
  }
  return <section className="utm-summary-page">
    <div className="section-head utm-summary-heading"><div><h2>Room Summary Status · Block A &amp; B</h2><p className="subtle">Maintenance, cleaning and Ready for Occupancy · Current batch</p></div></div>
    {failed ? <p className="error" role="alert">Could not load current status. Refresh to try again.</p> : <CheckoutSummaryFrame blocks="AB" reports={reports} fullPage/>}
  </section>;
}


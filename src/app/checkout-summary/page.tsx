import {DailyBriefing} from "@/components/daily-briefing";
import Image from "next/image";
import {DirectPageLink} from "@/components/direct-page-link";
import {requireRole} from "@/lib/auth";
import {createAdminClient} from "@/lib/supabase/admin";
import {CheckoutSummaryFrame} from "@/components/checkout-summary-frame";
import {CheckoutSummaryTable} from "@/components/checkout-summary-table";
import {SummaryRefresh} from "@/components/checkout-summary-refresh";
import {LogoutForm} from "@/components/logout-form";
import {checkedCheckoutOccupancyException} from "@/lib/checkout-occupancy-exception";
import {isCheckoutOccupancyExceptionFinding} from "@/lib/checkouts";
import {importedCheckoutReport,checkoutFindingComplete,type CheckoutSummarySourceRow,type ImportedCheckoutReport} from "@/lib/checkout-imported-summary";

export const dynamic="force-dynamic";
export const preferredRegion="sin1";
export const metadata={title:"Room Summary Status"};
export default async function Page({searchParams}:{searchParams:Promise<{blocks?:string}>}) {
  const blocks=(await searchParams).blocks==="CD"?"CD":"AB";
  const profile=await requireRole(["admin","checkout_viewer"]);
  // The authorized server selects active-batch work only. No raw room/checklist,
  // contacts, photos, costs, assignments or histories are passed to the client.
  const db=createAdminClient(),reports:ImportedCheckoutReport[]=[];
  let failed=false;
  for(let offset=0;;offset+=500) {
    const {data,error}=await db.from("checkout_rooms").select("id,status,room_no,created_at,prior_ready_at,occupancy_exception,utmspace_pdf_source,blocks!inner(code),checkout_defects(id,description,status,created_at,work_scope,utmspace_source_id,utmspace_pdf_source)").is("deleted_at",null).is("batch_archived_at",null).order("created_at",{ascending:false}).order("id",{ascending:false}).range(offset,offset+499);
    if(error){failed=true;break;}
    for(const raw of data||[]) {
      const row=raw as unknown as CheckoutSummarySourceRow;
      const occupancyException=row.status==="ready_for_occupancy" ? checkedCheckoutOccupancyException(row.occupancy_exception) : null;
      const block=(Array.isArray(row.blocks)?row.blocks[0]:row.blocks)?.code;
      if(!block||!/[ABCD]/.test(block))continue;
      const report=importedCheckoutReport(row)||{checkoutId:row.id,roomNo:row.room_no.startsWith(block)?row.room_no:block+row.room_no,block:block as ImportedCheckoutReport["block"],roomStatus:row.status,...(occupancyException?{occupancyException}:{}),createdAt:row.created_at,reportedDate:null,filename:null,defects:(row.checkout_defects||[]).map(d=>({id:d.id,description:d.description,status:d.status,work_scope:d.work_scope,sourceId:null,originalItem:null,completed:checkoutFindingComplete(row.status,d,row.prior_ready_at,occupancyException),...(isCheckoutOccupancyExceptionFinding(d)?{occupancyException:true}:{})}))};
      reports.push({...report,filename:null,reportedDate:null});
    }
    if(!data||data.length<500)break;
  }
  return <main style={{maxWidth:1400,margin:"auto",padding:24}}><header className="section-head"><div><Image src="/klg-logo.svg" alt="KLG Campus Residence" width="224" height="48"/><p className="eyebrow">UTMSPACE · View only</p><h1>Room Summary Status</h1><p>Maintenance, cleaning and Ready for Occupancy · Current batch</p></div><div><span>{profile.full_name}</span><DailyBriefing key={profile.id} userId={profile.id}/><LogoutForm/></div></header><SummaryRefresh/>{failed?<p className="error" role="alert">Could not load current status. Refresh to try again.</p>:<><div className="checkout-page-actions" style={{marginBottom:16}}><DirectPageLink className={`button ${blocks==="AB"?"":"secondary"}`} href="/checkout-summary">Block A &amp; B</DirectPageLink><DirectPageLink className={`button ${blocks==="CD"?"":"secondary"}`} href="/checkout-summary?blocks=CD">Block C &amp; D</DirectPageLink></div><CheckoutSummaryFrame blocks={blocks} reports={reports}/><details><summary>Room workflow status</summary><CheckoutSummaryTable reports={reports}/></details></>}<footer style={{marginTop:24}}><DirectPageLink href="/account">Change password</DirectPageLink>{profile.role==="admin"&&<p><DirectPageLink href="/admin/checkouts/inspection">Back to inspection Summary</DirectPageLink></p>}</footer></main>;
}


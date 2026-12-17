import { DirectPageLink } from "@/components/direct-page-link";
import {AppShell} from "@/components/app-shell";
import {requireCheckoutInspector} from "@/lib/auth";
import {createClient} from "@/lib/supabase/server";
import {CheckoutABInspector} from "@/components/checkout-ab-inspector";
import {inspectionRepairKeys} from "@/lib/checkout-inspection";
import {checkoutCurrentRoundProgress} from "@/lib/checkouts";
import type {CDInspection} from "@/lib/checkout-cd-inspection";
import {importedCheckoutReport,isSavedCheckoutChecklist,type CheckoutSummarySourceRow,type ImportedCheckoutReport} from "@/lib/checkout-imported-summary";
export default async function Page({searchParams}:{searchParams:Promise<{blocks?:string}>}){
 const blocks=(await searchParams).blocks==="CD"?"CD":"AB";
 const label=blocks==="CD"?"C & D":"A & B";
 const profile=await requireCheckoutInspector();
 const admin=profile.role==="admin";
 const db=await createClient();
 const inspections:{checklist:unknown;created_at:string;rectifiedItems:string[];checkoutId:string;roomStatus:string;repair:{total:number;completed:number;remaining:number}}[]=[];
 const importedReports:ImportedCheckoutReport[]=[];
 let loadError=false;
 for(let offset=0;;offset+=500){
  const {data,error}=await db.from("checkout_rooms").select("id,status,room_no,inspection_checklist,utmspace_pdf_source,created_at,prior_ready_at,occupancy_exception,reinspection_started_at,blocks!inner(code),checkout_defects(id,description,status,created_at,work_scope,utmspace_source_id,utmspace_pdf_source)").is("deleted_at",null).is("batch_archived_at",null).in("blocks.code", blocks.split("")).order("created_at",{ascending:false}).order("id",{ascending:false}).range(offset,offset+499);
  if(error){loadError=true;break;}
  for(const row of data||[]){
   if(isSavedCheckoutChecklist(row.inspection_checklist))inspections.push({checklist:row.inspection_checklist,created_at:row.created_at,checkoutId:row.id,roomStatus:row.status,repair:checkoutCurrentRoundProgress(row.checkout_defects||[],row.reinspection_started_at),rectifiedItems:inspectionRepairKeys(row.inspection_checklist,row.checkout_defects||[])});
   const report=importedCheckoutReport(row as unknown as CheckoutSummarySourceRow);
   if(report)importedReports.push(report);
  }
  if(!data||data.length<500)break;
 }
 if(blocks==="CD"){
  const checklists=inspections.map(row=>row.checklist as CDInspection).filter(row=>row&&["C","D"].includes(row.b));
  const paths=[...new Set(checklists.flatMap(row=>Object.values(row.ph||{}).flat()))];
  if(paths.length){
   const {data,error}=await db.storage.from("checkout-evidence").createSignedUrls(paths,3600);
   if(error)loadError=true;
   const urls=new Map((data||[]).map(photo=>[photo.path,photo.signedUrl]));
   for(const row of checklists)for(const key of Object.keys(row.ph||{}))row.ph![key]=row.ph![key].flatMap(path=>urls.get(path)?[urls.get(path)!]:[]);
  }
 }
 return <AppShell profile={profile} title={admin?`Room Inspection · Block ${label}`:`Pemeriksaan Bilik · Blok ${label}`}><div className="section-head"><div><p className="eyebrow">{admin?"Check-out Rooms":"Bilik Daftar Keluar"}</p><h2>{admin?`Room Inspection · Block ${label}`:`Pemeriksaan Bilik · Blok ${label}`}</h2><p className="subtle">{admin?"Default Good. Mark defects, add photos and submit to the Check-out Progress Table.":"Keadaan asal ialah Baik. Tandakan kerosakan, tambah gambar dan hantar pemeriksaan."}</p></div><DirectPageLink className="button secondary" href={admin?"/admin/checkouts":"/staff/checkouts"}>{admin?"Back to Check-out Rooms":"Kembali ke Bilik Daftar Keluar"}</DirectPageLink></div><div className="checkout-page-actions" style={{marginBottom:16}}>{admin&&<DirectPageLink className="button secondary" href="/checkout-summary">UTMSPACE Summary · View only</DirectPageLink>}<DirectPageLink className={`button ${blocks==="AB"?"":"secondary"}`} aria-current={blocks==="AB"?"page":undefined} href="/admin/checkouts/inspection">Block A &amp; B</DirectPageLink><DirectPageLink className={`button ${blocks==="CD"?"":"secondary"}`} aria-current={blocks==="CD"?"page":undefined} href="/admin/checkouts/inspection?blocks=CD">Block C &amp; D</DirectPageLink></div><CheckoutABInspector key={profile.id+blocks} blocks={blocks} isAdmin={admin} importedReports={importedReports} initialInspections={inspections.filter(row=>blocks.includes((row.checklist as {b?:string})?.b||"_"))} loadError={loadError}/></AppShell>;
}


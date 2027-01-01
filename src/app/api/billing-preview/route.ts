import {dispatchDocumentReviewPushes} from '@/lib/document-review-notifications';
import { BILLING_APPROVER_ID } from "@/lib/billing-approval";
import {
  loadBillingHistory, loadBillingMeterPhotos, loadBillingOverview, loadBillingPack, loadBillingPreviewData, loadRentalRunStatus, loadUtilityRunStatus,
} from "@/lib/billing-preview-data";
import { after, NextRequest, NextResponse } from "next/server";
import { getSessionProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { billingPreviewEnabled,configSchema,daySchema,makeSnapshot,malaysiaClock,monthSchema,scheduleDecision,rentalConfigSchema,rentalSettingsProjection } from "@/lib/billing-preview";
import { z } from "zod";
export const dynamic="force-dynamic";
export const preferredRegion="sin1";
const photoTargetSchema=z.object({accountId:z.string().max(100),meterId:z.string().max(100),side:z.enum(["photo","previousPhoto"])});
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
async function auth(){if(!billingPreviewEnabled())return null;const profile=await getSessionProfile();return profile&&["admin","management_viewer"].includes(profile.role)?profile:null}
export async function GET(req: NextRequest) {
  try {
    const profile = await auth();
    if (!profile) return reply({ error: "Access denied" }, 403);
    const params = req.nextUrl.searchParams;
    const view = params.get("view");
    switch (view) {
      case null:
        return reply(await loadBillingPreviewData(params.get("photos") === "1"));
      case "overview":
        return reply(await loadBillingOverview(profile.role === "admin" && profile.id === BILLING_APPROVER_ID));
      case "history":
        return reply({ runs: await loadBillingHistory() });
      case "rental-status":
        return reply({run: await loadRentalRunStatus(monthSchema.parse(params.get("period")))});
      case "utility-status":
        return reply({run: await loadUtilityRunStatus(monthSchema.parse(params.get("period")))});
      case "pack": {
        const id = params.get("id");
        const selector = id !== null
          ? { id: z.string().uuid().parse(id) }
          : { kind: z.enum(["rental", "utility"]).parse(params.get("kind")), period: monthSchema.parse(params.get("period")) };
        return reply({ pack: await loadBillingPack(selector) });
      }
      case "photos": {
        const account = params.has("account") ? z.string().min(1).max(100).parse(params.get("account")) : undefined;
        const photos = await loadBillingMeterPhotos(account);
        return photos ? reply(photos) : reply({ error: "Meter account not found" }, 404);
      }
      default:
        return reply({ error: "Unknown billing view" }, 400);
    }
  } catch (error) {
    if (error instanceof z.ZodError) return reply({ error: "Invalid billing request" }, 400);
    const message = error instanceof Error && ["Billing preview storage is unavailable", "Billing meter data needs repair. No records were changed."].includes(error.message)
      ? error.message : "Unable to load billing data. Please reload or contact the administrator.";
    return reply({ error: message }, message.includes("needs repair") ? 422 : 503);
  }
}
export async function POST(req:NextRequest){const profile=await auth();if(!profile)return reply({error:"Access denied"},403);if(req.headers.get("origin")!==req.nextUrl.origin)return reply({error:"Invalid origin"},403);const raw=await req.text();if(Buffer.byteLength(raw)>4000000)return reply({error:"Photo/configuration too large"},413);try{const j=JSON.parse(raw);const db=await createClient();
if(j.action==="save_rental") {
  const tenants=configSchema.shape.tenants.parse(j.tenants);
  const revision=z.number().int().nonnegative().parse(j.revision);
  const {data,error}=await db.rpc("save_billing_rental_tenancies",{p_tenants:tenants,p_revision:revision});
  if(error)return reply({error:"Unable to save rental settings. Reload before trying again."},503);
  if(data===null)return reply({error:"Another user changed settings. Reload before saving."},409);
  return reply({ok:true,revision:data});
}
if(j.action==="save" || j.action==="save_meter_photo") {
  let config=configSchema.parse(j.config);
  const revision=z.number().int().nonnegative().parse(j.revision);
  const target=j.action==="save_meter_photo"?photoTargetSchema.parse(j.target):undefined;
  if(target && !config.utilityAccounts.find(account=>account.id===target.accountId)?.meters.find(meter=>meter.id===target.meterId)?.[target.side]) {
    return reply({error:"The selected meter photo is missing."},400);
  }
  if(target || j.preservePhotos===true) {
    const stored=await db.from("billing_preview_settings").select("config").eq("id",1).single();
    if(stored.error)return reply({error:"Unable to preserve meter photos"},503);
    const original=configSchema.parse(stored.data.config);
    const priorAccounts=new Map(original.utilityAccounts.map(account=>[account.id,account]));
    config={...config,utilityAccounts:config.utilityAccounts.map(account=>({
      ...account,
      meters:account.meters.map(meter=>{
        const before=priorAccounts.get(account.id)?.meters.find(value=>value.id===meter.id);
        const restored={...meter,photo:before?.photo,previousPhoto:before?.previousPhoto};
        if(account.id===target?.accountId && meter.id===target.meterId)restored[target.side]=meter[target.side];
        return restored;
      }),
    }))};
  }
  const {data,error}=await db.from("billing_preview_settings").update({config,revision:revision+1,updated_by:profile.id,updated_at:new Date().toISOString()}).eq("id",1).eq("revision",revision).select("revision").maybeSingle();
  if(error)return reply({error:"Unable to save test settings"},500);
  if(!data)return reply({error:"Another user changed settings. Reload before saving."},409);
  return reply({ok:true,revision:data.revision});
}
if(j.action!=="simulate"&&j.action!=="generate"&&j.action!=="submit")return reply({error:"Unknown action"},400);
const kind=j.action==="simulate"?"rental":z.enum(["rental","utility"]).parse(j.kind);
const period=j.action==="simulate"?undefined:monthSchema.parse(j.period);
// A frozen pack remains reviewable even if today's tenancies/readings changed.
if(j.action==="submit"){
  const existing=await db.from("billing_preview_runs").select("id").eq("kind",kind).eq("period",period!).maybeSingle();
  if(existing.error)return reply({error:"Unable to check the saved invoice pack. Please reload."},503);
  if(existing.data)return reply({ok:true,existing:true,id:existing.data.id});
}
const expectedUtilityRevision=kind==="utility"&&j.action==="submit"&&j.revision!==undefined?z.number().int().nonnegative().parse(j.revision):undefined;
const {data,error}=await db.from("billing_preview_settings").select(kind==="rental"?rentalSettingsProjection:expectedUtilityRevision===undefined?"config":"config,revision").eq("id",1).single();
if(error)return reply({error:"Unable to read billing settings"},503);
if(expectedUtilityRevision!==undefined&&(data as unknown as {revision:number}).revision!==expectedUtilityRevision)return reply({error:"Another user changed the readings after saving. Reload before generating invoices."},409);
const config=kind==="rental"?rentalConfigSchema.parse(data):configSchema.parse((data as unknown as {config:unknown}).config);
const clock=j.action!=="submit"&&j.date?{date:daySchema.parse(j.date),time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).parse(j.time)}:malaysiaClock();
const decision=scheduleDecision(config,clock);
if(j.action==="simulate")return reply({...decision,date:clock.date,time:clock.time,testMode:true});
if(!period)return reply({error:"Invalid billing month"},400);
if(kind==="rental"&&j.action!=="submit"&&(period!==decision.period||decision.status!=="ready"))return reply({error:`Schedule is ${decision.status}`,decision},409);
if(kind==="utility"&&period!==config.utilityPeriod)return reply({error:"Utility month does not match the saved readings"},409);
const snapshot=makeSnapshot(kind,period,clock.date,config,profile.full_name);
if(!snapshot.lines.length)return reply({error:"No eligible accounts for this billing month."},400);
const res=await db.from("billing_preview_runs").insert({kind,period,issue_date:clock.date,total:snapshot.total,snapshot,created_by:profile.id}).select("id").single();
if(res.error?.code==='23505'){
  const existing=await db.from("billing_preview_runs").select("id").eq("kind",kind).eq("period",period).maybeSingle();
  if(existing.error||!existing.data)return reply({error:"This month was already submitted. Open Invoice history to review its status."},409);
  return reply({ok:true,existing:true,id:existing.data.id});
}
if(res.error)return reply({error:"Unable to save invoice pack"},500);
after(()=>dispatchDocumentReviewPushes(res.data.id).catch(error=>console.error('Document phone notification pending retry',error)));
return reply({ok:true,id:res.data.id,snapshot,reviewStatus:'Pending Fikri or Kevin Verification',printStatus:"Manual printing only — no printer contacted"})
}catch(e){return reply({error:e instanceof z.ZodError?"Invalid billing input":e instanceof Error?e.message:"Request failed"},400)}}

import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {getSessionProfile} from "@/lib/auth";
import {billingPreviewEnabled,monthSchema} from "@/lib/billing-preview";
import {ensureUtilityMonth} from "@/lib/utility-months";
import {retryUtilityMeterPhoto} from "@/lib/utility-photo-retry";

export const maxDuration=60;
export const preferredRegion="sin1";
export const dynamic="force-dynamic";
const reply=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
const identifier=z.string().min(1).max(100);
const inputSchema=z.object({period:monthSchema,accountId:identifier,meterId:identifier,requestId:z.string().uuid(),automatic:z.boolean().optional()}).strict();
const messages:Record<string,string>={
 read:"Suggested reading saved from the existing photo. Check the photo before confirming.",
 manual:"The saved photo could not be read reliably. Check the enlarged photo before entering a reading.",
 unavailable:"Automatic reading could not run. The photo remains saved; retry after the reported issue is resolved.",
 pending:"This meter photo is already being read. Check again shortly.",
 kept:"Your existing reading or confirmation was kept.",
 superseded:"A newer meter update was kept. Reload readings.",
 retry_limit:"Automatic retry limit reached for this photo. An Admin can review it and explicitly retry.",
 month_changed:"Billing month changed. Reload readings before retrying.",
 meter_missing:"Meter is not active in this billing month.",
 photo_missing:"No current-month photo is available for this meter.",
 request_mismatch:"This retry ID belongs to a different request. Start a new retry.",
};

export async function POST(req:NextRequest) {
 const profile=await getSessionProfile();
 if(!billingPreviewEnabled()||!profile?.is_active||profile.role!=="admin")return reply({error:"Access denied"},403);
 if(req.headers.get("origin")!==req.nextUrl.origin)return reply({error:"Invalid origin"},403);
 let input:z.infer<typeof inputSchema>;
 try {
  const body=await req.text();if(Buffer.byteLength(body)>1500)return reply({error:"Retry input too large"},413);
  input=inputSchema.parse(JSON.parse(body));
 } catch {return reply({error:"Invalid meter retry input"},400)}
 try {
  await ensureUtilityMonth();
  const result=await retryUtilityMeterPhoto(input,profile.id);
  const status=["month_changed","request_mismatch"].includes(result.status)?409:["meter_missing","photo_missing"].includes(result.status)?404:200;
  return reply({...result,message:messages[result.status]??"Meter retry finished. Reload readings."},status);
 } catch {return reply({error:"Unable to retry this meter photo. Existing readings and photos were kept."},503)}
}

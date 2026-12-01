import {readMeterPhoto} from "./meter-ocr-server";
import {createAdminClient} from "./supabase/admin";
import type {UtilityAccount} from "./billing-preview";

export type UtilityPhotoRetryInput = {period:string;accountId:string;meterId:string;requestId:string;automatic?:boolean};
const reasons = ["configuration","accounting","budget","rate_limit","provider","invalid_response","timeout","reading_failed"] as const;
type FailureReason = typeof reasons[number];
type RetryResult = {status:string;requestId?:string;runId?:string;reading?:number|null;revision?:number;errorCode?:FailureReason|null};
type ClaimedRetry = RetryResult & {status:"claimed";meter:UtilityAccount["meters"][number]};

function reason(error:unknown):FailureReason {
 const code = error && typeof error === "object" && "code" in error ? error.code : null;
 return reasons.includes(code as FailureReason) ? code as FailureReason : "reading_failed";
}

// The database claim returns private evidence only to the server. Exact source and
// current-period checks run again atomically before a suggested reading is saved.
export async function retryUtilityMeterPhoto(input:UtilityPhotoRetryInput,userId:string):Promise<RetryResult> {
 const db=createAdminClient();
 const start=await db.rpc("start_utility_meter_photo_retry",{
  p_period:input.period,p_account_id:input.accountId,p_meter_id:input.meterId,
  p_request_id:input.requestId,p_user_id:userId,p_automatic:input.automatic??false,
 });
 if(start.error||!start.data)throw Error("Unable to start meter reading retry");
 const claim=start.data as ClaimedRetry|RetryResult;
 if(claim.status!=="claimed") {
  // Explicit projection: never echo a database meter/photo snapshot to clients.
  return {status:claim.status,requestId:claim.requestId,runId:claim.runId,reading:claim.reading,revision:claim.revision,errorCode:claim.errorCode};
 }
 const {meter}=claim as ClaimedRetry;
 let status:"read"|"manual"|"unavailable"="manual",reading:number|null=null,errorCode:FailureReason|null=null;
 try {
  const suggestion=await readMeterPhoto({photo:meter.photo!,unit:meter.unit,serial:meter.serial,meterId:meter.id,readingDigits:meter.readingDigits},userId);
  reading=suggestion.reading;
  status=reading===null||suggestion.confidence==="low"?"manual":"read";
 } catch(error) {status="unavailable";errorCode=reason(error)}
 const finish=await db.rpc("finish_utility_meter_photo_retry",{
  p_request_id:input.requestId,p_user_id:userId,p_status:status,p_reading:reading,p_error_code:errorCode,
 });
 if(finish.error||!finish.data)throw Error("Unable to save meter reading retry result");
 const result=finish.data as RetryResult;
 return {status:result.status,requestId:result.requestId,runId:result.runId,reading:result.reading,revision:result.revision,errorCode:result.errorCode};
}

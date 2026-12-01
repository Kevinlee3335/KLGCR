import {utilityAccountEligible,type BillingConfig} from "./billing-preview";

type Result={status:string;reading?:number|null;errorCode?:string;message?:string;error?:string};
export async function retryMissingBillingPhotos(config:BillingConfig,onProgress:(done:number,total:number)=>void) {
 const targets=config.utilityAccounts.filter(a=>utilityAccountEligible(a,config.utilityPeriod))
  .flatMap(a=>a.meters.filter(m=>m.curr===null&&!m.confirmed).map(m=>({accountId:a.id,meterId:m.id})));
 let read=0,manual=0,skipped=0,done=0,stopped="";
 for(const target of targets) {
  onProgress(done,targets.length);
  const response=await fetch("/api/utility-photos/retry",{method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({period:config.utilityPeriod,...target,requestId:crypto.randomUUID()})});
  const result=await response.json() as Result;
  if(!response.ok&&result.status!=="photo_missing"&&result.status!=="meter_missing")throw Error(result.error||result.message||"Unable to read saved meter photos. Reload to see saved progress.");
  done++;
  if(result.status==="read")read++;
  else if(result.status==="manual")manual++;
  else if(result.status==="unavailable") {
   stopped=result.errorCode==="budget"?"System safety allowance reached.":result.errorCode==="rate_limit"?"Reading attempt limit reached; retry later.":"Automatic reading is unavailable. Saved photos remain available for retry.";
   break;
  } else if(result.status==="month_changed") {stopped="Billing month changed. Reload readings.";break}
  else skipped++;
 }
 onProgress(done,targets.length);
 return {read,manual,skipped,done,total:targets.length,stopped};
}

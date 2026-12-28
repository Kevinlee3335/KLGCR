// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import { expect,it,vi } from "vitest";
const script=readFileSync("docs/google-form-photo-sync.gs","utf8");
it("uses the existing form secret for the exact queue and uploads the actual bytes to the verified private endpoint only",()=>{
  const id="11111111-1111-4111-8111-111111111111",file="abcdefghijklmnopqrstuvwxyz_12345",bad="12345678901234567890123456789012";
  const body=[1,2,3,4,5,6,7,8,9,10,11,12,13],hash=createHash("sha256").update(Buffer.from(body)).digest("hex");
  let listed=false;const calls:Record<string,unknown>[]=[];
  const fetch=vi.fn((url:string,options:Record<string,unknown>)=>{
    if(url.startsWith("https://zmypsakuyqpctbusrkps.supabase.co/")){expect(options.method).toBe("put");expect(options.payload).toEqual(body);return {getResponseCode:():number=>200};}
    expect(url).toBe("https://klgcr-maintenance-system.vercel.app/api/google-form/complaint-photos");
    expect(options.headers).toEqual({"x-klgcr-form-secret":"test-only"});
    const action=JSON.parse(String(options.payload));calls.push(action);
    let result:unknown={ok:true};
    if(action.action==="list"){result={items:listed?[]:[{complaint_id:id,drive_id:file},{complaint_id:id,drive_id:bad}]};listed=true;}
    if(action.action==="prepare"){expect(action.sha).toBe(hash);result={uploadUrl:"https://zmypsakuyqpctbusrkps.supabase.co/storage/v1/object/upload/sign/complaint-original-photos/test?token=test-only"};}
    if(action.action==="finish")result={archived:true};
    return {getResponseCode:():number=>200,getContentText:()=>JSON.stringify(result)};
  });
  const drive=vi.fn((v:string)=>{if(v===bad)throw new Error("no access");expect(v).toBe(file);return {getSize:()=>body.length,getBlob:()=>({getContentType:()=>"image/jpeg",getBytes:()=>body})};});
  const lock={tryLock:()=>true,releaseLock:vi.fn()};
  const out=vi.fn();
  runInNewContext(script+"\nsyncComplaintPhotos();",{
    LockService:{getScriptLock:()=>lock},PropertiesService:{getScriptProperties:()=>({getProperty:(key:string)=>key==="KLGCR_WEBHOOK_URL"?"https://klgcr-maintenance-system.vercel.app/api/google-form/webhook":"test-only"})},
    UrlFetchApp:{fetch},DriveApp:{getFileById:drive},Utilities:{DigestAlgorithm:{SHA_256:"sha256"},computeDigest:()=>Array.from(Buffer.from(hash,"hex"))},
    console:{log:out}
  });
  expect(drive.mock.calls).toEqual([[file],[bad]]);
  expect(calls.map(c=>c.action)).toEqual(["list","prepare","finish","fail","list"]);
  expect(calls[3]).toEqual({action:"fail",complaintId:id,driveId:bad,code:"drive_unavailable"});
  expect(lock.releaseLock).toHaveBeenCalled();expect(out).toHaveBeenCalledWith("Complaint photos: archived=1, retry=1");
});

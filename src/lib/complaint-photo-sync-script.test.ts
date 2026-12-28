// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import { expect,it,vi } from "vitest";
const script=readFileSync("docs/google-form-photo-sync.gs","utf8");
it("batches enrolled photos only, detects actual image bytes, verifies each immutable archive, and leaves videos as non-photos",()=>{
  const id="11111111-1111-4111-8111-111111111111",file="abcdefghijklmnopqrstuvwxyz_12345",second="zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",bad="12345678901234567890123456789012",video="xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
  const body=[-1,-40,-1,4,5,6,7,8,9,10,11,12,13],hash=createHash("sha256").update(Buffer.from(body)).digest("hex");
  let listed=false;const calls:Record<string,unknown>[]=[];
  const fetch=vi.fn((url:string,options:Record<string,unknown>)=>{
    if(url.startsWith("https://zmypsakuyqpctbusrkps.supabase.co/")){expect(options.method).toBe("put");expect(options.payload).toEqual(body);return {getResponseCode:():number=>200};}
    expect(url).toBe("https://klgcr-maintenance-system.vercel.app/api/google-form/complaint-photos");
    expect(options.headers).toEqual({"x-klgcr-form-secret":"test-only"});
    const action=JSON.parse(String(options.payload));calls.push(action);
    let result:unknown={ok:true};
    if(action.action==="list"){result={items:listed?[]:[file,second,bad,video].map(drive_id=>({complaint_id:id,drive_id}))};listed=true;}
    if(action.action==="prepare"){expect(action.sha).toBe(hash);expect(action.mime).toBe("image/jpeg");result={uploadUrl:"https://zmypsakuyqpctbusrkps.supabase.co/storage/v1/object/upload/sign/complaint-original-photos/test?token=test-only"};}
    if(action.action==="finish")result={archived:true};
    return {getResponseCode:():number=>200,getContentText:()=>JSON.stringify(result)};
  });
  const batches:number[]=[];
  const fetchAll=(requests:Array<Record<string,unknown>>)=>{batches.push(requests.length);return requests.map(r=>fetch(String(r.url),r));};
  const drive=vi.fn((v:string)=>{if(v===bad)throw new Error("no access");expect([file,second,video]).toContain(v);return {getSize:()=>body.length,getBlob:()=>({getContentType:()=>v===video?"video/mp4":"application/octet-stream",getBytes:()=>v===video?Array(13).fill(0):body})};});
  const lock={tryLock:()=>true,releaseLock:vi.fn()};
  const out=vi.fn();
  runInNewContext(script+"\nsyncComplaintPhotos();",{
    LockService:{getScriptLock:()=>lock},PropertiesService:{getScriptProperties:()=>({getProperty:(key:string)=>key==="KLGCR_WEBHOOK_SECRET"?"test-only":"https://legacy-intake.example.test/api/form"})},
    UrlFetchApp:{fetch,fetchAll},DriveApp:{getFileById:drive},Utilities:{DigestAlgorithm:{SHA_256:"sha256"},computeDigest:()=>Array.from(Buffer.from(hash,"hex"))},
    console:{log:out}
  });
  expect(drive.mock.calls).toEqual([[file],[second],[bad],[video]]);
  expect(calls.map(c=>c.action)).toEqual(["list","fail","fail","prepare","prepare","finish","finish","list"]);
  expect(calls[1]).toEqual({action:"fail",complaintId:id,driveId:bad,code:"drive_unavailable"});
  expect(calls[2]).toEqual({action:"fail",complaintId:id,driveId:video,code:"unsupported_image"});
  expect(batches).toEqual([2,2,2]);
  expect(lock.releaseLock).toHaveBeenCalled();expect(out).toHaveBeenCalledWith("Complaint photos: archived=2, retry=2");
});

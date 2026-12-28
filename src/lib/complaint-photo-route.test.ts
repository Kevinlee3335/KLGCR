// @vitest-environment node
import { beforeEach,expect,it,vi } from "vitest";
import { GET } from "@/app/api/complaint-photo/route";
import { POST } from "@/app/api/google-form/complaint-photos/route";
import sharp from "sharp";
import { createHash } from "node:crypto";
const h=vi.hoisted(()=>({profile:vi.fn(),userTable:vi.fn(),adminTable:vi.fn(),adminRpc:vi.fn(),download:vi.fn(),info:vi.fn(),sign:vi.fn(),adminClient:vi.fn()}));
vi.mock("@/lib/auth",()=>({getSessionProfile:h.profile}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({from:h.userTable})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:h.adminClient}));
const id="11111111-1111-4111-8111-111111111111",file="abcdefghijklmnopqrstuvwxyz_12345",owner="22222222-2222-4222-8222-222222222222";
const url=`https://drive.google.com/open?id=${file}`;
const q=(data:unknown,err:unknown=null)=>{const b={select:vi.fn(),eq:vi.fn(),maybeSingle:vi.fn().mockResolvedValue({data,error:err}),limit:vi.fn().mockResolvedValue({data,error:err})};b.select.mockReturnValue(b);b.eq.mockReturnValue(b);return b;};
const request=(extra="")=>new Request(`https://example.test/api/complaint-photo?complaintId=${id}&index=0${extra}`);
const post=(body:unknown,secret="test-only")=>new Request("https://example.test/api/google-form/complaint-photos",{method:"POST",headers:{"x-klgcr-form-secret":secret,"Content-Type":"application/json"},body:JSON.stringify(body)});
let sha:string,blob:Blob,path:string;
beforeEach(async()=>{
  vi.resetAllMocks();vi.stubEnv("GOOGLE_FORM_WEBHOOK_SECRET","test-only");
  const bytes=await sharp({create:{width:12,height:12,channels:3,background:"black"}}).jpeg().toBuffer();
  sha=createHash("sha256").update(bytes).digest("hex");blob=new Blob([new Uint8Array(bytes)],{type:"image/jpeg"});path=`${id}/${file}/${sha}.jpg`;
  h.profile.mockResolvedValue({id:owner,role:"admin",is_active:true});
  h.userTable.mockImplementation((t:string)=>q(t==="complaints"?{source:"google_form",photo_url:url}:[{id:"job"}]));
  h.adminTable.mockImplementation((t:string)=>q(t==="complaints"?{source:"google_form",photo_url:url}:{status:"archived",mime_type:"image/jpeg",sha256:sha,byte_size:blob.size,storage_path:path}));
  h.adminClient.mockReturnValue({from:h.adminTable,rpc:h.adminRpc,storage:{from:()=>({download:h.download,info:h.info,createSignedUploadUrl:h.sign})}});
  h.download.mockResolvedValue({data:blob,error:null});h.adminRpc.mockResolvedValue({data:true,error:null});
});
it("returns exact original bytes only after active role and complaint scope checks",async()=>{
  const res=await GET(request());expect(res.status).toBe(200);expect(res.headers.get("content-type")).toBe("image/jpeg");expect(res.headers.get("cache-control")).toContain("no-store");
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(await blob.arrayBuffer()));
  h.download.mockClear();
  expect((await GET(request("&path=private"))).status).toBe(404);
  for(const role of ["cleaner","utmspace_viewer","gym_patrol"]){h.profile.mockResolvedValue({id:owner,role,is_active:true});expect((await GET(request())).status).toBe(404);}
  h.profile.mockResolvedValue({id:owner,role:"maintenance_staff",is_active:true});
  h.userTable.mockImplementation((t:string)=>q(t==="complaints"?{source:"google_form",photo_url:url}:[]));
  expect((await GET(request())).status).toBe(404);expect(h.download).not.toHaveBeenCalled();
});
it("requires the exact shared secret and existing enrolled file, delivers only immutable verified bytes",async()=>{
  expect((await POST(post({action:"list"},"wrong"))).status).toBe(401);expect(h.adminClient).not.toHaveBeenCalled();
  expect((await POST(post({action:"prepare",complaintId:id,driveId:"1234567890123456789012345"}))).status).toBe(404);
  const details={complaintId:id,driveId:file,mime:"image/jpeg",sha,size:blob.size};
  h.adminTable.mockImplementation((t:string)=>q(t==="complaints"?{source:"google_form",photo_url:url}:null));
  h.info.mockResolvedValue({data:null,error:{}});h.sign.mockResolvedValue({data:{signedUrl:"https://example.test/token"},error:null});
  expect((await POST(post({action:"prepare",...details}))).status).toBe(200);expect(h.sign).toHaveBeenCalledWith(path,{upsert:false});
  h.download.mockResolvedValueOnce({data:new Blob(["<html>not image</html>"],{type:"image/jpeg"}),error:null});
  expect((await POST(post({action:"finish",...details}))).status).toBe(422);expect(h.adminRpc).not.toHaveBeenCalled();
  expect((await POST(post({action:"finish",...details}))).status).toBe(200);expect(h.adminRpc).toHaveBeenCalledWith("finish_complaint_photo_archive",expect.objectContaining({p_path:path,p_sha:sha,p_complaint_id:id,p_drive_id:file}));
});

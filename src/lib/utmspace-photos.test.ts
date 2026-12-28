// @vitest-environment node
import sharp from "sharp";
import { createHash } from "node:crypto";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { GET } from "@/app/api/utmspace/photo/route";
import { utmspaceRouteAllowed } from "./utmspace-access";
import {
  checkoutPhotoScope,
  defectPhotoScope,
  isSafeUtmspacePhoto,
  loadUtmspaceCheckoutPhotos,
  loadUtmspaceDefectPhotos,
  parseUtmspacePhotoQuery,
} from "./utmspace-photos";

const h=vi.hoisted(()=>({getProfile:vi.fn(),userRpc:vi.fn(),adminRpc:vi.fn(),adminClient:vi.fn(),from:vi.fn(),table:vi.fn(),download:vi.fn()}));
vi.mock("@/lib/auth",()=>({getSessionProfile:h.getProfile}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({rpc:h.userRpc})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:h.adminClient}));

const uuid="12345678-1234-4234-8234-123456789abc";
const actor="12345678-1234-4234-8234-123456789def";
const room="12345678-1234-4234-8234-123456789fff";
const file="12345678-1234-4234-8234-123456789ddd";
const timestamp="2026-12-16T04:20:00+00:00";
const checkout="KLGCR-COR-12345678",job="KLGCR-JOB-2026-0001",complaint="KLGCR-CMP-2026-0001";
const jobSelection={kind:"job" as const,reference:job,context:"maintenance_jobs" as const};
const complaintSelection={kind:"complaint" as const,reference:complaint,context:"new_complaints" as const};
const origin="https://example.test";
const originalId="original-"+complaint;
const url=(selection:Record<string,string>)=>origin+"/api/utmspace/photo?"+new URLSearchParams(selection);
const checkoutRequest=()=>new Request(url({scope:"checkout",reference:checkout,id:uuid}));
const defectRequest=(id=uuid)=>new Request(url({scope:"defect",...jobSelection,id}));
const jpg=new Blob([new Uint8Array([255,216,255,0,0,0,0,0,0,0,0,0,255,217])],{type:"image/jpeg"});
const setMeta=(rows:unknown)=>h.userRpc.mockResolvedValue({data:rows,error:null});
const setLocator=(row:unknown)=>h.adminRpc.mockResolvedValue({data:row,error:null});
const validJobMeta={id:uuid,kind:"completion",created_at:timestamp,reference:job};
const validCheckoutMeta={id:uuid,kind:"completion",created_at:timestamp,caption:"Repaired wall"};
const modernPath=`${room}/completion/${file}.jpg`;
const legacyPath=`${room}/1789790113871-${file}.jpg`;
const jobLocator=(path=modernPath)=>({id:uuid,kind:"completion",reference:job,bucket:"maintenance-evidence",storage_path:path,external_url:null});
const checkoutLocator=(path=modernPath)=>[{bucket:"checkout-evidence",storage_path:path}];

beforeEach(()=>{
  vi.resetAllMocks();
  h.getProfile.mockResolvedValue({id:actor,role:"utmspace_viewer",is_active:true,deleted_at:null});
  h.adminClient.mockReturnValue({rpc:h.adminRpc,from:h.table,storage:{from:h.from}});
  h.from.mockReturnValue({download:h.download});
  h.download.mockResolvedValue({data:jpg,error:null});
});
describe("UTMSPACE photo endpoint request scope",()=>{
  it("allows only the exact GET/HEAD route, not adjacent routes or writes",()=>{
    for(const method of ["GET","HEAD"])expect(utmspaceRouteAllowed("/api/utmspace/photo",method)).toBe(true);
    for(const method of ["POST","PUT","PATCH","DELETE","OPTIONS"])expect(utmspaceRouteAllowed("/api/utmspace/photo",method)).toBe(false);
    for(const path of ["/api/utmspace/photo/","/api/utmspace/photos","/api/utmspace/photo/img.jpg","/api/utmspace/photo.jpg","/api/storage","/api/utmspace/photo_locator"])expect(utmspaceRouteAllowed(path,"GET")).toBe(false);
  });
  it("validates canonical checkout and exact defect context with no extra keys",()=>{
    expect(checkoutPhotoScope(checkout)).toEqual({scope:"checkout",reference:checkout});
    expect(defectPhotoScope(jobSelection)).toEqual({scope:"defect",...jobSelection});
    expect(parseUtmspacePhotoQuery(new URL(defectRequest().url).searchParams)).toEqual({scope:{scope:"defect",...jobSelection},photoId:uuid});
    expect(parseUtmspacePhotoQuery(new URL(defectRequest(originalId).url).searchParams)?.photoId).toBe(originalId);
    for(const query of [
      `scope=checkout&reference=${checkout}&id=${uuid}&path=secret`,
      `scope=checkout&reference=${checkout}&id=${originalId}`,
      `scope=checkout&reference=${checkout}&id=${uuid}&id=${uuid}`,
      `scope=checkout&reference=${checkout}&id=../secret`,
      `scope=checkout&reference=KLGCR-COR-12345678/extra&id=${uuid}`,
      `scope=defect&kind=job&reference=${job}&context=new_complaints&id=${uuid}`,
      `scope=defect&kind=job&reference=${job}&context=constructor&id=${uuid}`,
      `scope=defect&kind=job&reference=${job}&context=maintenance_jobs&id=${uuid}&viewer_id=${actor}`,
      `scope=defect&kind=job&reference=${job}&context=maintenance_jobs&id=${uuid}&url=https://evil.test`,
    ])expect(parseUtmspacePhotoQuery(new URLSearchParams(query))).toBeNull();
  });
  it("denies malformed, inactive, deleted, admin, and unsigned identities before privileged client",async()=>{
    expect((await GET(new Request(origin+"/api/utmspace/photo"))).status).toBe(404);
    for(const profile of [null,{id:actor,role:"admin",is_active:true},{id:actor,role:"utmspace_viewer",is_active:false},{id:actor,role:"utmspace_viewer",is_active:true,deleted_at:timestamp}]){
      h.getProfile.mockResolvedValue(profile);
      expect((await GET(checkoutRequest())).status).toBe(404);
    }
    expect(h.userRpc).not.toHaveBeenCalled();
    expect(h.adminClient).not.toHaveBeenCalled();
  });
  it("requires exact photo membership, and does not query privileged locator on denied or cross-ref results",async()=>{
    for(const rows of [null,[],[{...validJobMeta,reference:"KLGCR-JOB-2026-0002"}],[{...validJobMeta,id:file}]]){
      setMeta(rows);
      expect((await GET(defectRequest())).status).toBe(404);
    }
    expect(h.adminClient).not.toHaveBeenCalled();
    expect(h.download).not.toHaveBeenCalled();
  });
});
describe("scoped photo metadata",()=>{
  it("serializes only display metadata and same-origin URLs; no paths or raw Drive URL",async()=>{
    setMeta([{...validJobMeta,storage_path:modernPath,bucket:"maintenance-evidence",external_url:"https://bad.test",private:"not for portal"},
      {id:originalId,kind:"original",reference:complaint,created_at:timestamp}]);
    const rows=await loadUtmspaceDefectPhotos(jobSelection);
    expect(rows?.length).toBe(2);
    expect(rows?.[0]).toEqual({
      id:uuid,kind:"completion",reference:job,jobReference:job,completionAt:null,createdAt:timestamp,
      caption:null,display:"image",url:new URL(defectRequest().url).pathname+new URL(defectRequest().url).search
    });
    expect(rows?.[1].display).toBe("image");
    expect(JSON.stringify(rows)).not.toMatch(/secret|private|storage_path|maintenance-evidence|https:\/\/bad/);
    expect(h.userRpc).toHaveBeenCalledWith("utmspace_defect_photos",{p_kind:"job",p_reference:job,p_context:"maintenance_jobs"});
  });
  it("distinguishes known-empty from unavailable metadata; duplicates, malformed types and mismatches fail closed",async()=>{
    setMeta([]);
    expect(await loadUtmspaceCheckoutPhotos(checkout)).toEqual([]);
    for(const data of [null,{},[{...validCheckoutMeta,id:"invalid-path"}],[validCheckoutMeta,validCheckoutMeta],[{...validCheckoutMeta,kind:"private"}],[{...validCheckoutMeta,created_at:"not a date"}], [{...validCheckoutMeta,caption:{raw:"x"}}]]){
      setMeta(data);
      expect(await loadUtmspaceCheckoutPhotos(checkout)).toBeNull();
    }
    setMeta([{id:"original-KLGCR-CMP-2026-1234",kind:"original",reference:complaint,created_at:timestamp}]);
    expect(await loadUtmspaceDefectPhotos(complaintSelection)).toBeNull();
    h.userRpc.mockRejectedValue(new Error("network"));
    expect(await loadUtmspaceCheckoutPhotos(checkout)).toBeNull();
  });
});
describe("private photo delivery",()=>{
  it("rechecks scope as authenticated viewer then calls service-only locator with trusted viewer ID, streams private bytes",async()=>{
    setMeta([validJobMeta]);
    for(const path of [modernPath,legacyPath]){
      setLocator(jobLocator(path));
      const response=await GET(defectRequest());
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      expect(response.headers.get("Content-Type")).toBe("image/jpeg");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(response.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(await jpg.arrayBuffer()));
      expect(h.adminRpc).toHaveBeenLastCalledWith("utmspace_defect_photo_locator",{p_kind:"job",p_reference:job,p_context:"maintenance_jobs",p_photo_id:uuid,p_viewer_id:actor});
      expect(h.from).toHaveBeenLastCalledWith("maintenance-evidence");
      expect(h.download).toHaveBeenLastCalledWith(path);
    }
  });
  it("allows existing PDF, repair, and cleaning images; denies another type of private path",async()=>{
    for(const [kind,path] of [["original",`pdf-import/${actor}/${room}/${file}.jpg`],["completion",modernPath],["cleaning",`${room}/cleaning/${file}.jpg`]] as const){
      setMeta([{...validCheckoutMeta,kind}]);setLocator(checkoutLocator(path));
      expect((await GET(checkoutRequest())).status).toBe(200);
      expect(h.adminRpc).toHaveBeenLastCalledWith("utmspace_checkout_photo_locator",{p_reference:checkout,p_photo_id:uuid,p_viewer_id:actor});
      expect(h.download).toHaveBeenLastCalledWith(path);
    }
    h.download.mockClear();
    setMeta([validCheckoutMeta]);
    for(const row of [null,[],[{bucket:"some-other-bucket",storage_path:modernPath}],checkoutLocator(`${room}/inspection/${file}.jpg`),checkoutLocator(`${room}/completion/../../secret.jpg`),checkoutLocator(`${room}/completion/%2e%2e.jpg`),checkoutLocator(`${room}/completion/${file}.svg`)]){
      setLocator(row);
      expect((await GET(checkoutRequest())).status).toBe(404);
    }
    expect(h.download).not.toHaveBeenCalled();
  });
  it("streams only the exact private archived original after both UTMSPACE scope checks, never redirects",async()=>{
    setMeta([{id:originalId,kind:"original",created_at:timestamp,reference:complaint}]);
    const drive="https://drive.google.com/open?id=abcdefghijklmnopQRSTUVwxYZ_123456";
    const locate=(external_url:string)=>({id:originalId,kind:"original",reference:complaint,bucket:null,storage_path:null,external_url});
    const bytes=await sharp({create:{width:4,height:4,channels:3,background:"red"}}).jpeg().toBuffer();
    const sha=createHash("sha256").update(bytes).digest("hex");
    const path=`${room}/abcdefghijklmnopQRSTUVwxYZ_123456/${sha}.jpg`;
    const q=(data:unknown)=>{const b={select:vi.fn(),eq:vi.fn(),maybeSingle:vi.fn().mockResolvedValue({data,error:null})};b.select.mockReturnValue(b);b.eq.mockReturnValue(b);return b;};
    h.table.mockImplementation((t:string)=>q(t==="complaints"?{id:room,source:"google_form",photo_url:drive}:{mime_type:"image/jpeg",storage_path:path,sha256:sha,byte_size:bytes.length}));
    h.download.mockResolvedValue({data:new Blob([new Uint8Array(bytes)],{type:"image/jpeg"}),error:null});
    setLocator(locate(drive));
    const response=await GET(defectRequest(originalId));
    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();
    expect(response.headers.get("Content-Type")).toBe("image/jpeg");
    expect(h.from).toHaveBeenLastCalledWith("complaint-original-photos");
    h.download.mockClear();
    for(const invalid of ["https://drive.google.com.evil.test/open?id=abcdefghijklmnopqrstuvwxyz","https://drive.google.com/open?id=abcdefghijklmnopqrstuvwxyz&x=1","http://drive.google.com/open?id=abcdefghijklmnopqrstuvwxyz","https://drive.google.com@evil.test/open?id=abcdefghijklmnopqrstuvwxyz","https://drive.google.com/file/d/abcdefghijklmnopqrstuvwxyz","https://evil.test/secret"]){
      setLocator(locate(invalid));expect((await GET(defectRequest(originalId))).status).toBe(404);
    }
    expect(h.download).not.toHaveBeenCalled();
  });
  it("blocks wrong bucket, malformed locator, overlong path, and non-image bytes",async()=>{
    setMeta([validJobMeta]);
    for(const row of [{...jobLocator(),bucket:"checkout-evidence"},{...jobLocator(),id:file},{...jobLocator(),reference:"KLGCR-JOB-2026-0002"},jobLocator(`${room}/completion/${"a".repeat(1000)}.jpg`),jobLocator(`${room}/completion/${file}.pdf`),jobLocator(`${room}/completion/../${file}.jpg`)]){
      setLocator(row);
      expect((await GET(defectRequest())).status).toBe(404);
    }
    expect(h.download).not.toHaveBeenCalled();
    setLocator(jobLocator());
    h.download.mockResolvedValue({data:new Blob(["<html>not an image</html>"],{type:"image/jpeg"}),error:null});
    expect((await GET(defectRequest())).status).toBe(404);
    h.download.mockResolvedValue({data:new Blob([await jpg.arrayBuffer()],{type:"text/html"}),error:null});
    expect((await GET(defectRequest())).status).toBe(404);
    h.download.mockResolvedValue({data:null,error:{message:"private detail"}});
    expect(await (await GET(defectRequest())).text()).toBe("Photo unavailable.");
    expect(await isSafeUtmspacePhoto(new Blob([new Uint8Array(10*1024*1024+1)],{type:"image/jpeg"}),"image/jpeg")).toBe(false);
  });
});

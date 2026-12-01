// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
const mocks=vi.hoisted(()=>({profile:vi.fn(),ensure:vi.fn(),retry:vi.fn()}));
vi.mock("@/lib/auth",()=>({getSessionProfile:mocks.profile}));
vi.mock("@/lib/utility-months",()=>({ensureUtilityMonth:mocks.ensure}));
vi.mock("@/lib/utility-photo-retry",()=>({retryUtilityMeterPhoto:mocks.retry}));
import {POST} from "./route";
const input={period:"2026-12",accountId:"a",meterId:"e",requestId:"00000000-0000-0000-0000-000000000001"};
function post(value:unknown=input,origin="https://example.com") {return new NextRequest("https://example.com/api/utility-photos/retry",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(value)});}
beforeEach(()=>{
 process.env.VERCEL_ENV="production";process.env.KLGCR_BILLING_PREVIEW_ENABLED="1";
 mocks.profile.mockReset().mockResolvedValue({id:"actor",role:"admin",is_active:true});mocks.ensure.mockReset().mockResolvedValue(undefined);mocks.retry.mockReset().mockResolvedValue({status:"read",reading:55,revision:3});
});
it.each([null,{id:"actor",role:"management_viewer",is_active:true},{id:"actor",role:"maintenance_staff",is_active:true},{id:"actor",role:"admin",is_active:false}])("denies unauthorized retry callers before any meter read %j",async profile=>{
 mocks.profile.mockResolvedValue(profile);expect((await POST(post())).status).toBe(403);expect(mocks.ensure).not.toHaveBeenCalled();expect(mocks.retry).not.toHaveBeenCalled();
});
it("validates same origin, strict identifiers, idempotency key and small request size",async()=>{
 expect((await POST(post(input,"https://evil.example"))).status).toBe(403);
 expect((await POST(post({...input,requestId:"bad"}))).status).toBe(400);
 expect((await POST(post({...input,photo:"new photo"}))).status).toBe(400);
 expect((await POST(post({...input,accountId:"x".repeat(2000)}))).status).toBe(413);
 expect(mocks.ensure).not.toHaveBeenCalled();expect(mocks.retry).not.toHaveBeenCalled();
});
it("returns an unconfirmed reading and private cache policy from the saved evidence",async()=>{
 const response=await POST(post());expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
 expect(await response.json()).toMatchObject({status:"read",reading:55,message:expect.stringContaining("before confirming")});
 expect(mocks.ensure).toHaveBeenCalledTimes(1);expect(mocks.retry).toHaveBeenCalledWith(input,"actor");
});
it.each([["kept",200],["pending",200],["unavailable",200],["superseded",200],["retry_limit",200],["month_changed",409],["request_mismatch",409],["meter_missing",404],["photo_missing",404]])("reports the safe retry outcome %s",async(status,http)=>{
 mocks.retry.mockResolvedValue({status,errorCode:"budget"});const response=await POST(post());expect(response.status).toBe(http);expect(await response.json()).toMatchObject({status,message:expect.any(String)});
});
it("keeps storage failures distinct from completed reads",async()=>{
 mocks.retry.mockRejectedValue(Error("private storage detail"));const response=await POST(post());expect(response.status).toBe(503);expect(await response.text()).not.toContain("private storage detail");
});

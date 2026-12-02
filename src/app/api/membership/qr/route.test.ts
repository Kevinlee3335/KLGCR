// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
const {encode}=vi.hoisted(()=>({encode:vi.fn()}));
vi.mock("qrcode",()=>({default:{toBuffer:encode}}));
import {GET} from "./route";
import {PRODUCTION_APP_ORIGIN} from "@/lib/app-origin";
beforeEach(()=>{
 vi.clearAllMocks();
 vi.stubEnv("VERCEL_ENV","production");
 vi.stubEnv("NEXT_PUBLIC_APP_URL","http://localhost:3000");
 vi.stubEnv("KLGCR_MEMBERSHIP_ENABLED","true");
 encode.mockResolvedValue(Buffer.from("png-test-bytes"));
});
afterEach(()=>vi.unstubAllEnvs());
it("encodes a usable public registration URL despite an old local setting and local request",async()=>{
 const response=await GET(new NextRequest("http://localhost:3000/api/membership/qr?download=1"));
 expect(response.status).toBe(200);
 expect(response.headers.get("content-type")).toBe("image/png");
 expect(response.headers.get("content-disposition")).toContain("KLGCR-membership-QR.png");
 expect(encode).toHaveBeenCalledWith(PRODUCTION_APP_ORIGIN+"/membership/register",expect.objectContaining({type:"png"}));
});
it("keeps each card reference on the public website",async()=>{
 const id="11111111-1111-4111-8111-111111111111";
 await GET(new NextRequest("https://klgcr-maintenance-system.vercel.app/api/membership/qr?card="+id));
 expect(encode).toHaveBeenCalledWith(PRODUCTION_APP_ORIGIN+"/membership/card/"+id,expect.any(Object));
});

// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { middleware } from "@/middleware";
import { getSessionProfile } from "./auth";
import { profileLookupHeader } from "./supabase/session";
import { isUtmspaceCheckoutReference, utmspaceRouteAllowed } from "./utmspace-access";

const mocks = vi.hoisted(() => ({
  claims: vi.fn(),
  user: vi.fn(),
  profile: vi.fn(),
  middlewareRole: vi.fn(),
  requestHeaders: new Headers(),
}));
vi.mock("next/headers", () => ({ headers: async () => mocks.requestHeaders }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: mocks.user },
    from: () => ({ select: () => ({ eq: (_field: string, id: string) => ({ single: () => mocks.profile(id) }) }) }),
  }),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: { cookies: unknown }) => ({
    auth: { getClaims: () => mocks.claims(options.cookies) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.middlewareRole }) }) }),
  }),
}));

const profile = {
  id: "owner", role: "admin", is_active: true, deleted_at: null,
  profile_blocks: [{ blocks: { code: "A", name: "Block A" } }, { blocks: null }],
};
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture");
  mocks.requestHeaders.set(profileLookupHeader, profile.id);
  mocks.claims.mockResolvedValue({ data: { claims: { sub: profile.id } } });
  mocks.user.mockResolvedValue({ data: { user: { id: profile.id } } });
  mocks.profile.mockResolvedValue({ data: profile });
  mocks.middlewareRole.mockResolvedValue({ data: profile });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("starts the scoped profile read while Auth is still checking, and waits for Auth", async () => {
  const auth = Promise.withResolvers<unknown>();
  mocks.user.mockReturnValueOnce(auth.promise);
  const result = getSessionProfile();
  await vi.waitFor(() => expect(mocks.profile).toHaveBeenCalledWith("owner"));
  auth.resolve({ data: { user: null }, error: { message: "Session ended" } });
  expect(await result).toBeNull();
});

it("keeps profile block access and performs a fresh lookup when the hint is absent or stale", async () => {
  mocks.requestHeaders.delete(profileLookupHeader);
  expect(await getSessionProfile()).toMatchObject({ id: "owner", blocks: [{ code: "A", name: "Block A" }] });
  mocks.requestHeaders.set(profileLookupHeader, "old");
  mocks.profile.mockResolvedValueOnce({ data: { ...profile, id: "old", role: "cleaner" } });
  expect(await getSessionProfile()).toMatchObject({ id: "owner", role: "admin" });
  expect(mocks.profile.mock.calls.map(([id]) => id)).toEqual(["owner", "old", "owner"]);
});

it.each([{ is_active: false }, { deleted_at: "2026-12-01" }, { id: "other" }])("rejects a mismatched or inactive record %j", async fields => {
  mocks.profile.mockResolvedValueOnce({ data: { ...profile, ...fields } });
  expect(await getSessionProfile()).toBeNull();
});

function request(path: string) {
  return new NextRequest("https://example.test" + path, { headers: { [profileLookupHeader]: "old" } });
}

it("overwrites the incoming hint and forwards refreshed cookies without exposing it as a response header", async () => {
  mocks.claims.mockImplementationOnce(async cookies => {
    cookies.setAll([{ name: "refreshed", value: "ok", options: { path: "/" } }]);
    return { data: { claims: { sub: "owner" } } };
  });
  const result = await middleware(request("/admin"));
  expect(result.headers.get("x-middleware-request-" + profileLookupHeader)).toBe("owner");
  expect(result.headers.has(profileLookupHeader)).toBe(false);
  expect(result.headers.get("x-middleware-request-cookie")).toContain("refreshed=ok");
  expect(result.cookies.get("refreshed")?.value).toBe("ok");
  expect(result.headers.get("cache-control")).toBe("private, no-store");
});

it.each([["checkout_viewer", "/checkout-summary"], ["gym_patrol", "/gym"]])("keeps %s redirects and API denials", async (role, home) => {
  mocks.middlewareRole.mockResolvedValue({ data: { ...profile, role } });
  expect((await middleware(request("/admin"))).headers.get("location")).toBe("https://example.test" + home);
  expect((await middleware(request("/api/documents/library"))).status).toBe(403);
});

it("strips hints on a request without verified claims and preserves the login redirect", async () => {
  mocks.claims.mockResolvedValue({ data: null });
  expect((await middleware(request("/login"))).headers.get("x-middleware-request-" + profileLookupHeader)).toBeNull();
  expect((await middleware(request("/admin"))).headers.get("location")).toBe("https://example.test/login?next=%2Fadmin");
});

it("keeps the Block A & B portal exact-path and method restricted, including direct URLs",async()=>{
  mocks.middlewareRole.mockResolvedValue({ data: { ...profile, role:"utmspace_viewer" } });
  for(const path of ["/utmspace","/utmspace/jobs?block=B","/utmspace/activity?metric=new_complaints","/utmspace/activity?metric=in_progress","/utmspace/defect?kind=job&reference=KLGCR-JOB-2026-0412&context=maintenance_jobs","/utmspace/checkouts","/utmspace/summary","/account","/checkout-ab-inspection.html?summary=1","/checkout-imported-reports.js","/checkout-imported-reports.css"]){
    const response=await middleware(request(path));
    expect(response.headers.get("location"),path).toBeNull();
    expect(response.headers.get("cache-control"),path).toBe("private, no-store");
  }
  for(const path of ["/admin","/admin/jobs","/admin/checkouts/inspection","/staff","/documents","/checkout-summary","/checkout-ab-inspection.html","/checkout-cd-inspection.html?summary=1","/utmspace/unknown","/utmspace/activity/unknown","/utmspace/activity.json","/utmspace/activity-private","/utmspace/defect/unknown","/utmspace/defect.json","/utmspace/defect-private"]){
    expect((await middleware(request(path))).headers.get("location"),path).toBe("https://example.test/utmspace");
  }
  for(const path of ["/api/daily-briefing","/api/push/subscribe","/api/documents/library","/api/finance","/api/billing-preview","/api/private/some.png"]){
    expect((await middleware(request(path))).status,path).toBe(403);
  }
  for(const path of ["/utmspace","/utmspace/jobs","/utmspace/activity","/utmspace/defect","/utmspace/checkouts","/utmspace/summary","/account","/admin/users","/api/daily-briefing"]){
    expect((await middleware(new NextRequest("https://example.test"+path,{method:"POST"}))).status,path).toBe(403);
  }
  for(const path of ["/api/auth/sync-session","/utmspace/logout"]){
    expect((await middleware(new NextRequest("https://example.test"+path,{method:"POST"}))).headers.get("location"),path).toBeNull();
  }
});

it("fails closed when a signed-in portal subject is disabled or the role lookup is unavailable",async()=>{
  mocks.middlewareRole.mockResolvedValue({ data: { ...profile, role:"utmspace_viewer", is_active:false } });
  expect((await middleware(request("/utmspace"))).headers.get("location")).toBe("https://example.test/login?logout=1");
  expect((await middleware(request("/utmspace/activity?metric=new_complaints"))).headers.get("location")).toBe("https://example.test/login?logout=1");
  expect((await middleware(request("/utmspace/defect?kind=job&reference=KLGCR-JOB-2026-0412&context=maintenance_jobs"))).headers.get("location")).toBe("https://example.test/login?logout=1");
  expect((await middleware(request("/api/finance"))).status).toBe(403);
  mocks.middlewareRole.mockResolvedValue({ data: { ...profile, role:"utmspace_viewer", deleted_at:"2026-12-01" } });
  expect((await middleware(request("/utmspace/defect?kind=job&reference=KLGCR-JOB-2026-0412&context=maintenance_jobs"))).headers.get("location")).toBe("https://example.test/login?logout=1");
  mocks.middlewareRole.mockResolvedValue({ data:null,error:{message:"Timed out"} });
  expect((await middleware(request("/api/push/subscribe"))).status).toBe(503);
  expect((await middleware(request("/utmspace/defect?kind=job&reference=KLGCR-JOB-2026-0412&context=maintenance_jobs"))).status).toBe(503);
});

it("requires an Auth session for the new portal",async()=>{
  mocks.claims.mockResolvedValue({ data:null });
  for (const path of ["/utmspace","/utmspace/jobs","/utmspace/activity","/utmspace/defect","/utmspace/checkouts","/utmspace/summary"]){
    expect((await middleware(request(path))).headers.get("location")).toBe("https://example.test/login?next="+encodeURIComponent(path));
  }
});

it("accepts only exact read methods on the portal activity and defect pages", async()=>{
  mocks.middlewareRole.mockResolvedValue({ data: { ...profile, role:"utmspace_viewer" } });
  for (const path of ["/utmspace/activity?metric=new_complaints", "/utmspace/defect?kind=complaint&reference=KLGCR-CMP-2026-0583&context=new_complaints"]) {
    const url = "https://example.test"+path;
    expect((await middleware(new NextRequest(url,{method:"HEAD"}))).headers.get("location"),path).toBeNull();
    for(const method of ["POST","PUT","PATCH","DELETE","OPTIONS"]){
      expect((await middleware(new NextRequest(url,{method}))).status,method+" "+path).toBe(403);
    }
  }
});

it.each([["checkout_viewer", "/checkout-summary"], ["gym_patrol", "/gym"]])("does not expand %s access through the portal activity and defect routes", async(role,home)=>{
  mocks.middlewareRole.mockResolvedValue({ data: { ...profile, role } });
  expect((await middleware(request("/utmspace/activity?metric=new_complaints"))).headers.get("location")).toBe("https://example.test"+home);
  expect((await middleware(request("/utmspace/defect?kind=complaint&reference=KLGCR-CMP-2026-0583&context=new_complaints"))).headers.get("location")).toBe("https://example.test"+home);
});

const checkoutDetailRef = "KLGCR-COR-0C962ED3";
const checkoutDetailPath = `/utmspace/checkouts/${checkoutDetailRef}`;

it("allows only GET/HEAD on a single canonical checkout detail path",async()=>{
  mocks.middlewareRole.mockResolvedValue({data:{...profile,role:"utmspace_viewer"}});
  expect(isUtmspaceCheckoutReference(checkoutDetailRef)).toBe(true);
  for(const method of ["GET","HEAD"]){
    const response=await middleware(new NextRequest("https://example.test"+checkoutDetailPath,{method}));
    expect(response.headers.get("location"),method).toBeNull();
    expect(response.headers.get("cache-control"),method).toBe("private, no-store");
  }
  for(const method of ["POST","PUT","PATCH","DELETE","OPTIONS"]){
    expect((await middleware(new NextRequest("https://example.test"+checkoutDetailPath,{method}))).status,method).toBe(403);
  }
  for(const suffix of ["COR-0C962ED3","klgcr-cor-0c962ed3","KLGCR-COR-0C962ED","KLGCR-COR-0C962ED3A","KLGCR-COR-0C962EDX","00000000-0000-4000-8000-000000000001","KLGCR-COR-0C962ED3.json","KLGCR-COR-0C962ED3/edit","KLGCR-COR-0C962ED3%2Fedit","KLGCR-COR-0C962ED3%0A","%4BLGCR-COR-0C962ED3","KLGCR-COR-0C962ED3\n"]){
    expect(isUtmspaceCheckoutReference(suffix),suffix).toBe(false);
    const path=`/utmspace/checkouts/${suffix}`;
    expect(utmspaceRouteAllowed(path,"GET"),suffix).toBe(false);
    // A URL parser strips a literal trailing newline; test the exact helper
    // above rather than mistaking the parser's normalized valid path for it.
    if(!suffix.endsWith("\n"))expect((await middleware(request(path))).headers.get("location"),suffix).toBe("https://example.test/utmspace");
  }
  expect(utmspaceRouteAllowed(checkoutDetailPath+"/","GET")).toBe(false);
  expect((await middleware(request("/admin/checkouts/"+checkoutDetailRef))).headers.get("location")).toBe("https://example.test/utmspace");
});

it("requires a verified active dedicated viewer for checkout detail; existing legacy viewers do not gain access",async()=>{
  mocks.claims.mockResolvedValueOnce({data:null});
  expect((await middleware(request(checkoutDetailPath))).headers.get("location")).toBe("https://example.test/login?next="+encodeURIComponent(checkoutDetailPath));
  for(const state of [{is_active:false},{deleted_at:"2026-12-01"}]){
    mocks.middlewareRole.mockResolvedValueOnce({data:{...profile,role:"utmspace_viewer",...state}});
    expect((await middleware(request(checkoutDetailPath))).headers.get("location")).toBe("https://example.test/login?logout=1");
  }
  mocks.middlewareRole.mockResolvedValueOnce({data:null,error:{message:"Timed out"}});
  expect((await middleware(request(checkoutDetailPath))).status).toBe(503);
  for(const [role,home] of [["checkout_viewer","/checkout-summary"],["gym_patrol","/gym"]]){
    mocks.middlewareRole.mockResolvedValueOnce({data:{...profile,role}});
    expect((await middleware(request(checkoutDetailPath))).headers.get("location"),role).toBe("https://example.test"+home);
  }
});

vi.mock("@/lib/document-review-notifications",()=>({dispatchDocumentReviewPushes:vi.fn().mockResolvedValue(undefined)}));
vi.mock("@/lib/utility-months",()=>({ensureUtilityMonth:vi.fn().mockResolvedValue(undefined)}));
vi.mock("next/server",async importOriginal=>({...await importOriginal<typeof import("next/server")>(),after:(fn:()=>Promise<void>)=>void fn()}));
import { beforeEach,describe,it,expect,vi } from "vitest";
import { NextRequest } from "next/server";
const mocks=vi.hoisted(()=>({profile:null as null|{id:string;role:string;full_name:string},db:vi.fn(),admin:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:async()=>mocks.profile}));
vi.mock('@/lib/supabase/server',()=>({createClient:mocks.db}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:mocks.admin}));
beforeEach(() => mocks.admin.mockReset());
import { documentReviewers } from "@/lib/document-review-status";
import { GET,POST } from './route';
describe('billing preview authorization',()=>{
 beforeEach(()=>{vi.stubEnv('BILLING_DISABLED','false');vi.stubEnv('VERCEL_ENV','preview');vi.stubEnv('VERCEL_GIT_COMMIT_REF','feature/rental-utility-billing-test');mocks.profile=null;mocks.db.mockClear()});
 it.each([null,'cleaner','maintenance_staff'])('denies profile %s before database access',async role=>{mocks.profile=role?{id:'test',role,full_name:'Test'}:null;expect((await GET(new NextRequest('https://example.test/api/billing-preview'))).status).toBe(403);expect(mocks.db).not.toHaveBeenCalled()});
 it('supports an explicit module disable switch',async()=>{vi.stubEnv('BILLING_DISABLED','true');mocks.profile={id:'test',role:'admin',full_name:'Test'};expect((await GET(new NextRequest('https://example.test/api/billing-preview'))).status).toBe(403);expect(mocks.db).not.toHaveBeenCalled()});
 it.each(['admin','management_viewer'])('rejects cross-origin writes for %s',async role=>{mocks.profile={id:'test',role,full_name:'Test'};const req=new NextRequest('https://example.test/api/billing-preview',{method:'POST',headers:{origin:'https://other.test'},body:'{}'});expect((await POST(req)).status).toBe(403);expect(mocks.db).not.toHaveBeenCalled()});
});
describe('billing read failures',()=>{beforeEach(()=>vi.stubEnv('BILLING_DISABLED','false'));
 it('returns JSON when stored meter fields are incomplete',async()=>{vi.stubEnv('VERCEL_ENV','preview');vi.stubEnv('VERCEL_GIT_COMMIT_REF','feature/rental-utility-billing-test');mocks.profile={id:'test',role:'admin',full_name:'Test'};mocks.db.mockResolvedValue({from:()=>({select(){return this},is(){return this},eq(){return this},order(){return this},single:async()=>({data:{config:{utilityAccounts:[{meters:[{photo:'data:image/jpeg;base64,YQ=='}]}]},revision:1},error:null}),limit:async()=>({data:[],error:null})})});const response=await GET(new NextRequest('https://example.test/api/billing-preview'));expect(response.status).toBe(422);expect((await response.json()).error).toMatch(/repair/)});
 it('returns JSON when database access throws',async()=>{mocks.db.mockRejectedValueOnce(Error('Connection unavailable'));const response=await GET(new NextRequest('https://example.test/api/billing-preview'));expect(response.status).toBe(503);expect((await response.json()).error).toMatch(/load billing/)});
});
describe('deferred meter photos',()=>{
 async function setup(){vi.stubEnv('VERCEL_ENV','preview');vi.stubEnv('VERCEL_GIT_COMMIT_REF','feature/rental-utility-billing-test');mocks.profile={id:'test',role:'admin',full_name:'Test'};const {configSchema,defaultBillingConfig}=await import('@/lib/billing-preview');const fixture=(await import('@/lib/billing-preview-fixture.json')).default;const config=configSchema.parse({...defaultBillingConfig,...fixture});config.utilityAccounts[0].meters[0].photo='data:image/jpeg;base64,YQ==';config.utilityAccounts[0].meters[0].previousPhoto='data:image/jpeg;base64,Yg==';return config}
 it('omits photo bytes initially and returns them only when requested',async()=>{const config=await setup();mocks.db.mockResolvedValue({from:()=>({select(){return this},is(){return this},eq(){return this},order(){return this},single:async()=>({data:{config,revision:1},error:null}),limit:async()=>({data:[],error:null})})});const first=await(await GET(new NextRequest('https://example.test/api/billing-preview'))).json();expect(first.photosLoaded).toBe(false);expect(first.config.utilityAccounts[0].meters[0].photo).toBeUndefined();const full=await(await GET(new NextRequest('https://example.test/api/billing-preview?photos=1'))).json();expect(full.photosLoaded).toBe(true);expect(full.config.utilityAccounts[0].meters[0].photo).toBe('data:image/jpeg;base64,YQ==')});
 it('preserves both photos when saving metadata before loading photos',async()=>{const original=await setup();const incoming=structuredClone(original);delete incoming.utilityAccounts[0].meters[0].photo;delete incoming.utilityAccounts[0].meters[0].previousPhoto;incoming.tenants[0].rent=900;let written:{config:import("@/lib/billing-preview").BillingConfig}|undefined;mocks.db.mockResolvedValue({from:()=>({select(){return this},is(){return this},eq(){return this},single:async()=>({data:{config:original},error:null}),update(v:unknown){written=v as {config:import("@/lib/billing-preview").BillingConfig};return this},maybeSingle:async()=>({data:{revision:2},error:null})})});const response=await POST(new NextRequest('https://example.test/api/billing-preview',{method:'POST',headers:{origin:'https://example.test'},body:JSON.stringify({action:'save',config:incoming,preservePhotos:true,revision:1})}));expect(response.status).toBe(200);expect(written!.config.tenants[0].rent).toBe(900);expect(written!.config.utilityAccounts[0].meters[0].photo).toBe('data:image/jpeg;base64,YQ==');expect(written!.config.utilityAccounts[0].meters[0].previousPhoto).toBe('data:image/jpeg;base64,Yg==')});
 it('replaces only the selected meter photo and keeps the other evidence by account',async()=>{
  const original=await setup();
  const first=original.utilityAccounts[0], second=original.utilityAccounts[1];
  second.meters[0].id=first.meters[0].id;
  second.meters[0].photo='data:image/jpeg;base64,Yw==';
  const {stripBillingMeterPhotos}=await import('@/lib/billing-meter-photo');
  const incoming=stripBillingMeterPhotos(original);
  incoming.utilityAccounts[0].meters[0].previousPhoto='data:image/jpeg;base64,ZA==';
  incoming.utilityAccounts[1].meters[0].photo='data:image/jpeg;base64,ZQ==';
  let written:typeof original|undefined;
  mocks.db.mockResolvedValue({from:()=>({
   select(){return this},is(){return this},eq(){return this},
   single:async()=>({data:{config:original},error:null}),
   update(value:{config:typeof original}){written=value.config;return this},
   maybeSingle:async()=>({data:{revision:2},error:null}),
  })});
  const response=await POST(new NextRequest('https://example.test/api/billing-preview',{
   method:'POST',headers:{origin:'https://example.test'},body:JSON.stringify({
    action:'save_meter_photo',config:incoming,revision:1,
    target:{accountId:first.id,meterId:first.meters[0].id,side:'previousPhoto'},
   }),
  }));
  expect(response.status).toBe(200);
  expect(written?.utilityAccounts[0].meters[0]).toMatchObject({
   photo:'data:image/jpeg;base64,YQ==',previousPhoto:'data:image/jpeg;base64,ZA==',
  });
  expect(written?.utilityAccounts[1].meters[0].photo).toBe('data:image/jpeg;base64,Yw==');
 });
});

describe('confirmed utilities submission',()=>{
 it('uses the live Malaysia date and schedules reviewer notifications only after the pack is saved',async()=>{
  const {dispatchDocumentReviewPushes}=await import('@/lib/document-review-notifications');
  const {configSchema,defaultBillingConfig,malaysiaClock}=await import('@/lib/billing-preview');
  const config=configSchema.parse({...defaultBillingConfig,...(await import('@/lib/billing-preview-fixture.json')).default});
  config.utilityAccounts.forEach(a=>a.meters.forEach(m=>{m.confirmed=true}));
  let inserted:Record<string,unknown>|undefined;
  mocks.profile={id:'test',role:'admin',full_name:'Kevin'};
  mocks.db.mockResolvedValue({from:(table:string)=>({select(){return this},is(){return this},eq(){return this},insert(value:Record<string,unknown>){inserted=value;return this},maybeSingle:async()=>({data:null,error:null}),single:async()=>({data:table==='billing_preview_settings'?{config,revision:6}:{id:'saved-pack'},error:null})})});
  const response=await POST(new NextRequest('https://example.test/api/billing-preview',{method:'POST',headers:{origin:'https://example.test'},body:JSON.stringify({action:'submit',kind:'utility',period:config.utilityPeriod,revision:6})}));
  expect(response.status).toBe(200);expect(inserted?.issue_date).toBe(malaysiaClock().date);
  expect(await response.json()).toMatchObject({id:'saved-pack',reviewStatus:'Pending Fikri or Kevin Verification'});
  expect(dispatchDocumentReviewPushes).toHaveBeenCalledWith('saved-pack');
 });
 it('checks the exact saved reading revision before generating a Utilities pack',async()=>{
  const {configSchema,defaultBillingConfig}=await import('@/lib/billing-preview');
  const config=configSchema.parse({...defaultBillingConfig,...(await import('@/lib/billing-preview-fixture.json')).default});
  const insert=vi.fn();const select=vi.fn();mocks.profile={id:'test',role:'admin',full_name:'Kevin'};
  mocks.db.mockResolvedValue({from:()=>({select(columns:string){select(columns);return this},is(){return this},eq(){return this},maybeSingle:async()=>({data:null,error:null}),single:async()=>({data:{config,revision:9},error:null}),insert})});
  const response=await POST(new NextRequest('https://example.test/api/billing-preview',{method:'POST',headers:{origin:'https://example.test'},body:JSON.stringify({action:'submit',kind:'utility',period:config.utilityPeriod,revision:8})}));
  expect(response.status).toBe(409);expect((await response.json()).error).toMatch(/changed the readings after saving/);expect(select).toHaveBeenCalledWith('config,revision');expect(insert).not.toHaveBeenCalled();
 });
 it('uses a previously created Utilities pack instead of creating a duplicate after a lost response',async()=>{
  mocks.profile={id:'test',role:'admin',full_name:'Kevin'};const insert=vi.fn();
  mocks.db.mockResolvedValue({from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{id:'existing-pack'},error:null}),insert})});
  const response=await POST(new NextRequest('https://example.test/api/billing-preview',{method:'POST',headers:{origin:'https://example.test'},body:JSON.stringify({action:'submit',kind:'utility',period:'2026-11',revision:7})}));
  expect(response.status).toBe(200);expect(await response.json()).toEqual({ok:true,existing:true,id:'existing-pack'});expect(insert).not.toHaveBeenCalled();
 });
 it('rejects unconfirmed meters before creating any invoice pack',async()=>{
  const {configSchema,defaultBillingConfig}=await import('@/lib/billing-preview');
  const config=configSchema.parse({...defaultBillingConfig,...(await import('@/lib/billing-preview-fixture.json')).default});
  config.utilityAccounts[0].meters[0].confirmed=false;
  const insert=vi.fn();mocks.profile={id:'test',role:'admin',full_name:'Kevin'};
  mocks.db.mockResolvedValue({from:()=>({select(){return this},is(){return this},eq(){return this},maybeSingle:async()=>({data:null,error:null}),single:async()=>({data:{config},error:null}),insert})});
  const response=await POST(new NextRequest('https://example.test/api/billing-preview',{method:'POST',headers:{origin:'https://example.test'},body:JSON.stringify({action:'submit',kind:'utility',period:config.utilityPeriod})}));
  expect(response.status).toBe(400);expect((await response.json()).error).toMatch(/confirm every meter/);expect(insert).not.toHaveBeenCalled();
 });
});

describe("on-demand billing views", () => {
 const packId = "8bd6ec77-c15c-4c2a-9b09-e4ba8295d0bf";
 const otherPackId = "ea7c45ca-4d9f-4fe2-8947-d8a05336cf57";
 const photo = "data:image/jpeg;base64,YQ==";
 const previousPhoto = "data:image/jpeg;base64,Yg==";
 const otherPhoto = "data:image/jpeg;base64,Yw==";
 const signature = { strokes: [[[0.2, 0.2], [0.5, 0.7]]] };
 const fields = { id: packId, kind: "utility", period: "2026-11", issue_date: "2026-11-11", total: 38 };
 const mail = { run_id: packId, status: "sent", sent_at: "2026-11-11T01:30:00Z", error: null };

 function request(query: string) {
  return new NextRequest(`https://example.test/api/billing-preview?${query}`);
 }

 async function setup() {
  vi.stubEnv("BILLING_DISABLED", "false");
  mocks.profile = { id: "another-admin", role: "admin", full_name: "Kevin" };
  const { configSchema, defaultBillingConfig } = await import("@/lib/billing-preview");
  const fixture = (await import("@/lib/billing-preview-fixture.json")).default;
  const config = configSchema.parse({ ...defaultBillingConfig, ...fixture, utilityPeriod: "2026-11" });
  const [first, second] = config.utilityAccounts;
  Object.assign(first.meters[0], { photo, previousPhoto });
  second.meters[0].photo = otherPhoto;
  return { config, first, second };
 }

 it.each(["admin","management_viewer"])("reads only the selected Rental status under %s RLS",async role=>{
  await setup();
  mocks.profile={id:"reader",role,full_name:"Reader"};
  const {BILLING_APPROVER_ID}=await import("@/lib/billing-approval");
  const filters:unknown[][]=[];
  const select=vi.fn();
  const from=vi.fn((table:string)=>table==="billing_preview_runs"?{
   select(columns:string){select(columns);return this},
   is(key:string,value:unknown){filters.push([key,value]);return this},
   eq(key:string,value:string){filters.push([key,value]);return this},
   maybeSingle:async()=>({data:{...fields,kind:"rental",created_by_label:"Automatic monthly rental"},error:null}),
  }:{
   select(){return this},eq(){return this},
   in:async()=>({data:table==="billing_run_approvals"?[{run_id:packId,approved_by_user:BILLING_APPROVER_ID,approved_at:"2026-11-11T01:20:00Z",signature}]:
    table==="document_verifications"?[{document_id:packId,entries:[{user_id:documentReviewers[0].id}]}]:[mail],error:null}),
  });
  mocks.db.mockResolvedValue({from});
  const response=await GET(request("view=rental-status&period=2026-11"));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(filters).toEqual([["historical_balance",null],["kind","rental"],["period","2026-11"]]);
  expect(select).toHaveBeenCalledExactlyOnceWith("id,kind,period,issue_date,created_at,total,created_by_label:snapshot->>createdBy");
  expect(await response.json()).toEqual({run:{...fields,kind:"rental",automatic:true,verifiedCount:1,verifiedBy:[documentReviewers[0].id],approved:true,mail}});
  expect(mocks.admin).not.toHaveBeenCalled();
 });
 it.each(["admin","management_viewer"])("reads only the selected Utilities summary under %s RLS",async role=>{
  await setup();mocks.profile={id:"reader",role,full_name:"Reader"};
  const filters:unknown[][]=[];const select=vi.fn();
  mocks.db.mockResolvedValue({from:(table:string)=>table==="billing_preview_runs"?{
   select(columns:string){select(columns);return this},is(key:string,value:unknown){filters.push([key,value]);return this},
   eq(key:string,value:string){filters.push([key,value]);return this},maybeSingle:async()=>({data:fields,error:null}),
  }:{select(){return this},eq(){return this},in:async()=>({data:[],error:null})}});
  const response=await GET(request("view=utility-status&period=2026-11"));
  expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("no-store");
  expect(filters).toEqual([["historical_balance",null],["kind","utility"],["period","2026-11"]]);
  expect(select).toHaveBeenCalledExactlyOnceWith("id,kind,period,issue_date,created_at,total");
  expect(await response.json()).toEqual({run:{...fields,verifiedCount:0,verifiedBy:[],approved:false,mail:null}});
  expect(mocks.admin).not.toHaveBeenCalled();
 });
 it("distinguishes missing and failed utility status reads, with no unauthorized access",async()=>{
  await setup();const runRead=vi.fn().mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:null,error:{code:"42501"}});
  mocks.db.mockClear().mockResolvedValue({from:()=>({select(){return this},is(){return this},eq(){return this},maybeSingle:runRead})});
  expect((await GET(request("view=utility-status&period=2026-13"))).status).toBe(400);
  expect(mocks.db).not.toHaveBeenCalled();
  expect(await(await GET(request("view=utility-status&period=2027-01"))).json()).toEqual({run:null});
  expect((await GET(request("view=utility-status&period=2027-01"))).status).toBe(503);
  mocks.profile={id:"maintenance",role:"maintenance_staff",full_name:"Staff"};
  expect((await GET(request("view=utility-status&period=2027-01"))).status).toBe(403);expect(runRead).toHaveBeenCalledTimes(2);
 });
 it("distinguishes a missing rental pack from a database error; rejects invalid dates and unauthorized reads",async()=>{
  await setup();
  const runRead=vi.fn().mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:null,error:{code:"42501"}});
  mocks.db.mockClear().mockResolvedValue({from:()=>({select(){return this},is(){return this},eq(){return this},maybeSingle:runRead})});
  expect((await GET(request("view=rental-status&period=2026-13"))).status).toBe(400);
  expect(mocks.db).not.toHaveBeenCalled();
  expect(await(await GET(request("view=rental-status&period=2027-01"))).json()).toEqual({run:null});
  expect((await GET(request("view=rental-status&period=2027-01"))).status).toBe(503);
  mocks.profile={id:"maintenance",role:"maintenance_staff",full_name:"Staff"};
  expect((await GET(request("view=rental-status&period=2027-01"))).status).toBe(403);
  expect(runRead).toHaveBeenCalledTimes(2);
 });
 it("loads all billing settings without requesting any meter evidence or historical packs", async () => {
  const { config } = await setup();
  const {stripBillingMeterPhotos} = await import("@/lib/billing-meter-photo");
  const stripped = stripBillingMeterPhotos(config);
  const {utilityAccounts, ...fields} = stripped;
  const select = vi.fn();
  const rpc = vi.fn().mockResolvedValue({data:{revision:17, period:config.utilityPeriod, utilityAccounts}});
  mocks.admin.mockReturnValue({rpc});
  const from = vi.fn((table: string) => {
   expect(table).toBe("billing_preview_settings");
   return {
    select(columns: string) { select(columns); return this; },
    eq() { return this; },
    single: async () => ({ data: { ...fields, revision: 17 }, error: null }),
   };
  });
  mocks.db.mockResolvedValue({ from });

  const response = await GET(request("view=overview"));
  expect(response.status).toBe(200);
  const overview = await response.json();
  expect(from.mock.calls).toEqual([["billing_preview_settings"]]);
  expect(select).toHaveBeenCalledExactlyOnceWith(["revision", ...Object.keys(fields).map(k => `${k}:config->${k}`)].join(","));
  expect(rpc).toHaveBeenCalledExactlyOnceWith("get_utility_meter_photos",{p_account_id:null,p_meter_id:null});
  expect(overview).toMatchObject({ revision: 17, photosLoaded: false, pendingPackCount: 0 });
  expect(overview.config).toEqual(stripped);
  expect(overview.config.utilityAccounts[0].meters[0].photo).toBeUndefined();
  expect(overview.config.utilityAccounts[0].meters[0].previousPhoto).toBeUndefined();
  expect(overview).not.toHaveProperty("runs");
 });

 it.each(["revision changed", "period changed", "RPC not installed", "old record missing projected metadata"])("uses one coherent authorized row if %s", async reason => {
  const {config} = await setup();
  const {stripBillingMeterPhotos} = await import("@/lib/billing-meter-photo");
  const {utilityAccounts, ...fields} = stripBillingMeterPhotos(config);
  const rpc = vi.fn().mockResolvedValue(reason === "RPC not installed" ? {error:{code:"PGRST202"}} : {
   data:{utilityAccounts, period:reason === "period changed" ? "2026-10" : config.utilityPeriod, revision:reason === "revision changed" ? 7 : 8},
  });
  mocks.admin.mockReturnValue({rpc});
  const columns: string[] = [];
  mocks.db.mockResolvedValue({from:() => ({
   select(projection:string){
    columns.push(projection);
    const data = projection === "config,revision" ? {config,revision:9} : {
     ...fields, time:reason === "old record missing projected metadata" ? null : "06:00", revision:8,
    };
    return {eq:() => ({single:async () => ({data})})};
   },
  })});
  const response = await GET(request("view=overview"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({config:stripBillingMeterPhotos(config),revision:9});
  expect(columns).toHaveLength(2);
  expect(columns[1]).toBe("config,revision");
 });

 it("preserves the caller's billing access checks when the scoped RPC can read a record", async () => {
  const {config} = await setup();
  mocks.admin.mockReturnValue({rpc:vi.fn().mockResolvedValue({data:{period:config.utilityPeriod,revision:8,utilityAccounts:config.utilityAccounts}})});
  mocks.db.mockResolvedValue({from:() => ({
   select(){return this},is(){return this},eq(){return this},single:async () => ({data:null,error:{code:"42501"}}),
  })});
  const response = await GET(request("view=overview"));
  expect(response.status).toBe(503);
  expect(await response.json()).not.toHaveProperty("config");
 });

 it("adds a metadata-only pending count for the billing approver", async () => {
  const { config } = await setup();
  const { BILLING_APPROVER_ID } = await import("@/lib/billing-approval");
  mocks.profile = { id: BILLING_APPROVER_ID, role: "admin", full_name: "James" };
  const count = vi.fn(() => ({ is() { return this; }, then(resolve: (value: unknown) => unknown) { return Promise.resolve({count:3,error:null}).then(resolve); } }));
  mocks.db.mockResolvedValue({ from: (table: string) => table === "billing_preview_runs" ? { select: count } : {
   select() { return this; },
   is() { return this; },
   eq() { return this; },
   single: async () => ({ data: { config, revision: 18 }, error: null }),
  } });

  const response = await GET(request("view=overview"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ pendingPackCount: 3 });
  expect(count).toHaveBeenCalledWith("id,billing_run_approvals!left(run_id)", { head: true, count: "exact" });
 });

 it("reads metadata and workflow state for history without selecting snapshots", async () => {
  await setup();
  const { BILLING_APPROVER_ID } = await import("@/lib/billing-approval");
  const selectRuns = vi.fn((columns: string) => {
   expect(columns).not.toContain("snapshot");
   return {
    is() { return this; },
    order() { return this; },
    limit: async () => ({ data: [fields, { ...fields, id: otherPackId }], error: null }),
   };
  });
  const related: Record<string, unknown[]> = {
   billing_run_approvals: [
    { run_id: packId, approved_by_user: BILLING_APPROVER_ID, approved_at: "2026-11-11T01:20:00Z", signature },
    { run_id: otherPackId, approved_by_user: "another-user", approved_at: "2026-11-11T01:20:00Z", signature },
   ],
   billing_mail_dispatch: [mail],
   document_verifications: [{ document_id: packId, entries: [{ user_id: documentReviewers[0].id }, { user_id: documentReviewers[1].id }] }],
  };
  mocks.db.mockResolvedValue({ from: (table: string) => table === "billing_preview_runs" ? { select: selectRuns } : {
   select() { return this; },
   is() { return this; },
   eq() { return this; },
   in: async () => ({ data: related[table], error: null }),
  } });

  const response = await GET(request("view=history"));
  expect(response.status).toBe(200);
  expect(selectRuns.mock.calls[0][0]).not.toContain("snapshot");
  const { runs } = await response.json();
  expect(runs).toEqual([
   { ...fields, verifiedCount: 2, verifiedBy: documentReviewers.slice(0, 2).map(reviewer => reviewer.id), approved: true, mail },
   { ...fields, id: otherPackId, verifiedCount: 0, verifiedBy: [], approved: false, mail: null },
  ]);
 });

 it.each([
  [`id=${packId}`, [["id", packId]]],
  ["kind=utility&period=2026-11", [["kind", "utility"], ["period", "2026-11"]]],
 ])("loads the selected frozen pack and its recorded signature via %s", async (selector, expectedFilters) => {
  await setup();
  const { BILLING_APPROVER_ID } = await import("@/lib/billing-approval");
  const verifications = [documentReviewers[1], documentReviewers[0]].map(reviewer => ({ user_id: reviewer.id }));
  const approval = {
   run_id: packId, approved_by_user: BILLING_APPROVER_ID, approved_by: "James",
   approved_at: "2026-11-11T01:20:00Z", signature, verifications,
  };
  const snapshot = {
   lines: [{ details: [{ photo, previousPhoto, currentDate: "2026-11-10" }] }],
   issueDate: fields.issue_date,
   approval: { approved_by: "untrusted snapshot" },
  };
  const filtered: string[][] = [];
  mocks.db.mockResolvedValue({ from: (table: string) => table === "billing_preview_runs" ? {
   select() { return this; },
   is() { return this; },
   eq(key: string, value: string) { filtered.push([key, value]); return this; },
   maybeSingle: async () => ({ data: { ...fields, snapshot }, error: null }),
  } : {
   select() { return this; },
   is() { return this; },
   eq() { return this; },
   in: async () => ({
    data: table === "billing_run_approvals" ? [approval]
     : table === "document_verifications" ? [{ document_id: packId, entries: verifications }] : [mail],
    error: null,
   }),
  } });

  const response = await GET(request(`view=pack&${selector}`));
  expect(response.status).toBe(200);
  expect(filtered).toEqual(expectedFilters);
  expect(await response.json()).toEqual({
   pack: { ...fields, verifiedCount: 2, verifiedBy: verifications.map(entry => entry.user_id), approved: true, mail, snapshot: { ...snapshot, approval } },
  });
 });

 it("returns a missing pack as null and rejects an invalid selector before database access", async () => {
  await setup();
  mocks.db.mockClear().mockResolvedValue({ from: () => ({
   select() { return this; },
   is() { return this; },
   eq() { return this; },
   maybeSingle: async () => ({ data: null, error: null }),
  }) });
  expect((await GET(request("view=pack&id=invalid"))).status).toBe(400);
  expect((await GET(request("view=pack&kind=utility&period=2026-13"))).status).toBe(400);
  expect(mocks.db).not.toHaveBeenCalled();
  const response = await GET(request(`view=pack&id=${packId}`));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ pack: null });
 });

 it("returns only the selected account photos with the settings revision", async () => {
  const { config, first, second } = await setup();
  const {stripBillingMeterPhotos}=await import("@/lib/billing-meter-photo");
  const {utilityAccounts, ...fields}=stripBillingMeterPhotos(config);
  const rpc=vi.fn(async (_name: string, {p_account_id}:{p_account_id:string}) => ({
   data:{period:config.utilityPeriod,revision:19,utilityAccounts:utilityAccounts.map((account,index)=>account.id===p_account_id ? config.utilityAccounts[index] : account)},
  }));
  mocks.admin.mockReturnValue({rpc});
  const fullReads:string[]=[];
  const from = vi.fn((table: string) => {
   expect(table).toBe("billing_preview_settings");
   return {
    select(cols:string) {
     if (cols === "config,revision") fullReads.push(cols);
     return {eq:() => ({single:async () => ({data: cols === "config,revision" ? {config,revision:19} : {...fields,revision:19}})})};
    },
   };
  });
  mocks.db.mockResolvedValue({ from });

  const response = await GET(request(`view=photos&account=${encodeURIComponent(first.id)}`));
  expect(response.status).toBe(200);
  const selected = await response.json();
  expect(selected).toMatchObject({ period: "2026-11", revision: 19 });
  expect(selected.accounts).toHaveLength(1);
  expect(selected.accounts[0].meters[0]).toEqual({ id: first.meters[0].id, photo, previousPhoto });
  expect(selected).not.toHaveProperty("config");
  expect(rpc).toHaveBeenCalledExactlyOnceWith("get_utility_meter_photos",{p_account_id:first.id,p_meter_id:null});
  expect(fullReads).toEqual([]);

  const all = await (await GET(request("view=photos"))).json();
  expect(all.accounts.find((account: {id: string}) => account.id === second.id).meters[0].photo).toBe(otherPhoto);
  expect((await GET(request("view=photos&account=missing"))).status).toBe(404);
  expect(fullReads).toEqual(["config,revision"]);
  expect(from.mock.calls.every(([table]) => table === "billing_preview_settings")).toBe(true);
 });
});

describe('rental-only save and submission',()=>{
 async function rentalConfig(){
  mocks.profile={id:'test',role:'admin',full_name:'Kevin'};
  const {configSchema,defaultBillingConfig}=await import('@/lib/billing-preview');
  const config=configSchema.parse({...defaultBillingConfig,...(await import('@/lib/billing-preview-fixture.json')).default});
  return {...config,tenants:config.tenants.map(t=>({...t,s:'2026-12-01',e:'9999-12-31'}))};
 }
 const post=(body:unknown)=>POST(new NextRequest('https://example.test/api/billing-preview',{method:'POST',headers:{origin:'https://example.test'},body:JSON.stringify(body)}));
 it('validates tenancies and saves only them using the caller revision',async()=>{
  const config=await rentalConfig();const rpc=vi.fn().mockResolvedValue({data:195,error:null});
  const from=vi.fn();mocks.db.mockResolvedValue({rpc,from});
  expect(await(await post({action:'save_rental',tenants:config.tenants,revision:194})).json()).toEqual({ok:true,revision:195});
  expect(rpc).toHaveBeenCalledExactlyOnceWith('save_billing_rental_tenancies',{p_tenants:config.tenants,p_revision:194});expect(from).not.toHaveBeenCalled();
  const invalid=await post({action:'save_rental',tenants:[{...config.tenants[0],e:'2025-01-01'}],revision:194});
  expect(invalid.status).toBe(400);expect(rpc).toHaveBeenCalledTimes(1);
 });
 it('reports a stale revision without retrying or overwriting it',async()=>{
  const config=await rentalConfig();const rpc=vi.fn().mockResolvedValue({data:null,error:null});mocks.db.mockResolvedValue({rpc});
  const response=await post({action:'save_rental',tenants:config.tenants,revision:194});
  expect(response.status).toBe(409);expect((await response.json()).error).toMatch(/Another user/);expect(rpc).toHaveBeenCalledTimes(1);
 });
 it.each([false,true])('creates rental without meter reads and opens a concurrent existing pack: %s',async duplicate=>{
  const config=await rentalConfig();const {utilityAccounts:unused,...rentalFields}=config;void unused;
  const selections:string[]=[];let saved:Record<string,unknown>|undefined;let checks=0;
  mocks.db.mockResolvedValue({from:(table:string)=>({
   select(columns:string){selections.push(columns);return this},eq(){return this},
   insert(value:Record<string,unknown>){saved=value;return this},
   single:async()=>table==='billing_preview_settings'?{data:rentalFields,error:null}:duplicate?{data:null,error:{code:'23505'}}:{data:{id:'december-rental'},error:null},
   maybeSingle:async()=>({data:checks++===0?null:{id:'existing-rental'},error:null}),
  })});
  const response=await post({action:'submit',kind:'rental',period:'2026-12'});expect(response.status).toBe(200);
  expect(selections[1]).not.toContain('utilityAccounts');expect(selections[1]).not.toBe('config');
  expect(saved?.snapshot).toMatchObject({kind:'rental',period:'2026-12'});
  const body=await response.json();expect(body).toMatchObject(duplicate?{existing:true,id:'existing-rental'}:{id:'december-rental'});
 });
});

it('opens an existing fixed pack before loading changed current settings',async()=>{
 mocks.profile={id:'test',role:'admin',full_name:'Kevin'};const from=vi.fn(()=>({select(){return this},is(){return this},eq(){return this},maybeSingle:async()=>({data:{id:'saved-original'},error:null})}));mocks.db.mockResolvedValue({from});
 const response=await POST(new NextRequest('https://example.test/api/billing-preview',{method:'POST',headers:{origin:'https://example.test'},body:JSON.stringify({action:'submit',kind:'utility',period:'2026-12'})}));
 expect(await response.json()).toMatchObject({existing:true,id:'saved-original'});expect(from.mock.calls).toEqual([['billing_preview_runs']]);
});

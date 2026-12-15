// @vitest-environment node
import { expect,it } from "vitest";
import { utmspaceJobFilters,utmspaceJobsHref,loadUtmspaceMetrics,loadUtmspaceJobs } from "./utmspace-operations";

it("keeps only valid A/B job filters and safe local pagination",()=>{
  expect(utmspaceJobFilters({block:"C"})).toBeNull();
  expect(utmspaceJobFilters({block:["C","A"]})).toBeNull();
  expect(utmspaceJobFilters({date:"2026-02-30"})).toBeNull();
  expect(utmspaceJobFilters({status:"admin"})).toBeNull();
  expect(utmspaceJobFilters({access:"admin"})).toBeNull();
  expect(utmspaceJobFilters({page:"2.5"})).toBeNull();
  expect(utmspaceJobFilters({page:"1e2"})).toBeNull();
  expect(utmspaceJobFilters({page:"0"})).toBeNull();
  expect(utmspaceJobFilters({page:"100001"})).toBeNull();
  const filters=utmspaceJobFilters({block:"b",search:" b606 ",sort:"room",page:"2"})!;
  expect(filters).toMatchObject({block:"B",search:"b606",sort:"room",page:2});
  expect(utmspaceJobsHref(filters,3)).toBe("/utmspace/jobs?block=B&search=b606&sort=room&page=3");
  expect(utmspaceJobsHref(filters,3,"/utmspace")).toBe("/utmspace?block=B&search=b606&sort=room&page=3#maintenance-jobs");
});
it("fails explicitly, rather than showing fabricated zeros or fallback unscoped data",async()=>{
 const db={rpc:async()=>({error:{message:"denied"}})} as unknown as Parameters<typeof loadUtmspaceMetrics>[0];
 expect(await loadUtmspaceMetrics(db)).toBeNull();
 expect(await loadUtmspaceJobs(db,utmspaceJobFilters({})!)).toBeNull();
});

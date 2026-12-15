import { describe,expect,it,vi } from "vitest";
import type { createClient } from "@/lib/supabase/server";
import { loadUtmspaceDefect,utmspaceDefectBackHref,utmspaceDefectHref,utmspaceDefectSelection } from "./utmspace-defect";
import { utmspaceJobFilters } from "./utmspace-operations";
import {UTMSPACE_ACTIVITY_METRICS,type UtmspaceActivityMetric} from "./utmspace-activity";

const complaintRef="KLGCR-CMP-2026-0001",jobRef="KLGCR-JOB-2026-0412";
const complaintParams={kind:"complaint",reference:complaintRef,context:"new_complaints"};
const jobParams={kind:"job",reference:jobRef,context:"maintenance_jobs"};
const now="2026-12-15T05:30:00+00:00";
const complaint={reference:complaintRef,block:"A",location:"A326",category:"Door",status:"new",priority:"normal",staff:null,submitted_at:now,assigned_at:null,defect_summary:"Room — Door Closer — Loose"};
const job={reference:jobRef,block:"A",location:"A326",category:"Door",status:"assigned",priority:"high",staff:"Abdullah",assigned_at:now,scheduled_for:"2026-12-15",started_at:null,completed_at:null,defect_summary:"Room — Door Closer — Loose"};
const complaintData={...complaint,kind:"complaint",scheduled_for:null,started_at:null,completed_at:null,linked_jobs:[job],linked_complaint:null,appointments:[]};
const jobData={...job,kind:"job",submitted_at:null,linked_jobs:[],linked_complaint:complaint,appointments:[]};
type Client=Awaited<ReturnType<typeof createClient>>;
function mockClient(data:unknown,error:unknown=null) {
  const rpc=vi.fn().mockResolvedValue({data,error});
  return {rpc,db:{rpc} as unknown as Client};
}

describe("UTMSPACE exact defect routing",()=>{
  it.each(Object.keys(UTMSPACE_ACTIVITY_METRICS) as UtmspaceActivityMetric[])("addresses the exact row and returns to metric %s",metric=>{
    const kind=UTMSPACE_ACTIVITY_METRICS[metric].kind==="complaint" ? "complaint" : "job";
    const reference=kind==="complaint" ? complaintRef : jobRef;
    const url=utmspaceDefectHref({kind,reference},{kind:"activity",metric,page:2});
    expect(url).toBe(`/utmspace/defect?kind=${kind}&reference=${reference}&context=${metric}&page=2`);
    const selection=utmspaceDefectSelection(Object.fromEntries(new URL(url!,"https://example.com").searchParams));
    expect(selection).toEqual({kind,reference,context:metric,origin:{kind:"activity",metric,page:2}});
    expect(utmspaceDefectBackHref(selection!.origin)).toBe(`/utmspace/activity?metric=${metric}&page=2`);
  });
  it.each(["jobs","dashboard"] as const)("preserves exact room job list filter and page when returning to %s",kind=>{
    const filters=utmspaceJobFilters({block:"A",status:"assigned",sort:"room",search:"A326",page:"2"})!;
    const url=utmspaceDefectHref({kind:"job",reference:jobRef},{kind,filters})!;
    const selection=utmspaceDefectSelection(Object.fromEntries(new URL(url,"https://example.com").searchParams));
    expect(selection).toEqual({...jobParams,origin:{kind,filters}});
    const backHref=utmspaceDefectBackHref(selection!.origin);
    expect(backHref.startsWith(kind==="jobs" ? "/utmspace/jobs?" : "/utmspace?")).toBe(true);
    expect(backHref.includes("#maintenance-jobs")).toBe(kind==="dashboard");
    const back=new URL(backHref,"https://example.com");
    expect(Object.fromEntries(back.searchParams)).toEqual({block:"A",status:"assigned",sort:"room",search:"A326",page:"2"});
  });
  it("never guesses a source record from a location or withheld reference",()=>{
    expect(utmspaceDefectHref({kind:"job",reference:"A326"},{kind:"activity",metric:"today_jobs",page:1})).toBeNull();
    expect(utmspaceDefectHref({kind:"job",reference:"Reference withheld"},{kind:"jobs",filters:utmspaceJobFilters({})!})).toBeNull();
  });
  it.each([
    {...jobParams,reference:"A326"},{...jobParams,reference:[jobRef,jobRef]}, {...jobParams,kind:"complaint"}, {...jobParams,context:"__proto__"},
    {...jobParams,context:"new_complaints"},{...complaintParams,context:"maintenance_jobs"}, {...complaintParams,context:["new_complaints","kiv_complaints"]},
    {...jobParams,block:"C"},{...jobParams,page:"-1"},{...jobParams,block:["A","B"]},{...jobParams,returnTo:"https://example.org"},
    {...jobParams,from:"/admin/jobs"},{...complaintParams,block:"A"},{...complaintParams,page:["1","2"]},{...complaintParams,room:"A326"},
  ])("rejects invalid selection %j",params=>expect(utmspaceDefectSelection(params)).toBeNull());
});

describe("UTMSPACE defect detail projection",()=>{
  const jobSelection=utmspaceDefectSelection(jobParams)!;
  const complaintSelection=utmspaceDefectSelection(complaintParams)!;
  it("requests exactly the selected canonical reference and copies only projected display fields",async()=>{
    const {rpc,db}=mockClient({...jobData,private_note:"sensitive",photo:"url",linked_complaint:{...complaint,reporter_email:"private"}});
    expect(await loadUtmspaceDefect(db,jobSelection)).toEqual(jobData);
    expect(rpc).toHaveBeenCalledWith("utmspace_defect_detail",{p_kind:"job",p_reference:jobRef,p_context:"maintenance_jobs"});
  });
  it("shows only safe exact taxonomy or fire summary, never unrecognized descriptions",async()=>{
    const {db}=mockClient({...complaintData,defect_summary:"Hose Reel — Inspection defect reported",linked_jobs:[{...job,defect_summary:"Room — Door Closer — Loose (private note)"}]});
    expect(await loadUtmspaceDefect(db,complaintSelection)).toEqual({...complaintData,defect_summary:"Hose Reel — Inspection defect reported",linked_jobs:[{...job,defect_summary:null}]});
  });
  it("accepts only known item-only classification, without inventing an issue",async()=>{
    const {db}=mockClient({...jobData,defect_summary:"Room — Door Closer"});
    expect(await loadUtmspaceDefect(db,jobSelection)).toEqual({...jobData,defect_summary:"Room — Door Closer"});
  });
  it.each([
    {...jobData,reference:"KLGCR-JOB-2026-0411"}, {...jobData,block:"C",location:"C326"},
    {...jobData,category:"Common Area"}, {...jobData,location:"Common area"}, {...jobData,location:"B326"}, {...jobData,status:"new"},
    {...jobData,linked_complaint:{...complaint,block:"B",location:"B326"}},{...jobData,linked_complaint:{...complaint,reference:"Other"}},
    {...jobData,appointments:[{appointment_at:now,status:"confirmed",staff:"Abdullah"}]}, {...jobData,linked_jobs:[job]}, null,
  ])("fails closed on malformed or out-of-scope response %j",async(data)=>{
    const {db}=mockClient(data);
    expect(await loadUtmspaceDefect(db,jobSelection)).toBeNull();
  });
  it("handles exact job appointment context without exposing remarks or unrelated visits",async()=>{
    const selection=utmspaceDefectSelection({...jobParams,context:"tenant_not_available"})!;
    const appointment={appointment_at:now,status:"no_show",staff:"Abdullah"};
    const {db}=mockClient({...jobData,appointments:[{...appointment,remarks:"private remarks"}]});
    expect(await loadUtmspaceDefect(db,selection)).toEqual({...jobData,appointments:[appointment]});
    const {db:bad}=mockClient({...jobData,appointments:[{...appointment,status:"confirmed"}]});
    expect(await loadUtmspaceDefect(bad,selection)).toBeNull();
  });
  it("hides unavailable or revoked data instead of displaying a different form",async()=>{
    const {db}=mockClient(jobData,{code:"42501"});
    expect(await loadUtmspaceDefect(db,jobSelection)).toBeNull();
  });
});

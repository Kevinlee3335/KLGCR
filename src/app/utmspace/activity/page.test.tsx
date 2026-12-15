import {render,screen} from "@testing-library/react";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {UTMSPACE_ACTIVITY_METRICS,type UtmspaceActivityMetric,type UtmspaceActivityRow} from "@/lib/utmspace-activity";
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),rpc:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole}));
vi.mock("@/lib/supabase/server",()=>({createClient:()=>({rpc:mocks.rpc})}));
import Page from "./page";
const source:UtmspaceActivityRow={reference:"KLGCR-CMP-2026-0001",block:"A",location:"A101",category:"Bathroom",status:"new",staff:"Abdullah",priority:"normal",submitted_at:"2026-12-15T01:30:00+00:00",scheduled_for:null,appointment_at:null,assigned_at:null,started_at:null,completed_at:null};
const page=(metric:UtmspaceActivityMetric,pageNumber?:string)=>Page({searchParams:Promise.resolve({metric,...(pageNumber ? {page:pageNumber} : {})})});
beforeEach(()=>{vi.clearAllMocks();mocks.requireRole.mockResolvedValue({});});

describe("UTMSPACE dashboard details page",()=>{
  it("checks role first, renders safe complaint records and exposes no business edit links",async()=>{
    mocks.rpc.mockResolvedValue({data:{rows:[{...source,description:"private free-text note",reporter_phone:"private number"}],total:1,page:1},error:null});
    render(await page("new_complaints"));
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_activity",{p_metric:"new_complaints",p_page:1});
    expect(screen.getByRole("heading",{name:"New Complaints"})).toBeVisible();
    expect(screen.getByRole("columnheader",{name:"Complaint No."})).toBeVisible();
    expect(screen.getAllByText("KLGCR-CMP-2026-0001")).toHaveLength(2);
    expect(screen.getAllByText("Block A · A101")).toHaveLength(2);
    expect(screen.getAllByText("Bathroom")).toHaveLength(2);
    expect(screen.getAllByText("Abdullah")).toHaveLength(2);
    expect(screen.getByText("1 complaint · Page 1")).toBeVisible();
    expect(screen.queryByText(/private free-text|private number/i)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    const href="/utmspace/defect?kind=complaint&reference=KLGCR-CMP-2026-0001&context=new_complaints";
    expect(screen.getAllByRole("link",{name:/KLGCR-CMP-2026-0001 — view defect form/})).toHaveLength(2);
    expect(screen.getAllByRole("link",{name:/Block A · A101 — view defect form/})).toHaveLength(2);
    expect(screen.getAllByRole("link").map(link=>link.getAttribute("href"))).toEqual(["/utmspace",href,href,href,href]);
  });
  it.each(Object.keys(UTMSPACE_ACTIVITY_METRICS) as UtmspaceActivityMetric[])("provides a useful empty detail page for %s",async metric=>{
    mocks.rpc.mockResolvedValue({data:{rows:[],total:0,page:1},error:null});
    render(await page(metric));
    expect(screen.getByRole("heading",{name:UTMSPACE_ACTIVITY_METRICS[metric].title})).toBeVisible();
    expect(screen.getByText("No matching records.")).toBeVisible();
    expect(screen.getByRole("link",{name:"Back to dashboard"})).toHaveAttribute("href","/utmspace");
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_activity",{p_metric:metric,p_page:1});
  });
  it("only shows current appointment data, normalizes display and does not link to scheduling controls",async()=>{
    mocks.rpc.mockResolvedValue({data:{rows:[{...source,reference:"JOB-2026-0001",status:"confirmed",appointment_at:"2026-12-15T05:00:00+00:00",submitted_at:null}],total:1,page:1},error:null});
    render(await page("today_appointments"));
    expect(screen.getByRole("columnheader",{name:"Appointment"})).toBeVisible();
    expect(screen.getAllByText("Confirmed")).toHaveLength(2);
    expect(screen.getAllByText(/15 Dec 2026.*1:00 pm/i)).toHaveLength(2);
    expect(screen.queryByRole("columnheader",{name:"Submitted"})).toBeNull();
    const href="/utmspace/defect?kind=job&reference=JOB-2026-0001&context=today_appointments";
    expect(screen.getAllByRole("link").map(link=>link.getAttribute("href"))).toEqual(["/utmspace",href,href,href,href]);
  });
  it.each(Object.keys(UTMSPACE_ACTIVITY_METRICS) as UtmspaceActivityMetric[])("links the actual selected record, not another record in same room for %s",async metric=>{
    const config=UTMSPACE_ACTIVITY_METRICS[metric];
    const kind=config.kind==="complaint" ? "complaint" : "job";
    const code=kind==="complaint" ? "CMP" : "JOB";
    const status=config.kind==="complaint" ? "new" : config.kind==="appointment" ? "confirmed" : "assigned";
    const rows=[1,2].map(n=>({...source,reference:`KLGCR-${code}-2026-000${n}`,status}));
    mocks.rpc.mockResolvedValue({data:{rows,total:2,page:1},error:null});
    render(await page(metric));
    for (const row of rows) {
      const href=`/utmspace/defect?kind=${kind}&reference=${row.reference}&context=${metric}`;
      const links=screen.getAllByRole("link",{name:new RegExp(`view defect form for ${row.reference}$`)});
      expect(links).toHaveLength(4);
      for (const link of links) expect(link).toHaveAttribute("href",href);
    }
  });
  it("keeps non-room locations and withheld references as plain text",async()=>{
    mocks.rpc.mockResolvedValue({data:{rows:[{...source,location:"Common area"},{...source,reference:"Reference withheld"}],total:2,page:1},error:null});
    render(await page("new_complaints"));
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(screen.queryByRole("link",{name:/Common area|Reference withheld|Block A · A101/})).toBeNull();
  });
  it("provides safe next and previous links for a selected metric",async()=>{
    const records=Array.from({length:50},(_,index)=>({...source,reference:`KLGCR-CMP-2026-${String(index+1).padStart(4,"0")}`}));
    mocks.rpc.mockResolvedValue({data:{rows:records,total:130,page:2},error:null});
    render(await page("new_complaints","2"));
    expect(screen.getByRole("link",{name:"Previous"})).toHaveAttribute("href","/utmspace/activity?metric=new_complaints");
    expect(screen.getByRole("link",{name:"Next"})).toHaveAttribute("href","/utmspace/activity?metric=new_complaints&page=3");
    expect(screen.getByText("130 complaints · Page 2")).toBeVisible();
  });
  it("does not invoke the projection for invalid selection or C/D scope",async()=>{
    render(await Page({searchParams:Promise.resolve({metric:"new_complaints",block:"D"})}));
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid dashboard selection");
  });
  it("does not invoke RPC without a verified portal role",async()=>{
    mocks.requireRole.mockRejectedValue(new Error("denied"));
    await expect(page("new_complaints")).rejects.toThrow("denied");
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.requireRole.mockReset();
  });
  it("shows a clear error rather than pretending there are zero records on projection failure",async()=>{
    mocks.rpc.mockResolvedValue({data:null,error:{message:"denied"}});
    render(await page("new_complaints"));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load");
    expect(screen.queryByText("No matching records.")).toBeNull();
  });
});

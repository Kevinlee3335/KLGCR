import {render,screen,within} from "@testing-library/react";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {UTMSPACE_ACTIVITY_METRICS} from "@/lib/utmspace-activity";
import type {UtmspaceJobResult} from "@/lib/utmspace-operations";
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),rpc:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole}));
vi.mock("@/lib/supabase/server",()=>({createClient:()=>({rpc:mocks.rpc})}));
import Page from "./page";
import JobsPage from "./jobs/page";
const counts={new_complaints:3,intake_today:2,kiv_complaints:0,tenant_not_available:0,today_jobs:0,in_progress:1,pending_material:0,under_monitoring:0,completed_today:3,today_appointments:1};
const jobs:UtmspaceJobResult={
  staff:["Abdullah"],total:52,page:1,rows:[
    {job_no:"KLGCR-JOB-2026-0412",block:"A",room:"A326",category:"Room Maintenance",staff:"Abdullah",priority:"normal",status:"pending_material",assigned_at:"2026-12-15T06:28:00Z",started_at:"2026-12-15T06:56:00Z",completed_at:null,checkout_date:null},
    {job_no:"KLGCR-JOB-2026-0411",block:"A",room:"A326",category:"Bathroom",staff:"Abdullah",priority:"normal",status:"completed",assigned_at:"2026-12-14T02:00:00Z",started_at:"2026-12-14T03:00:00Z",completed_at:"2026-12-14T04:00:00Z",checkout_date:null},
  ],
};
type Params=Record<string,string|string[]|undefined>;
const props=(params:Params={})=>({searchParams:Promise.resolve(params)});
const jobRegion=()=>screen.getByRole("region",{name:"Maintenance Jobs",exact:true});
const kpiRegion=()=>screen.getByRole("region",{name:"Block A and B operational summary"});
const linksToExactForm=(origin:"dashboard"|"jobs")=>{
  const region=jobRegion();
  const table=within(region).getByRole("region",{name:"Maintenance jobs table",exact:true});
  const rows=within(table).getAllByRole("row").slice(1);
  const mobile=[...region.querySelectorAll<HTMLElement>(".record-card")];
  jobs.rows.forEach((job,index)=>{
    for (const element of [rows[index],mobile[index]]) {
      const record=within(element).getByRole("link",{name:job.job_no});
      const room=within(element).getByRole("link",{name:job.room});
      const href=record.getAttribute("href")!;
      const url=new URL(href,"https://klgcr-maintenance-system.vercel.app");
      expect(url.pathname).toBe("/utmspace/defect");
      expect(url.searchParams.get("context")).toBe("maintenance_jobs");
      expect(url.searchParams.get("kind")).toBe("job");
      expect(url.searchParams.get("reference")).toBe(job.job_no);
      expect(url.searchParams.get("from")).toBe(origin);
      expect(room.getAttribute("href")).toBe(href);
    }
  });
  expect(within(rows[0]).getByRole("link",{name:"A326"}).getAttribute("href"))
    .not.toBe(within(rows[1]).getByRole("link",{name:"A326"}).getAttribute("href"));
};
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.requireRole.mockResolvedValue({full_name:"UTMSPACE01"});
  mocks.rpc.mockImplementation(async (name:string)=>name==="utmspace_operational_metrics"
    ? {data:[counts],error:null} : {data:jobs,error:null});
});
describe("UTMSPACE dashboard drill-down",()=>{
  it("links all ten entire KPI tiles in existing order, including zero counts, and embeds the same live jobs list immediately below",async()=>{
    render(await Page(props()));
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_operational_metrics");
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_maintenance_jobs",{p_block:null,p_status:null,p_search:null,p_staff:null,p_priority:null,p_date:null,p_sort:"newest",p_page:1});
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    const kpis=kpiRegion();
    const links=within(kpis).getAllByRole("link");
    expect(links).toHaveLength(10);
    Object.entries(UTMSPACE_ACTIVITY_METRICS).forEach(([metric,{title}],index)=>{
      const link=links[index];
      expect(link).toBeVisible();
      expect(link).toHaveAttribute("href",`/utmspace/activity?metric=${metric}`);
      expect(link).toHaveTextContent(title);
      expect(link.querySelector("strong")).toHaveTextContent(String(counts[metric as keyof typeof counts]));
      expect(link).toHaveClass("kpi-card","utm-kpi-link");
    });
    expect(kpis.nextElementSibling).toBe(jobRegion());
    expect(screen.queryByText("Completion Photos")).toBeNull();
    linksToExactForm("dashboard");
  },15000);

  it("retains filters, sort, staff selection and pagination on the embedded list (not an extra navigation to Jobs)",async()=>{
    render(await Page(props({block:"A",search:"A326",staff:"Abdullah",priority:"normal",status:"completed",date:"2026-12-15",sort:"room",page:"2"})));
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_maintenance_jobs",{p_block:"A",p_status:"completed",p_search:"A326",p_staff:"Abdullah",p_priority:"normal",p_date:"2026-12-15",p_sort:"room",p_page:2});
    const region=jobRegion();
    expect(within(region).getByRole("button",{name:"Apply"}).closest("form")).toHaveAttribute("action","/utmspace#maintenance-jobs");
    expect(within(region).getByRole("textbox",{name:"Search room, job or defect category"})).toHaveValue("A326");
    expect(within(region).getByRole("combobox",{name:"Block"})).toHaveValue("A");
    expect(within(region).getByRole("combobox",{name:"Sort"})).toHaveValue("room");
    const previous=new URL(within(region).getByRole("link",{name:"Previous"}).getAttribute("href")!,"https://klgcr-maintenance-system.vercel.app");
    expect(previous.pathname).toBe("/utmspace");
    expect(previous.hash).toBe("#maintenance-jobs");
    expect(Object.fromEntries(previous.searchParams)).toEqual({block:"A",status:"completed",search:"A326",staff:"Abdullah",priority:"normal",date:"2026-12-15",sort:"room",page:"1"});
    expect(within(region).queryByRole("link",{name:"Next"})).toBeNull();
    linksToExactForm("dashboard");
  });

  it("keeps the direct Jobs route functional with the equivalent filters, exact record links and its own pagination",async()=>{
    render(await JobsPage(props({block:"A",search:"A326",sort:"room"})));
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_maintenance_jobs",{p_block:"A",p_status:null,p_search:"A326",p_staff:null,p_priority:null,p_date:null,p_sort:"room",p_page:1});
    const region=jobRegion();
    expect(within(region).getByRole("button",{name:"Apply"}).closest("form")).toHaveAttribute("action","/utmspace/jobs");
    expect(within(region).getByRole("link",{name:"Next"})).toHaveAttribute("href","/utmspace/jobs?block=A&search=A326&sort=room&page=2");
    linksToExactForm("jobs");
  });

  it("shows metrics error instead of fabricated zero links without disabling jobs",async()=>{
    mocks.rpc.mockImplementation(async(name:string)=>name==="utmspace_operational_metrics" ? {data:null,error:{message:"denied"}} : {data:jobs,error:null});
    render(await Page(props()));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load");
    expect(screen.queryByRole("region",{name:"Block A and B operational summary"})).toBeNull();
    linksToExactForm("dashboard");
  });

  it("keeps KPI results when the jobs projection fails",async()=>{
    mocks.rpc.mockImplementation(async(name:string)=>name==="utmspace_operational_metrics" ? {data:[counts],error:null} : {data:null,error:{message:"denied"}});
    render(await Page(props()));
    expect(within(kpiRegion()).getAllByRole("link")).toHaveLength(10);
    expect(within(jobRegion()).getByRole("alert")).toHaveTextContent("Could not load current maintenance jobs");
  });

  it.each([{block:"C"},{block:["A","B"]},{page:"-2"},{scope:"all"}])("rejects invalid/non-allowlisted filters on both paths: %j",async(params)=>{
    const dashboard=render(await Page(props(params)));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_operational_metrics");
    expect(within(jobRegion()).getByRole("alert")).toHaveTextContent("Invalid filter");
    expect(within(jobRegion()).getByRole("link",{name:"Reset filters"})).toHaveAttribute("href","/utmspace#maintenance-jobs");
    dashboard.unmount();
    mocks.rpc.mockClear();
    render(await JobsPage(props(params)));
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(within(jobRegion()).getByRole("link",{name:"Reset filters"})).toHaveAttribute("href","/utmspace/jobs");
  });
});

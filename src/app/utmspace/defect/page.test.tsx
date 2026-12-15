import { render,screen } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),rpc:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole}));
vi.mock("@/lib/supabase/server",()=>({createClient:()=>({rpc:mocks.rpc})}));
import Page from "./page";

const complaintNo="KLGCR-CMP-2026-0001",jobNo="KLGCR-JOB-2026-0412";
const time="2026-12-15T05:30:00+00:00";
const complaint={block:"A",location:"A326",reference:complaintNo,category:"Door",status:"assigned",priority:"normal",staff:null,defect_summary:"Room — Door Closer — Loose",submitted_at:time,assigned_at:time};
const job={block:"A",location:"A326",reference:jobNo,category:"Door",status:"completed",priority:"normal",staff:"Abdullah",defect_summary:"Room — Door Closer — Loose",assigned_at:time,scheduled_for:"2026-12-15",started_at:time,completed_at:time};
const data={...job,kind:"job",submitted_at:null,linked_complaint:{...complaint,reporter_name:"Private tenant",reporter_phone:"Private contact"},linked_jobs:[],appointments:[],action_taken:"Private action notes",photo_url:"private/evidence.jpg"};
const params={kind:"job",reference:jobNo,context:"maintenance_jobs"};
const page=(param:Record<string,string|string[]|undefined>=params)=>Page({searchParams:Promise.resolve(param)});

beforeEach(()=>{vi.clearAllMocks();mocks.requireRole.mockResolvedValue({});});

describe("UTMSPACE read-only Defect Form",()=>{
  it("shows the exact job and linked complaint safe details, with no mutation controls or internal links",async()=>{
    mocks.rpc.mockResolvedValue({data,error:null});
    const {container}=render(await page({...params,from:"dashboard",block:"A",search:"A326",page:"2"}));
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_defect_detail",{p_kind:"job",p_reference:jobNo,p_context:"maintenance_jobs"});
    expect(mocks.requireRole.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[0]);
    expect(screen.getByRole("heading",{name:"Defect Form"})).toBeVisible();
    expect(screen.getByText(jobNo)).toBeVisible();
    expect(screen.getByText(complaintNo)).toBeVisible();
    expect(screen.getAllByText("Room — Door Closer — Loose")).toHaveLength(2);
    expect(screen.getByText("Abdullah")).toBeVisible();
    expect(screen.getAllByText("Block A · A326")).toHaveLength(3);
    expect(screen.getByRole("heading",{name:"Progress"})).toBeVisible();
    expect(screen.getAllByText(/15 Dec 2026.*1:30 pm/i)).toHaveLength(5);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    const back=screen.getByRole("link",{name:"Back to dashboard jobs"});
    expect(back.getAttribute("href")).toMatch(/^\/utmspace\?.*block=A.*search=A326.*page=2#maintenance-jobs$/);
    expect(container.querySelector("form,input,select,textarea,button,img")).toBeNull();
    expect(screen.queryByText(/Private tenant|Private contact|Private action|evidence.jpg/i)).toBeNull();
  });
  it("shows the exact complaint with related safe maintenance records and preserves original list",async()=>{
    mocks.rpc.mockResolvedValue({data:{...complaint,status:"new",kind:"complaint",scheduled_for:null,started_at:null,completed_at:null,linked_complaint:null,linked_jobs:[job],appointments:[]},error:null});
    render(await page({kind:"complaint",reference:complaintNo,context:"new_complaints",page:"2"}));
    expect(screen.getByText(complaintNo)).toBeVisible();
    expect(screen.getByText(jobNo)).toBeVisible();
    expect(screen.getByRole("heading",{name:"Related maintenance jobs"})).toBeVisible();
    expect(screen.getByRole("link",{name:"Back to list"})).toHaveAttribute("href","/utmspace/activity?metric=new_complaints&page=2");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
  it("shows safe appointment information only for appointment context",async()=>{
    mocks.rpc.mockResolvedValue({data:{...data,status:"assigned",appointments:[{appointment_at:time,status:"no_show",staff:"Abdullah",remarks:"Private note"}]},error:null});
    render(await page({...params,context:"tenant_not_available"}));
    expect(screen.getByRole("heading",{name:"Last missed appointment"})).toBeVisible();
    expect(screen.getByText("No Show")).toBeVisible();
    expect(screen.queryByText("Private note")).toBeNull();
  });
  it("does not misrepresent redacted free-text as an actual available description",async()=>{
    mocks.rpc.mockResolvedValue({data:{...data,defect_summary:"Private report text"},error:null});
    render(await page());
    expect(screen.getByText("Detailed description is not available in this read-only view.")).toBeVisible();
    expect(screen.queryByText("Private report text")).toBeNull();
  });
  it.each([{...params,block:"D"},{...params,reference:"A326"},{...params,context:"new_complaints"},{...params,from:"https://example.com"},{...params,reference:[jobNo,jobNo]}])("rejects crafted invalid route %j",async selection=>{
    render(await page(selection));
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid defect selection");
  });
  it.each([null,{...data,reference:"KLGCR-JOB-2026-0413"},{...data,block:"D",location:"D326"}])("never displays a mismatched or unavailable defect",async result=>{
    mocks.rpc.mockResolvedValue({data:result,error:null});
    render(await page());
    expect(screen.getByRole("alert")).toHaveTextContent("not available");
    expect(screen.queryByText(jobNo)).toBeNull();
    expect(screen.queryByText("Abdullah")).toBeNull();
  });
  it("verifies the role before resolving the exact record",async()=>{
    mocks.requireRole.mockRejectedValue(new Error("denied"));
    await expect(page()).rejects.toThrow("denied");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

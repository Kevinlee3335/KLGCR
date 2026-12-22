import { render,screen,within } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),rpc:vi.fn(),loadPhotos:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole}));
vi.mock("@/lib/supabase/server",()=>({createClient:()=>({rpc:mocks.rpc})}));
vi.mock("@/lib/utmspace-photos",()=>({loadUtmspaceDefectPhotos:mocks.loadPhotos}));
import Page from "./page";

const complaintNo="KLGCR-CMP-2026-0001",jobNo="KLGCR-JOB-2026-0412";
const time="2026-12-15T05:30:00+00:00";
const complaint={block:"A",location:"A326",reference:complaintNo,category:"Door",status:"assigned",priority:"normal",staff:null,defect_summary:"Room — Door Closer — Loose",submitted_at:time,assigned_at:time};
const job={block:"A",location:"A326",reference:jobNo,category:"Door",status:"completed",priority:"normal",staff:"Abdullah",defect_summary:"Room — Door Closer — Loose",assigned_at:time,scheduled_for:"2026-12-15",started_at:time,completed_at:time};
const data={...job,kind:"job",submitted_at:null,linked_complaint:{...complaint,reporter_name:"Private tenant",reporter_phone:"Private contact"},linked_jobs:[],appointments:[],action_taken:"Private action notes",photo_url:"private/evidence.jpg"};
const params={kind:"job",reference:jobNo,context:"maintenance_jobs"};
const page=(param:Record<string,string|string[]|undefined>=params)=>Page({searchParams:Promise.resolve(param)});

const submittedPhoto={id:"original-1",reference:complaintNo,jobReference:null,createdAt:null,completionAt:null,caption:null,kind:"original",display:"link",url:"/api/utmspace/photo?scope=defect&kind=job&reference=KLGCR-JOB-2026-0412&context=maintenance_jobs&id=original-KLGCR-CMP-2026-0001"};
const completionPhoto={id:"completion-1",reference:jobNo,jobReference:jobNo,createdAt:time,completionAt:null,caption:null,kind:"completion",display:"image",url:"/api/utmspace/photo?scope=defect&kind=job&reference=KLGCR-JOB-2026-0412&context=maintenance_jobs&id=12345678-1234-1234-1234-123456789abc"};
beforeEach(()=>{vi.resetAllMocks();mocks.requireRole.mockResolvedValue({});mocks.loadPhotos.mockResolvedValue([]);});

describe("UTMSPACE read-only Defect Form",()=>{
  it("shows the exact job without duplicate lower Progress or Related complaint panels, with no mutation controls or internal links",async()=>{
    mocks.rpc.mockResolvedValue({data,error:null});
    const {container}=render(await page({...params,from:"dashboard",block:"A",search:"A326",page:"2"}));
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_defect_detail",{p_kind:"job",p_reference:jobNo,p_context:"maintenance_jobs"});
    expect(mocks.requireRole.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[0]);
    expect(screen.getByRole("heading",{name:"Block A · A326"})).toBeVisible();
    expect(screen.getByText(jobNo)).toBeVisible();
    expect(screen.queryByText(complaintNo)).toBeNull();
    expect(screen.getAllByText("Room — Door Closer — Loose")).toHaveLength(1);
    expect(screen.getByText("Abdullah")).toBeVisible();
    expect(screen.getAllByText("Block A · A326")).toHaveLength(1);
    expect(screen.queryByRole("heading",{name:"Progress"})).toBeNull();
    expect(screen.queryByRole("heading",{name:"Related complaint"})).toBeNull();
    expect(screen.getByRole("region",{name:"Job Activity Timeline"})).toHaveClass("activity-panel");
    expect(within(screen.getByRole("group",{name:"Current status"})).getByText("Completed")).toBeVisible();
    const details=screen.getByRole("region",{name:"Maintenance job details"});
    expect(within(details).getByText("Scheduled date")).toBeVisible();
    expect(within(details).getByText("15 Dec 2026")).toBeVisible();
    expect(screen.getByText(/Assigned 15 Dec 2026.*1:30 pm/i)).toBeVisible();
    expect(details).toHaveClass("detail-grid");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    const back=screen.getByRole("link",{name:"Back to dashboard jobs"});
    expect(back.getAttribute("href")).toMatch(/^\/utmspace\?.*block=A.*search=A326.*page=2#maintenance-jobs$/);
    expect(container.querySelector("form,input,select,textarea,button,img")).toBeNull();
    expect(screen.queryByText(/Private tenant|Private contact|Private action|evidence.jpg/i)).toBeNull();
  });
  it("shows current status and the exact selected job's complete history, including repeated status transitions",async()=>{
    const reference="KLGCR-JOB-2026-0410";
    const detail={...data,reference,location:"A509",status:"completed"};
    const history={kind:"job",reference,block:"A",current_status:"completed",events:[
      {event:"complaint_reviewed",status:null,timestamp:"2026-12-15T00:55:00Z",actor_name:"Fikri"},
      {event:"job_assigned",status:"assigned",timestamp:"2026-12-15T00:55:00Z",actor_name:"Fikri",assigned_to_name:"Abdullah"},
      {event:"job_status_changed",status:"in_progress",timestamp:"2026-12-15T01:01:02Z",actor_name:"Abdullah"},
      {event:"job_status_changed",status:"pending_material",timestamp:"2026-12-15T01:02:03Z",note:"Private timeline note",photo_url:"private/photo",remarks:"Private remark",photos:[{id:"1",url:"https://example.test/private-photo.jpg"}],material:"Private material"},
      {event:"job_status_changed",status:"in_progress",timestamp:"2026-12-15T02:10:04Z",actor_name:"Abdullah"},
      {event:"job_transferred",status:null,timestamp:"2026-12-15T02:30:05Z",actor_name:"Mary",previous_assignee_name:"Abdullah",assigned_to_name:"Faiz"},
      {event:"job_status_changed",status:"completed",timestamp:"2026-12-15T03:49:06Z",actor_name:"Faiz"},
    ]};
    mocks.rpc.mockImplementation(async(name:string)=>({data:name==="utmspace_defect_detail"?detail:history,error:null}));
    render(await page({...params,reference}));
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_defect_timeline",{p_kind:"job",p_reference:reference,p_context:"maintenance_jobs"});
    expect(screen.getByText(reference)).toBeVisible();
    const timeline=screen.getByRole("region",{name:"Job Activity Timeline"});
    expect(within(timeline).getByText("Recorded history")).toBeVisible();
    expect(within(timeline).queryByText("Complete history")).toBeNull();
    expect(within(screen.getByRole("group",{name:"Current status"})).getByText("Completed")).toBeVisible();
    expect(within(timeline).getByText("Completed")).toBeVisible();
    const rows=within(timeline).getAllByRole("listitem");
    expect(rows.map(row=>row.querySelector(".activity-content > strong")?.textContent)).toEqual(["Admin Reviewed / Approved","Job Assigned","Start Job / In Progress","Pending Material","Resume Work / In Progress","Job Transferred","Completed"]);
    expect(within(rows[0]).getByText("Fikri")).toHaveClass("activity-actor");
    expect(within(rows[1]).getByText("By: Fikri")).toHaveClass("activity-actor");
    expect(within(rows[1]).getByText("Assigned to: Abdullah")).toHaveClass("activity-actor");
    expect(within(rows[2]).getByText("Abdullah")).toHaveClass("activity-actor");
    expect(rows[3].querySelector(".activity-actor")).toBeNull();
    expect(within(rows[5]).getByText("By: Mary")).toHaveClass("activity-actor");
    expect(within(rows[5]).getByText("Previously assigned to: Abdullah")).toHaveClass("activity-actor");
    expect(within(rows[5]).getByText("Assigned to: Faiz")).toHaveClass("activity-actor");
    expect(within(rows[6]).getByText("Faiz")).toHaveClass("activity-actor");
    for(const [index,timeLabel] of ["08:55:00 am","08:55:00 am","09:01:02 am","09:02:03 am","10:10:04 am","10:30:05 am","11:49:06 am"].entries()) {
      expect(rows[index].querySelector("time > strong")).toHaveTextContent("15 Dec 2026");
      expect(rows[index].querySelector("time > span")).toHaveTextContent(timeLabel);
    }
    expect(screen.queryByText(/Private timeline note|private\/photo|Private remark|Private material/)).toBeNull();
    expect(within(timeline).queryByRole("img")).toBeNull();
    expect(within(timeline).queryByRole("link")).toBeNull();
    expect(screen.queryByRole("heading",{name:"Progress"})).toBeNull();
    expect(screen.queryByRole("heading",{name:"Related complaint"})).toBeNull();
    // A status timestamp on the same date is not a duplicate schedule.
    expect(within(screen.getByRole("region",{name:"Maintenance job details"})).getByText("Scheduled date")).toBeVisible();
  });
  it("uses the Admin timeline layout without assuming missing historical transitions or operators",async()=>{
    const history={kind:"job",reference:jobNo,block:"A",current_status:"completed",events:[
      {event:"job_completed",status:"completed",timestamp:"2026-12-15T03:49:06Z",actor_name:"private@example.test"},
      {event:"job_started",status:"in_progress",timestamp:"2026-12-15T01:01:02Z"},
    ]};
    mocks.rpc.mockImplementation(async(name:string)=>({data:name==="utmspace_defect_detail"?data:history,error:null}));
    render(await page());
    const timeline=screen.getByRole("region",{name:"Job Activity Timeline"});
    const rows=within(timeline).getAllByRole("listitem");
    expect(rows.map(row=>row.querySelector(".activity-content > strong")?.textContent)).toEqual(["In Progress","Completed"]);
    expect(rows[0].querySelector("time")).toHaveAttribute("datetime","2026-12-15T01:01:02Z");
    expect(timeline.querySelector(".activity-actor")).toBeNull();
    expect(within(timeline).queryByText("Abdullah")).toBeNull();
    expect(within(timeline).queryByText("private@example.test")).toBeNull();
  });
  it("keeps original verified defect data when history is unavailable or the status has changed between projections",async()=>{
    mocks.rpc.mockResolvedValueOnce({data,error:null}).mockResolvedValueOnce({data:{kind:"job",reference:jobNo,block:"A",current_status:"in_progress",events:[]},error:null});
    render(await page());
    expect(screen.getByText(jobNo)).toBeVisible();
    expect(screen.queryByRole("heading",{name:"Progress"})).toBeNull();
    expect(screen.queryByRole("heading",{name:"Related complaint"})).toBeNull();
    expect(within(screen.getByRole("region",{name:"Maintenance job details"})).getByText("Scheduled date")).toBeVisible();
    const timeline=screen.getByRole("region",{name:"Job Activity Timeline"});
    expect(within(screen.getByRole("group",{name:"Current status"})).getByText("Completed")).toBeVisible();
    expect(within(timeline).getByRole("status")).toHaveTextContent("Timeline history is currently unavailable");
    expect(within(timeline).queryByText("No recorded timeline events.")).toBeNull();
  });
  it("suppresses only the duplicate same-Malaysia-date appointment schedule in the main job details",async()=>{
    const history={kind:"job",reference:jobNo,block:"A",current_status:"completed",events:[
      // 14 Dec UTC is 15 Dec MYT; compare calendar day in Malaysia.
      {event:"appointment_scheduled",status:null,timestamp:"2026-12-14T16:30:00Z"},
    ]};
    mocks.rpc.mockImplementation(async(name:string)=>({data:name==="utmspace_defect_detail"?data:history,error:null}));
    render(await page());
    expect(screen.queryByText("Scheduled date")).toBeNull();
    const timeline=screen.getByRole("region",{name:"Job Activity Timeline"});
    expect(within(timeline).getByText("Appointment Scheduled For")).toBeVisible();
    expect(within(timeline).getByRole("listitem")).toHaveTextContent(/15 Dec 2026.*12:30:00 am/i);
  });
  it.each([
    {event:"appointment_scheduled",timestamp:"2026-12-14T15:30:00Z"},
    {event:"appointment_cancelled_schedule",timestamp:"2026-12-14T16:30:00Z"},
    {event:"appointment_rescheduled_schedule",timestamp:"2026-12-14T16:30:00Z"},
  ])("keeps a recorded current scheduled date when only a different or obsolete schedule is in history (%j)",async event=>{
    const history={kind:"job",reference:jobNo,block:"A",current_status:"completed",events:[{...event,status:null}]};
    mocks.rpc.mockImplementation(async(name:string)=>({data:name==="utmspace_defect_detail"?data:history,error:null}));
    render(await page());
    const details=screen.getByRole("region",{name:"Maintenance job details"});
    expect(within(details).getByText("Scheduled date")).toBeVisible();
    expect(within(details).getByText("15 Dec 2026")).toBeVisible();
  });
  it("does not display an empty Scheduled date placeholder for an unscheduled job",async()=>{
    const detail={...data,scheduled_for:null};
    const history={kind:"job",reference:jobNo,block:"A",current_status:"completed",events:[]};
    mocks.rpc.mockImplementation(async(name:string)=>({data:name==="utmspace_defect_detail"?detail:history,error:null}));
    render(await page());
    expect(screen.queryByText("Scheduled date")).toBeNull();
    expect(screen.getByRole("region",{name:"Job Activity Timeline"})).toBeVisible();
  });
  it("shows the exact complaint with related safe maintenance records and preserves original list",async()=>{
    mocks.rpc.mockResolvedValue({data:{...complaint,status:"new",kind:"complaint",scheduled_for:null,started_at:null,completed_at:null,linked_complaint:null,linked_jobs:[job],appointments:[]},error:null});
    render(await page({kind:"complaint",reference:complaintNo,context:"new_complaints",page:"2"}));
    expect(screen.getByText(complaintNo)).toBeVisible();
    expect(screen.getByText(jobNo)).toBeVisible();
    expect(screen.getByRole("heading",{name:"Related maintenance jobs"})).toBeVisible();
    expect(screen.queryByRole("heading",{name:"Progress"})).toBeNull();
    expect(screen.queryByRole("heading",{name:"Related complaint"})).toBeNull();
    expect(screen.getByRole("region",{name:"Complaint Activity Timeline"})).toBeVisible();
    expect(screen.getByRole("link",{name:"Back to list"})).toHaveAttribute("href","/utmspace/activity?metric=new_complaints&page=2");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
  it("labels the actual completed linked jobs milestone without presenting it as a made-up complaint closure date",async()=>{
    const closedComplaint={...complaint,status:"closed",kind:"complaint",scheduled_for:null,started_at:null,completed_at:null,linked_complaint:null,linked_jobs:[job],appointments:[]};
    const history={kind:"complaint",reference:complaintNo,block:"A",current_status:"closed",events:[{event:"all_linked_jobs_completed",status:null,timestamp:time}]};
    mocks.rpc.mockImplementation(async(name:string)=>({data:name==="utmspace_defect_detail"?closedComplaint:history,error:null}));
    render(await page({kind:"complaint",reference:complaintNo,context:"intake_today"}));
    const timeline=screen.getByRole("region",{name:"Complaint Activity Timeline"});
    expect(within(screen.getByRole("group",{name:"Current status"})).getByText("Completed")).toHaveClass("status-completed");
    expect(within(timeline).getByText("All linked jobs completed")).toBeVisible();
    expect(within(timeline).getByRole("listitem")).toHaveTextContent(/15 Dec 2026.*01:30:00 pm/i);
    expect(within(timeline).queryByText(/Complaint Closed/)).toBeNull();
  });
  it("does not infer approval from review of a standalone complaint",async()=>{
    const rejected={...complaint,status:"rejected",kind:"complaint",scheduled_for:null,started_at:null,completed_at:null,linked_complaint:null,linked_jobs:[],appointments:[]};
    const history={kind:"complaint",reference:complaintNo,block:"A",current_status:"rejected",events:[{event:"complaint_reviewed",status:null,timestamp:time,actor_name:"Mary"}]};
    mocks.rpc.mockImplementation(async(name:string)=>({data:name==="utmspace_defect_detail"?rejected:history,error:null}));
    render(await page({kind:"complaint",reference:complaintNo,context:"intake_today"}));
    const timeline=screen.getByRole("region",{name:"Complaint Activity Timeline"});
    expect(within(timeline).getByText("Complaint Reviewed")).toBeVisible();
    expect(within(timeline).getByText("Mary")).toHaveClass("activity-actor");
    expect(within(timeline).queryByText(/Approved/)).toBeNull();
    expect(within(screen.getByRole("group",{name:"Current status"})).getByText("Rejected")).toBeVisible();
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
    expect(mocks.loadPhotos).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid defect selection");
  });
  it.each([null,{...data,reference:"KLGCR-JOB-2026-0413"},{...data,block:"D",location:"D326"}])("never displays a mismatched or unavailable defect",async result=>{
    mocks.rpc.mockResolvedValue({data:result,error:null});
    render(await page());
    expect(screen.getByRole("alert")).toHaveTextContent("not available");
    expect(screen.queryByText(jobNo)).toBeNull();
    expect(screen.queryByText("Abdullah")).toBeNull();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.loadPhotos).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith("utmspace_defect_timeline",expect.anything());
  });
  it("verifies the role before resolving the exact record",async()=>{
    mocks.requireRole.mockRejectedValue(new Error("denied"));
    await expect(page()).rejects.toThrow("denied");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.loadPhotos).not.toHaveBeenCalled();
  });
  it("opens the linked student's submitted photo and shows the selected job's completion evidence with read-only links",async()=>{
    const history={kind:"job",reference:jobNo,block:"A",current_status:"completed",events:[
      {event:"job_completed",status:"completed",timestamp:time,actor_name:"Abdullah",photos:[{id:"unapproved",url:"https://example.test/private-photo"}]},
    ]};
    mocks.rpc.mockImplementation(async(name:string)=>({data:name==="utmspace_defect_detail"?data:history,error:null}));
    mocks.loadPhotos.mockResolvedValue([submittedPhoto,completionPhoto]);
    const {container}=render(await page());
    expect(mocks.loadPhotos).toHaveBeenCalledWith({kind:"job",reference:jobNo,context:"maintenance_jobs"});
    expect(mocks.requireRole.mock.invocationCallOrder[0]).toBeLessThan(mocks.loadPhotos.mock.invocationCallOrder[0]);
    expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.loadPhotos.mock.invocationCallOrder[0]);
    const original=within(screen.getByRole("region",{name:"Student-submitted photos"}));
    expect(original.getByRole("link",{name:"Open Complaint Photo ↗"})).toHaveAttribute("href",submittedPhoto.url);
    expect(original.getByRole("link")).toHaveAttribute("target","_blank");
    expect(original.queryByRole("img")).toBeNull(); // existing Google Drive authorization, not a broken embedded image
    expect(original.getByText("Google Drive access may be required.")).toBeVisible();
    const completed=within(screen.getByRole("region",{name:"Maintenance completion photos"}));
    expect(completed.getByRole("img",{name:"Maintenance completion photo"})).toHaveAttribute("src",completionPhoto.url);
    expect(completed.getByRole("link")).toHaveAttribute("href",completionPhoto.url);
    expect(completed.getByRole("link")).toHaveAttribute("rel","noopener noreferrer");
    expect(completed.getByRole("link")).toHaveAttribute("referrerpolicy","no-referrer");
    expect(completed.getByRole("img")).toHaveAttribute("loading","lazy");
    expect(completed.getByText(/Recorded 15 Dec 2026.*1:30 pm/i)).toBeVisible();
    expect(within(screen.getByRole("region",{name:"Job Activity Timeline"})).queryByRole("img")).toBeNull(); // no guessed event association
    expect(container.querySelector('[src*="private-photo"],[href*="private-photo"],form,input,button')).toBeNull();
  });
  it("shows only the selected complaint evidence and groups actual linked maintenance job photos by reference",async()=>{
    const secondJob={...job,reference:"KLGCR-JOB-2026-0413"};
    const detail={...complaint,kind:"complaint",scheduled_for:null,started_at:null,completed_at:null,linked_complaint:null,linked_jobs:[job,secondJob],appointments:[]};
    mocks.rpc.mockResolvedValue({data:detail,error:null});
    mocks.loadPhotos.mockResolvedValue([submittedPhoto,completionPhoto,{...completionPhoto,id:"completion-2",reference:secondJob.reference,jobReference:secondJob.reference,url:"/api/utmspace/photo?scope=defect&kind=complaint&reference=KLGCR-CMP-2026-0001&context=intake_today&id=12345678-1234-1234-1234-123456789def"}]);
    render(await page({kind:"complaint",reference:complaintNo,context:"intake_today"}));
    expect(mocks.loadPhotos).toHaveBeenCalledWith({kind:"complaint",reference:complaintNo,context:"intake_today"});
    expect(within(screen.getByRole("region",{name:"Student-submitted photos"})).getByRole("link")).toHaveAttribute("href",submittedPhoto.url);
    const completed=screen.getByRole("region",{name:"Maintenance completion photos"});
    expect(within(completed).getByRole("heading",{name:jobNo})).toBeVisible();
    expect(within(completed).getByRole("heading",{name:secondJob.reference})).toBeVisible();
    expect(within(completed).getAllByRole("img")).toHaveLength(2);
    expect(within(completed).getByRole("link",{name:new RegExp(jobNo)})).toHaveAttribute("href",completionPhoto.url);
    expect(within(completed).getByRole("link",{name:new RegExp(secondJob.reference)})).toHaveAttribute("href","/api/utmspace/photo?scope=defect&kind=complaint&reference=KLGCR-CMP-2026-0001&context=intake_today&id=12345678-1234-1234-1234-123456789def");
  });
  it("supports thumbnails for privately stored original evidence, with no external Drive link required",async()=>{
    mocks.rpc.mockResolvedValue({data,error:null});
    mocks.loadPhotos.mockResolvedValue([{...submittedPhoto,display:"image"}]);
    render(await page());
    const original=within(screen.getByRole("region",{name:"Student-submitted photos"}));
    expect(original.getByRole("img",{name:"Student-submitted complaint photo"})).toHaveAttribute("src",submittedPhoto.url);
    expect(original.getByRole("link")).toHaveAttribute("href",submittedPhoto.url);
    expect(original.queryByText(/Google Drive/)).toBeNull();
  });
  it("distinguishes an empty evidence result from an unavailable proof projection",async()=>{
    mocks.rpc.mockResolvedValue({data,error:null});
    const {unmount}=render(await page());
    expect(screen.getByText("No original complaint photo recorded.")).toBeVisible();
    expect(screen.getByText("No completion photos recorded.")).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
    unmount();
    mocks.loadPhotos.mockResolvedValue(null);
    render(await page());
    const evidence=screen.getByRole("region",{name:"Photo evidence"});
    expect(within(evidence).getByRole("status")).toHaveTextContent("Photo evidence is currently unavailable.");
    expect(screen.queryByText("No completion photos recorded.")).toBeNull();
  });
  it.each([
    {...submittedPhoto,reference:"KLGCR-CMP-2026-0002"},
    {...completionPhoto,jobReference:"KLGCR-JOB-2026-0413",reference:"KLGCR-JOB-2026-0413"},
    {...completionPhoto,jobReference:jobNo,reference:"KLGCR-JOB-2026-0413"},
  ])("fails closed if the photo scope disagrees with the exact detail snapshot (%j)",async wrongPhoto=>{
    mocks.rpc.mockResolvedValue({data,error:null});
    mocks.loadPhotos.mockResolvedValue([submittedPhoto,completionPhoto,wrongPhoto]);
    render(await page());
    expect(within(screen.getByRole("region",{name:"Photo evidence"})).getByRole("status")).toHaveTextContent("Photo evidence is currently unavailable.");
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("link",{name:"Open Complaint Photo ↗"})).toBeNull();
  });
});

import {describe,expect,it,vi} from "vitest";
import type {createClient} from "@/lib/supabase/server";
import {loadUtmspaceDefectTimeline} from "./utmspace-defect-timeline";
import {utmspaceDefectSelection,type UtmspaceDefectDetail} from "./utmspace-defect";
type Client=Awaited<ReturnType<typeof createClient>>;
const jobNo="KLGCR-JOB-2026-0410",complaintNo="KLGCR-CMP-2026-1001";
const statusTime="2026-12-15T03:49:00+00:00";
const jobSelection=utmspaceDefectSelection({kind:"job",reference:jobNo,context:"maintenance_jobs"})!;
const complaintSelection=utmspaceDefectSelection({kind:"complaint",reference:complaintNo,context:"kiv_complaints"})!;
const job={kind:"job",reference:jobNo,block:"A",location:"A509",category:"Door",status:"completed",priority:"normal",staff:"Abdullah",defect_summary:null,assigned_at:statusTime,submitted_at:null,scheduled_for:null,started_at:statusTime,completed_at:statusTime,linked_complaint:null,linked_jobs:[],appointments:[]} satisfies UtmspaceDefectDetail;
const complaint={...job,kind:"complaint",reference:complaintNo,status:"kiv",submitted_at:statusTime,started_at:null,completed_at:null} satisfies UtmspaceDefectDetail;
const event=(event:string,status:string|null,timestamp=statusTime)=>({event,status,timestamp});
const jobTimeline={
  kind:"job",reference:jobNo,block:"A",current_status:"completed",events:[
    event("complaint_submitted",null,"2026-12-14T07:15:00Z"),
    event("complaint_reviewed",null,"2026-12-15T00:50:00Z"),
    event("job_assigned","assigned","2026-12-15T00:55:00Z"),
    {...event("job_status_changed","in_progress","2026-12-15T01:01:00Z"),note:"PRIVATE",actor:"Tenant Name"},
    event("job_status_changed","pending_material","2026-12-15T01:02:00Z"),
    event("job_status_changed","in_progress","2026-12-15T02:10:00Z"),
    event("job_status_changed","completed","2026-12-15T03:49:00Z"),
  ]};
function mockClient(data:unknown,error:unknown=null) {
  const rpc=vi.fn().mockResolvedValue({data,error});
  return {rpc,db:{rpc} as unknown as Client};
}
describe("UTMSPACE exact defect timeline projection",()=>{
  it("uses the exact existing selection and preserves repeated actual state transitions without private metadata",async()=>{
    const {rpc,db}=mockClient(jobTimeline);
    const history=await loadUtmspaceDefectTimeline(db,jobSelection,job);
    expect(rpc).toHaveBeenCalledWith("utmspace_defect_timeline",{p_kind:"job",p_reference:jobNo,p_context:"maintenance_jobs"});
    expect(history).toEqual([
      {label:"Complaint Submitted",at:"2026-12-14T07:15:00Z"},
      {label:"Complaint Reviewed",at:"2026-12-15T00:50:00Z"},
      {label:"Job Assigned",at:"2026-12-15T00:55:00Z"},
      {label:"In Progress",at:"2026-12-15T01:01:00Z"},
      {label:"Pending Material",at:"2026-12-15T01:02:00Z"},
      {label:"In Progress",at:"2026-12-15T02:10:00Z"},
      {label:"Completed",at:"2026-12-15T03:49:00Z"},
    ]);
  });
  it("retains recorded actor and historical assignment names separately, with unproved or malformed identities omitted",async()=>{
    const {db}=mockClient({...jobTimeline,events:[
      {...event("complaint_submitted",null),actor_name:null,reporter_name:"Private resident"},
      {...event("complaint_reviewed",null),actor_name:"Fikri"},
      {...event("job_assigned","assigned"),actor_name:"Kevin Lee",assigned_to_name:"A/L Ramesh",previous_assignee_name:null},
      {...event("job_transferred",null),actor_name:"Kevin Lee",previous_assignee_name:"A/L Ramesh",assigned_to_name:"Abdullah"},
      {...event("job_completed","completed"),actor_name:"Abdullah",assigned_to_name:null},
      {...event("job_status_changed","in_progress"),actor_name:"staff@email.example",assigned_to_name:"0123456789",previous_assignee_name:"Private\nNote"},
      {...event("appointment_created",null),actor_name:"Fikri",assigned_to_name:"Abdullah"},
    ]});
    expect(await loadUtmspaceDefectTimeline(db,jobSelection,job)).toEqual([
      {label:"Complaint Submitted",at:statusTime,actor_name:null},
      {label:"Complaint Reviewed",at:statusTime,actor_name:"Fikri"},
      {label:"Job Assigned",at:statusTime,actor_name:"Kevin Lee",assigned_to_name:"A/L Ramesh",previous_assignee_name:null},
      {label:"Job Transferred",at:statusTime,actor_name:"Kevin Lee",previous_assignee_name:"A/L Ramesh",assigned_to_name:"Abdullah"},
      {label:"Completed",at:statusTime,actor_name:"Abdullah",assigned_to_name:null},
      {label:"In Progress",at:statusTime,actor_name:null,assigned_to_name:null,previous_assignee_name:null},
      {label:"Appointment Created",at:statusTime,actor_name:"Fikri",assigned_to_name:"Abdullah"},
    ]);
  });
  it("shows actual KIV and review updates without claiming approval or invented dates",async()=>{
    const {db}=mockClient({kind:"complaint",reference:complaintNo,block:"A",current_status:"kiv",events:[
      event("complaint_submitted",null),event("complaint_reviewed",null),event("complaint_status_changed","under_review"),
      event("complaint_status_changed","kiv"),event("complaint_status_updated","kiv"),
    ]});
    expect(await loadUtmspaceDefectTimeline(db,complaintSelection,complaint)).toEqual([
      {label:"Complaint Submitted",at:statusTime},{label:"Complaint Reviewed",at:statusTime},{label:"Under Review",at:statusTime},
      {label:"KIV",at:statusTime},{label:"KIV Updated",at:statusTime},
    ]);
  });
  it("distinguishes planned appointment times from actual recorded attendance/no-show",async()=>{
    const {db}=mockClient({...jobTimeline,events:[event("appointment_scheduled",null),event("appointment_cancelled_schedule",null),event("appointment_rescheduled_schedule",null),event("appointment_no_show","no_show"),event("appointment_attendance_recorded",null)]});
    expect(await loadUtmspaceDefectTimeline(db,jobSelection,job)).toEqual([
      {label:"Appointment Scheduled For",at:statusTime},{label:"Cancelled appointment (scheduled for)",at:statusTime},
      {label:"Rescheduled appointment (scheduled for)",at:statusTime},{label:"Tenant Not Available / No Show",at:statusTime},
      {label:"Appointment Attendance Recorded",at:statusTime},
    ]);
  });
  it("shows completed linked jobs only in a closed complaint, using the recorded job completion milestone rather than inventing a closure time",async()=>{
    const selection=utmspaceDefectSelection({kind:"complaint",reference:complaintNo,context:"intake_today"})!;
    const {db}=mockClient({kind:"complaint",reference:complaintNo,block:"A",current_status:"closed",events:[event("all_linked_jobs_completed",null)]});
    expect(await loadUtmspaceDefectTimeline(db,selection,{...complaint,status:"closed"})).toEqual([{label:"All linked jobs completed",at:statusTime}]);
    const open=mockClient({kind:"complaint",reference:complaintNo,block:"A",current_status:"kiv",events:[event("all_linked_jobs_completed",null)]});
    expect(await loadUtmspaceDefectTimeline(open.db,complaintSelection,complaint)).toBeNull();
  });
  it.each([
    {...jobTimeline,block:"C"},{...jobTimeline,block:"B"},{...jobTimeline,kind:"complaint"},
    {...jobTimeline,reference:"KLGCR-JOB-2026-0412"},{...jobTimeline,current_status:"pending_material"},
    {...jobTimeline,events:[event("private notes","completed")]},
    {...jobTimeline,events:[event("job_status_changed","unknown")]},
    {...jobTimeline,events:[event("job_completed","in_progress")]},
    {...jobTimeline,events:[event("appointment_no_show",null)]},
    {...jobTimeline,events:[event("job_started","in_progress","2026-12-15")]},
    {...jobTimeline,events:[event("job_started","in_progress","2026-12-15T03:49:00")]},
    {...jobTimeline,events:[{event:"job_completed",status:"completed",timestamp:null}]},null,
  ])("fails timeline closed when selection or event is malformed %j",async data=>{
    const {db}=mockClient(data);
    expect(await loadUtmspaceDefectTimeline(db,jobSelection,job)).toBeNull();
  });
  it("distinguishes empty recorded events from a projection error or mismatched detail",async()=>{
    const {db,rpc}=mockClient({...jobTimeline,events:[]});
    expect(await loadUtmspaceDefectTimeline(db,jobSelection,job)).toEqual([]);
    rpc.mockClear();
    expect(await loadUtmspaceDefectTimeline(db,jobSelection,{...job,reference:"KLGCR-JOB-2026-0412"})).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    const denied=mockClient(null,{code:"42501"});
    expect(await loadUtmspaceDefectTimeline(denied.db,jobSelection,job)).toBeNull();
  });
});

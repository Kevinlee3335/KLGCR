import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {describe,it,expect,vi} from "vitest";
import {checkedUtmspaceCheckoutTimeline,loadUtmspaceCheckoutTimeline,utmspaceCheckoutTimelineHref} from "./utmspace-checkout-timeline";
import {A706_OCCUPANCY_EXCEPTION_REFERENCE,A706_OCCUPANCY_EXCEPTION_REMARK,CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS,CHECKOUT_OCCUPANCY_EXCEPTION_EVENT} from "./checkout-occupancy-exception";
import {isUtmspaceCheckoutDefectTitle,utmspaceCheckoutDefectTitlePatterns} from "./utmspace-checkout-defect-titles";
const reference="KLGCR-COR-0123ABCD";
const completedAt="2026-12-13T02:00:00Z";
const repair={description:"Wall damp",work_scope:"painting",status:"completed",completed_at:completedAt,completion_basis:"defect_record"};
const cleaning={description:"Floor dirty",work_scope:"housekeeping",status:"completed",completed_at:null,completion_basis:"room_cleaning"};
const pending={description:"Study light missing",work_scope:"maintenance",status:"pending",completed_at:null,completion_basis:null};
const referenceItem={description:"Chair missing",work_scope:"utmspace_reference",status:"reference_only",completed_at:null,completion_basis:null};
const notRequired={description:"No Defect",work_scope:"none",status:"not_required",completed_at:null,completion_basis:null};
const fixture={
  reference,block:"A",room:"A108",current_status:"ready_for_occupancy",repair_count:1,remaining_count:0,
  maintenance_status:"Completed",cleaning_status:"Completed",painting_status:null,ready:true,
  ready_at:completedAt,events:[{label:"Ready for Occupancy",at:"2026-12-13T02:00:00+00:00"}],
  defects:[repair,cleaning,referenceItem,notRequired],
};
describe("UTMSPACE checkout timeline boundary",()=>{
  it("links only exact canonical refs and rejects other paths",()=>{
    expect(utmspaceCheckoutTimelineHref(reference)).toBe(`/utmspace/checkouts/${reference}`);
    for(const invalid of ["A101",reference.toLowerCase(),reference+"/edit",reference+"?block=C","%2F"+reference,"",null])
      expect(utmspaceCheckoutTimelineHref(invalid)).toBeNull();
  });
  it("rejects wrong scope, identity, names, invalid dates, count and event labels",()=>{
    for(const data of [
      {...fixture,reference:"KLGCR-COR-AAAAAAAA"},{...fixture,block:"C"},{...fixture,room:"C101"},
      {...fixture,room:"A101 private note"},{...fixture,current_status:"private status"},{...fixture,repair_count:-1},
      {...fixture,remaining_count:2},{...fixture,ready_at:"yesterday"},{...fixture,events:[{label:"Private note",at:null}]},
      {...fixture,events:[{label:"Repair work completed",at:"2026-12-13T02:00:00Z private"}]},
    ]) expect(checkedUtmspaceCheckoutTimeline(data,reference)).toBeNull();
  });
  it("whitelists known events and defect fields and never copies private fields",()=>{
    const result=checkedUtmspaceCheckoutTimeline({...fixture,notes:"private",
      events:[{label:"Painting completed",at:null,actor:"private"}],
      defects:[{...repair,notes:"private note",photo_url:"private evidence"},cleaning,referenceItem,notRequired]},reference);
    expect(result?.events).toEqual([{label:"Painting completed",at:null}]);
    expect(result?.defects).toEqual(fixture.defects);
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it("keeps recorded actor, transferred assignees and distinct completion performer, never using raw notes as names",()=>{
    const events=[
      {label:"Maintenance assigned",at:completedAt,actor_name:"Kevin Lee",assigned_to_name:"Faiz",previous_assignee_name:null},
      {label:"Maintenance reassigned",at:completedAt,actor_name:"Fikri",assigned_to_name:"Abdullah",previous_assignee_name:"Faiz"},
      {label:"Painting completed",at:completedAt,actor_name:"Kevin Lee",performed_by_name:"General Worker"},
      {label:"Repair work completed",at:null,actor_name:null,assigned_to_name:null,note:"PRIVATE"},
      {label:"Cleaner assigned",at:completedAt,actor_name:"James",assigned_to_name:"O’Neil A/P Devi"},
      {label:"Cleaning completed",at:null,actor_name:"<script>",assigned_to_name:"0123456789",previous_assignee_name:"N\nAME",performed_by_name:{name:"private"}},
    ];
    const result=checkedUtmspaceCheckoutTimeline({...fixture,events},reference);
    expect(result?.events).toEqual([
      events[0],events[1],events[2],
      {label:"Repair work completed",at:null,actor_name:null,assigned_to_name:null},
      events[4],
      {label:"Cleaning completed",at:null,actor_name:null,assigned_to_name:null,previous_assignee_name:null,performed_by_name:null},
    ]);
    expect(result?.defects).toEqual(fixture.defects);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|<script>|0123456789/);
  });
  it("does not fabricate missing item completion dates, accepts pending repair/cleaning and explicit withheld title rows",()=>{
    const data={...fixture,current_status:"rectification",ready:false,ready_at:null,repair_count:2,remaining_count:1,cleaning_status:"Not handed to cleaning",
      defects:[{...repair,completed_at:null},pending,{...cleaning,status:"pending",completion_basis:null,description:"Defect title withheld"},referenceItem]};
    expect(checkedUtmspaceCheckoutTimeline(data,reference)?.defects).toEqual(data.defects);
  });
  it.each([
    {...fixture,defects:undefined}, {...fixture,defects:[]},{...fixture,defects:null},
    {...fixture,defects:[{...repair,description:"Wall damp private tenant phone"},...fixture.defects.slice(1)]},
    {...fixture,defects:[{...repair,work_scope:"internal"},...fixture.defects.slice(1)]},
    {...fixture,defects:[{...repair,status:"finished"},...fixture.defects.slice(1)]},
    {...fixture,defects:[{...repair,completion_basis:null},...fixture.defects.slice(1)]},
    {...fixture,defects:[{...repair,completion_basis:"room_cleaning",completed_at:null},...fixture.defects.slice(1)]},
    {...fixture,defects:[repair,{...cleaning,completed_at:completedAt},referenceItem,notRequired]},
    {...fixture,ready:false,ready_at:null},
    {...fixture,defects:[repair,cleaning,{...referenceItem,status:"completed",completion_basis:"defect_record"},notRequired]},
    {...fixture,defects:[repair,cleaning,{...referenceItem,completed_at:completedAt},notRequired]},
    {...fixture,defects:[repair,cleaning,referenceItem,{...notRequired,status:"pending"}]},
    {...fixture,defects:[{...repair,completed_at:"2026-12-13"},cleaning,referenceItem,notRequired]},
    {...fixture,defects:[{...pending,completed_at:completedAt},cleaning,referenceItem,notRequired]},
    {...fixture,repair_count:2}, {...fixture,remaining_count:1},
  ])("rejects incomplete, impossible, unapproved, or out-of-sync defect projection %j",data=>{
    expect(checkedUtmspaceCheckoutTimeline(data,reference)).toBeNull();
  });
  it("accepts a real zero-item room and retains its history",()=>{
    const data={...fixture,room:"A101",repair_count:0,remaining_count:0,maintenance_status:"No repair defects recorded",defects:[]};
    expect(checkedUtmspaceCheckoutTimeline(data,reference)).toEqual(data);
  });
  it("invalid selections perform no read, legitimate selection is a single exact RPC",async()=>{
    const rpc=vi.fn().mockResolvedValue({data:fixture,error:null});
    const db={rpc} as unknown as Parameters<typeof loadUtmspaceCheckoutTimeline>[0];
    expect(await loadUtmspaceCheckoutTimeline(db,"A101")).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    expect(await loadUtmspaceCheckoutTimeline(db,reference)).toMatchObject(fixture);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("utmspace_checkout_timeline",{p_reference:reference});
  });
  it("matches the exact SQL positive title vocabulary and rejects unknown or private text",()=>{
    const sql=readFileSync(resolve(process.cwd(),"supabase/migrations/20261216045942_checkout_pm_reinspection_projections.sql"),"utf8");
    expect([...sql.matchAll(/title ~\* '([^']+)'/g)].map(match=>match[1])).toEqual([...utmspaceCheckoutDefectTitlePatterns]);
    for(const title of ["Floor dirty","wall damp","Cobwebs on ceiling","Toilet dirty","study light missing","Defect title withheld","Room · Door Handle · Loose","No Defect","Chair · UTMSPACE · Missing · Qty 1","Chair missing (Qty 1; expected 2, present 1)","Room Ceiling · Moldy · Qty 1","Wall still moldy","Toilet light not working","Floor wet / leaking","Ceiling wet"])
      expect(isUtmspaceCheckoutDefectTitle(title)).toBe(true);
    for(const title of ["Chair missing, student phone 12345","Floor dirty\n","Floor dirty  ","Private resident contact","Room · Door Handle · private note","Chair · UTMSPACE · Missing · Qty 123456","Chair · UTMSPACE · Missing · Qty 1 private remark","Floor wet / leaking private remark","Ceiling wet in student room 123","A101","",null])
      expect(isUtmspaceCheckoutDefectTitle(title)).toBe(false);
  });
});

it("keeps historical room cleaning and repairs visible without inflating a new PM round",()=>{
  const previousReady={label:"Ready for Occupancy",at:completedAt};
  const imported={label:"PM reinspection imported",at:"2026-12-16T04:59:00Z"};
  const historicalRepair={...repair,current_round:false};
  const historicCleaning={...cleaning,current_round:false,completion_basis:"prior_room_cleaning"};
  const currentRepair={...pending,current_round:true};
  const currentCleaning={...cleaning,current_round:true,status:"pending",completion_basis:null};
  const data={...fixture,current_status:"awaiting_maintenance",ready:false,ready_at:null,repair_count:1,remaining_count:1,maintenance_status:"Awaiting assignment",cleaning_status:"Not handed to cleaning",
    events:[previousReady,imported],defects:[historicalRepair,historicCleaning,currentRepair,currentCleaning]};
  expect(checkedUtmspaceCheckoutTimeline(data,reference)).toEqual(data);
  expect(checkedUtmspaceCheckoutTimeline({...data,events:[previousReady]},reference)).toBeNull();
  expect(checkedUtmspaceCheckoutTimeline({...data,defects:[historicalRepair,{...historicCleaning,current_round:true},currentRepair,currentCleaning]},reference)).toBeNull();
  expect(checkedUtmspaceCheckoutTimeline({...data,defects:[historicalRepair,historicCleaning,{...currentRepair,current_round:false},currentCleaning]},reference)).toBeNull();
});

describe("A706 occupied-room exception",()=>{
  const previousReady={label:"Ready for Occupancy",at:completedAt};
  const imported={label:"PM reinspection imported",at:"2026-12-16T09:32:58Z"};
  const closedAt="2026-12-17T07:32:00Z";
  const closure={label:CHECKOUT_OCCUPANCY_EXCEPTION_EVENT,at:closedAt};
  const historical={...cleaning,current_round:false,completion_basis:"prior_room_cleaning"};
  const skipped={description:"Room still smells musty",work_scope:"housekeeping",status:"pending",completed_at:null,completion_basis:null,current_round:true,occupancy_exception:true};
  const data={...fixture,reference:A706_OCCUPANCY_EXCEPTION_REFERENCE,room:"A706",repair_count:0,remaining_count:0,maintenance_status:"No repair defects recorded",
    occupancy_exception:A706_OCCUPANCY_EXCEPTION_REMARK,cleaning_status:CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS,ready_at:closedAt,
    events:[previousReady,imported,closure],defects:[historical,skipped]};
  it("keeps administrative readiness distinct from actual cleaning and exposes only the approved remark",()=>{
    const actual=checkedUtmspaceCheckoutTimeline({...data,notes:"PRIVATE",defects:[historical,{...skipped,notes:"PRIVATE"}]},A706_OCCUPANCY_EXCEPTION_REFERENCE);
    expect(actual).toEqual(data);
    expect(JSON.stringify(actual)).not.toContain("PRIVATE");
    expect(actual?.defects[1].status).toBe("pending");
  });
  it("rejects unapproved remarks, wrong rooms, missing pending findings and false cleaning completion",()=>{
    for (const bad of [
      {...data,occupancy_exception:"Private tenant contact"},{...data,room:"A707"},
      {...data,occupancy_exception:null},{...data,cleaning_status:"Completed"},
      {...data,defects:[historical]},{...data,defects:[historical,{...skipped,status:"completed",completion_basis:"room_cleaning"}]},
      {...data,defects:[historical,{...skipped,occupancy_exception:undefined,status:"completed",completion_basis:"room_cleaning"}]},
      {...data,ready:false,ready_at:null,current_status:"cleaning"},
    ]) expect(checkedUtmspaceCheckoutTimeline(bad,A706_OCCUPANCY_EXCEPTION_REFERENCE)).toBeNull();
    expect(checkedUtmspaceCheckoutTimeline({...data,reference},reference)).toBeNull();
  });
  it("preserves the skipped historical finding when a later inspection reopens the room",()=>{
    const next={...data,occupancy_exception:null,current_status:"cleaning",ready:false,ready_at:null,cleaning_status:"In Progress",events:[...data.events,{label:"PM reinspection imported",at:"2026-12-18T02:00:00Z"}],defects:[historical,{...skipped,current_round:false}]};
    expect(checkedUtmspaceCheckoutTimeline(next,A706_OCCUPANCY_EXCEPTION_REFERENCE)).toEqual(next);
    const repairedLater={...next,defects:[historical,{...skipped,current_round:false,status:"completed",completion_basis:"defect_record",completed_at:"2026-12-18T04:00:00Z"}]};
    expect(checkedUtmspaceCheckoutTimeline(repairedLater,A706_OCCUPANCY_EXCEPTION_REFERENCE)).toBeNull();
    expect(checkedUtmspaceCheckoutTimeline({...next,defects:[historical,{...skipped,current_round:false,status:"completed",completion_basis:"prior_room_cleaning"}]},A706_OCCUPANCY_EXCEPTION_REFERENCE)).toBeNull();
  });
});

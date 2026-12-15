// @vitest-environment node
import {describe,expect,it,vi} from "vitest";
import {UTMSPACE_ACTIVITY_METRICS,loadUtmspaceActivity,utmspaceActivityFilters,utmspaceActivityHref, type UtmspaceActivityRow} from "./utmspace-activity";
const row:UtmspaceActivityRow={
  reference:"KLGCR-CMP-2026-0001",block:"A",location:"A101",category:"Bathroom",status:"new",staff:null,priority:"normal",
  submitted_at:"2026-12-15T02:00:00+00:00",scheduled_for:null,appointment_at:null,assigned_at:null,started_at:null,completed_at:null,
};
const filters=utmspaceActivityFilters({metric:"new_complaints"})!;
const database=(data:unknown,error:unknown=null)=>({rpc:vi.fn(async()=>({data,error}))}) as unknown as Parameters<typeof loadUtmspaceActivity>[0];

describe("UTMSPACE dashboard detail projection",()=>{
  it("has exactly the approved ten metric keys and same-origin routes, including empty cards",()=>{
    expect(Object.keys(UTMSPACE_ACTIVITY_METRICS)).toEqual(["new_complaints","intake_today","kiv_complaints","tenant_not_available","today_jobs","in_progress","pending_material","under_monitoring","completed_today","today_appointments"]);
    for (const metric of Object.keys(UTMSPACE_ACTIVITY_METRICS)) {
      const result=utmspaceActivityFilters({metric});
      expect(result).toEqual({metric,page:1});
      expect(utmspaceActivityHref(result!.metric,2)).toEqual(`/utmspace/activity?metric=${metric}&page=2`);
    }
  });
  it.each([
    {},{metric:"__proto__"},{metric:"constructor"},{metric:"completion_photos"},{metric:["new_complaints","in_progress"]},
    {metric:"new_complaints",block:"C"},{metric:"new_complaints",page:["1","2"]},{metric:"new_complaints",page:"0"},
    {metric:"new_complaints",page:"-1"},{metric:"new_complaints",page:"1e4"},{metric:"new_complaints",page:"100001"},
  ])("rejects unexpected query parameters: %j", input=>{
    expect(utmspaceActivityFilters(input)).toBeNull();
  });
  it("calls only the fixed projection and discards unexpected properties",async()=>{
    const db=database({rows:[{...row,description:"private",complainant_name:"hidden",reporter_phone:"hidden"}],total:1,page:1});
    expect(await loadUtmspaceActivity(db,filters)).toEqual({rows:[row],total:1,page:1});
    expect(db.rpc).toHaveBeenCalledOnce();
    expect(db.rpc).toHaveBeenCalledWith("utmspace_activity",{p_metric:"new_complaints",p_page:1});
  });
  it.each([
    {...row,block:"C"},{...row,location:"D101"},{...row,location:"A101, private note"},
    {...row,location:"Level 3 · Wing C"},{...row,location:"Level 9 · Wing A"},{...row,location:"Level 3 · Wing A, private note"},
    {...row,reference:"unknown free text"},{...row,category:"private note"},{...row,submitted_at:"not-a-date"},
    {...row,status:"in_progress"},{...row,priority:"custom"},
  ])("fails closed for mismatches rather than transmitting unauthorized or malformed rows: %j",async value=>{
    expect(await loadUtmspaceActivity(database({rows:[value],total:1,page:1}),filters)).toBeNull();
  });
  it("handles real empty results separately from errors or inconsistent counts",async()=>{
    expect(await loadUtmspaceActivity(database({rows:[],total:0,page:1}),filters)).toEqual({rows:[],total:0,page:1});
    expect(await loadUtmspaceActivity(database(null,{message:"denied"}),filters)).toBeNull();
    expect(await loadUtmspaceActivity(database({rows:[row],total:2,page:1}),filters)).toBeNull();
    expect(await loadUtmspaceActivity(database({rows:[],total:0,page:2}),filters)).toBeNull();
  });
  it("accepts canonical floor and wing locations only",async()=>{
    const safe={...row,block:"B",location:"Level 6 · Wing A"};
    expect(await loadUtmspaceActivity(database({rows:[safe],total:1,page:1}),filters)).toEqual({rows:[safe],total:1,page:1});
  });
  it("accepts paginated partial last page and explicit safe non-room aliases",async()=>{
    const db=database({rows:[{...row,location:"Common area"},{...row,block:"B",location:"Location withheld",reference:"Reference withheld"}],total:52,page:2});
    const results=await loadUtmspaceActivity(db,{...filters,page:2});
    expect(results?.total).toBe(52);
    expect(results?.rows.map(item=>item.location)).toEqual(["Common area","Location withheld"]);
  });
});

import {describe,it,expect,vi} from "vitest";
import {checkedUtmspaceCheckoutTimeline,loadUtmspaceCheckoutTimeline,utmspaceCheckoutTimelineHref} from "./utmspace-checkout-timeline";
const reference="KLGCR-COR-0123ABCD";
const fixture={
  reference,block:"A",room:"A101",current_status:"ready_for_occupancy",repair_count:1,remaining_count:0,
  maintenance_status:"Completed",cleaning_status:"Completed",painting_status:null,ready:true,
  ready_at:"2026-12-13T02:00:00Z",events:[{label:"Ready for Occupancy",at:"2026-12-13T02:00:00+00:00"}],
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
  it("whitelists known events and never copies private fields",()=>{
    const result=checkedUtmspaceCheckoutTimeline({...fixture,notes:"private",events:[{label:"Painting completed",at:null,actor:"private"}]},reference);
    expect(result?.events).toEqual([{label:"Painting completed",at:null}]);
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it("invalid selections perform no read, legitimate selection is a single exact RPC",async()=>{
    const rpc=vi.fn().mockResolvedValue({data:fixture,error:null});
    const db={rpc} as unknown as Parameters<typeof loadUtmspaceCheckoutTimeline>[0];
    expect(await loadUtmspaceCheckoutTimeline(db,"A101")).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    expect(await loadUtmspaceCheckoutTimeline(db,reference)).toMatchObject(fixture);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("utmspace_checkout_timeline",{p_reference:reference});
  });
});

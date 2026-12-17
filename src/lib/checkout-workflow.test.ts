import {describe,expect,it} from "vitest";import {readFileSync} from "node:fs";import {join} from "node:path";import {checkoutStatuses,checkoutStatusLabel} from "./checkouts";
describe("check-out room workflow",()=>{it("keeps turnover stages distinct and ordered",()=>{expect(checkoutStatuses).toEqual(["second_inspection","rectification","cleaning","verification","ready_for_occupancy"]);expect(checkoutStatusLabel.ready_for_occupancy).toBe("Ready for Occupancy")});it("ships tables, evidence storage and participant RLS",()=>{const sql=readFileSync(join(process.cwd(),"supabase/migrations/202609130001_checkout_room_workflow.sql"),"utf8");for(const token of ["checkout_rooms","checkout_defects","checkout_photos","checkout_history","checkout-evidence","enable row level security","assigned_to=auth.uid()","cleaner_id=auth.uid()"])expect(sql).toContain(token)})});

import {isHousekeepingDefect,isRepairDefect} from "./checkouts";
describe("confirmed cobweb routing",()=>{
 it.each(["ceiling spider net","Cobwebs on ceiling","Ceiling cobwebs","Ceiling cobwebs present","Siling bersawang","  CEILING  COBWEBS! "])("routes standalone %s to Cleaner",description=>{
  expect(isHousekeepingDefect({description})).toBe(true);expect(isRepairDefect({description})).toBe(false);
 });
 it.each(["Cobwebs on ceiling and hole","Ceiling hole","Ceiling moldy","Low water pressure","Air slow","Siling bersawang & berlubang","Ceiling spider net and leaking"])("retains repair/review for %s",description=>{
  expect(isHousekeepingDefect({description})).toBe(false);expect(isRepairDefect({description})).toBe(true);
 });
});

import {checkoutCurrentRoundDefects,checkoutCurrentRoundProgress,checkoutDefectStatusLabel,hasPriorCheckoutCleaningCompletion} from "./checkouts";
describe("PM reinspection presentation",()=>{
 const old="2026-11-30T03:00:00Z",prior="2026-12-05T05:30:00Z",start="2026-12-16T04:52:00Z";
 const cleaning={description:"Fan dirty",work_scope:"housekeeping",status:"open",created_at:old};
 const repair={description:"Wall moldy",work_scope:"maintenance",status:"rectified",created_at:old};
 const newRepair={...repair,status:"open",created_at:start};
 const newCleaning={...cleaning,created_at:start};
 it("preserves actual prior room-level cleaning completion without changing stored findings",()=>{
  const before=structuredClone(cleaning);
  expect(checkoutDefectStatusLabel(cleaning,"second_inspection",prior)).toBe("Done");
  expect(checkoutDefectStatusLabel(newCleaning,"second_inspection",prior)).toBe("Pending Cleaning");
  expect(checkoutDefectStatusLabel(newCleaning,"ready_for_occupancy",prior)).toBe("Done");
  expect(checkoutDefectStatusLabel(repair,"second_inspection",prior)).toBe("Done");
  expect(checkoutDefectStatusLabel(newRepair,"second_inspection",prior)).toBe("Pending Repair");
  expect(cleaning).toEqual(before);
  expect(hasPriorCheckoutCleaningCompletion({...cleaning,created_at:null},prior)).toBe(false);
  expect(hasPriorCheckoutCleaningCompletion({...cleaning,work_scope:"utmspace_reference"},prior)).toBe(false);
 });
 it("uses only current findings for current progress but keeps an unexpected historical open repair",()=>{
  const rows=[cleaning,repair,newRepair,newCleaning];
  expect(checkoutCurrentRoundDefects(rows,start)).toEqual([newRepair,newCleaning]);
  expect(checkoutCurrentRoundProgress(rows,start)).toEqual({total:1,completed:0,remaining:1,percent:0});
  expect(checkoutCurrentRoundProgress(rows)).toEqual({total:2,completed:1,remaining:1,percent:50});
  const oldUnfinished={...repair,status:"open"};
  expect(checkoutCurrentRoundDefects([...rows,oldUnfinished],start)).toContain(oldUnfinished);
  expect(checkoutCurrentRoundProgress([...rows,oldUnfinished],start)).toMatchObject({total:2,remaining:2});
 });
});

import {checkoutOccupancyExceptionNote,isCheckoutOccupancyExceptionFinding} from "./checkouts";
describe("UTMSPACE occupancy exception",()=>{
 const remark="UTMSPACE already placed a resident in this room on 17/12/2026. Cleaning was not performed.";
 const prior="2026-12-10T05:30:00Z",old="2026-12-09T04:00:00Z",current="2026-12-16T04:00:00Z";
 const housekeeping={description:"Room smelly A706",work_scope:"housekeeping",status:"open",created_at:current};
 const skipped={...housekeeping,utmspace_pdf_source:{sourceId:"DF-test",occupancyException:true}};
 it("keeps a skipped finding visibly not performed in all later room states",()=>{
  expect(isCheckoutOccupancyExceptionFinding(skipped)).toBe(true);
  for(const status of checkoutStatuses) expect(checkoutDefectStatusLabel(skipped,status,"2026-12-17T08:00:00Z",remark)).toBe("Not performed — already occupied");
  expect(hasPriorCheckoutCleaningCompletion(skipped,"2026-12-17T08:00:00Z")).toBe(false);
  expect(isCheckoutOccupancyExceptionFinding({...skipped,work_scope:"utmspace_reference"})).toBe(false);
  expect(isCheckoutOccupancyExceptionFinding({...housekeeping,utmspace_pdf_source:{occupancyException:"true"}})).toBe(false);
  expect(isCheckoutOccupancyExceptionFinding({...housekeeping,description:"Tap leaking",work_scope:"maintenance",utmspace_pdf_source:{occupancyException:true}})).toBe(false);
 });
 it("does not imply room-level cleaning completion in a skipped round; retains actual repair and earlier cleaning",()=>{
  expect(checkoutOccupancyExceptionNote({status:"ready_for_occupancy",occupancy_exception:remark})).toBe(remark);
  expect(checkoutOccupancyExceptionNote({status:"cleaning",occupancy_exception:remark})).toBe(null);
  expect(checkoutOccupancyExceptionNote({status:"ready_for_occupancy",occupancy_exception:"  "})).toBe(null);
  expect(checkoutDefectStatusLabel(housekeeping,"ready_for_occupancy",prior,remark)).toBe("Pending Cleaning");
  expect(checkoutDefectStatusLabel({...housekeeping,created_at:old},"ready_for_occupancy",prior,remark)).toBe("Done");
  expect(checkoutDefectStatusLabel({...housekeeping,status:"rectified"},"ready_for_occupancy",prior,remark)).toBe("Done");
  expect(checkoutDefectStatusLabel(housekeeping,"ready_for_occupancy",prior)).toBe("Done");
 });
});

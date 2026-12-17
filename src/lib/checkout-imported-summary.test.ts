import {expect,it} from "vitest";
import {importedCheckoutReport,isSavedCheckoutChecklist,type CheckoutSummarySourceRow} from "./checkout-imported-summary";

const row = ():CheckoutSummarySourceRow => ({
 id:"00000000-0000-4000-8000-000000000001",room_no:"B-510",created_at:"2026-11-30T03:00:00Z",
 inspection_checklist:null,blocks:{code:"B"},utmspace_pdf_source:{source:"UTMSPACE PDF",filename:"report.pdf",importedAt:"2026-11-30T03:00:00Z"},
 checkout_defects:[{id:"defect-1",description:"Wall stain",status:"open",utmspace_source_id:"DF-2026-0836",
  utmspace_pdf_source:{originalItem:"Kebersihan Dinding",reportedDate:"2026-11-20",originalFinding:"bersihkan"}},
 {id:"defect-2",description:"Poor ventilation",status:"rectified",utmspace_pdf_source:{sourceId:"DF-2026-0838",originalItem:"Pengudaraan",reportedDate:"2026-11-20"}}],
});

it("projects original findings and identifiers without making a checklist, Good or completion",()=>{
 const source=row(),before=structuredClone(source);
 expect(importedCheckoutReport(source)).toEqual({checkoutId:source.id,roomStatus:undefined,roomNo:"B510",block:"B",createdAt:source.created_at,
  reportedDate:"2026-11-20",filename:"report.pdf",defects:[
   {id:"defect-1",description:"Wall stain",status:"open",completed:false,sourceId:"DF-2026-0836",originalItem:"Kebersihan Dinding"},
   {id:"defect-2",description:"Poor ventilation",status:"rectified",completed:true,sourceId:"DF-2026-0838",originalItem:"Pengudaraan"},
  ]});
 expect(source).toEqual(before);
 expect(source.inspection_checklist).toBeNull();
});

it("preserves PDF source beside a real AB/CD checklist without inferring dates from import time",()=>{
 const source=row();
 for(const checklist of [
  {b:"B",items:Array.from({length:5},()=>[{},{}])},
  {b:"C",it:{}},
 ]){
  expect(isSavedCheckoutChecklist(checklist)).toBe(true);
  const combined={...source,inspection_checklist:checklist};
  const before=structuredClone(combined);
  expect(importedCheckoutReport(combined)).toMatchObject({checkoutId:source.id,defects:expect.any(Array)});
  expect(combined).toEqual(before);
 }
 source.checkout_defects!.forEach(d=>{d.utmspace_pdf_source={reportedDate:"2026-02-30"};});
 expect(importedCheckoutReport(source)?.reportedDate).toBeNull();
 source.checkout_defects![0].utmspace_pdf_source={reportedDate:"2026-11-20"};
 source.checkout_defects![1].utmspace_pdf_source={reportedDate:"2026-11-21"};
 expect(importedCheckoutReport(source)?.reportedDate).toBeNull();
});

it("requires a real PDF source and canonical room/block identity, supporting either block pair",()=>{
 const source=row();
 expect(importedCheckoutReport({...source,utmspace_pdf_source:null})).toBeNull();
 expect(importedCheckoutReport({...source,utmspace_pdf_source:{filename:"report.pdf"}})).toBeNull();
 expect(importedCheckoutReport({...source,room_no:"A510"})).toBeNull();
 expect(importedCheckoutReport({...source,room_no:"javascript:alert(1)"})).toBeNull();
 expect(importedCheckoutReport({...source,blocks:{code:"C"},room_no:"101"})).toMatchObject({block:"C",roomNo:"C101"});
 expect(importedCheckoutReport({...source,blocks:[{code:"D"}],room_no:"d 101"})).toMatchObject({block:"D",roomNo:"D101"});
});

it("retains every original source row with authoritative work responsibility for separate operational projection",()=>{
 const source=row();
 source.checkout_defects!.push({id:"utm-furniture",description:"Wardrobe moldy",status:"open",work_scope:"utmspace_reference",utmspace_pdf_source:{originalItem:"Almari",sourceId:"DF-external"}});
 source.checkout_defects!.push({id:"cleaning",description:"Wardrobe dirty",status:"open",work_scope:"housekeeping",utmspace_pdf_source:{originalItem:"Almari"}});
 const before=structuredClone(source);
 expect(importedCheckoutReport(source)?.defects).toHaveLength(4);
 expect(importedCheckoutReport(source)?.defects.find(d=>d.id==="utm-furniture")).toMatchObject({description:"Wardrobe moldy",work_scope:"utmspace_reference",originalItem:"Almari"});
 expect(importedCheckoutReport(source)?.defects.find(d=>d.id==="cleaning")).toMatchObject({work_scope:"housekeeping"});
 expect(source).toEqual(before);
});

it("follows completion and reopening without rewriting findings or counting UTM references",async()=>{
 const {checkoutReportProgress}=await import('./checkout-imported-summary');
 const source=row();source.status='cleaning';
 source.checkout_defects![0].work_scope='housekeeping';
 source.checkout_defects!.push({id:'ref',description:'Chair missing',status:'open',work_scope:'utmspace_reference'});
 const before=structuredClone(source);
 const pending=importedCheckoutReport(source)!;
 expect(checkoutReportProgress(pending)).toEqual({total:2,completed:1,percent:50});
 const ready=importedCheckoutReport({...source,status:'ready_for_occupancy'})!;
 expect(checkoutReportProgress(ready)).toEqual({total:2,completed:2,percent:100});
 expect(ready.defects[0].completed).toBe(true);
 expect(ready.defects[2].completed).toBe(false);
 expect(checkoutReportProgress(importedCheckoutReport(source)!)).toEqual({total:2,completed:1,percent:50});
 expect(source).toEqual(before);
});

it("shows old cleaning as completed after a PM reinspection, and separately counts the new pending findings",async()=>{
 const {checkoutReportProgress}=await import("./checkout-imported-summary");
 const source=row();
 source.status="second_inspection";
 source.prior_ready_at="2026-12-05T05:30:00Z";
 source.checkout_defects=[
   {id:"prior-clean",description:"Toilet dirty",status:"open",work_scope:"housekeeping",created_at:source.created_at},
   {id:"prior-repair",description:"Wall moldy",status:"rectified",work_scope:"maintenance",created_at:source.created_at},
   {id:"new-repair",description:"Wall moldy",status:"open",work_scope:"maintenance",created_at:"2026-12-16T04:52:00Z"},
   {id:"new-clean",description:"Fan dirty",status:"open",work_scope:"housekeeping",created_at:"2026-12-16T04:52:00Z"},
   {id:"ref",description:"Wardrobe moldy",status:"open",work_scope:"utmspace_reference",created_at:source.created_at}
 ];
 const before=structuredClone(source),report=importedCheckoutReport(source)!;
 expect(report.defects.map(d=>d.completed)).toEqual([true,true,false,false,false]);
 expect(checkoutReportProgress(report)).toEqual({total:4,completed:2,percent:50});
 expect(source).toEqual(before);
 expect(importedCheckoutReport({...source,status:"ready_for_occupancy"})?.defects.map(d=>d.completed)).toEqual([true,true,true,true,false]);
});


it("retains prior actual cleaning but never counts the skipped occupied-room finding as completed, including a later round",async()=>{
 const {A706_OCCUPANCY_EXCEPTION_REMARK}=await import("./checkout-occupancy-exception");
 const {checkoutReportProgress}=await import("./checkout-imported-summary");
 const source=row();source.status="ready_for_occupancy";source.occupancy_exception=A706_OCCUPANCY_EXCEPTION_REMARK;
 source.prior_ready_at="2026-12-10T05:09:50Z";
 source.checkout_defects=[
  {id:"prior-clean",description:"Floor dirty",status:"open",work_scope:"housekeeping",created_at:source.created_at},
  {id:"prior-repair",description:"Wall stain",status:"rectified",work_scope:"maintenance",created_at:source.created_at},
  {id:"new-smell",description:"Room still smells musty",status:"open",work_scope:"housekeeping",created_at:"2026-12-16T09:32:58Z",utmspace_pdf_source:{occupancyException:true}},
  {id:"ref",description:"Wardrobe",status:"open",work_scope:"utmspace_reference",created_at:source.created_at},
 ];
 const before=structuredClone(source),report=importedCheckoutReport(source)!;
 expect(report.occupancyException).toBe(A706_OCCUPANCY_EXCEPTION_REMARK);
 expect(report.defects.map(d=>d.completed)).toEqual([true,true,false,false]);
 expect(report.defects[2].occupancyException).toBe(true);
 expect(checkoutReportProgress(report)).toEqual({total:3,completed:2,percent:67});
 expect(source).toEqual(before);
 const later=importedCheckoutReport({...source,occupancy_exception:null,prior_ready_at:"2026-12-17T07:32:00Z"})!;
 expect(later.defects[2].completed).toBe(false);
});

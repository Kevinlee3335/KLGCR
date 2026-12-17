import {readFileSync,writeFileSync} from "node:fs";
import { render, cleanup, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Page from "./page";

const state=vi.hoisted(()=>({select:vi.fn(),painting:[] as {status:string}[],completed:false,occupancyException:null as string|null}));
vi.mock("@/lib/auth",()=>({requireRole:async()=>({id:"admin",role:"admin",username:"mary"})}));
vi.mock("@/components/app-shell",()=>({AppShell:({children}:{children:React.ReactNode})=><main>{children}</main>}));
vi.mock("../pdf-actions",()=>({assignImportedCheckout:vi.fn()}));
vi.mock("../actions",()=>({assignCleanerReportedCheckout:vi.fn(),completeInspection:vi.fn(),handToCleaning:vi.fn(),markReady:vi.fn(),updateOccupancyPax:vi.fn(),transferCheckoutTask:vi.fn(),transferCheckoutCleanerTask:vi.fn()}));
vi.mock("@/app/(dashboard)/admin/super-admin/actions",()=>({manageCheckoutAsSuperAdmin:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({
 from:(table:string)=>{
  const room={id:"room",reference_no:"CO-B317",room_no:"B317",utmspace_defects:"Wardrobe moldy\nWardrobe dirty\nTable moldy",painting:state.painting,status:state.occupancyException?"ready_for_occupancy":state.completed?"verification":"rectification",occupancy_exception:state.occupancyException,assigned_to:"tech",cleaner_id:state.occupancyException?"cleaner":null,block:{code:"B"}};
  const data=table==="checkout_rooms"?[room]:table==="checkout_defects"?[
   {id:"external",description:"Wardrobe moldy",status:"open",source:"utmspace",work_scope:"utmspace_reference",utmspace_pdf_source:{sourceId:"DF-external",title:"Wardrobe moldy B317",originalItem:"Almari",originalFinding:"berkulat"}},
   {id:"dirty",description:"Wardrobe dirty",status:"open",source:"utmspace",work_scope:"housekeeping",utmspace_pdf_source:{sourceId:"DF-cleaning",originalItem:"Almari",originalFinding:"kotor",...(state.occupancyException?{occupancyException:true}:{})}},
   {id:"review",description:"Table moldy",status:state.completed?"rectified":"open",source:"utmspace",work_scope:"maintenance"},
  ]:table==="checkout_photos"?[
   {id:"source-photo",defect_id:"external",kind:"inspection",storage_path:"utm-wardrobe.jpg",utmspace_pdf_source:{sourceId:"DF-external",title:"Wardrobe moldy B317"}},
   {id:"work-photo",defect_id:"review",kind:"inspection",storage_path:"table.jpg"},
  ]:[];
  const query={select:(columns:string)=>{state.select(table,columns);return query;},is:()=>query,eq:()=>query,order:()=>query,single:async()=>({data:room}),then:(resolve:(result:unknown)=>unknown)=>Promise.resolve({data}).then(resolve)};
  return query;
 },
 storage:{from:()=>({createSignedUrls:async(paths:string[])=>({data:paths.map(path=>({path,signedUrl:`https://photos.example/${path}`})),error:null})})},
})}));
afterEach(()=>{cleanup();state.painting=[];state.completed=false;state.occupancyException=null;});
it("separates external furniture into source reference without removing originals, cleaner findings or unknown repairs",async()=>{
 const {container}=render(await Page({params:Promise.resolve({id:"room"}),searchParams:Promise.resolve({})}));
 const register=container.querySelector(".defect-list")!;
 expect(register).toHaveTextContent("Wardrobe dirty");
 expect(register).toHaveTextContent("Table moldy");
 expect(register).toHaveTextContent("Pending Cleaning");
 expect(register).toHaveTextContent("Pending Repair");
 expect(register.querySelector('.status-open')).not.toHaveTextContent(/^open$/i);
 if(process.env.CHECKOUT_BADGE_QA==='1') writeFileSync('/tmp/checkout-badge-qa.html', '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+readFileSync('src/app/globals.css','utf8')+'</style><body><div style="max-width:1600px;padding:16px;margin:auto">'+container.innerHTML+'</div></body>');
 expect(register).not.toHaveTextContent("Wardrobe moldy");
 expect(screen.getByText("Repair completion: 0% · 0/1 defects")).toBeInTheDocument();
 const reference=container.querySelector(".checkout-source-reference")!;
 expect(reference).toHaveTextContent("Wardrobe moldy B317");
 expect(reference).toHaveTextContent("Under UTM SPACE · Reference only");
 expect(reference).toHaveTextContent("berkulat");
 expect(reference.querySelector('img[src="https://photos.example/utm-wardrobe.jpg"]')).not.toBeNull();
 const workPhotos=container.querySelector(".checkout-evidence")!;
 expect(workPhotos.querySelector('img[src="https://photos.example/table.jpg"]')).not.toBeNull();
 expect(workPhotos.querySelector('img[src="https://photos.example/utm-wardrobe.jpg"]')).toBeNull();
 expect(container.querySelectorAll("img")).toHaveLength(2);
 expect(state.select).toHaveBeenCalledWith("checkout_defects",expect.stringContaining("work_scope"));
});

it.each(['assigned','in_progress','completed'])('shows cleaner assignment only after painting %s is complete',async status=>{
 state.completed=true;state.painting=[{status}];
 render(await Page({params:Promise.resolve({id:"room"}),searchParams:Promise.resolve({})}));
 expect(screen.getByText('Done')).toBeInTheDocument();
 expect(screen.queryByText('rectified')).toBeNull();
 if(status==='completed') expect(screen.getByRole('button',{name:'Assign Cleaner'})).toBeInTheDocument();
 else {expect(screen.queryByRole('button',{name:'Assign Cleaner'})).not.toBeInTheDocument();expect(screen.getByText(/General Worker painting is not completed/)).toBeInTheDocument();}
});

it("shows an occupancy exception without reporting completed cleaning or verified housekeeping",async()=>{
 state.completed=true;state.occupancyException="UTMSPACE placed a tenant in the room on 17/12/2026. Cleaning was not performed.";
 const {container}=render(await Page({params:Promise.resolve({id:"room"}),searchParams:Promise.resolve({})}));
 expect(screen.getByText("Ready for Occupancy")).toBeInTheDocument();
 expect(screen.getByText("Cleaning not performed — already occupied")).toBeInTheDocument();
 expect(screen.getByText(state.occupancyException)).toBeInTheDocument();
 expect(container.querySelector(".defect-list")).toHaveTextContent("Not performed — already occupied");
 expect(container.querySelector(".defect-list")).toHaveTextContent("Done");
 expect(screen.queryByText("Room verified ready for occupancy.")).toBeNull();
 expect(screen.queryByRole("button",{name:"Complete Cleaning on behalf of Cleaner"})).toBeNull();
 expect(state.select).toHaveBeenCalledWith("checkout_rooms",expect.stringContaining("occupancy_exception"));
});

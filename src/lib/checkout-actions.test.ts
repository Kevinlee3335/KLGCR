/* eslint-disable @typescript-eslint/no-explicit-any */
import {beforeEach,describe,it,expect,vi} from "vitest";
const state=vi.hoisted(()=>({actor:{id:"admin",role:"admin",username:"mary"} as {id:string;role:string;username?:string},tables:{} as Record<string,any[]>,objects:[] as any[],notifications:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:vi.fn(async(roles:string[])=>{if(!roles.includes(state.actor.role))throw new Error("Forbidden");return state.actor})}));
vi.mock("next/navigation",()=>({redirect:(url:string)=>{throw new Error(url)}}));
vi.mock("next/cache",()=>({revalidatePath:vi.fn()}));
vi.mock("@/lib/app-notifications",()=>({createAppNotifications:state.notifications,notifyActiveAdmins:state.notifications,pushAppNotification:state.notifications}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({rpc:async(name:string,args:{p_room:string})=>{if(name!=="complete_checkout_cleaning")throw new Error("Unexpected RPC");const r=state.tables.checkout_rooms.find(r=>r.id===args.p_room&&r.cleaner_id===state.actor.id&&r.status==="cleaning");if(!r)return {data:null,error:{message:"Room is no longer assigned"}};r.status="ready_for_occupancy";r.ready_at="now";state.tables.checkout_history.push({checkout_room_id:r.id,actor_id:state.actor.id,action:"cleaning_completed",from_status:"cleaning",to_status:"ready_for_occupancy"});return {data:r,error:null}},storage:{from:()=>({upload:async()=>({error:null}),list:async()=>({data:state.objects,error:null})})},from:(table:string)=>{
 const rows=state.tables[table]||[],filters:((r:any)=>boolean)[]=[];let patch:any=null,insert:any=null;
 const result=()=>{if(insert){state.tables[table]??=[];state.tables[table].push(...(Array.isArray(insert)?insert:[insert]));return {data:null,error:null}}const matches=rows.filter(r=>filters.every(f=>f(r)));if(patch)matches.forEach(r=>Object.assign(r,patch));return {data:matches.map(r=>table==="checkout_rooms"?{...r,defects:state.tables.checkout_defects.filter(d=>d.checkout_room_id===r.id)}:r),error:null}};
 const q:any={select:()=>q,limit:()=>q,or:()=>q,update:(p:any)=>{patch=p;return q},insert:(p:any)=>{insert=p;return q},eq:(k:string,v:any)=>{filters.push(r=>r[k]===v);return q},is:(k:string,v:any)=>{filters.push(r=>r[k]===v);return q},not:(k:string,_op:string,v:any)=>{filters.push(r=>r[k]!==v);return q},in:(k:string,v:any[])=>{filters.push(r=>v.includes(r[k]));return q},single:async()=>{const r=result();return {...r,data:r.data?.[0]||null}},maybeSingle:async()=>{const r=result();return {...r,data:r.data?.[0]||null}},then:(resolve:any)=>Promise.resolve(result()).then(resolve)};return q;
 }})}));
import {assignCleanerReportedCheckout,handToCleaning,markReady,completeInspection} from "@/app/(dashboard)/admin/checkouts/actions";
import {completeRectification,completeCleaning} from "@/app/(dashboard)/staff/checkouts/actions";
import {checkoutProgress} from "./checkouts";
function form(values:Record<string,string|string[]>={},photo=false){const f=new FormData();for(const [k,v]of Object.entries(values))for(const x of Array.isArray(v)?v:[v])f.append(k,x);if(photo)f.append("photo",new File(["photo"],"evidence.jpg",{type:"image/jpeg"}));return f}
const room=()=>state.tables.checkout_rooms[0];
beforeEach(()=>{state.actor={id:"admin",role:"admin",username:"mary"};state.notifications.mockClear();state.objects=[];state.tables={checkout_rooms:[{id:"room",reference_no:"TEST",room_no:"TEST",deleted_at:null,status:"rectification",assigned_to:"tech",cleaner_id:null}],checkout_defects:[{id:"a",checkout_room_id:"room",description:"Fan",status:"open"},{id:"b",checkout_room_id:"room",description:"Tap",status:"open"}],profiles:[{id:"cleaner",role:"cleaner",is_active:true}],checkout_history:[],checkout_photos:[]}});
describe("check-out server action flow (isolated database)",()=>{
 it("completes only our repair while preserving an open UTM furniture reference",async()=>{
  state.actor={id:"tech",role:"maintenance_staff"};
  state.tables.checkout_defects=[
   {id:"ours",checkout_room_id:"room",description:"Window broken",status:"open",work_scope:"maintenance"},
   {id:"reference",checkout_room_id:"room",description:"Wardrobe moldy",status:"open",work_scope:"utmspace_reference"},
  ];
  await expect(completeRectification("room",form({rectifiedDefects:["reference"]},true))).rejects.toThrow("Select%20at%20least%20one%20open%20defect");
  expect(state.tables.checkout_photos).toEqual([]);
  expect(state.tables.checkout_history).toEqual([]);
  await expect(completeRectification("room",form({rectifiedDefects:["ours","reference"],notes:"Window repaired"},true))).rejects.toThrow("/staff/checkouts/room");
  expect(room().status).toBe("verification");
  expect(state.tables.checkout_defects.find(d=>d.id==="reference")).toMatchObject({status:"open",work_scope:"utmspace_reference"});
  expect(state.tables.checkout_photos[0].defect_id).toBe("ours");
  expect(checkoutProgress(state.tables.checkout_defects)).toEqual({total:1,completed:1,remaining:0,percent:100});
 });
 it("does not assign a reference-only room to maintenance from a direct admin submission",async()=>{
  Object.assign(room(),{status:"second_inspection",assigned_to:null,utmspace_defects:"Wardrobe moldy"});
  state.tables.profiles.push({id:"tech",role:"maintenance_staff",is_active:true,deleted_at:null});
  state.tables.checkout_defects=[{id:"reference",checkout_room_id:"room",description:"Wardrobe moldy",status:"open",work_scope:"utmspace_reference"}];
  await expect(completeInspection("room",form({assignee:"tech"}))).rejects.toThrow("no%20KLG%20repair%20work");
  expect(room()).toMatchObject({status:"second_inspection",assigned_to:null});
  expect(state.tables.checkout_history).toEqual([]);
  expect(state.notifications).not.toHaveBeenCalled();
 });
 it("allows source-reference-only rooms to be assigned a cleaner without marking the reference repaired",async()=>{
  Object.assign(room(),{status:"second_inspection",assigned_to:null,utmspace_defects:"Wardrobe moldy"});
  state.tables.checkout_defects=[{id:"reference",checkout_room_id:"room",description:"Wardrobe moldy",status:"open",work_scope:"utmspace_reference"}];
  const original=structuredClone(state.tables.checkout_defects);
  await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("/admin/checkouts/room");
  expect(room()).toMatchObject({status:"cleaning",cleaner_id:"cleaner"});
  expect(state.tables.checkout_defects).toEqual(original);
 });
 it("persists partial repairs, assigns cleaning and marks the room ready after cleaning",async()=>{
 state.actor={id:"tech",role:"maintenance_staff"};
 await expect(completeRectification("room",form({rectifiedDefects:["a"],notes:"Fan fixed"},true))).rejects.toThrow("/staff/checkouts/room");
 expect(room().status).toBe("rectification");expect(state.tables.checkout_photos[0].defect_id).toBe("a");expect(checkoutProgress(state.tables.checkout_defects).percent).toBe(50);
 await expect(completeRectification("room",form({rectifiedDefects:["b"]},true))).rejects.toThrow("/staff/checkouts/room");expect(room().status).toBe("verification");
 state.actor={id:"admin",role:"admin",username:"mary"};await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("/admin/checkouts/room");expect(room().status).toBe("cleaning");
 state.actor={id:"cleaner",role:"cleaner"};await expect(completeCleaning("room",form({},true))).rejects.toThrow("/staff/checkouts/room");expect(room().status).toBe("ready_for_occupancy");expect(state.tables.checkout_history).toHaveLength(4);
 });
 it("directly assigns a No Defect room and preserves its original marker",async()=>{room().status="second_inspection";room().utmspace_defects="No Defect";state.tables.checkout_defects=[{id:"none",checkout_room_id:"room",description:"No Defect",status:"open"}];await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("/admin/checkouts/room");expect(room().status).toBe("cleaning");expect(state.tables.checkout_defects[0].description).toBe("No Defect");expect(state.tables.checkout_history[0].from_status).toBe("second_inspection")});
 it("assigns a cleaning-only room directly while keeping its findings and evidence unchanged",async()=>{
  Object.assign(room(),{status:"second_inspection",assigned_to:null,utmspace_defects:"Fan dirty\nSink dirty\nWC dirty"});
  state.tables.checkout_defects=["Fan dirty","Sink dirty","WC dirty"].map((description,i)=>({id:String(i),checkout_room_id:"room",description,status:"open"}));
  state.tables.checkout_photos=[{checkout_room_id:"room",defect_id:"0",storage_path:"original-before.jpg"}];
  const originalDefects=structuredClone(state.tables.checkout_defects),originalPhotos=structuredClone(state.tables.checkout_photos);
  await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("/admin/checkouts/room");
  expect(room()).toMatchObject({status:"cleaning",cleaner_id:"cleaner",assigned_to:null,utmspace_defects:"Fan dirty\nSink dirty\nWC dirty"});
  expect(state.tables.checkout_defects).toEqual(originalDefects);expect(state.tables.checkout_photos).toEqual(originalPhotos);
  expect(state.tables.checkout_history).toHaveLength(1);
  expect(state.notifications).toHaveBeenCalledWith(expect.objectContaining({recipientIds:["cleaner"]}));
 });
 it.each(["Curtain dirty","Floor trap dirty","Table dirty","Door dirty","Wardrobe dirty","Bed dirty"])("directly assigns the newly confirmed %s finding to housekeeping",async description=>{
  Object.assign(room(),{status:"second_inspection",assigned_to:null,utmspace_defects:description});
  state.tables.checkout_defects=[{id:"dirty",checkout_room_id:"room",description,status:"open"}];
  await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("/admin/checkouts/room");
  expect(room()).toMatchObject({status:"cleaning",cleaner_id:"cleaner",utmspace_defects:description});
  expect(state.tables.checkout_defects[0]).toMatchObject({description,status:"open"});
 });
 it.each(["Window dirty","Wall moldy","Sink leaking"])("keeps a room with %s out of direct cleaning assignment",async description=>{
  Object.assign(room(),{status:"second_inspection",assigned_to:null,utmspace_defects:`Fan dirty\n${description}`});
  state.tables.checkout_defects=[{id:"dirty",checkout_room_id:"room",description:"Fan dirty",status:"open"},{id:"repair",checkout_room_id:"room",description,status:"open"}];
  await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("not%20ready");
  expect(room().status).toBe("second_inspection");expect(state.tables.checkout_history).toHaveLength(0);expect(state.notifications).not.toHaveBeenCalled();
 });
 it("assigns a new cleaning-only round without reassigning completed prior repairs or changing prior evidence",async()=>{
  Object.assign(room(),{status:"second_inspection",assigned_to:null,utmspace_defects:"Previous repair: Window broken",reinspection_started_at:"2026-12-16T00:00:00Z"});
  state.tables.checkout_defects=[
   {id:"old-repair",checkout_room_id:"room",description:"Window broken",status:"rectified",work_scope:"maintenance",created_at:"2026-12-01T00:00:00Z"},
   {id:"old-cleaning",checkout_room_id:"room",description:"Floor dirty",status:"open",work_scope:"housekeeping",created_at:"2026-12-01T00:00:00Z"},
   {id:"new-cleaning",checkout_room_id:"room",description:"Fan dirty",status:"open",work_scope:"housekeeping",created_at:"2026-12-16T00:00:00Z"},
  ];
  const before=structuredClone(state.tables.checkout_defects);
  state.tables.profiles.push({id:"tech",role:"maintenance_staff",is_active:true,deleted_at:null});
  await expect(completeInspection("room",form({assignee:"tech"}))).rejects.toThrow("no%20KLG%20repair%20work");
  expect(room().assigned_to).toBeNull();
  await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("/admin/checkouts/room");
  expect(room()).toMatchObject({status:"cleaning",cleaner_id:"cleaner"});
  expect(state.tables.checkout_defects).toEqual(before);
 });
 it("does not hand a reopened room to cleaning when an older unresolved repair remains",async()=>{
  Object.assign(room(),{status:"second_inspection",assigned_to:null,utmspace_defects:"Previous repair: Window broken",reinspection_started_at:"2026-12-16T00:00:00Z"});
  state.tables.checkout_defects=[
   {id:"old-repair",checkout_room_id:"room",description:"Window broken",status:"open",work_scope:"maintenance",created_at:"2026-12-01T00:00:00Z"},
   {id:"new-cleaning",checkout_room_id:"room",description:"Fan dirty",status:"open",work_scope:"housekeeping",created_at:"2026-12-16T00:00:00Z"},
  ];
  await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("not%20ready");
  expect(room()).toMatchObject({status:"second_inspection",cleaner_id:null});
 });
 it("does not hide conflicting source notes behind a cleaning-only defect row",async()=>{
  Object.assign(room(),{status:"second_inspection",utmspace_defects:"Fan dirty\nSink leaking"});
  state.tables.checkout_defects=[{id:"dirty",checkout_room_id:"room",description:"Fan dirty",status:"open"}];
  await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("not%20ready");
  expect(state.tables.checkout_history).toHaveLength(0);
 });
 it("blocks housekeeping with outstanding defects and rejects duplicate handovers",async()=>{room().status="verification";await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("not%20ready");expect(state.tables.checkout_history).toHaveLength(0);room().status="cleaning";await expect(handToCleaning("room",form({cleaner:"cleaner"}))).rejects.toThrow("not%20ready");expect(state.notifications).not.toHaveBeenCalled()});

 it("blocks final readiness with unresolved repairs",async()=>{room().status="verification";room().cleaner_id="cleaner";await expect(markReady("room",form({pax:"2"}))).rejects.toThrow("Complete%20all%20repair");expect(room().status).toBe("verification");expect(state.tables.checkout_history).toHaveLength(0)});
 it("rejects unassigned repair submissions without changing records",async()=>{state.actor={id:"other",role:"maintenance_staff"};await expect(completeRectification("room",form({rectifiedDefects:["a"]},true))).rejects.toThrow("not%20assigned");expect(checkoutProgress(state.tables.checkout_defects).percent).toBe(0);expect(state.tables.checkout_history).toHaveLength(0)});
});

it("stores all seven legacy uploaded photos and rejects 21 before updating defects",async()=>{
 state.actor={id:"tech",role:"maintenance_staff"};
 const f=form({rectifiedDefects:["a"]});
 for(let i=0;i<7;i++)f.append("photo",new File(["photo"],`photo${i}.jpg`,{type:"image/jpeg"}));
 await expect(completeRectification("room",f)).rejects.toThrow("/staff/checkouts/room");
 expect(state.tables.checkout_photos).toHaveLength(7);
 const tooMany=form({rectifiedDefects:["b"]});
 for(let i=0;i<21;i++)tooMany.append("photo",new File(["photo"],`photo${i}.jpg`,{type:"image/jpeg"}));
 await expect(completeRectification("room",tooMany)).rejects.toThrow("1%20and%2020");
 expect(state.tables.checkout_photos).toHaveLength(7);
 expect(state.tables.checkout_defects.find(d=>d.id==="b").status).toBe("open");
});

it("saves all 20 directly uploaded photos together before updating the defect",async()=>{
 state.actor={id:"tech",role:"maintenance_staff"};
 const f=form({rectifiedDefects:["a"]});
 for(let i=0;i<20;i++){const name=`${crypto.randomUUID()}.jpg`;state.objects.push({name,metadata:{size:5}});f.append("photoPaths",`room/completion/${name}`);}
 await expect(completeRectification("room",f)).rejects.toThrow("/staff/checkouts/room");
 expect(state.tables.checkout_photos).toHaveLength(20);
 expect(state.tables.checkout_photos.every(p=>p.defect_id==="a")).toBe(true);
 expect(state.tables.checkout_defects.find(d=>d.id==="a").status).toBe("rectified");
});
it("rejects missing direct uploads without marking a defect complete",async()=>{
 state.actor={id:"tech",role:"maintenance_staff"};
 const f=form({rectifiedDefects:["a"],photoPaths:`room/completion/${crypto.randomUUID()}.jpg`});
 await expect(completeRectification("room",f)).rejects.toThrow("incomplete");
 expect(state.tables.checkout_photos).toHaveLength(0);
 expect(state.tables.checkout_defects.find(d=>d.id==="a").status).toBe("open");
});

it("Admin manual inspection preserves seven signed-upload photos and assigns maintenance",async()=>{
 room().status="second_inspection";
 state.tables.profiles.push({id:"tech",role:"maintenance_staff",is_active:true,full_name:"Abdullah",deleted_at:null});
 const f=form({assignee:"tech",notes:"Inspection confirmed"});
 for(let i=0;i<7;i++){const name=crypto.randomUUID()+".jpg";state.objects.push({name,metadata:{size:10}});f.append("photoPaths","room/inspection/"+name);}
 await expect(completeInspection("room",f)).rejects.toThrow("/admin/checkouts/room");
 expect(room().status).toBe("rectification");expect(room().assigned_to).toBe("tech");
 expect(state.tables.checkout_photos).toHaveLength(7);expect(state.tables.checkout_photos.every(p=>p.kind==="inspection")).toBe(true);
 expect(state.notifications).toHaveBeenCalledExactlyOnceWith({
  recipientIds:["tech"],title:"New check-out room for rectification",
  body:"TEST · Room TEST was assigned to you after inspection.",href:"/staff/checkouts/room",deferPush:true,
 });
 await expect(completeInspection("room",f)).rejects.toThrow("no%20longer%20awaiting%20maintenance%20assignment");
 expect(state.notifications).toHaveBeenCalledTimes(1);
});
it("Admin manual inspection does not assign when any uploaded photo is missing",async()=>{
 room().status="second_inspection";state.tables.profiles.push({id:"tech",role:"maintenance_staff",is_active:true,full_name:"Abdullah",deleted_at:null});
 const f=form({assignee:"tech",photoPaths:"room/inspection/"+crypto.randomUUID()+".jpg"});
 await expect(completeInspection("room",f)).rejects.toThrow("incomplete");
 expect(room().status).toBe("second_inspection");expect(state.tables.checkout_photos).toHaveLength(0);
 expect(state.notifications).not.toHaveBeenCalled();
});

it("assigns a cleaner-reported defect without a new inspection and preserves the original notes", async () => {
 Object.assign(room(), { status: "second_inspection", assigned_to: null, inspection_notes: "Original inspection" });
 state.tables.checkout_defects[0].source = "cleaner";
 state.tables.profiles.push({ id: "tech", role: "maintenance_staff", is_active: true, deleted_at: null });

 await expect(assignCleanerReportedCheckout("room", form({ assignee: "tech" }))).rejects.toThrow("/admin/checkouts/room");

 expect(room()).toMatchObject({ status: "rectification", assigned_to: "tech", inspection_notes: "Original inspection" });
 expect(state.tables.checkout_photos).toHaveLength(0);
 expect(state.tables.checkout_history[0].action).toBe("maintenance_assigned");
 expect(state.notifications).toHaveBeenCalledWith(expect.objectContaining({ recipientIds: ["tech"] }));
});

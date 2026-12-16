"use server";
import { hasUnfinishedPainting } from "@/lib/checkout-progress";
import { EVIDENCE_TYPES, MAX_EVIDENCE_BYTES } from "@/lib/photo-limits";
import { signCheckoutPhotoUploads } from "@/lib/checkout-photo-uploads";
import { checkoutCurrentRoundDefects,checkoutProgress,isRepairDefect } from "@/lib/checkouts";
import { hasOnlyNonRepairCheckoutNotes } from "@/lib/checkout-work-scope";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createAppNotifications, pushAppNotification } from "@/lib/app-notifications";
import { createClient } from "@/lib/supabase/server";

function go(id:string,error?:string):never {return redirect(`/admin/checkouts/${id}${error?`?error=${encodeURIComponent(error)}`:""}`)}
function pickedDefects(value:FormDataEntryValue|null){try{const parsed=JSON.parse(String(value||"[]"));if(!Array.isArray(parsed))return [];return parsed.map((row)=>String(row?.description||"").trim()).filter((description)=>description.length>0&&description.length<=2000).slice(0,20);}catch{return [];}}
async function history(db:Awaited<ReturnType<typeof createClient>>, roomId:string, actor:string, action:string, notes?:string, from_status?:string, to_status?:string){return db.from("checkout_history").insert({checkout_room_id:roomId,actor_id:actor,action,notes:notes||null,from_status:from_status||null,to_status:to_status||null});}
async function upload(db:Awaited<ReturnType<typeof createClient>>, roomId:string, actor:string, file:File, kind:"inspection"|"completion"|"cleaning", defectId?:string){
 if(!file.size)return null; if(file.size>10*1024*1024) throw new Error("Each photo must be 10 MB or smaller."); if(!["image/jpeg","image/png","image/webp"].includes(file.type))throw new Error("Photos must be JPG, PNG, or WebP.");
 const ext=file.name.split(".").pop()?.toLowerCase()||"jpg"; const path=`${roomId}/${kind}/${crypto.randomUUID()}.${ext}`;
 const {error}=await db.storage.from("checkout-evidence").upload(path,file,{contentType:file.type}); if(error)throw error;
 const saved=await db.from("checkout_photos").insert({checkout_room_id:roomId,defect_id:defectId||null,kind,storage_path:path,uploaded_by:actor}); if(saved.error)throw saved.error; return path;
}
export async function createCheckout(data:FormData){const actor=await requireRole(["admin"]);const db=await createClient();const block=String(data.get("block"));const room=String(data.get("room")||"").trim();const selectedDefects=pickedDefects(data.get("checkoutDefects"));const legacyDefects=String(data.get("defects")||"").trim();const defects=selectedDefects.length?selectedDefects.join("\n"):legacyDefects;if(!block||!room||!defects)redirect("/admin/checkouts?error=Block%2C+room+and+UTMSPACE+defects+are+required");const {data:r,error}=await db.from("checkout_rooms").insert({block_id:Number(block),room_no:room,utmspace_defects:defects,created_by:actor.id}).select("id").single();if(error||!r)redirect(`/admin/checkouts?error=${encodeURIComponent(error?.message||"Unable to create record")}`);const rows=defects.split(/\n+/).map(x=>x.replace(/^[-•\d.)\s]+/,"").trim()).filter(Boolean).map(description=>({checkout_room_id:r.id,description,source:"utmspace",created_by:actor.id}));const result=await db.from("checkout_defects").insert(rows);if(result.error)go(r.id,result.error.message);await history(db,r.id,actor.id,"record_created","UTMSPACE check-out defects imported",undefined,"second_inspection");revalidatePath("/admin/checkouts");go(r.id);}
export async function completeInspection(id: string, data: FormData) {
 return assignCheckoutForRepair(id, data, true);
}

export async function assignCleanerReportedCheckout(id: string, data: FormData) {
 return assignCheckoutForRepair(id, data, false);
}

async function assignCheckoutForRepair(id: string, data: FormData, includesInspection: boolean) {
 const actor = await requireRole(["admin"]);
 const db = await createClient();
 const { data: room } = await db.from("checkout_rooms")
  .select("id,reference_no,room_no,reinspection_started_at").is("deleted_at", null).eq("id", id).eq("status", "second_inspection").maybeSingle();
 if (!room) go(id, "Room is no longer awaiting maintenance assignment.");

 const assignee = String(data.get("assignee") || "");
 if (!assignee) go(id, "Assign maintenance staff before sending for rectification.");
 const { data: validAssignee } = await db.from("profiles").select("id").eq("id", assignee)
  .eq("role", "maintenance_staff").eq("is_active", true).is("deleted_at", null).maybeSingle();
 if (!validAssignee) go(id, "Select an active maintenance staff member.");

 const notes = includesInspection ? String(data.get("notes") || "").trim() : "";
 if (includesInspection) {
  const selected = pickedDefects(data.get("newDefects"));
  const extra = String(data.get("newDefect") || "").trim();
  const newDefects = selected.length ? selected : extra ? [extra] : [];
  if (newDefects.length) {
   const { error } = await db.from("checkout_defects").insert(newDefects.map(description => ({
    checkout_room_id: id, description, source: "second_inspection", created_by: actor.id,
   })));
   if (error) go(id, error.message);
  }
  try {
   const paths = data.getAll("photoPaths");
   if (paths.length) {
    const prefix = id + "/inspection/";
    if (paths.length > 20 || new Set(paths).size !== paths.length || paths.some(
     p => typeof p !== "string" || !p.startsWith(prefix) || !/^[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(p.slice(prefix.length)),
    )) throw new Error("Attach up to 20 valid inspection photos.");
    const { data: objects, error: photoError } = await db.storage.from("checkout-evidence").list(id + "/inspection", { limit: 1000 });
    if (photoError || paths.some(p => !objects?.some(o => o.name === String(p).slice(prefix.length) && Number(o.metadata?.size) > 0))) {
     throw new Error("Photo upload is incomplete. Retry before completing inspection.");
    }
    const { error } = await db.from("checkout_photos").insert(paths.map(storage_path => ({
     checkout_room_id: id, kind: "inspection", storage_path, uploaded_by: actor.id,
    })));
    if (error) throw error;
   } else {
    const files = data.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length > 20) throw new Error("Maximum 20 inspection photos.");
    for (const file of files) await upload(db, id, actor.id, file, "inspection");
   }
  } catch (error) {
   go(id, error instanceof Error ? error.message : "Photo upload failed");
  }
 } else {
  const { data: defect, error } = await db.from("checkout_defects").select("id")
   .eq("checkout_room_id", id).eq("source", "cleaner").eq("status", "open").limit(1).maybeSingle();
  if (error || !defect) go(id, error?.message || "This room has no open cleaner-reported defects.");
 }

 const { data: workFindings, error: workError } = await db.from("checkout_defects").select("description,status,work_scope,created_at").eq("checkout_room_id", id);
 if (workError || !checkoutCurrentRoundDefects(workFindings || [], room.reinspection_started_at).some(isRepairDefect)) go(id, workError?.message || "This room has no KLG repair work. Use the cleaner assignment when ready.");

 const { data: assigned, error } = await db.from("checkout_rooms").update({
  ...(includesInspection ? { inspection_notes: notes || null } : {}),
  assigned_to: assignee,
  status: "rectification",
 }).is("deleted_at", null).eq("id", id).eq("status", "second_inspection").select("id").maybeSingle();
 if (error || !assigned) go(id, error?.message || "Room is no longer awaiting maintenance assignment.");

 await history(db, id, actor.id, includesInspection ? "inspection_completed" : "maintenance_assigned",
  notes, "second_inspection", "rectification");
 try {
  const assignmentReason = includesInspection ? "after inspection" : "after a cleaner reported a defect";
  const alert = {
   recipientIds: [assignee],
   title: "New check-out room for rectification",
   body: `${room.reference_no} · Room ${room.room_no} was assigned to you ${assignmentReason}.`,
   href: `/staff/checkouts/${id}`,
   deferPush: true,
  };
  if (includesInspection) {
   // The database records the bell notification with the inspection assignment.
   await pushAppNotification(alert);
  } else {
   await createAppNotifications({ ...alert, type: "checkout_assigned", entityId: id });
  }
 } catch (error) {
  console.error("Unable to notify maintenance about the check-out room", error);
 }
 revalidatePath("/staff");
 revalidatePath("/staff/checkouts");
 revalidatePath("/admin/checkouts");
 revalidatePath(`/admin/checkouts/${id}`);
 go(id);
}
export async function handToCleaning(id:string,data:FormData){const actor=await requireRole(["admin"]);if(!["mary","fikri"].includes(actor.username)&&!actor.is_super_admin)go(id,"Cleaner assignment is handled by Mary, Fikri or Super Admin.");const cleaner=String(data.get("cleaner")||"");if(!cleaner)go(id,"Select a Cleaner / Housekeeping user.");const db=await createClient();const {data:room,error:roomError}=await db.from("checkout_rooms").select("reference_no,room_no,utmspace_defects,status,cleaner_id,reinspection_started_at,painting:checkout_paint_tasks(status),defects:checkout_defects(description,status,work_scope,created_at)").is("deleted_at",null).is("deleted_at",null).eq("id",id).single();if(roomError||!room)go(id,roomError?.message||"Check-out room not found.");if(hasUnfinishedPainting(room.painting||[]))go(id,"Complete all Maintenance and General Worker work before assigning a cleaner.");const currentDefects=checkoutCurrentRoundDefects(room.defects||[],room.reinspection_started_at);const progress=checkoutProgress(currentDefects);const currentNotes=room.reinspection_started_at?currentDefects.map(d=>d.description).join("\n"):room.utmspace_defects;if(room.cleaner_id||!((room.status==="second_inspection"&&progress.total===0&&hasOnlyNonRepairCheckoutNotes(currentNotes,currentDefects))||(room.status==="verification"&&progress.remaining===0)))go(id,"Room is not ready for housekeeping.");const {data:validCleaner}=await db.from("profiles").select("id").eq("id",cleaner).eq("role","cleaner").eq("is_active",true).maybeSingle();if(!validCleaner)go(id,"Select an active cleaner.");const roomInfo=room as {reference_no:string|null;room_no:string};const u=await db.from("checkout_rooms").update({cleaner_id:cleaner,status:"cleaning"}).is("deleted_at",null).eq("id",id).eq("status",room.status).is("cleaner_id",null).select("id").maybeSingle();if(u.error||!u.data)go(id,u.error?.message||"Room stage changed. Refresh and try again.");await history(db,id,actor.id,"handed_to_housekeeping",undefined,room.status,"cleaning");try{await createAppNotifications({recipientIds:[cleaner],type:"checkout_assigned",title:"New check-out room for cleaning",body:`${roomInfo.reference_no||"Check-out room"} — Room ${roomInfo.room_no} is ready for cleaning.`,href:`/staff/checkouts/${id}`,entityId:id});}catch(error){console.error("Unable to notify cleaner about check-out room",error);}revalidatePath(`/admin/checkouts/${id}`);revalidatePath("/staff/checkouts");go(id);}
export async function markReady(id:string,data:FormData){const pax=Number(data.get("pax"));if(!Number.isInteger(pax)||pax<1||pax>20)go(id,"Enter a room capacity between 1 and 20 pax.");const actor=await requireRole(["admin"]);const notes=String(data.get("notes")||"");const db=await createClient();const {data:readyDefects,error:readyError}=await db.from("checkout_defects").select("description,status,work_scope").eq("checkout_room_id",id);if(readyError)go(id,readyError.message);if(checkoutProgress(readyDefects||[]).remaining)go(id,"Complete all repair defects before final verification.");const u=await db.from("checkout_rooms").update({status:"ready_for_occupancy",occupancy_pax:pax,ready_at:new Date().toISOString()}).is("deleted_at",null).eq("id",id).eq("status","verification").not("cleaner_id","is",null).select("id").maybeSingle();if(u.error||!u.data)go(id,u.error?.message||"Room is not awaiting final verification.");await history(db,id,actor.id,"room_verified_ready",notes,"verification","ready_for_occupancy");revalidatePath(`/admin/checkouts/${id}`);go(id);}
export type BatchCheckoutInput={blockId:number;roomNo:string;defects:string[]};
export async function createCheckoutBatch(input:BatchCheckoutInput[]){
 const actor=await requireRole(["admin"]);const db=await createClient();
 if(!Array.isArray(input)||!input.length)return {error:"Choose a valid Excel file with at least one room."};
 if(input.length>1000)return {error:"Import up to 1,000 rooms at one time."};
 const seen=new Set<string>();const rooms:BatchCheckoutInput[]=[];
 for(const row of input){const blockId=Number(row.blockId);const roomNo=String(row.roomNo||"").trim();const defects=[...new Set((row.defects||[]).map(x=>String(x).trim()).filter(Boolean))];
  if(!Number.isInteger(blockId)||blockId<=0||!roomNo||!defects.length)return {error:"Every row needs Block, Room and at least one defect."};
  if(roomNo.length>80||defects.some(x=>x.length>2000))return {error:"One room number or defect description is too long."};
  const roomKey=blockId+":"+roomNo.toLowerCase();if(seen.has(roomKey))return {error:"Duplicate room in this file: "+roomNo+"."};seen.add(roomKey);rooms.push({blockId,roomNo,defects});
 }
 const {data:existing,error:existingError}=await db.from("checkout_rooms").select("block_id,room_no").is("deleted_at",null).is("batch_archived_at",null);
 if(existingError)return {error:existingError.message};
 const present=new Set((existing||[]).map(r=>String(r.block_id)+":"+String(r.room_no).toLowerCase()));
 const fresh=rooms.filter(r=>!present.has(String(r.blockId)+":"+r.roomNo.toLowerCase()));
 if(!fresh.length)return {error:"All rooms in this file are already in Check-out Rooms."};
 const {data:created,error:createError}=await db.from("checkout_rooms").insert(fresh.map(r=>({block_id:r.blockId,room_no:r.roomNo,utmspace_defects:r.defects.join("\n"),created_by:actor.id}))).select("id,block_id,room_no");
 if(createError||!created)return {error:createError?.message||"Unable to create the check-out rooms."};
 const ids=new Map(created.map(r=>[String(r.block_id)+":"+String(r.room_no).toLowerCase(),r.id]));
 const defects=fresh.flatMap(r=>r.defects.map(description=>({checkout_room_id:ids.get(String(r.blockId)+":"+r.roomNo.toLowerCase()),description,source:"utmspace",created_by:actor.id})));
 const defectResult=await db.from("checkout_defects").insert(defects);
 if(defectResult.error)return {error:"Rooms were created but defects could not be saved: "+defectResult.error.message};
 const historyResult=await db.from("checkout_history").insert(created.map(r=>({checkout_room_id:r.id,actor_id:actor.id,action:"record_created",notes:"UTMSPACE batch check-out defects imported",from_status:null,to_status:"second_inspection"})));
 if(historyResult.error)return {error:"Rooms were created but history could not be saved: "+historyResult.error.message};
 revalidatePath("/admin/checkouts");return {ok:true,created:created.length,skipped:rooms.length-fresh.length};
}

export async function updateOccupancyPax(id:string,data:FormData){const actor=await requireRole(["admin"]);const pax=Number(data.get("pax"));if(!Number.isInteger(pax)||pax<1||pax>20)go(id,"Enter a room capacity between 1 and 20 pax.");const db=await createClient();const {data:row,error}=await db.from("checkout_rooms").update({occupancy_pax:pax}).is("deleted_at",null).eq("id",id).eq("status","ready_for_occupancy").select("id").maybeSingle();if(error||!row)go(id,error?.message||"Ready room not found.");await history(db,id,actor.id,"room_capacity_updated",`${pax} pax`);revalidatePath("/admin/checkouts/occupancy-report");revalidatePath(`/admin/checkouts/${id}`);go(id);}

export async function transferCheckoutTask(id:string,data:FormData){
 await requireRole(["admin"]);const db=await createClient();
 const assignee=String(data.get("assignee")||"");const expected=String(data.get("previousAssignee")||"");const reason=String(data.get("reason")||"").trim();
 if(!assignee||!expected||reason.length<3||reason.length>2000)go(id,"Choose a new assignee and enter a transfer reason (3–2000 characters).");
 const {data:room,error}=await db.rpc("transfer_checkout_task",{p_room_id:id,p_assignee:assignee,p_expected_assignee:expected,p_reason:reason});
 if(error||!room)go(id,error?.message||"Unable to transfer this task.");
 try{await createAppNotifications({recipientIds:[assignee],type:"checkout_assigned",title:"Check-out repair task transferred to you",body:`${room.reference_no} — Room ${room.room_no}. ${reason}`,href:`/staff/checkouts/${id}`,entityId:id});}catch(error){console.error("Unable to notify new check-out assignee",error);}
 revalidatePath(`/admin/checkouts/${id}`);revalidatePath("/admin/checkouts");revalidatePath("/staff");revalidatePath("/staff/checkouts");revalidatePath(`/staff/checkouts/${id}`);go(id);
}

export async function transferCheckoutCleanerTask(id:string,data:FormData){
 await requireRole(["admin"]);const db=await createClient();
 const cleaner=String(data.get("cleaner")||"");
 const expected=String(data.get("previousCleaner")||"");
 const reason=String(data.get("reason")||"").trim();
 if(!cleaner||!expected||reason.length<3||reason.length>2000)
  go(id,"Choose a different cleaner and enter a transfer reason (3–2000 characters).");
 const {data:room,error}=await db.rpc("transfer_checkout_cleaner_task",{
  p_room_id:id,p_cleaner:cleaner,p_expected_cleaner:expected,p_reason:reason
 });
 if(error||!room)go(id,error?.message||"Unable to transfer this cleaner task.");
 try{
  await createAppNotifications({
   recipientIds:[cleaner],type:"checkout_assigned",title:"Check-out cleaning task transferred to you",
   body:`${room.reference_no} — Room ${room.room_no}. ${reason}`,
   href:`/staff/checkouts/${id}`,entityId:id
  });
 }catch(error){console.error("Unable to notify new check-out cleaner",error);}
 revalidatePath(`/admin/checkouts/${id}`);
 revalidatePath("/admin/checkouts");
 revalidatePath("/staff/checkouts");
 revalidatePath(`/staff/checkouts/${id}`);
 go(id);
}

export async function bulkAssignCheckouts(ids:string[],assignee:string,kind:"maintenance"|"cleaner"){
 const actor=await requireRole(["admin"]);if(kind==="cleaner"&&!["mary","fikri"].includes(actor.username)&&!actor.is_super_admin)return {error:"Cleaner assignment is handled by Mary, Fikri or Super Admin."};const db=await createClient();
 const {data,error}=await db.rpc("bulk_assign_checkout_rooms",{p_ids:ids,p_assignee:assignee,p_kind:kind});
 if(error)return {error:error.message};
 try{await createAppNotifications({recipientIds:[assignee],type:"checkout_assigned",title:"Check-out rooms assigned",body:`${data} room(s) assigned for ${kind==="maintenance"?"rectification":"cleaning"}.`,href:"/staff/checkouts",entityId:ids[0]});}catch(error){console.error("Unable to notify worker",error);}
 revalidatePath("/admin/checkouts");revalidatePath("/staff");revalidatePath("/staff/checkouts");
 return {count:Number(data)};
}


export async function prepareAdminInspectionEvidence(id:string,files:{type:string;size:number}[]){
 await requireRole(["admin"]);
 if(!Array.isArray(files)||files.length>20||files.some(f=>!EVIDENCE_TYPES.has(f.type)||!Number.isFinite(f.size)||f.size<=0||f.size>MAX_EVIDENCE_BYTES))return {error:"Attach up to 20 JPG, PNG or WebP photos up to 10 MB each."};
 const db=await createClient();
 const {data:room,error:roomError}=await db.from("checkout_rooms").select("id").eq("id",id).is("deleted_at",null).eq("status","second_inspection").maybeSingle();
 if(roomError||!room)return {error:"This room is no longer awaiting inspection."};
 return signCheckoutPhotoUploads(db.storage.from("checkout-evidence"), `${id}/inspection`, files, "Unable to prepare inspection photo.");
}

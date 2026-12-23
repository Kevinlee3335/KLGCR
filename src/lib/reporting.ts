/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SupabaseClient } from "@supabase/supabase-js";

export type ReportKind = "morning_tasks" | "midday_update" | "daily_summary" | "progress_snapshot" | "inventory_report";
export type BlockGroup = "AB" | "CD" | "ALL";

type JobRow = { job_no:string; room_no:string; status:string; work_state:string; category:string; description:string; material_requests?:{status:string;items:{requested_qty:number;other_item_name:string|null;item:{item_code:string;description:string;unit:string|null}|null}[]}[]; scheduled_for:string|null; completed_at:string|null; blocks:{code:string}|null; profiles:{full_name:string}|null };
function malaysiaDateString(date=new Date()){return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kuala_Lumpur",year:"numeric",month:"2-digit",day:"2-digit"}).format(date)}
function displayDate(value:string){const [y,m,d]=value.split("-");return `${d}/${m}/${y}`}
function groupCodes(group:BlockGroup){if(group==="AB")return["A","B"];if(group==="CD")return["C","D"];return["A","B","C","D"]}
function titleFor(kind:ReportKind){return{morning_tasks:"9:30 AM MORNING TASK",midday_update:"12:00 PM MIDDAY UPDATE",daily_summary:"4:50 PM DAILY SUMMARY",progress_snapshot:"3-HOUR PROGRESS",inventory_report:"INVENTORY REPORT"}[kind]}
function groupTitle(group:BlockGroup){return group==="AB"?"BLOCK A & B":group==="CD"?"BLOCK C & D":"OVERALL"}
function jobLines(j:JobRow){return [j.job_no,`📍 Block ${j.blocks?.code??"-"} | Room ${j.room_no}`,`🔧 ${j.category} — ${j.description}`,`👤 ${j.profiles?.full_name??"Unassigned"}`]}
function uniqueJobs(rows:JobRow[]){return rows.filter((j,i,a)=>a.findIndex(x=>x.job_no===j.job_no)===i)}

export async function buildReport(supabase:SupabaseClient,kind:ReportKind,group:BlockGroup){
 const today=malaysiaDateString(),codes=groupCodes(group),db:any=supabase;
 const {data:blocks,error:blockError}=await db.from("blocks").select("id,code").in("code",codes);if(blockError)throw blockError;const blockIds=(blocks??[]).map((r:any)=>r.id);
 if(kind==="inventory_report"){
  const {data,error}=await db.from("inventory_items").select("item_code,description,category,movement_category,balance_qty,reorder_level,cost,unit").eq("is_active",true).order("movement_category").order("description");if(error)throw error;const items=data??[],out=items.filter((i:any)=>Number(i.balance_qty)===0),near=items.filter((i:any)=>Number(i.balance_qty)>0&&Number(i.balance_qty)<=Number(i.reorder_level));
  const lines=[`*KLGCR | ${titleFor(kind)}*`,`📅 ${displayDate(today)}`,"",`📦 Total Items: ${items.length}`,`🔴 Out of Stock: ${out.length}`,`🟡 Near Reorder: ${near.length}`,"","*🔴 OUT OF STOCK*",...(out.length?out.slice(0,20).map((i:any)=>`• ${i.item_code} | ${i.description} | ${i.balance_qty} ${i.unit??""}`):["None"]),"","*🟡 NEAR REORDER*",...(near.length?near.slice(0,20).map((i:any)=>`• ${i.item_code} | ${i.description} | ${i.balance_qty} ${i.unit??""}`):["None"])];
  return{reportDate:today,payload:{total:items.length,out_of_stock:out,near_reorder:near,items},whatsappText:lines.join("\n")};
 }
 const {error:syncError}=await db.rpc("materialize_recurring_tasks",{p_date:today});if(syncError)throw syncError;
 const [{data,error},{data:issuedRows,error:issuedError},{data:taskRows,error:taskError},{data:dailyTaskText,error:dailyTextError},{data:intake,error:intakeError}]=await Promise.all([
  db.from("maintenance_jobs").select("job_no,room_no,status,work_state,category,description,material_requests(status,items:material_request_items(requested_qty,other_item_name,item:inventory_items(item_code,description,unit))),scheduled_for,completed_at,blocks(code),profiles!maintenance_jobs_assigned_to_fkey(full_name)").in("block_id",blockIds).order("assigned_at",{ascending:true}),
  db.from("inventory_issue_history").select("id,qty,issued_at,inventory_items(item_code,description,unit),maintenance_jobs(job_no,room_no,blocks(code)),checkout_rooms(reference_no,room_no,blocks(code)),profiles!inventory_issue_history_staff_id_fkey(full_name)").gte("issued_at",`${today}T00:00:00+08:00`).lt("issued_at",`${today}T23:59:59.999+08:00`).order("issued_at",{ascending:true}),
  db.from("admin_daily_tasks").select("id,title,notes,status,task_date,task_category,completed_at,assignee:profiles!assigned_to(full_name)").lte("task_date",today).order("created_at",{ascending:true}),
  db.rpc("daily_task_report_text",{p_date:today}),
  db.rpc("complaint_intake_summary",{p_date:today,p_group:group})]);if(error||issuedError||taskError||dailyTextError||intakeError)throw error||issuedError||taskError||dailyTextError||intakeError;
 if(!intake)throw new Error("Today complaint summary is unavailable");
 const adminTasks=(taskRows??[]).filter((task:any)=>task.status!=="completed"||task.task_date===today||(task.completed_at&&malaysiaDateString(new Date(task.completed_at))===today));
 const jobs=(data??[]) as JobRow[],active=jobs.filter(j=>!["completed","cancelled"].includes(j.status)),scheduledToday=active.filter(j=>j.scheduled_for===today&&j.status!=="kiv"),completedToday=jobs.filter(j=>j.status==="completed"&&j.completed_at&&malaysiaDateString(new Date(j.completed_at))===today),pendingMaterial=active.filter(j=>j.status==="pending_material"),monitoring=active.filter(j=>j.status==="under_monitoring"),inProgress=active.filter(j=>j.status==="in_progress"),assigned=active.filter(j=>j.status==="assigned"),partially=active.filter(j=>j.status!=="kiv"&&j.work_state==="partially_completed"),appointments=active.filter(j=>j.status!=="kiv"&&j.work_state==="appointment"),kiv=active.filter(j=>j.status==="kiv"||j.work_state==="kiv"),materialsIssued=((issuedRows??[]) as any[]).filter(r=>codes.includes(r.maintenance_jobs?.blocks?.code??r.checkout_rooms?.blocks?.code));
 const lines=[`KLGCR | ${titleFor(kind)} | ${groupTitle(group)}`,`📅 ${displayDate(today)}`,"","📊 TODAY'S SUMMARY",`Complaints received today: ${intake.total}`,`Scheduled: ${scheduledToday.length}`,`Completed: ${completedToday.length}`,`In Progress: ${inProgress.length}`,`Pending Material: ${pendingMaterial.length}`,`Under Monitoring: ${monitoring.length}`,`Partially Completed: ${partially.length}`,`Appointment: ${appointments.length}`,`KIV: ${kiv.length}`,`Assigned: ${assigned.length}`];
 const addJobs=(heading:string,rows:JobRow[])=>{lines.push("",heading);if(!rows.length){lines.push("None");return}rows.forEach((j,i)=>{if(i)lines.push("");lines.push(...jobLines(j));if(j.status==="pending_material"){const requested=(j.material_requests||[]).filter(r=>["pending","approved"].includes(r.status)).flatMap(r=>r.items);lines.push(...(requested.length?requested.map(item=>`📦 ${item.item?.item_code||"Other"} ${item.item?.description||item.other_item_name||"Material"} | ${item.requested_qty} ${item.item?.unit||""}`):["📦 No outstanding material request recorded"]))}})};
 if(kind==="morning_tasks"){addJobs("📋 TODAY'S TASKS",scheduledToday);addJobs("🔴 PENDING MATERIAL",pendingMaterial);addJobs("🟡 UNDER MONITORING",monitoring);addJobs("🔵 IN PROGRESS",inProgress);addJobs("📌 ASSIGNED",assigned);if(kiv.length)addJobs("⏸️ KIV",kiv);}
 else if(kind==="daily_summary"){
  addJobs("✅ COMPLETED TODAY",completedToday);
  addJobs("🔴 PENDING MATERIAL",pendingMaterial);addJobs("🟡 UNDER MONITORING",monitoring);
  addJobs("🔵 IN PROGRESS",inProgress);addJobs("📌 ASSIGNED",assigned);if(appointments.length)addJobs("📅 APPOINTMENT",appointments);if(kiv.length)addJobs("⏸️ KIV",kiv);
 } else addJobs("📋 CURRENT JOBS",active);
 lines.push("",dailyTaskText);
 let checkout=null;
 if(kind==="daily_summary"){const [summary,text]=await Promise.all([db.rpc("checkout_status_report",{p_date:today,p_group:group}),db.rpc("checkout_report_text",{p_date:today,p_group:group})]);if(summary.error||text.error)throw summary.error||text.error;checkout=summary.data;lines.push("",text.data);}
 if(kind!=="morning_tasks"){lines.push("","📦 MATERIAL ISSUED TODAY");if(materialsIssued.length)materialsIssued.forEach((r:any)=>lines.push(`• ${r.inventory_items?.item_code??"-"} ${r.inventory_items?.description??""} | ${r.qty} ${r.inventory_items?.unit??""} | ${r.maintenance_jobs?.job_no??r.checkout_rooms?.reference_no??"-"} | Block ${r.maintenance_jobs?.blocks?.code??r.checkout_rooms?.blocks?.code??"-"} ${r.maintenance_jobs?.room_no??r.checkout_rooms?.room_no??""} | ${r.profiles?.full_name??"-"}`));else lines.push("None")}
 const carry=uniqueJobs([...pendingMaterial,...monitoring,...inProgress,...assigned,...partially,...appointments,...kiv]);if(kind==="daily_summary")lines.push("",`➡️ CARRY FORWARD TO NEXT DAY: ${carry.length} JOB${carry.length===1?"":"S"}`);
 return{reportDate:today,payload:{...(checkout?{checkout}:{}),complaint_intake:intake,scheduled_today:scheduledToday,completed_today:completedToday,active,admin_tasks:adminTasks??[],materials_issued:materialsIssued,counts:{scheduled_today:scheduledToday.length,completed_today:completedToday.length,in_progress:inProgress.length,pending_material:pendingMaterial.length,under_monitoring:monitoring.length,partially_completed:partially.length,appointment:appointments.length,kiv:kiv.length,assigned:assigned.length}},whatsappText:lines.join("\n")};
}

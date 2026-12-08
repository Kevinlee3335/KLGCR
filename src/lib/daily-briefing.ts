import {isRepairDefect} from './checkouts';

export type BriefingItem = {label:string;count:number;href:string;detail?:string};
export type BriefingSection = {title:string;items:BriefingItem[];error?:string};
export type DailyBriefingData = {owner:string;name:string;date:string;updatedAt:string;due:boolean;sections:BriefingSection[]};
export const briefingDate = (now=new Date()) => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
export const roomKey = (row:{block_id:number|null;room_no:string;id:string}) => row.room_no?.trim() ? `${row.block_id ?? 'external'}:${row.room_no.trim().toUpperCase().replace(/[\s-]/g,'').replace(row.block_id===null?/^$/:/^[ABCD](?=\d)/,'')}` : row.id;
export type BriefingRoom = {id:string;block_id:number|null;room_no:string;status:string;assigned_to:string|null;cleaner_id:string|null;cleaner?:{full_name:string}|{full_name:string}[]|null;assignee?:{full_name:string}|{full_name:string}[]|null;block?:{code:string}|null;checkout_defects:{description:string;status:string;work_scope?:string|null}[]};
export type CheckoutWork = 'maintenance'|'cleaner';
export function outstandingCheckoutRooms(rooms:BriefingRoom[], role:string, userId:string, work:CheckoutWork) {
 const elevated=role==='admin'||role==='management_viewer';
 const seen=new Set<string>();
 return rooms.filter(room=>{
  if(room.status==='ready_for_occupancy')return false;
  if(work==='maintenance'){
   if(!elevated&&(role!=='maintenance_staff'||room.assigned_to!==userId))return false;
   if(!room.checkout_defects.some(d=>isRepairDefect(d)&&d.status!=='rectified'))return false;
  }else{
   if(!elevated&&(role!=='cleaner'||room.cleaner_id!==userId))return false;
   if(room.status!=='cleaning'||!room.cleaner_id)return false;
  }
  const key=roomKey(room);if(seen.has(key))return false;seen.add(key);return true;
 });
}
export function checkoutWorkGroups(rooms:BriefingRoom[],work:CheckoutWork){
 const groups=new Map<string,{id:string;name:string;count:number}>();
 for(const room of rooms){
  const id=(work==='maintenance'?room.assigned_to:room.cleaner_id)??'unassigned';
  const person=work==='maintenance'?room.assignee:room.cleaner;
  const name=(Array.isArray(person)?person[0]:person)?.full_name??(id==='unassigned'?'Unassigned':'Assigned staff');
  const group=groups.get(id)??{id,name,count:0};group.count++;groups.set(id,group);
 }
 return [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name));
}
export function checkoutOutstandingHref(role:string,work:CheckoutWork,assignee?:string){
 const base=role==='admin'||role==='management_viewer'?'/admin':'/staff';
 const query=new URLSearchParams({work});if(assignee)query.set('assignee',assignee);
 return `${base}/checkouts/outstanding?${query}`;
}
export function checkoutBriefingCounts(rooms:BriefingRoom[], role:string, userId:string) {
 const ready=new Set<string>();
 for(const room of rooms) {
  const key=roomKey(room);
  if(room.status==='ready_for_occupancy'){ready.add(key);continue;}
 }
 return {repair:outstandingCheckoutRooms(rooms,role,userId,'maintenance').length,cleaning:outstandingCheckoutRooms(rooms,role,userId,'cleaner').length,ready:ready.size};
}

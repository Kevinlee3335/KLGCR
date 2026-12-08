import {isRepairDefect} from './checkouts';

export type BriefingItem = {label:string;count:number;href:string;detail?:string};
export type BriefingSection = {title:string;items:BriefingItem[];error?:string};
export type DailyBriefingData = {owner:string;name:string;date:string;updatedAt:string;due:boolean;sections:BriefingSection[]};
export const briefingDate = (now=new Date()) => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
export const roomKey = (row:{block_id:number|null;room_no:string;id:string}) => row.room_no?.trim() ? `${row.block_id ?? 'external'}:${row.room_no.trim().toUpperCase().replace(/[\s-]/g,'').replace(row.block_id===null?/^$/:/^[ABCD](?=\d)/,'')}` : row.id;
export type BriefingRoom = {id:string;block_id:number|null;room_no:string;status:string;assigned_to:string|null;cleaner_id:string|null;cleaner?:{full_name:string}|{full_name:string}[]|null;checkout_defects:{description:string;status:string;work_scope?:string|null}[]};
export function checkoutBriefingCounts(rooms:BriefingRoom[], role:string, userId:string) {
 const repair=new Set<string>(),cleaning=new Set<string>(),ready=new Set<string>();
 for(const room of rooms) {
  const key=roomKey(room);
  if(room.status==='ready_for_occupancy'){ready.add(key);continue;}
  if((role==='admin'||role==='management_viewer'||room.assigned_to===userId) && room.checkout_defects.some(d=>isRepairDefect(d)&&d.status!=='rectified'))repair.add(key);
  // cleaning means the actual handover is still open. Verification is a separate
  // stage, so a completed clean awaiting Admin verification is not counted again.
  if(room.status==='cleaning' && room.cleaner_id && (role==='admin'||role==='management_viewer'||room.cleaner_id===userId))cleaning.add(key);
 }
 return {repair:repair.size,cleaning:cleaning.size,ready:ready.size};
}

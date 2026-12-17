import type {createClient} from "@/lib/supabase/server";
import {checkoutProgressStatuses, type CheckoutProgressStatus} from "./checkout-progress";
import {isUtmspaceCheckoutReference} from "./utmspace-access";
import {isUtmspaceCheckoutDefectTitle} from "./utmspace-checkout-defect-titles";
import {checkedUtmspaceTimelineAttribution,type UtmspaceTimelineAttribution} from "./utmspace-timeline-actors";

import {A706_OCCUPANCY_EXCEPTION_REFERENCE,CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS,CHECKOUT_OCCUPANCY_EXCEPTION_EVENT,checkedCheckoutOccupancyException} from "./checkout-occupancy-exception";

const eventLabels = [
  "Check-out record created", "Room inspection submitted", "Inspection completed", "Maintenance assigned",
  "Maintenance reassigned", "Repair progress recorded", "Repair work completed", "Maintenance accepted for cleaning",
  "Materials requested", "Painting assigned", "Painting completed", "Painting defects rectified",
  "Cleaner assigned", "Cleaner reassigned", "Additional defects reported by Cleaner", "Cleaning completed",
  "Cleaning reopened", "Returned for verification", "Returned for inspection", "PM reinspection imported", "Ready for Occupancy", CHECKOUT_OCCUPANCY_EXCEPTION_EVENT,
] as const;
const maintenanceStatuses = ["No repair defects recorded","Completed","Pending Material","Awaiting assignment","Awaiting inspection","In Progress"] as const;
const cleaningStatuses = ["Completed","In Progress","Awaiting verification","Awaiting assignment","Not handed to cleaning",CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS] as const;
const paintingStatuses = ["assigned","in_progress","completed"] as const;
const defectScopes = ["maintenance","housekeeping","painting","utmspace_reference","none"] as const;
const defectStatuses = ["completed","pending","reference_only","not_required"] as const;
const completionBases = ["defect_record","room_cleaning","prior_room_cleaning"] as const;
type EventLabel = typeof eventLabels[number];
type MaintenanceStatus = typeof maintenanceStatuses[number];
type CleaningStatus = typeof cleaningStatuses[number];
type PaintingStatus = typeof paintingStatuses[number];
export type UtmspaceCheckoutDefect = {
  description:string;
  work_scope:typeof defectScopes[number];
  status:typeof defectStatuses[number];
  completed_at:string|null;
  completion_basis:typeof completionBases[number]|null;
  /** Omitted for original records; historic findings remain visible in a reopened room. */
  current_round?:boolean;
  /** Explicit exception: this item was not treated, even on a Ready room. */
  occupancy_exception?:true;
};
export type UtmspaceCheckoutTimeline = {
  reference:string; block:"A"|"B"; room:string;
  current_status:CheckoutProgressStatus|"pending_material";
  repair_count:number; remaining_count:number;
  maintenance_status:MaintenanceStatus; cleaning_status:CleaningStatus;
  painting_status:PaintingStatus|null; ready:boolean; ready_at:string|null;
  occupancy_exception?:string|null;
  events:({label:EventLabel;at:string|null} & UtmspaceTimelineAttribution)[];
  defects:UtmspaceCheckoutDefect[];
};
const record=(value:unknown):value is Record<string,unknown>=>!!value && typeof value==="object" && !Array.isArray(value);
const member=<T extends string>(choices:readonly T[],value:unknown):value is T=>typeof value==="string" && choices.includes(value as T);
const timestampOrNull=(value:unknown):value is string|null=>value===null || (typeof value==="string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)));
const count=(value:unknown):value is number=>typeof value==="number" && Number.isSafeInteger(value) && value>=0;

export function utmspaceCheckoutTimelineHref(reference:unknown) {
  return isUtmspaceCheckoutReference(reference) ? `/utmspace/checkouts/${reference}` : null;
}
export function checkedUtmspaceCheckoutTimeline(input:unknown, reference:string):UtmspaceCheckoutTimeline|null {
  if (!isUtmspaceCheckoutReference(reference) || !record(input) || input.reference!==reference || (input.block!=="A"&&input.block!=="B")
    || typeof input.room!=="string" || !new RegExp(`^${input.block}[0-9]{3,4}(-[A-Z0-9]{1,3})?$`).test(input.room)
    || !member([...Object.keys(checkoutProgressStatuses),"pending_material"],input.current_status)
    || !count(input.repair_count) || !count(input.remaining_count) || input.remaining_count>input.repair_count
    || !member(maintenanceStatuses,input.maintenance_status) || !member(cleaningStatuses,input.cleaning_status)
    || !(input.painting_status===null || member(paintingStatuses,input.painting_status))
    || typeof input.ready!=="boolean" || !timestampOrNull(input.ready_at) || (!input.ready&&input.ready_at!==null)
    || !Array.isArray(input.events) || !Array.isArray(input.defects)) return null;
  const occupancyException=checkedCheckoutOccupancyException(input.occupancy_exception);
  const exceptionRoom=reference===A706_OCCUPANCY_EXCEPTION_REFERENCE && input.block==="A" && input.room==="A706";
  // The explicit safe remark is the sole extra text authorized for UTMSPACE.
  // Require the matching room, Ready status, and non-completion status together.
  if (input.occupancy_exception!==undefined && input.occupancy_exception!==null && !occupancyException) return null;
  if (occupancyException && (!exceptionRoom || !input.ready || input.current_status!=="ready_for_occupancy")) return null;
  if ((input.cleaning_status===CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS)!==!!occupancyException) return null;
  const events:UtmspaceCheckoutTimeline["events"]=[];
  for (const item of input.events) {
    if (!record(item) || !member(eventLabels,item.label) || !timestampOrNull(item.at)) return null;
    if (item.label===CHECKOUT_OCCUPANCY_EXCEPTION_EVENT && !exceptionRoom) return null;
    events.push({label:item.label,at:item.at,...checkedUtmspaceTimelineAttribution(item)});
  }
  const roundRecorded=events.some(event=>event.label==="PM reinspection imported"&&event.at!==null);
  const defects:UtmspaceCheckoutDefect[]=[];
  for (const item of input.defects) {
    if (!record(item) || !isUtmspaceCheckoutDefectTitle(item.description) || !member(defectScopes,item.work_scope)
      || !member(defectStatuses,item.status) || !timestampOrNull(item.completed_at)
      || !(item.completion_basis===null || member(completionBases,item.completion_basis))) return null;
    const {description,work_scope,status,completed_at,completion_basis}=item;
    const round=item.current_round;
    const skipped=item.occupancy_exception;
    if (skipped!==undefined && skipped!==true && skipped!==false && skipped!==null) return null;
    // The skipped visit remains in the historical register. Future actual
    // work is recorded as a new finding, not retroactive completion.
    if (skipped===true && (!exceptionRoom || work_scope!=="housekeeping" || status!=="pending" || completion_basis!==null || completed_at!==null)) return null;
    if (occupancyException && skipped!==true && round!==false && work_scope==="housekeeping" && completion_basis==="room_cleaning") return null;
    if (roundRecorded ? typeof round!=="boolean" : round!==undefined) return null;
    if (round===false && status==="pending" && (work_scope==="maintenance"||work_scope==="painting")) return null;
    const referenceOnly=work_scope==="utmspace_reference", none=work_scope==="none";
    if (referenceOnly ? status!=="reference_only"
      : none ? status!=="not_required"
      : status!=="completed" && status!=="pending") return null;
    if (status==="completed") {
      if (completion_basis==="room_cleaning") {
        // This is the approved room-level housekeeping status; it does NOT
        // provide evidence of any individual repair/completion timestamp.
        if (work_scope!=="housekeeping" || input.ready!==true || completed_at!==null) return null;
      } else if (completion_basis==="prior_room_cleaning") {
        if (work_scope!=="housekeeping" || !roundRecorded || round!==false || completed_at!==null) return null;
      } else if (completion_basis!=="defect_record") return null;
    } else if (completion_basis!==null || completed_at!==null) return null;
    defects.push({description,work_scope,status,completed_at,completion_basis,...(typeof round==="boolean"?{current_round:round}:{}),...(skipped===true?{occupancy_exception:true as const}:{})});
  }
  if (occupancyException && !defects.some(item=>item.occupancy_exception===true && item.current_round!==false && item.status==="pending")) return null;
  // All repair detail counts must agree with the same authoritative progress
  // snapshot. Never silently show partial rows as if they were complete.
  const repairs=defects.filter(item=>item.current_round!==false && (item.work_scope==="maintenance" || item.work_scope==="painting"));
  if (repairs.length!==input.repair_count || repairs.filter(item=>item.status==="pending").length!==input.remaining_count) return null;
  // No unknown or raw source fields can leave this server-side boundary.
  return {reference,block:input.block,room:input.room,current_status:input.current_status as UtmspaceCheckoutTimeline["current_status"],
    repair_count:input.repair_count,remaining_count:input.remaining_count,maintenance_status:input.maintenance_status,
    cleaning_status:input.cleaning_status,painting_status:input.painting_status,ready:input.ready,ready_at:input.ready_at,...(input.occupancy_exception!==undefined?{occupancy_exception:occupancyException}:{}),events,defects};
}
export async function loadUtmspaceCheckoutTimeline(db:Awaited<ReturnType<typeof createClient>>,reference:string) {
  if (!isUtmspaceCheckoutReference(reference)) return null;
  const {data,error}=await db.rpc("utmspace_checkout_timeline",{p_reference:reference});
  return error ? null : checkedUtmspaceCheckoutTimeline(data,reference);
}
export function checkoutTimelineCurrentStatus(status:UtmspaceCheckoutTimeline["current_status"]) {
  return status==="pending_material" ? "Pending Material" : checkoutProgressStatuses[status].label;
}
export function checkoutTimelinePaintingStatus(status:UtmspaceCheckoutTimeline["painting_status"]) {
  return status===null ? "No painting task recorded" : status==="assigned" ? "Assigned" : status==="in_progress" ? "In Progress" : "Completed";
}

import type {createClient} from "@/lib/supabase/server";
import {checkoutProgressStatuses, type CheckoutProgressStatus} from "./checkout-progress";
import {isUtmspaceCheckoutReference} from "./utmspace-access";

const eventLabels = [
  "Check-out record created", "Room inspection submitted", "Inspection completed", "Maintenance assigned",
  "Maintenance reassigned", "Repair progress recorded", "Repair work completed", "Maintenance accepted for cleaning",
  "Materials requested", "Painting assigned", "Painting completed", "Painting defects rectified",
  "Cleaner assigned", "Cleaner reassigned", "Additional defects reported by Cleaner", "Cleaning completed",
  "Cleaning reopened", "Returned for verification", "Returned for inspection", "Ready for Occupancy",
] as const;
const maintenanceStatuses = ["No repair defects recorded","Completed","Pending Material","Awaiting assignment","Awaiting inspection","In Progress"] as const;
const cleaningStatuses = ["Completed","In Progress","Awaiting verification","Awaiting assignment","Not handed to cleaning"] as const;
const paintingStatuses = ["assigned","in_progress","completed"] as const;
type EventLabel = typeof eventLabels[number];
type MaintenanceStatus = typeof maintenanceStatuses[number];
type CleaningStatus = typeof cleaningStatuses[number];
type PaintingStatus = typeof paintingStatuses[number];
export type UtmspaceCheckoutTimeline = {
  reference:string; block:"A"|"B"; room:string;
  current_status:CheckoutProgressStatus|"pending_material";
  repair_count:number; remaining_count:number;
  maintenance_status:MaintenanceStatus; cleaning_status:CleaningStatus;
  painting_status:PaintingStatus|null; ready:boolean; ready_at:string|null;
  events:{label:EventLabel;at:string|null}[];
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
    || !Array.isArray(input.events)) return null;
  const events:UtmspaceCheckoutTimeline["events"]=[];
  for (const item of input.events) {
    if (!record(item) || !member(eventLabels,item.label) || !timestampOrNull(item.at)) return null;
    events.push({label:item.label,at:item.at});
  }
  // No unknown or raw source fields can leave this server-side boundary.
  return {reference,block:input.block,room:input.room,current_status:input.current_status as UtmspaceCheckoutTimeline["current_status"],
    repair_count:input.repair_count,remaining_count:input.remaining_count,maintenance_status:input.maintenance_status,
    cleaning_status:input.cleaning_status,painting_status:input.painting_status,ready:input.ready,ready_at:input.ready_at,events};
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

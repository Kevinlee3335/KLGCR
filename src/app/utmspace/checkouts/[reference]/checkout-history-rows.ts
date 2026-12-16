import type {CheckoutRoomHistoryRow} from "@/components/checkout-room-detail";
import type {UtmspaceCheckoutTimeline} from "@/lib/utmspace-checkout-timeline";
import {checkedUtmspaceTimelineName} from "@/lib/utmspace-timeline-actors";

/** Translate only the already-authorized, exact-reference history projection.
 * Keep every recorded event; do not read or display raw notes even when an
 * unexpected field is present. Admin audit history is newest first. */
export function checkoutHistoryRows(events:readonly UtmspaceCheckoutTimeline["events"][number][]):CheckoutRoomHistoryRow[] {
  return events.map((event,index)=>{
    const actor=checkedUtmspaceTimelineName(event.actor_name);
    const performer=checkedUtmspaceTimelineName(event.performed_by_name);
    const previous=checkedUtmspaceTimelineName(event.previous_assignee_name);
    const assigned=checkedUtmspaceTimelineName(event.assigned_to_name);
    const notes:string[]=[];
    if(performer) {
      notes.push(`Completed by: ${performer}`);
      if(actor && actor!==performer) notes.push(`Recorded by: ${actor}`);
    }
    if(previous) notes.push(`Previously assigned to: ${previous}`);
    if(assigned) notes.push(`Assigned to: ${assigned}`);
    return {id:String(index),activity:event.label,staff:actor,at:event.at,notes:notes.length?notes.join("\n"):null};
  }).sort((a,b)=>{
    if(a.at===null) return b.at===null ? 0 : 1;
    if(b.at===null) return -1;
    return Date.parse(b.at)-Date.parse(a.at);
  });
}

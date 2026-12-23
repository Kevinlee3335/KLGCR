import { JobActivityTimeline, type JobActivityDisplayEvent } from "@/components/job-activity-timeline";
import type { UtmspaceStatusTimelineEvent } from "@/components/utmspace-status-timeline";
import { checkedUtmspaceTimelineName } from "@/lib/utmspace-timeline-actors";

/** Adapt only the already-authorized projection to the Admin timeline renderer.
 * No raw history, inventory, reporter information, remarks or photo fields. */
function projectedJobActivity(events: readonly UtmspaceStatusTimelineEvent[],kind:"job"|"complaint"): JobActivityDisplayEvent[] {
  const sorted=events.map((event,index)=>({event,index})).sort((a,b)=>{
    if(a.event.at===null) return b.event.at===null ? a.index-b.index : 1;
    if(b.event.at===null) return -1;
    return Date.parse(a.event.at)-Date.parse(b.event.at) || a.index-b.index;
  });
  let previousStatus:string|null=null;
  return sorted.map(({event,index})=>{
    let action=event.label;
    if(kind==="job") {
      if(action==="Complaint Reviewed") action="Admin Reviewed / Approved";
      if(action==="In Progress") {
        // Match Admin's wording only when the projected chronology proves the
        // preceding work state. An isolated active event remains In Progress.
        if(previousStatus==="Pending Material" || previousStatus==="KIV") action="Resume Work / In Progress";
        else if(previousStatus==="Job Assigned" || previousStatus==="Assigned") action="Start Job / In Progress";
      }
      if(event.label==="KIV") action="KIV / On Hold";
      if(action==="Waiting for Check-out") action="Waiting for Check-out / Repair after Check-out";
      if(action==="Under Monitoring Updated" || (action==="Under Monitoring" && previousStatus==="Under Monitoring")) action="Monitoring Update";
      const state=event.label.replace(/ Updated$/,"");
      if(previousStatus==="KIV" && ["Assigned","Pending Material","Under Monitoring","Waiting for Check-out"].includes(state)) action=`Resume Work / ${state}`;
      if(["Job Assigned","Assigned","In Progress","Pending Material","Waiting for Check-out","Under Monitoring","KIV","Completed","Cancelled"].includes(state)) previousStatus=state;
    }
    const actor=checkedUtmspaceTimelineName(event.actor_name);
    const assigned=checkedUtmspaceTimelineName(event.assigned_to_name);
    const previous=checkedUtmspaceTimelineName(event.previous_assignee_name);
    const performer=checkedUtmspaceTimelineName(event.performed_by_name);
    const actorBadges:{label:string;name:string}[]=[];
    const distinguishActor=!!(assigned||previous||performer)||/assigned|transferred/i.test(action);
    if(performer) actorBadges.push({label:"Completed by",name:performer});
    if(actor && actor!==performer && distinguishActor) actorBadges.push({label:performer?"Recorded by":"By",name:actor});
    if(previous) actorBadges.push({label:"Previously assigned to",name:previous});
    if(assigned) actorBadges.push({label:"Assigned to",name:assigned});
    return {id:`utm-activity-${index}`,timestamp:event.at,action,actor:distinguishActor?null:actor,actorBadges};
  });
}

export function UtmspaceJobActivity({events,kind}:{events:readonly UtmspaceStatusTimelineEvent[]|null;kind:"job"|"complaint"}) {
  return <JobActivityTimeline events={projectedJobActivity(events??[],kind)}
    heading={kind==="job"?"Job Activity Timeline":"Complaint Activity Timeline"}
    eyebrow="Recorded history" unavailable={events===null} emptyMessage="No recorded timeline events."/>;
}

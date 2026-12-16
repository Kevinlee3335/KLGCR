import { formatDate } from "@/lib/phase2";
import { checkedUtmspaceTimelineName,type UtmspaceTimelineAttribution } from "@/lib/utmspace-timeline-actors";
import "./utmspace-status-timeline.css";

export type UtmspaceStatusTimelineEvent = {
  label: string;
  at: string | null;
} & UtmspaceTimelineAttribution;

type Props = {
  currentStatus: string;
  events: readonly UtmspaceStatusTimelineEvent[];
  /** An unavailable projection is not the same as an empty recorded history. */
  unavailable?: boolean;
  headingId?: string;
};

function statusTone(status:string) {
  switch (status.toLowerCase()) {
    case "completed": case "ready for occupancy": case "closed": case "cleaning completed": return "done";
    case "cancelled": case "rejected": case "tenant not available": case "no show": return "alert";
    case "pending material": case "kiv": case "waiting for check-out": case "waiting for checkout": return "waiting";
    case "in progress": case "under monitoring": case "cleaning in progress": return "active";
    default: return "neutral";
  }
}

/** Show only independently verified event staff and assignment fields. Missing
 * or withheld names stay absent; the event itself remains visible.
 */
function EventAttribution({event}:{event:UtmspaceStatusTimelineEvent}) {
  const actor=checkedUtmspaceTimelineName(event.actor_name);
  const previous=checkedUtmspaceTimelineName(event.previous_assignee_name);
  const assigned=checkedUtmspaceTimelineName(event.assigned_to_name);
  const performer=checkedUtmspaceTimelineName(event.performed_by_name);
  if(!actor&&!previous&&!assigned&&!performer) return null;
  return <dl className="utmspace-timeline-attribution">
    {performer&&<div><dt>Completed by</dt><dd>{performer}</dd></div>}
    {actor&&actor!==performer&&<div><dt>{performer?"Recorded by":"By"}</dt><dd>{actor}</dd></div>}
    {previous&&<div><dt>Previously assigned to</dt><dd>{previous}</dd></div>}
    {assigned&&<div><dt>Assigned to</dt><dd>{assigned}</dd></div>}
  </dl>;
}

/** Shared read-only timeline for the externally projected UTMSPACE records.
 * The caller supplies only allowlisted labels, timestamps and role-gated
 * recorded staff attributions. Current status is never inferred from history.
 */
export function UtmspaceStatusTimeline({currentStatus, events, unavailable=false, headingId="utmspace-status-timeline-title"}:Props) {
  const sorted = events.map((event,index)=>({event,index})).sort((a,b)=>{
    if(a.event.at===null) return b.event.at===null ? a.index-b.index : 1;
    if(b.event.at===null) return -1;
    return Date.parse(a.event.at)-Date.parse(b.event.at) || a.index-b.index;
  });
  return <section className="panel utmspace-timeline" aria-labelledby={headingId}>
    <div className="utmspace-timeline-heading">
      <h3 id={headingId}>Timeline Status</h3>
      <span>Malaysia Time (MYT)</span>
    </div>
    <div className="utmspace-timeline-current">
      <span>Current status</span>
      <strong className={`utmspace-timeline-status utmspace-timeline-status-${statusTone(currentStatus)}`}>{currentStatus}</strong>
    </div>
    {unavailable ? <p className="subtle" role="status">Timeline history is currently unavailable. Please reopen the record.</p>
      : !sorted.length ? <p className="subtle">No recorded timeline events.</p>
      : <ol className="utmspace-timeline-events" aria-label="Recorded status history">
        {sorted.map(({event,index})=><li key={index}>
          <div className="utmspace-timeline-marker" aria-hidden="true"/>
          {event.at ? <time dateTime={event.at}>{formatDate(event.at)}</time> : <span className="utmspace-timeline-undated">Date not recorded</span>}
          <div className="utmspace-timeline-event">
            <strong>{event.label}</strong>
            <EventAttribution event={event}/>
          </div>
        </li>)}
      </ol>}
  </section>;
}

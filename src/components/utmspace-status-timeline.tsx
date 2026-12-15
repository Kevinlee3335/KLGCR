import { formatDate } from "@/lib/phase2";
import "./utmspace-status-timeline.css";

export type UtmspaceStatusTimelineEvent = {
  label: string;
  at: string | null;
};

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

/** Shared read-only timeline for the externally projected UTMSPACE records.
 * The caller supplies only allowlisted labels and timestamps from recorded events.
 * Current status comes from the authoritative record, never inferred from history.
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
          <strong>{event.label}</strong>
        </li>)}
      </ol>}
  </section>;
}

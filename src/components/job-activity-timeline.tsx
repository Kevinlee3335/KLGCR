import { type ActivityEvent, formatMalaysiaActivity } from "@/lib/job-activity";
import Image from "next/image";

/** Extra chips distinguish recorded operators and assignment recipients without
 * turning either into free-text remarks. Admin's existing events need no change. */
export type JobActivityDisplayEvent = Omit<ActivityEvent,"timestamp"> & {
  timestamp: string | null;
  actorBadges?: readonly {label:string;name:string}[];
};

type Props = {
  events: readonly JobActivityDisplayEvent[];
  heading?: string;
  headingId?: string;
  eyebrow?: string;
  emptyMessage?: string;
  unavailable?: boolean;
};

/** Shared presentation for authorized Admin and read-only portal projections.
 * This component performs no reads. Callers decide which information is safe. */
export function JobActivityTimeline({events,heading="Job Activity Timeline",headingId="job-activity-heading",eyebrow="Complete history",emptyMessage="No timestamped activity is available for this job.",unavailable=false}:Props) {
  return <section className="panel activity-panel" aria-labelledby={headingId}>
    <div className="activity-heading"><div><p className="eyebrow">{eyebrow}</p><h3 id={headingId}>{heading}</h3></div><span>Malaysia Time (MYT)</span></div>
    {unavailable ? <p className="subtle" role="status">Timeline history is currently unavailable. Please reopen the record.</p> : events.length ? <ol className="activity-timeline" aria-label="Recorded status history">{events.map((event) => {
      const displayed = event.timestamp ? formatMalaysiaActivity(event.timestamp) : null;
      return <li key={event.id}>
        <div className="activity-marker" aria-hidden="true" />
        {displayed && event.timestamp ? <time dateTime={event.timestamp}><strong>{displayed.date}</strong><span>{displayed.time}</span></time> : <span className="activity-undated">Date not recorded</span>}
        <div className="activity-content"><strong>{event.action}</strong>{event.actor && <span className="activity-actor">{event.actor}</span>}{event.actorBadges?.map(({label,name})=><span className="activity-actor" key={label}>{label}: {name}</span>)}{event.remarks && <p>{event.remarks}</p>}{event.photos?.length ? <div className="photo-grid">{event.photos.map(photo => <a key={photo.id} href={photo.url} target="_blank" rel="noreferrer"><Image src={photo.url} alt="Maintenance completion photo" width={240} height={180} unoptimized style={{objectFit:"cover"}} /></a>)}</div> : null}</div>
      </li>;
    })}</ol> : <p className="subtle">{emptyMessage}</p>}
  </section>;
}

import {ArrowLeft} from "lucide-react";
import {DirectPageLink} from "@/components/direct-page-link";
import {UtmspaceStatusTimeline} from "@/components/utmspace-status-timeline";
import {requireRole} from "@/lib/auth";
import {createClient} from "@/lib/supabase/server";
import {isUtmspaceCheckoutReference} from "@/lib/utmspace-access";
import {checkoutTimelineCurrentStatus,checkoutTimelinePaintingStatus,loadUtmspaceCheckoutTimeline} from "@/lib/utmspace-checkout-timeline";
import {formatDate} from "@/lib/phase2";
import styles from "./checkout-timeline.module.css";
import {CheckoutDefectDetails} from "./checkout-defect-details";

export const dynamic="force-dynamic";
export const preferredRegion="sin1";
export const metadata={title:"Check-out Room Timeline · UTMSPACE"};

export default async function Page({params}:{params:Promise<{reference:string}>}) {
  await requireRole(["utmspace_viewer"]);
  const {reference}=await params;
  const data=isUtmspaceCheckoutReference(reference) ? await loadUtmspaceCheckoutTimeline(await createClient(),reference) : null;
  return <div className={styles.page}>
    <header className="section-head">
      <div><h2>Check-out Room Timeline</h2>{data&&<p className="subtle">Block {data.block} · Room {data.room}</p>}</div>
      <DirectPageLink className="button secondary button-link" href="/utmspace/checkouts"><ArrowLeft size={16} aria-hidden="true"/>Back to Check-out Rooms</DirectPageLink>
    </header>
    {!data ? <p className="error" role="alert">This check-out record is not available in the current Block A &amp; B batch. Return to the list or refresh to try again.</p> : <>
      <section className="panel" aria-labelledby="utmspace-checkout-stage-title">
        <div className={styles.title}><div><p className="eyebrow">{data.reference}</p><h3 id="utmspace-checkout-stage-title">Current room progress</h3></div></div>
        <dl className={styles.stages}>
          <div><dt>Maintenance</dt><dd>{data.maintenance_status}</dd><small>{data.repair_count-data.remaining_count}/{data.repair_count} repair defects completed</small></div>
          <div><dt>Painting / General Worker</dt><dd>{checkoutTimelinePaintingStatus(data.painting_status)}</dd></div>
          <div><dt>Cleaning</dt><dd>{data.cleaning_status}</dd></div>
          <div><dt>Ready for Occupancy</dt><dd>{data.ready?"Ready":"Not ready yet"}</dd>{data.ready&&<small>{data.ready_at ? formatDate(data.ready_at) : "Date not recorded"}</small>}</div>
        </dl>
        {data.ready&&(data.remaining_count>0||data.painting_status==="assigned"||data.painting_status==="in_progress")&&<p className="subtle" role="status">The recorded room status is Ready, but some linked work is still unfinished. The progress above shows the actual saved work status.</p>}
      </section>
      <CheckoutDefectDetails defects={data.defects}/>
      <UtmspaceStatusTimeline currentStatus={checkoutTimelineCurrentStatus(data.current_status)} events={data.events}/>
    </>}
  </div>;
}

import {ArrowLeft} from "lucide-react";
import {DirectPageLink} from "@/components/direct-page-link";
import {CheckoutRoomHero,CheckoutRoomHistory} from "@/components/checkout-room-detail";
import {requireRole} from "@/lib/auth";
import {createClient} from "@/lib/supabase/server";
import {isUtmspaceCheckoutReference} from "@/lib/utmspace-access";
import {checkoutTimelineCurrentStatus,checkoutTimelinePaintingStatus,loadUtmspaceCheckoutTimeline} from "@/lib/utmspace-checkout-timeline";
import {formatDate} from "@/lib/phase2";
import styles from "./checkout-timeline.module.css";
import {CheckoutDefectDetails} from "./checkout-defect-details";
import {checkoutHistoryRows} from "./checkout-history-rows";
import {loadUtmspaceCheckoutPhotos} from "@/lib/utmspace-photos";
import {CheckoutPhotoEvidence} from "./checkout-photo-evidence";

export const dynamic="force-dynamic";
export const preferredRegion="sin1";
export const metadata={title:"Check-out Room · UTMSPACE"};

export default async function Page({params}:{params:Promise<{reference:string}>}) {
  await requireRole(["utmspace_viewer"]);
  const {reference}=await params;
  const data=isUtmspaceCheckoutReference(reference) ? await loadUtmspaceCheckoutTimeline(await createClient(),reference) : null;
  const photos=data?await loadUtmspaceCheckoutPhotos(data.reference).catch(()=>null):null;
  return <div className={styles.page}>
    <header className="section-head">
      <h2>Check-out Room</h2>
      <DirectPageLink className="button secondary button-link" href="/utmspace/checkouts"><ArrowLeft size={16} aria-hidden="true"/>Back to Check-out Rooms</DirectPageLink>
    </header>
    {!data ? <p className="error" role="alert">This check-out record is not available in the current Block A &amp; B batch. Return to the list or refresh to try again.</p> : <>
      <CheckoutRoomHero reference={data.reference} block={data.block} room={data.room} status={data.current_status} statusLabel={checkoutTimelineCurrentStatus(data.current_status)}/>
      <div className={`checkout-grid ${styles.grid}`}>
        <CheckoutDefectDetails defects={data.defects} repairCount={data.repair_count} remainingCount={data.remaining_count}/>
        <section className="panel" aria-labelledby="utmspace-checkout-stage-title">
          <h3 id="utmspace-checkout-stage-title">Current room progress</h3>
          <dl className={styles.stages}>
            <div><dt>Maintenance</dt><dd>{data.maintenance_status}</dd><small>{data.repair_count-data.remaining_count}/{data.repair_count} repair defects completed</small></div>
            <div><dt>Painting / General Worker</dt><dd>{checkoutTimelinePaintingStatus(data.painting_status)}</dd></div>
            <div><dt>Cleaning</dt><dd>{data.cleaning_status}</dd></div>
            <div><dt>Ready for Occupancy</dt><dd>{data.ready?"Ready":"Not ready yet"}</dd>{data.ready&&<small>{data.ready_at ? formatDate(data.ready_at) : "Date not recorded"}</small>}</div>
          </dl>
          {data.occupancy_exception&&<section className="panel" aria-labelledby="utmspace-occupied-exception-title">
            <h4 id="utmspace-occupied-exception-title">Remark — already occupied</h4>
            <p>{data.occupancy_exception}</p>
          </section>}
          {data.ready&&(data.remaining_count>0||data.painting_status==="assigned"||data.painting_status==="in_progress")&&<p className="subtle" role="status">The recorded room status is Ready, but some linked work is still unfinished. The progress above shows the actual saved work status.</p>}
        </section>
      </div>
      <CheckoutPhotoEvidence photos={photos}/>
      <CheckoutRoomHistory rows={checkoutHistoryRows(data.events)}/>
    </>}
  </div>;
}

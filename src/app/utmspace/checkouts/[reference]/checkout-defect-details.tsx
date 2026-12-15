import { formatDate } from "@/lib/phase2";
import type { UtmspaceCheckoutDefect } from "@/lib/utmspace-checkout-timeline";
import styles from "./checkout-timeline.module.css";

const scopeLabels:Record<UtmspaceCheckoutDefect["work_scope"],string>={
  maintenance:"Maintenance",
  painting:"Painting-type defect",
  housekeeping:"Cleaning",
  utmspace_reference:"UTMSPACE reference",
  none:"No work required",
};
function statusLabel(item:UtmspaceCheckoutDefect) {
  if(item.status==="completed") return item.completion_basis==="room_cleaning" ? "Completed — room cleaning" : "Completed";
  if(item.status==="reference_only") return "Reference only";
  if(item.status==="not_required") return "Not required";
  return item.work_scope==="housekeeping" ? "Pending Cleaning" : "Pending Repair";
}
function completionDate(item:UtmspaceCheckoutDefect) {
  if(item.completed_at) return <time dateTime={item.completed_at}>{formatDate(item.completed_at)}</time>;
  if(item.status==="completed" && item.completion_basis==="defect_record") return "Date not recorded";
  return "—";
}

export function CheckoutDefectDetails({defects}:{defects:readonly UtmspaceCheckoutDefect[]}) {
  const completed=defects.filter(item=>item.status==="completed").length;
  const pending=defects.filter(item=>item.status==="pending").length;
  const references=defects.filter(item=>item.status==="reference_only").length;
  const notRequired=defects.filter(item=>item.status==="not_required").length;
  return <section className={`panel ${styles.defectsPanel}`} aria-labelledby="utmspace-checkout-defects-title">
    <div className={styles.defectsHeading}>
      <h3 id="utmspace-checkout-defects-title">Defect Details</h3>
      <span>{defects.length} {defects.length===1 ? "item" : "items"}</span>
    </div>
    {!defects.length ? <p className="subtle">No defect items recorded for this room.</p> : <>
      <dl className={styles.defectCounts} aria-label="Defect item counts">
        <div><dt>Completed</dt><dd>{completed}</dd></div>
        <div><dt>Pending</dt><dd>{pending}</dd></div>
        {references>0 && <div><dt>Reference only</dt><dd>{references}</dd></div>}
        {notRequired>0 && <div><dt>Not required</dt><dd>{notRequired}</dd></div>}
      </dl>
      <div className={styles.defectColumns} aria-hidden="true"><span>Description</span><span>Work scope</span><span>Status</span><span>Completed on (MYT)</span></div>
      <ul className={styles.defectItems} aria-label="Defect details">
        {defects.map((item,index)=><li key={index}>
          <dl className={styles.defectRow}>
            <div className={styles.defectDescription}><dt>Description</dt><dd>{item.description}</dd></div>
            <div><dt>Work scope</dt><dd>{scopeLabels[item.work_scope]}</dd></div>
            <div><dt>Status</dt><dd><span className={`${styles.defectStatus} ${item.status==="completed" ? styles.defectCompleted : item.status==="pending" ? styles.defectPending : styles.defectReference}`}>{statusLabel(item)}</span></dd></div>
            <div><dt>Completed on (MYT)</dt><dd>{completionDate(item)}</dd></div>
          </dl>
        </li>)}
      </ul>
      {references>0 && <p className={styles.defectNote}>UTMSPACE reference items are not counted as KLG repair or cleaning work.</p>}
      {defects.some(item=>item.completion_basis==="room_cleaning") && <p className={styles.defectNote}>Completed — room cleaning reflects the completed room cleaning status; no individual completion time was recorded.</p>}
    </>}
  </section>;
}

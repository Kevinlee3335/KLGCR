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
  if(item.occupancy_exception===true) return "Not performed — already occupied";
  if(item.status==="completed") return item.completion_basis==="prior_room_cleaning" ? "Completed — previous room cleaning" : item.completion_basis==="room_cleaning" ? "Completed — room cleaning" : "Completed";
  if(item.status==="reference_only") return "Reference only";
  if(item.status==="not_required") return "Not required";
  return item.work_scope==="housekeeping" ? "Pending Cleaning" : "Pending Repair";
}
function completionDate(item:UtmspaceCheckoutDefect) {
  if(item.completed_at) return <time dateTime={item.completed_at}>{formatDate(item.completed_at)}</time>;
  if(item.status==="completed" && item.completion_basis==="defect_record") return "Date not recorded";
  return "—";
}

export function CheckoutDefectDetails({defects,repairCount,remainingCount}:{defects:readonly UtmspaceCheckoutDefect[];repairCount:number;remainingCount:number}) {
  const completed=defects.filter(item=>item.status==="completed").length;
  const pending=defects.filter(item=>item.status==="pending").length;
  const references=defects.filter(item=>item.status==="reference_only").length;
  const notRequired=defects.filter(item=>item.status==="not_required").length;
  // Same repair-count semantics as Admin checkoutProgress: no repairs is
  // 100% of repair work only, never a claim that cleaning or occupancy is done.
  const repairsDone=repairCount-remainingCount;
  const repairPercent=repairCount ? Math.round(repairsDone/repairCount*100) : 100;
  return <section className="panel" aria-labelledby="utmspace-checkout-defects-title">
    <div className={styles.defectsHeading}>
      <h3 id="utmspace-checkout-defects-title">Defect register</h3>
      <span>{defects.length} {defects.length===1 ? "item" : "items"}</span>
    </div>
    <p className="subtle">{defects.some(item=>item.current_round===false)?"Current inspection repair completion":"Repair completion"}: {repairPercent}% · {repairsDone}/{repairCount} defects</p>
    {!defects.length ? <p className="subtle">No defect items recorded for this room.</p> : <>
      <dl className={styles.defectCounts} aria-label="Defect item counts">
        <div><dt>Completed</dt><dd>{completed}</dd></div>
        <div><dt>Pending</dt><dd>{pending}</dd></div>
        {references>0 && <div><dt>Reference only</dt><dd>{references}</dd></div>}
        {notRequired>0 && <div><dt>Not required</dt><dd>{notRequired}</dd></div>}
      </dl>
      <div className={`defect-list ${styles.defectItems}`} role="list" aria-label="Defect details">
        {defects.map((item,index)=><div role="listitem" key={index}>
          <span className={`status-badge ${item.status==="completed"?"status-rectified":item.status==="pending"?"status-open":""}`}>{statusLabel(item)}</span>
          <strong>{item.description}</strong>
          <small>{scopeLabels[item.work_scope]}{item.current_round===false?" · Previous inspection":""}</small>
          {item.status==="completed"&&<small>Completed on (MYT): {completionDate(item)}</small>}
        </div>)}
      </div>
      {references>0 && <p className={styles.defectNote}>UTMSPACE reference items are not counted as KLG repair or cleaning work.</p>}
      {defects.some(item=>item.completion_basis==="room_cleaning"||item.completion_basis==="prior_room_cleaning") && <p className={styles.defectNote}>Room-cleaning completion reflects recorded room-level work, including a previous completed inspection where labelled; no individual completion time was recorded.</p>}
    </>}
  </section>;
}

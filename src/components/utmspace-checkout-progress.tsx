"use client";

import {useMemo, useState} from "react";
import {ClipboardList, Search} from "lucide-react";
import {DirectPageLink} from "./direct-page-link";
import {CheckoutReportDates} from "./checkout-report-dates";
import {CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS,checkedCheckoutOccupancyException} from "@/lib/checkout-occupancy-exception";
import {utmspaceCheckoutTimelineHref} from "@/lib/utmspace-checkout-timeline";
import {checkoutProgressStatuses, type CheckoutProgressStatus} from "@/lib/checkout-progress";
import {filterUTMCheckoutProgress, utmspaceProgressStatus, type UTMCheckoutProgressRow} from "@/lib/utmspace-checkout";
import styles from "./checkout-progress-controls.module.css";
import followUp from "./monitoring-follow-up.module.css";

const paintingBadges = {
  assigned: {label: "Assigned", tone: "repairComplete"},
  in_progress: {label: "In Progress", tone: "painting"},
  completed: {label: "Completed", tone: "ready"},
} as const;
const PAGE_SIZE = 50;

export function UTMCheckoutProgress({rows, pendingReferences}: {rows: UTMCheckoutProgressRow[]; pendingReferences: string[]}) {
  const [block, setBlock] = useState<"all" | "A" | "B">("all");
  const [status, setStatus] = useState<CheckoutProgressStatus | "pending_material" | "">("");
  const [room, setRoom] = useState("");
  const [page, setPage] = useState(1);
  const pending = useMemo(() => new Set(pendingReferences), [pendingReferences]);
  const matches = useMemo(() => filterUTMCheckoutProgress(rows, block, status, room, pending), [rows, block, status, room, pending]);
  const lastPage = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const current = Math.min(page, lastPage);
  const visible = matches.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  return <section className={followUp.panel} aria-labelledby="utmspace-progress-title">
    <header className={followUp.header}>
      <div className={followUp.heading}>
        <span className={followUp.icon}><ClipboardList size={20} aria-hidden="true"/></span>
        <div><h2 id="utmspace-progress-title">Check-out Progress Table</h2><p>Current check-out batch · Block A &amp; B</p></div>
      </div>
    </header>
    <div className={styles.toolbar}>
      <div className={styles.filters}>
        <div className={styles.blocks} role="group" aria-label="Filter by block">
          {(["all","A","B"] as const).map(value => <button key={value} type="button" aria-pressed={block === value} onClick={() => {setBlock(value);setPage(1);}}>{value === "all" ? "Block A & B" : `Block ${value}`}</button>)}
        </div>
        <label className={styles.field}>Filter by status
          <select value={status} onChange={e => {setStatus(e.target.value as typeof status);setPage(1);}}>
            <option value="">All statuses</option>
            {Object.entries(checkoutProgressStatuses).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
            <option value="pending_material">Pending Material</option>
          </select>
        </label>
        <label className={styles.field}>Search room
          <span className={styles.searchInputWrap}><Search size={17} aria-hidden="true"/><input type="search" value={room} maxLength={80} placeholder="e.g. B601" onChange={e => {setRoom(e.target.value);setPage(1);}}/></span>
        </label>
      </div>
    </div>
    {visible.length ? <div className={`${followUp.scroll} ${styles.scroll}`} role="region" aria-labelledby="utmspace-progress-title" tabIndex={0}>
      <table className={`${followUp.table} ${styles.table}`}>
        <thead><tr>{["Room / reference","Status","Repair progress","Maintenance","Housekeeping","Painting","Created"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{visible.map(row => {
          const done = row.defect_count - row.remaining_count;
          const percent = row.defect_count ? Math.round(done * 100 / row.defect_count) : 100;
          const display = utmspaceProgressStatus(row, pending);
          const painting = row.painting_status ? paintingBadges[row.painting_status] : null;
          const timelineHref=utmspaceCheckoutTimelineHref(row.reference_no);
          const occupancyException=checkedCheckoutOccupancyException(row.occupancy_exception);
          return <tr key={row.reference_no}>
            <td><span className={`${followUp.block} ${styles.block}`}>BLOCK {row.block_code}</span>{timelineHref?<DirectPageLink href={timelineHref} className={styles.textLink} aria-label={`View timeline for ${row.room_no} · ${row.reference_no}`}><strong className={followUp.room}>{row.room_no}</strong><small>{row.reference_no}</small></DirectPageLink>:<><strong className={followUp.room}>{row.room_no}</strong><small>{row.reference_no}</small></>}</td>
            <td><span className={`${followUp.status} ${styles.badge} ${styles[display.tone]}`}><i aria-hidden="true"/>{display.label}</span></td>
            <td><div className={styles.progressValue}><progress max="100" value={percent} aria-label={`Room ${row.room_no} repair completion`}/><strong>{percent}%</strong></div><small>{done}/{row.defect_count} defects</small></td>
            <td>{row.maintenance_name || "—"}</td>
            <td>{occupancyException ? <><span>{CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS}</span>{row.cleaner_name&&<small>{row.cleaner_name}</small>}</> : row.cleaner_name || "—"}</td>
            <td>{painting ? <span className={`${followUp.status} ${styles.badge} ${styles[painting.tone]}`}><i aria-hidden="true"/>{painting.label}</span> : "—"}</td>
            <td><CheckoutReportDates createdAt={row.created_at} reports={row.reinspection_reports} currentRoundCompletedAt={row.status === "ready_for_occupancy" && !row.occupancy_exception ? row.current_round_completed_at : null}/></td>
          </tr>;
        })}</tbody>
      </table></div> : <p className={followUp.empty}>{rows.length ? "No rooms match your search or filters." : "No check-out rooms in the current batch."}</p>}
    <nav className={`pagination ${styles.pagination}`} aria-label="Progress table pages">
      <span>{matches.length} rooms · Page {current} of {lastPage}</span>
      {current > 1 && <button type="button" className="button secondary" onClick={() => setPage(current - 1)}>Previous</button>}
      {current < lastPage && <button type="button" className="button secondary" onClick={() => setPage(current + 1)}>Next</button>}
    </nav>
  </section>;
}

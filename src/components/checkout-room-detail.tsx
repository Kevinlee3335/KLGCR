import {History} from "lucide-react";
import followUp from "@/components/monitoring-follow-up.module.css";
import statusTable from "@/components/checkout-status-table.module.css";
import {checkoutHistoryDisplayActivity, checkoutHistoryDisplayNote} from "@/lib/checkout-history";

type HeroProps = {
  reference:string;
  block:string;
  room:string;
  status:string;
  statusLabel:string;
  description?:string;
};

/** Same record header on the Admin and read-only Check-out Room pages. */
export function CheckoutRoomHero({reference,block,room,status,statusLabel,description}:HeroProps) {
  return <div className="checkout-hero panel">
    <div>
      <p className="eyebrow">{reference}</p>
      <h2>Block {block} · Room {room}</h2>
      {description && <p className="subtle">{description}</p>}
    </div>
    <span className={`status-badge status-${status}`}>{statusLabel}</span>
  </div>;
}

export type CheckoutRoomHistoryRow = {
  id:string;
  activity:string;
  staff:string|null;
  at:string|null;
  notes:string|null;
};

/** Display only. Each route supplies the history rows it is authorized to read.
 * Original audit notes remain intact in storage; Admin displays readable notes.
 * UTMSPACE must supply approved projected operational history, never raw audit
 * notes or arbitrary record metadata. */
export function CheckoutRoomHistory({rows,staffNames}:{rows:readonly CheckoutRoomHistoryRow[];staffNames?:ReadonlyMap<string,string>}) {
  return <section className={followUp.panel} aria-labelledby="checkout-history-title">
    <header className={followUp.header}>
      <div className={followUp.heading}>
        <span className={followUp.icon}><History size={20}/></span>
        <div>
          <span className={followUp.eyebrow}>CHECK-OUT ROOM</span>
          <h2 id="checkout-history-title">History</h2>
          <p>Room activity and updates.</p>
        </div>
      </div>
    </header>
    {rows.length ? <div className={followUp.scroll} tabIndex={0} role="region" aria-label="Check-out room history table">
      <table className={`${followUp.table} ${statusTable.table}`}>
        <thead><tr><th scope="col">Activity</th><th scope="col">Staff</th><th scope="col">Date &amp; time</th><th scope="col">Notes</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.id}>
          <td><strong>{checkoutHistoryDisplayActivity(row.activity,row.notes)}</strong></td>
          <td>{row.staff || "—"}</td>
          <td>{row.at ? <time dateTime={row.at}>{new Date(row.at).toLocaleString("en-MY",{timeZone:"Asia/Kuala_Lumpur"})}</time> : "Date not recorded"}</td>
          <td style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{checkoutHistoryDisplayNote(row.activity,row.notes,staffNames) || "—"}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p className={followUp.empty}>No history recorded yet.</p>}
  </section>;
}

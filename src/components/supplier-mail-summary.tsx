import { DirectPageLink } from "@/components/direct-page-link";
import Link from "next/link";
import { ArrowUpRight, Mail } from "lucide-react";
import { recentSupplierEmails } from "@/lib/supplier-mail/queries";
import { createClient } from "@/lib/supabase/server";
import styles from "./monitoring-follow-up.module.css";

export async function SupplierMailSummary() {
  // Refill the original five-row card after acknowledgement. Filtering only
  // the latest five would hide older unacknowledged messages from the same day.
  const pageSize = 20;
  const displayLimit = 5;
  const first = await recentSupplierEmails(pageSize);
  if (first.error || !first.data?.length) return null;
  const db = await createClient();
  const rows: NonNullable<typeof first.data> = [];
  let result = first;
  for (let offset = 0; ; offset += pageSize) {
    const received = result.data ?? [];
    if (result.error || !received.length) break;
    const reads = await db.from("supplier_email_reads").select("message_id,acknowledged_at").in("message_id", received.map(row => row.id));
    const acknowledged = new Set((reads.error ? [] : reads.data || []).filter(row => row.acknowledged_at).map(row => row.message_id));
    rows.push(...received.filter(row => !acknowledged.has(row.id)).slice(0, displayLimit - rows.length));
    if (rows.length >= displayLimit || received.length < pageSize) break;
    result = await recentSupplierEmails(pageSize, offset + pageSize);
  }
  if (!rows.length) return null;

  return <section className={styles.panel} aria-labelledby="supplier-mail-title">
    <header className={styles.header}>
      <div className={styles.heading}>
        <span className={styles.icon}><Mail size={20}/></span>
        <div><span className={styles.eyebrow}>SUPPLIER CORRESPONDENCE</span><h2 id="supplier-mail-title">Supplier emails today</h2><p>Open and acknowledge supplier emails.</p></div>
      </div>
      <div className={styles.counts}><span><b>{rows.length}</b> Shown · To acknowledge</span></div>
    </header>
    <div className={styles.scroll}>
      <table className={styles.table}>
        <thead><tr><th scope="col">Supplier</th><th scope="col">Subject</th><th scope="col">Status</th><th scope="col">Received</th><th scope="col"><span className={styles.srOnly}>Action</span></th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <td><strong className={styles.staff}>{row.supplierName || row.company}</strong></td>
          <td><p className={styles.defect}>{row.subject || "(No subject)"}</p></td>
          <td><span className={`${styles.status} ${styles.today}`}><i/>Pending</span></td>
          <td><span className={styles.staff}>{new Date(row.received_at).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur" })}</span></td>
          <td><DirectPageLink className={styles.action} href={`/documents/suppliers/${row.company}/emails/${row.id}`} aria-label={`Open ${row.subject || "(No subject)"}`}>View email <ArrowUpRight size={15}/></DirectPageLink></td>
        </tr>)}</tbody>
      </table>
    </div>
    <footer className={styles.footer}><span>Acknowledged emails remain in Documents.</span><Link href="/documents/suppliers">View company folders <ArrowUpRight size={14}/></Link></footer>
  </section>;
}

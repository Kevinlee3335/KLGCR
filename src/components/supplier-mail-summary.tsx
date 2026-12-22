import { DirectPageLink } from "@/components/direct-page-link";
import Link from "next/link";
import { ArrowUpRight, Mail } from "lucide-react";
import { recentSupplierEmails } from "@/lib/supplier-mail/queries";
import { createClient } from "@/lib/supabase/server";
import styles from "./monitoring-follow-up.module.css";

export async function SupplierMailSummary() {
  const result = await recentSupplierEmails();
  if (result.error || !result.data?.length) return null;
  const received = result.data;
  const db = await createClient();
  const reads = await db.from("supplier_email_reads").select("message_id,acknowledged_at").in("message_id", received.map(row => row.id));
  const acknowledged = new Set((reads.data || []).filter(row => row.acknowledged_at).map(row => row.message_id));
  const rows = received.filter(row => !acknowledged.has(row.id));
  if (!rows.length) return null;

  return <section className={styles.panel} aria-labelledby="supplier-mail-title">
    <header className={styles.header}>
      <div className={styles.heading}>
        <span className={styles.icon}><Mail size={20}/></span>
        <div><span className={styles.eyebrow}>SUPPLIER CORRESPONDENCE</span><h2 id="supplier-mail-title">Supplier emails today</h2><p>Open and acknowledge supplier emails.</p></div>
      </div>
      <div className={styles.counts}><span><b>{rows.length}</b> To acknowledge</span></div>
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

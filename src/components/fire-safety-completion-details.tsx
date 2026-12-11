import { requireRole } from "@/lib/auth";
import { FLEX_INSPECTION_ROLES, FLEX_REPORT_LABELS, isFlexPeriod, type FlexReportType } from "@/lib/flex-inspection";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ArchiveScope } from "@/lib/fire-safety-inspection-folders";

import styles from "./flex-inspection-form.module.css";

type DefectLink = {
  report: FlexReportType; unit_id: string; block_code: string; level: number | null; location: string;
  unit_label: string; remark: string; complaint_id: string;
  complaint: { complaint_no: string; status: string } | null;
};

export async function FireSafetyCompletionDetails({ scope, period }: { scope: ArchiveScope; period: string }) {
  const profile = await requireRole(FLEX_INSPECTION_ROLES);
  if (!isFlexPeriod(period) || !["ab", "cd"].includes(scope)) return null;
  const { data, error } = await createAdminClient().from("fire_safety_inspection_defects")
    .select("report,unit_id,block_code,level,location,unit_label,remark,complaint_id,complaint:complaints(complaint_no,status)")
    .eq("scope", scope).eq("period", period).order("unit_id");
  if (error) return <p role="alert">Unable to load linked Defect Forms. Refresh this page to try again.</p>;
  const defects = (data ?? []) as unknown as DefectLink[];
  if (!defects.length) return <p>No faults reported. No Defect Forms were needed.</p>;
  return <section aria-label="Linked Defect Forms">
    <h3>Defect Forms ({defects.length})</h3>
    <ul className={styles.reviewSlots}>
      {defects.map(defect => <li key={defect.unit_id}>
        <div>
          <strong>{FLEX_REPORT_LABELS[defect.report]}</strong>
          <span>{defect.block_code === "Other" ? "Other areas" : `Block ${defect.block_code}`}
            {defect.level === null ? "" : ` · Level ${defect.level}`} · {defect.location} · {defect.unit_label}</span>
          <span>{defect.remark}</span>
          <span>{defect.complaint?.complaint_no ?? "Defect Form"}</span>
          {defect.complaint && <span>Status · {defect.complaint.status.replaceAll("_", " ")}</span>}
        </div>
        {profile.role === "admin" && <a className="button secondary" href={`/admin/complaints/${defect.complaint_id}`}>Open Defect Form</a>}
      </li>)}
    </ul>
  </section>;
}

import { requireRole } from "@/lib/auth";
import { FLEX_INSPECTION_ROLES, isFlexPeriod } from "@/lib/flex-inspection";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ArchiveScope } from "@/lib/fire-safety-inspection-folders";

type DefectLink = {
  unit_id: string; block_code: string; level: number | null; location: string;
  unit_label: string; remark: string; complaint_id: string;
  complaint: { complaint_no: string; status: string } | null;
};

export async function FireSafetyCompletionDetails({ scope, period }: { scope: ArchiveScope; period: string }) {
  const profile = await requireRole(FLEX_INSPECTION_ROLES);
  if (!isFlexPeriod(period) || !["ab", "cd"].includes(scope)) return null;
  const { data, error } = await createAdminClient().from("fire_safety_inspection_defects")
    .select("unit_id,block_code,level,location,unit_label,remark,complaint_id,complaint:complaints(complaint_no,status)")
    .eq("scope", scope).eq("period", period).order("unit_id");
  if (error) return <p role="alert">Unable to load linked Defect Forms. Refresh this page to try again.</p>;
  const defects = (data ?? []) as unknown as DefectLink[];
  if (!defects.length) return <p>No faults reported. No Defect Forms were needed.</p>;
  return <section aria-label="Linked Defect Forms">
    <h3>Defect Forms ({defects.length})</h3>
    <p>Each fault has a separate Defect Form. Admin can review and assign maintenance for repair or replacement.</p>
    <div className="list-panel">
      {defects.map(defect => <div className="list-row" key={defect.unit_id}>
        <div>
          <strong>{defect.complaint?.complaint_no ?? "Defect Form"}</strong>
          <p>{defect.block_code === "Other" ? "Other areas" : `Block ${defect.block_code}`}
            {defect.level === null ? "" : ` · Level ${defect.level}`} · {defect.location} · {defect.unit_label}</p>
          <p>{defect.remark}</p>
          <p>{(defect.complaint?.status ?? "new").replaceAll("_", " ")}</p>
        </div>
        {profile.role === "admin" && <a className="button secondary" href={`/admin/complaints/${defect.complaint_id}`}>Open Defect Form</a>}
      </div>)}
    </div>
  </section>;
}

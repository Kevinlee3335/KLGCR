import { createAdminClient } from "@/lib/supabase/admin";

export type InspectionAssignmentDefect = { item: string; note: string; location: string };
const equipmentLabels: Record<string, string> = {
  "hose-reel": "Hose Reel", "fire-extinguisher": "Fire Extinguisher",
  "exit-sign": "Exit Sign", "emergency-light": "Emergency Light",
};

// Only called by the admin-authorized Complaint Review page. Read the original
// finding rather than parsing an editable complaint description.
export async function loadFireSafetyAssignmentDefect(
  complaint: { id: string; source: string; source_reference?: string | null; room_no: string },
): Promise<InspectionAssignmentDefect | undefined> {
  if (complaint.source !== "flex" || !complaint.source_reference?.startsWith("fire-inspection:")) return undefined;
  const { data, error } = await createAdminClient().from("fire_safety_inspection_defects")
    .select("report,remark").eq("complaint_id", complaint.id).single();
  if (error || !data || !Object.hasOwn(equipmentLabels, data.report) || typeof data.remark !== "string"
    || !data.remark.trim() || data.remark.length > 500) {
    throw new Error("Unable to load the original inspection finding for maintenance assignment.");
  }
  return { item: equipmentLabels[data.report], note: data.remark, location: complaint.room_no };
}

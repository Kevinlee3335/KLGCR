import {A706_OCCUPANCY_EXCEPTION_REFERENCE,CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS,checkedCheckoutOccupancyException} from "./checkout-occupancy-exception";
import type {CheckoutStatusReport} from "@/components/checkout-status-dashboard";
import {checkedCheckoutCurrentRoundCompletedAt,checkedCheckoutReinspectionReports} from "./checkout-report-dates";
import {checkoutProgressStatuses, type CheckoutProgressStatus, type CheckoutProgressRow} from "./checkout-progress";

/** Only the operational columns allowed by the dedicated AB projection. */
export type UTMCheckoutProgressRow = Pick<CheckoutProgressRow,
  "reference_no" | "room_no" | "status" | "created_at" | "reinspection_reports" | "current_round_completed_at" | "maintenance_name" | "cleaner_name" |
  "defect_count" | "remaining_count" | "painting_status" | "progress_status" | "can_assign_cleaner"
> & {block_code: "A" | "B"; occupancy_exception?: string|null};

export type UTMCheckoutSnapshot = {report: CheckoutStatusReport; progress: UTMCheckoutProgressRow[]};

export function checkedUTMCheckoutSnapshot(data: unknown): UTMCheckoutSnapshot | null {
  if (!data || typeof data !== "object") return null;
  const result = data as UTMCheckoutSnapshot;
  if (!result.report || !Array.isArray(result.report.rooms) || !Array.isArray(result.progress)) return null;
  if (result.report.rooms.some(room => !room || !["A", "B"].includes(room.block))) return null;
  if (result.progress.some(room => !room || !["A", "B"].includes(room.block_code)
    || !Object.hasOwn(checkoutProgressStatuses, room.progress_status))) return null;
  const allowedException=(row:{reference_no:string; room_no:string; status:unknown; occupancy_exception?:unknown})=>
    row.occupancy_exception==null ||
    (row.reference_no===A706_OCCUPANCY_EXCEPTION_REFERENCE && row.room_no==="A706"
      && row.status==="ready_for_occupancy" && checkedCheckoutOccupancyException(row.occupancy_exception)!==null);
  if (result.report.rooms.some(room=>!allowedException(room)
    || (room.cleaner_status===CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS)!==!!room.occupancy_exception)) return null;
  if (result.progress.some(room=>!allowedException(room)
    || (!!room.occupancy_exception && room.progress_status!=="ready_for_occupancy"))) return null;
  // Do not serialize unexpected DB columns in a client component, even if the
  // RPC contract is changed accidentally. The report is rendered server-side.
  return {
    report: result.report,
    progress: result.progress.map(row => ({
      reference_no: row.reference_no, room_no: row.room_no, status: row.status,
      created_at: row.created_at, block_code: row.block_code, maintenance_name: row.maintenance_name,
      ...(row.reinspection_reports!==undefined?{reinspection_reports:checkedCheckoutReinspectionReports(row.reinspection_reports,row.created_at)}:{}),
      ...(row.current_round_completed_at!==undefined?{current_round_completed_at:row.status!=="ready_for_occupancy" || row.occupancy_exception ? null : checkedCheckoutCurrentRoundCompletedAt(row.current_round_completed_at,row.created_at,checkedCheckoutReinspectionReports(row.reinspection_reports,row.created_at))}:{}),
      cleaner_name: row.cleaner_name, defect_count: row.defect_count, remaining_count: row.remaining_count,
      painting_status: row.painting_status, progress_status: row.progress_status, can_assign_cleaner: row.can_assign_cleaner,
      ...(row.occupancy_exception!==undefined?{occupancy_exception:checkedCheckoutOccupancyException(row.occupancy_exception)}:{}),
    })),
  };
}

const collator = new Intl.Collator("en-MY", {numeric: true, sensitivity: "base"});
const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
// Match checkout_room_progress.status_rank used by Admin pagination.
// Keep outstanding work before Ready for Occupancy even across block/page boundaries.
const progressRank: Record<CheckoutProgressStatus, number> = {
  painting_only: 1,
  awaiting_maintenance: 2,
  rectification: 3,
  awaiting_painting: 4,
  no_defect_cleaner: 5,
  cleaning_only_cleaner: 6,
  repair_complete_cleaner: 7,
  cleaning: 8,
  verification: 9,
  second_inspection: 10,
  ready_for_occupancy: 11,
};

export function utmspaceProgressStatus(row: UTMCheckoutProgressRow, pendingReferences: Set<string>) {
  return pendingReferences.has(row.reference_no)
    ? {label: "Pending Material", tone: "pendingMaterial"}
    : checkoutProgressStatuses[row.progress_status];
}

export function filterUTMCheckoutProgress(rows: UTMCheckoutProgressRow[], block: "all" | "A" | "B", status: CheckoutProgressStatus | "pending_material" | "", room: string, pendingReferences: Set<string>) {
  const search = normalize(room);
  return rows.filter(row => {
    if (!["A", "B"].includes(row.block_code) || (block !== "all" && row.block_code !== block)) return false;
    // Pending Material overrides the displayed canonical state, as in the management table.
    if (status === "pending_material" ? !pendingReferences.has(row.reference_no) : status && (pendingReferences.has(row.reference_no) || row.progress_status !== status)) return false;
    const number = normalize(row.room_no);
    const fullRoom = number.startsWith(row.block_code) ? number : row.block_code + number;
    return !search || fullRoom.includes(search);
  }).sort((a, b) => progressRank[a.progress_status] - progressRank[b.progress_status]
    || collator.compare(a.block_code, b.block_code)
    || collator.compare(normalize(a.room_no).replace(/^[AB]/, ""), normalize(b.room_no).replace(/^[AB]/, ""))
    || collator.compare(a.reference_no, b.reference_no));
}

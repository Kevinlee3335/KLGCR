import { checkoutCurrentRoundDefects, checkoutProgress, type CheckoutRoom, type CheckoutStatus } from "./checkouts";
import { hasOnlyNonRepairCheckoutNotes } from "./checkout-work-scope";
import type { CheckoutReinspectionReport } from "./checkout-report-dates";

export const checkoutProgressStatuses = {
  painting_only: { label: "Awaiting Maintenance · Painting Work Only", tone: "painting" },
  awaiting_painting: { label: "Awaiting General Worker · Painting Not Completed", tone: "awaiting" },
  awaiting_maintenance: { label: "Awaiting Maintenance", tone: "awaiting" },
  rectification: { label: "Rectification in Progress", tone: "repairing" },
  no_defect_cleaner: { label: "No Defect · Assign Cleaner", tone: "noDefect" },
  cleaning_only_cleaner: { label: "Cleaning Only · Assign Cleaner", tone: "noDefect" },
  repair_complete_cleaner: { label: "Repair Completed · Assign Cleaner", tone: "repairComplete" },
  cleaning: { label: "Cleaning", tone: "painting" },
  verification: { label: "Admin verification", tone: "neutral" },
  second_inspection: { label: "Second inspection", tone: "neutral" },
  ready_for_occupancy: { label: "Ready for Occupancy", tone: "ready" },
} as const;

export type CheckoutProgressStatus = keyof typeof checkoutProgressStatuses;
export type CheckoutProgressFilters = { block: string; status: string; room: string };
export type CheckoutProgressPagination = {
  filters: CheckoutProgressFilters;
  blocks: string[];
  page: number;
  hasNext: boolean;
};

export type LegacyCheckoutProgressRow = CheckoutRoom & {
  reinspection_reports?: CheckoutReinspectionReport[] | null;
  current_round_completed_at?: string | null;
  defects: { description: string; status: string; work_scope?: string | null; created_at?: string | null }[];
  painting: { status: string; created_at?: string | null }[];
};

export type CheckoutProgressRow = {
  id: string;
  reference_no: string;
  room_no: string;
  status: CheckoutStatus;
  assigned_to: string | null;
  cleaner_id: string | null;
  created_at: string;
  reinspection_reports?: CheckoutReinspectionReport[] | null;
  current_round_completed_at?: string | null;
  occupancy_exception?: string | null;
  block_code: string;
  maintenance_name: string | null;
  cleaner_name: string | null;
  defect_count: number;
  remaining_count: number;
  painting_status: "assigned" | "in_progress" | "completed" | null;
  progress_status: CheckoutProgressStatus;
  can_assign_cleaner: boolean;
  can_assign_maintenance: boolean;
  can_assign_painting: boolean;
};

export function parseCheckoutProgressFilters(query: Record<string, string | string[] | undefined>): CheckoutProgressFilters {
  const { block, status, room } = query;
  return {
    block: typeof block === "string" && /^[A-D]$/.test(block) ? block : "all",
    status: typeof status === "string" && Object.hasOwn(checkoutProgressStatuses, status) ? status : "",
    room: typeof room === "string" ? room.slice(0, 80) : "",
  };
}

export function checkoutProgressHref({ block, status, room }: CheckoutProgressFilters, page = 1) {
  const params = new URLSearchParams();
  if (block !== "all") params.set("block", block);
  if (status) params.set("status", status);
  if (room) params.set("room", room);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/admin/checkouts?${query}` : "/admin/checkouts";
}

export function hasUnfinishedPainting(tasks: { status: string }[]) {
  return tasks.some(task => task.status === "assigned" || task.status === "in_progress");
}

/** A completed/cancelled task from before reinspection belongs to the previous round. */
export function paintingTaskIsHistorical(task: { created_at?: string | null }, roundStartedAt?: string | null) {
  if (!roundStartedAt) return false;
  const createdAt = Date.parse(task.created_at || "");
  const start = Date.parse(roundStartedAt);
  // With a round marker but missing timing evidence, do not claim the task
  // is current. It remains visible in the full historical painting list.
  return !Number.isFinite(createdAt) || !Number.isFinite(start) || createdAt < start;
}

/** Never hide an unfinished task from the cleaner/ready safety guard, even on inconsistent historical data. */
export function currentRoundPainting<T extends { status: string; created_at?: string | null }>(
  tasks: T[], roundStartedAt?: string | null,
) {
  return tasks.filter(task => hasUnfinishedPainting([task]) || !paintingTaskIsHistorical(task, roundStartedAt));
}

/** Use the actual current finding rows for reopened rooms; retain the original source note separately. */
export function legacyCheckoutProgress(room: LegacyCheckoutProgressRow) {
  const defects = checkoutCurrentRoundDefects(room.defects, room.reinspection_started_at);
  const progress = checkoutProgress(defects);
  const notes = room.reinspection_started_at
    ? defects.map(defect => defect.description).join("\n")
    : room.utmspace_defects;
  const painting = currentRoundPainting(room.painting || [], room.reinspection_started_at);
  const canAssignMaintenance = room.status === "second_inspection" && !room.assigned_to && progress.total > 0;
  const canAssignCleaner = !room.cleaner_id && !hasUnfinishedPainting(painting) &&
    ((room.status === "verification" && progress.remaining === 0) ||
      (room.status === "second_inspection" && progress.total === 0 && hasOnlyNonRepairCheckoutNotes(notes, defects)));
  return { defects, progress, painting, canAssignMaintenance, canAssignCleaner };
}


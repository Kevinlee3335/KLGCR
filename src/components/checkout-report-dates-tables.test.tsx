import {render, screen, within} from "@testing-library/react";
import {describe, expect, it, vi} from "vitest";
import type {CheckoutProgressRow} from "@/lib/checkout-progress";
import {A706_OCCUPANCY_EXCEPTION_REFERENCE,A706_OCCUPANCY_EXCEPTION_REMARK} from "@/lib/checkout-occupancy-exception";
import type {UTMCheckoutProgressRow} from "@/lib/utmspace-checkout";
import {CheckoutProgressTable} from "./checkout-progress-table";
import {UTMCheckoutProgress} from "./utmspace-checkout-progress";

vi.mock("next/navigation", () => ({useRouter: () => ({refresh: vi.fn(), push: vi.fn(), replace: vi.fn()})}));
vi.mock("@/app/(dashboard)/admin/checkouts/actions", () => ({bulkAssignCheckouts: vi.fn()}));
vi.mock("@/app/(dashboard)/admin/checkouts/painting/actions", () => ({assignPainting: vi.fn()}));
vi.mock("@/lib/utmspace-checkout-timeline", () => ({utmspaceCheckoutTimelineHref: () => null}));

const row: CheckoutProgressRow & UTMCheckoutProgressRow = {
  id: "reopened",
  reference_no: "KLGCR-COR-REOPENED",
  room_no: "A526",
  status: "rectification",
  assigned_to: "maintenance",
  cleaner_id: null,
  created_at: "2026-12-03T01:00:00Z",
  reinspection_reports: [{report_at: "2026-12-16T01:00:00Z", previous_ready_at: "2026-12-12T01:00:00Z"}],
  current_round_completed_at: "2026-12-18T01:00:00Z", // stale malformed field on pending row must never display
  block_code: "A",
  maintenance_name: "Abdullah",
  cleaner_name: null,
  defect_count: 1,
  remaining_count: 1,
  painting_status: null,
  progress_status: "rectification",
  can_assign_cleaner: false,
  can_assign_maintenance: false,
  can_assign_painting: false,
};
const normal = {...row, id: "single", reference_no: "KLGCR-COR-SINGLE", room_no: "A527", reinspection_reports: []};
const completedSecond: typeof row = {...row,id:"second-completed",reference_no:"KLGCR-COR-SECOND-COMPLETED",room_no:"A108",
  status:"ready_for_occupancy",progress_status:"ready_for_occupancy",remaining_count:0,current_round_completed_at:"2026-12-18T01:00:00Z"};
const completedSingle: typeof row = {...normal,id:"single-completed",reference_no:"KLGCR-COR-SINGLE-COMPLETED",room_no:"A101",
  status:"ready_for_occupancy",progress_status:"ready_for_occupancy",remaining_count:0,current_round_completed_at:"2026-12-14T01:00:00Z"};
const occupancyException: typeof row = {...completedSecond,id:"exception",reference_no:A706_OCCUPANCY_EXCEPTION_REFERENCE,room_no:"A706",
  occupancy_exception:A706_OCCUPANCY_EXCEPTION_REMARK};
const rows = [row,normal,completedSecond,completedSingle,occupancyException];

function assertDates() {
  const reopened = within(screen.getByRole("row", {name: /A526/}));
  expect(reopened.getByText("03/12/2026")).toBeInTheDocument();
  expect(reopened.getByText("1st Completed:")).toHaveTextContent("12/12/2026");
  expect(reopened.getByText("2nd Report:")).toHaveTextContent("16/12/2026");
  expect(reopened.queryByText("2nd Completed:")).not.toBeInTheDocument();
  const single = within(screen.getByRole("row", {name: /A527/}));
  expect(single.getByText("03/12/2026")).toBeInTheDocument();
  expect(single.queryByText("1st Completed:")).not.toBeInTheDocument();
  expect(single.queryByText("2nd Report:")).not.toBeInTheDocument();
  expect(single.queryByText("Completed:")).not.toBeInTheDocument();
  const second = within(screen.getByRole("row", {name:/A108/}));
  expect(second.getByText("1st Completed:")).toHaveTextContent("12/12/2026");
  expect(second.getByText("2nd Report:")).toHaveTextContent("16/12/2026");
  expect(second.getByText("2nd Completed:")).toHaveTextContent("18/12/2026");
  const finished = within(screen.getByRole("row", {name:/A101/}));
  expect(finished.getByText("Completed:")).toHaveTextContent("14/12/2026");
  expect(finished.queryByText("2nd Report:")).not.toBeInTheDocument();
  const exception = within(screen.getByRole("row", {name:/A706/}));
  expect(exception.getByText("1st Completed:")).toHaveTextContent("12/12/2026");
  expect(exception.getByText("2nd Report:")).toHaveTextContent("16/12/2026");
  expect(exception.queryByText("2nd Completed:")).not.toBeInTheDocument();
}

describe("shared checkout report dates", () => {
  it("keeps Admin progress table dates in the same room rows", () => {
    render(<CheckoutProgressTable rows={rows} cleaners={[]} isAdmin canAssignCleaner={false}/>);
    assertDates();
  });
  it("shows the same dates in the read-only UTMSPACE AB progress table", () => {
    render(<UTMCheckoutProgress rows={rows} pendingReferences={[]}/>);
    assertDates();
  });
});

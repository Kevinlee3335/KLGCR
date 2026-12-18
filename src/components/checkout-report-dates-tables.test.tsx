import {render, screen, within} from "@testing-library/react";
import {describe, expect, it, vi} from "vitest";
import type {CheckoutProgressRow} from "@/lib/checkout-progress";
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

function assertDates() {
  const reopened = within(screen.getByRole("row", {name: /A526/}));
  expect(reopened.getByText("03/12/2026")).toBeInTheDocument();
  expect(reopened.getByText("1st Completed:")).toHaveTextContent("12/12/2026");
  expect(reopened.getByText("2nd Report:")).toHaveTextContent("16/12/2026");
  const single = within(screen.getByRole("row", {name: /A527/}));
  expect(single.getByText("03/12/2026")).toBeInTheDocument();
  expect(single.queryByText("1st Completed:")).not.toBeInTheDocument();
  expect(single.queryByText("2nd Report:")).not.toBeInTheDocument();
}

describe("shared checkout report dates", () => {
  it("keeps Admin progress table dates in the same room rows", () => {
    render(<CheckoutProgressTable rows={[row, normal]} cleaners={[]} isAdmin canAssignCleaner={false}/>);
    assertDates();
  });
  it("shows the same dates in the read-only UTMSPACE AB progress table", () => {
    render(<UTMCheckoutProgress rows={[row, normal]} pendingReferences={[]}/>);
    assertDates();
  });
});

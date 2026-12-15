import {describe, expect, it} from "vitest";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {UTMCheckoutProgress} from "./utmspace-checkout-progress";
import {CheckoutStatusDashboard, type CheckoutStatusReport} from "./checkout-status-dashboard";
import type {UTMCheckoutProgressRow} from "@/lib/utmspace-checkout";
const row = (room_no:string,block_code:"A"|"B",changes:Partial<UTMCheckoutProgressRow>={}):UTMCheckoutProgressRow=>({
  reference_no:"REF-"+room_no,room_no,block_code,status:"rectification",created_at:"2026-12-03T00:00:00Z",maintenance_name:"Abdullah",cleaner_name:null,defect_count:2,remaining_count:1,painting_status:"assigned",progress_status:"rectification",can_assign_cleaner:false,...changes
});
describe("UTMSPACE checkout viewer",()=>{
  it("shows only scoped rows, room order, status filters and no management links or write controls",()=>{
    render(<UTMCheckoutProgress rows={[row("B205","B"),row("A110","A"),row("A109","A",{status:"ready_for_occupancy",remaining_count:0,progress_status:"ready_for_occupancy"}),{...row("C101","A"),block_code:"C" as "A"}]} pendingReferences={["REF-B205"]}/>);
    const table=screen.getByRole("table");
    expect(within(table).getAllByRole("row").slice(1).map(r=>r.textContent)).toEqual([
      expect.stringContaining("A109"),expect.stringContaining("A110"),expect.stringContaining("B205")
    ]);
    expect(screen.queryByText("C101")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(table).getByText("Pending Material")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Filter by status"),{target:{value:"pending_material"}});
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("Filter by status"),{target:{value:""}});
    fireEvent.click(screen.getByRole("button",{name:"Block B"}));
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    fireEvent.change(screen.getByRole("searchbox"),{target:{value:"C101"}});
    expect(screen.getByText("No rooms match your search or filters.")).toBeInTheDocument();
  },30_000);
  it("uses the exact scoped checkout reference for a read-only timeline link",()=>{
    const reference_no="KLGCR-COR-0123ABCD";
    render(<UTMCheckoutProgress rows={[row("A109","A",{reference_no}),row("B205","B")]} pendingReferences={[]}/>);
    expect(screen.getByRole("link",{name:`View timeline for A109 · ${reference_no}`})).toHaveAttribute("href",`/utmspace/checkouts/${reference_no}`);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
  it("only shows approved dashboard cards and no internal destinations, even if pending material is nonzero",()=>{
    const report:CheckoutStatusReport={date:"2026-12-15",total:3,ready:1,ready_today:0,maintenance_completed:1,maintenance_today:0,pending_material:1,cleaner_completed:1,cleaner_today:0,cleaner_in_progress:0,rooms:[]};
    render(<CheckoutStatusDashboard cardsOnly report={report} sources={[]}/>);
    expect(screen.getByText("Check-out Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Pending material")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("Maintenance Status Table")).not.toBeInTheDocument();
  });
});

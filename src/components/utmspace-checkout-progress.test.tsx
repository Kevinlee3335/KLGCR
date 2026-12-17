import {describe, expect, it} from "vitest";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {UTMCheckoutProgress} from "./utmspace-checkout-progress";
import {CheckoutStatusDashboard, type CheckoutStatusReport} from "./checkout-status-dashboard";
import {A706_OCCUPANCY_EXCEPTION_REFERENCE,A706_OCCUPANCY_EXCEPTION_REMARK,CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS} from "@/lib/checkout-occupancy-exception";
import {checkedUTMCheckoutSnapshot,filterUTMCheckoutProgress} from "@/lib/utmspace-checkout";
import type {UTMCheckoutProgressRow} from "@/lib/utmspace-checkout";
import type {CheckoutProgressStatus} from "@/lib/checkout-progress";
const row = (room_no:string,block_code:"A"|"B",changes:Partial<UTMCheckoutProgressRow>={}):UTMCheckoutProgressRow=>({
  reference_no:"REF-"+room_no,room_no,block_code,status:"rectification",created_at:"2026-12-03T00:00:00Z",maintenance_name:"Abdullah",cleaner_name:null,defect_count:2,remaining_count:1,painting_status:"assigned",progress_status:"rectification",can_assign_cleaner:false,...changes
});
describe("UTMSPACE checkout viewer",()=>{
  it("shows only scoped rows, Admin status priority and room order, status filters and no management links or write controls",()=>{
    render(<UTMCheckoutProgress rows={[row("B205","B"),row("A110","A"),row("A109","A",{status:"ready_for_occupancy",remaining_count:0,progress_status:"ready_for_occupancy"}),{...row("C101","A"),block_code:"C" as "A"}]} pendingReferences={["REF-B205"]}/>);
    const table=screen.getByRole("table");
    expect(within(table).getAllByRole("row").slice(1).map(r=>r.textContent)).toEqual([
      expect.stringContaining("A110"),expect.stringContaining("B205"),expect.stringContaining("A109")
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
  it("uses the exact Admin status_rank order before block and room order",()=>{
    const ranks: CheckoutProgressStatus[] = [
      "painting_only","awaiting_maintenance","rectification","awaiting_painting",
      "no_defect_cleaner","cleaning_only_cleaner","repair_complete_cleaner","cleaning",
      "verification","second_inspection","ready_for_occupancy"
    ];
    // Reverse room order; every workflow status must still appear in Admin rank order.
    const unordered=ranks.map((progress_status,index)=>row(`A${200-index}`,"A",{progress_status})).reverse();
    expect(filterUTMCheckoutProgress(unordered,"all","","",new Set(["REF-A198"])).map(r=>r.progress_status)).toEqual(ranks);
  });
  it("brings five reopened B rooms onto page one after silent refresh, ahead of 138 completed rooms",()=>{
    const completed: Partial<UTMCheckoutProgressRow>={status:"ready_for_occupancy",remaining_count:0,progress_status:"ready_for_occupancy"};
    const otherRooms=Array.from({length:138},(_,index)=>row(`A${101+index}`,"A",completed));
    const reopened=["B108","B112","B202","B302","B511"];
    const firstRows=[...otherRooms,...reopened.map(roomNo=>row(roomNo,"B",completed))];
    const {rerender}=render(<UTMCheckoutProgress rows={firstRows} pendingReferences={[]}/>);
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(51);
    expect(screen.queryByText("B108")).not.toBeInTheDocument();
    const updated=[...otherRooms,...reopened.map(roomNo=>row(roomNo,"B",{remaining_count:2,painting_status:null}))];
    // A fresh snapshot arrives after the existing automatic refresh without changing filters.
    rerender(<UTMCheckoutProgress rows={updated} pendingReferences={[]}/>);
    const table=screen.getByRole("table");
    const firstFive=within(table).getAllByRole("row").slice(1,6);
    expect(firstFive.map(r=>r.textContent)).toEqual(reopened.map(roomNo=>expect.stringContaining(roomNo)));
    for(const room of firstFive){
      expect(within(room).getByText("Rectification in Progress")).toBeInTheDocument();
      expect(within(room).getByText("0%")).toBeInTheDocument();
      expect(within(room).getByText("0/2 defects")).toBeInTheDocument();
    }
    expect(screen.getByText("143 rooms · Page 1 of 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Next"}));
    expect(screen.queryByText("B108")).not.toBeInTheDocument();
    expect(screen.getByText("143 rooms · Page 2 of 3")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"),{target:{value:"B511"}});
    expect(screen.getByText("B511")).toBeInTheDocument();
    expect(screen.getByText("1 rooms · Page 1 of 1")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  },30_000);
  it("uses the exact scoped checkout reference for a read-only timeline link",()=>{
    const reference_no="KLGCR-COR-0123ABCD";
    render(<UTMCheckoutProgress rows={[row("A109","A",{reference_no}),row("B205","B")]} pendingReferences={[]}/>);
    expect(screen.getByRole("link",{name:`View timeline for A109 · ${reference_no}`})).toHaveAttribute("href",`/utmspace/checkouts/${reference_no}`);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
  it("shows A706 Ready with explicit not-performed cleaning and only the approved remark in the read-only snapshot",()=>{
    const room=row("A706","A",{reference_no:A706_OCCUPANCY_EXCEPTION_REFERENCE,status:"ready_for_occupancy",progress_status:"ready_for_occupancy",cleaner_name:"Ariffin",defect_count:0,remaining_count:0,occupancy_exception:A706_OCCUPANCY_EXCEPTION_REMARK});
    const reportRoom={reference_no:room.reference_no,room_no:room.room_no,block:"A",status:room.status,cleaner_status:CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS,occupancy_exception:A706_OCCUPANCY_EXCEPTION_REMARK};
    const data={progress:[room],report:{rooms:[reportRoom]}};
    expect(checkedUTMCheckoutSnapshot(data)?.progress[0].occupancy_exception).toBe(A706_OCCUPANCY_EXCEPTION_REMARK);
    expect(checkedUTMCheckoutSnapshot({...data,progress:[{...room,occupancy_exception:"PRIVATE"}]})).toBeNull();
    expect(checkedUTMCheckoutSnapshot({...data,report:{rooms:[{...reportRoom,occupancy_exception:"PRIVATE"}]}})).toBeNull();
    expect(checkedUTMCheckoutSnapshot({...data,report:{rooms:[{...reportRoom,cleaner_status:"Completed"}]}})).toBeNull();
    render(<UTMCheckoutProgress rows={[room]} pendingReferences={[]}/>);
    expect(screen.getByText("Ready for Occupancy",{selector:"span"})).toBeInTheDocument();
    expect(screen.getByText(CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS)).toBeInTheDocument();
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

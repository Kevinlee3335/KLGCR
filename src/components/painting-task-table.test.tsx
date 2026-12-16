import {render,screen,within,fireEvent} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import {PaintingTaskTable,type PaintingTaskRow} from "./painting-task-table";
vi.mock("@/app/(dashboard)/admin/checkouts/painting/actions",()=>({completePainting:vi.fn(),updatePainting:vi.fn()}));

it("retains completed previous-round painting in history, but allows updates only to the new round",()=>{
 const prior:PaintingTaskRow={id:"old",updated_at:"old-update",work_date:"2026-11-30",block:"B",room:"B108",reasons:["Wall moldy"],notes:null,worker_name:"GW",status:"completed",historical:true};
 const current:PaintingTaskRow={...prior,id:"new",updated_at:"new-update",work_date:"2026-12-16",status:"assigned",historical:false};
 render(<PaintingTaskTable tasks={[prior,current]} canManage/>);
 const historicRow=screen.getByText("Previous inspection").closest("tr")!;
 expect(within(historicRow).getByText("Completed")).toBeInTheDocument();
 expect(within(historicRow).getByRole("checkbox")).toBeDisabled();
 expect(within(historicRow).queryByText("Update / Transfer")).not.toBeInTheDocument();
 const activeRow=screen.getByText("2026-12-16").closest("tr")!;
 expect(within(activeRow).getByRole("checkbox")).toBeEnabled();
 expect(within(activeRow).getByText("Update / Transfer")).toBeInTheDocument();
 fireEvent.click(screen.getByLabelText("Select all unfinished painting tasks"));
 expect(screen.getByText("1 selected")).toBeInTheDocument();
 expect((screen.getByRole("button",{name:"✓ Complete Selected"}).closest("form")!.querySelector("input[name=tasks]") as HTMLInputElement).value).toBe('[{"id":"new","updated_at":"new-update"}]');
});

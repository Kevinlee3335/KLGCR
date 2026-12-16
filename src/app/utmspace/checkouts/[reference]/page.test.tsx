import {beforeEach,describe,it,expect,vi} from "vitest";
import {render,screen,within} from "@testing-library/react";
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),createClient:vi.fn(),rpc:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole}));
vi.mock("@/lib/supabase/server",()=>({createClient:mocks.createClient}));
import Page from "./page";
const reference="KLGCR-COR-7A48D743";
const completedAt="2026-12-13T02:00:00Z";
const painting={description:"wall damp",work_scope:"painting",status:"completed",completed_at:completedAt,completion_basis:"defect_record"};
const maintenance={description:"study light missing",work_scope:"maintenance",status:"completed",completed_at:completedAt,completion_basis:"defect_record"};
const floor={description:"Floor dirty",work_scope:"housekeeping",status:"completed",completed_at:null,completion_basis:"room_cleaning"};
const fixture={reference,block:"A",room:"A108",current_status:"ready_for_occupancy",repair_count:2,remaining_count:0,
  maintenance_status:"Completed",cleaning_status:"Completed",painting_status:"completed",ready:true,ready_at:"2026-12-14T04:44:00Z",
  events:[{label:"Check-out record created",at:"2026-12-03T01:00:00Z"},{label:"Cleaning completed",at:"2026-12-03T03:00:00Z"},{label:"Cleaning reopened",at:"2026-12-04T07:00:00Z"},{label:"Ready for Occupancy",at:"2026-12-14T04:44:00Z"}],
  defects:[floor,painting,{...floor,description:"Cobwebs on ceiling"},{...floor,description:"Toilet dirty"},maintenance],
};
const page=(ref=reference)=>Page({params:Promise.resolve({reference:ref})});
const defectRegion=()=>screen.getByRole("region",{name:"Defect Details"});
const rows=()=>within(within(defectRegion()).getByRole("list",{name:"Defect details"})).getAllByRole("listitem");
beforeEach(()=>{vi.clearAllMocks();mocks.requireRole.mockResolvedValue({});mocks.createClient.mockResolvedValue({rpc:mocks.rpc});});
describe("Read-only check-out timeline page",()=>{
  it("shows all five A108 items with actual separate repair and room cleaning statuses, in the approved immediately visible panel",async()=>{
    mocks.rpc.mockResolvedValue({data:fixture,error:null});
    const {container}=render(await page());
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("utmspace_checkout_timeline",{p_reference:reference});
    expect(screen.getByRole("heading",{name:"Timeline Status"})).toBeInTheDocument();
    expect(screen.getByText("Cleaning reopened")).toBeInTheDocument();
    expect(screen.getByText("2/2 repair defects completed")).toBeInTheDocument();
    expect(screen.getByText("5 items")).toBeInTheDocument();
    expect(rows()).toHaveLength(5);
    expect(rows().map(row=>row.querySelector("dd")?.textContent)).toEqual(["Floor dirty","wall damp","Cobwebs on ceiling","Toilet dirty","study light missing"]);
    expect(within(rows()[1]).getByText("Painting-type defect")).toBeVisible();
    expect(within(rows()[1]).getByText("Completed")).toBeVisible();
    expect(within(rows()[1]).getByText(/13 Dec 2026.*10:00 am/i)).toBeVisible();
    expect(within(rows()[4]).getByText("Maintenance")).toBeVisible();
    expect(within(defectRegion()).getAllByText("Completed — room cleaning")).toHaveLength(3);
    expect(rows()[0].querySelector("time")).toBeNull();
    expect(rows()[2].querySelector("time")).toBeNull();
    expect(rows()[3].querySelector("time")).toBeNull();
    expect([...container.querySelectorAll("h3")].map(h=>h.textContent)).toEqual(["Current room progress","Defect Details","Timeline Status"]);
    expect(screen.getByRole("link",{name:"Back to Check-out Rooms"})).toHaveAttribute("href","/utmspace/checkouts");
    expect(container.querySelector("form,input,textarea,select,button,img")).toBeNull();
  });
  it("shows the exact recorded check-out staff and assignments without changing uploaded findings or timelines",async()=>{
    const events=[
      {label:"Maintenance assigned",at:"2026-12-03T01:00:00Z",actor_name:"Fikri",assigned_to_name:"Abdullah"},
      {label:"Repair work completed",at:"2026-12-03T02:00:00Z",actor_name:"Abdullah"},
      {label:"Painting completed",at:"2026-12-03T03:00:00Z",actor_name:"Kevin Lee",performed_by_name:"General Worker"},
      {label:"Cleaner assigned",at:"2026-12-03T04:00:00Z",actor_name:"Fikri",assigned_to_name:"Ariffin"},
      {label:"Cleaning completed",at:"2026-12-14T04:44:00Z",actor_name:"Ariffin"},
    ];
    mocks.rpc.mockResolvedValue({data:{...fixture,events},error:null});
    render(await page());
    const timeline=screen.getByRole("region",{name:"Timeline Status"});
    const eventRows=within(timeline).getAllByRole("listitem");
    expect(eventRows[0]).toHaveTextContent("ByFikriAssigned toAbdullah");
    expect(eventRows[1]).toHaveTextContent("ByAbdullah");
    expect(eventRows[2]).toHaveTextContent("Completed byGeneral WorkerRecorded byKevin Lee");
    expect(eventRows[3]).toHaveTextContent("ByFikriAssigned toAriffin");
    expect(eventRows[4]).toHaveTextContent("ByAriffin");
    expect(rows()).toHaveLength(5);
  });
  it("retains A101's housekeeping finding even with 0 repair defects, distinguishes a true empty register",async()=>{
    mocks.rpc.mockResolvedValue({data:{...fixture,room:"A101",repair_count:0,remaining_count:0,maintenance_status:"No repair defects recorded",painting_status:null,defects:[floor]},error:null});
    const {unmount}=render(await page());
    expect(screen.getByText("0/0 repair defects completed")).toBeVisible();
    expect(within(defectRegion()).getByText("1 item")).toBeVisible();
    expect(within(rows()[0]).getByText("Floor dirty")).toBeVisible();
    expect(within(rows()[0]).getByText("Completed — room cleaning")).toBeVisible();
    expect(rows()[0].querySelector("time")).toBeNull();
    unmount();
    mocks.rpc.mockResolvedValue({data:{...fixture,repair_count:0,remaining_count:0,maintenance_status:"No repair defects recorded",defects:[]},error:null});
    render(await page());
    expect(within(defectRegion()).getByText("0 items")).toBeVisible();
    expect(within(defectRegion()).getByText("No defect items recorded for this room.")).toBeVisible();
    expect(within(defectRegion()).queryByRole("list")).toBeNull();
    expect(screen.getByRole("heading",{name:"Timeline Status"})).toBeVisible();
  });
  it("lists pending repairs and cleaning, references, not-required and undated completion without counting references as pending",async()=>{
    const data={...fixture,current_status:"rectification",ready:false,ready_at:null,remaining_count:1,maintenance_status:"In Progress",cleaning_status:"Not handed to cleaning",
      defects:[{...painting,completed_at:null},{...maintenance,status:"pending",completed_at:null,completion_basis:null},{...floor,status:"pending",completion_basis:null},
        {description:"Chair missing",work_scope:"utmspace_reference",status:"reference_only",completed_at:null,completion_basis:null,private_note:"Private resident name"},{description:"No Defect",work_scope:"none",status:"not_required",completed_at:null,completion_basis:null}]};
    mocks.rpc.mockResolvedValue({data,error:null});
    render(await page());
    expect(screen.getByText("Not ready yet")).toBeVisible();
    expect(screen.getByText("1/2 repair defects completed")).toBeVisible();
    const counts=within(defectRegion()).getByLabelText("Defect item counts");
    expect(counts).toHaveTextContent(/Completed1Pending2Reference only1Not required1/);
    expect(within(rows()[0]).getByText("Date not recorded")).toBeVisible();
    expect(within(rows()[1]).getByText("Pending Repair")).toBeVisible();
    expect(within(rows()[2]).getByText("Pending Cleaning")).toBeVisible();
    expect(within(rows()[3]).getByText("Reference only")).toBeVisible();
    expect(within(rows()[4]).getByText("Not required")).toBeVisible();
    expect(screen.queryByText("Private resident name")).toBeNull();
    expect(defectRegion().querySelector("time")).toBeNull();
  });
  it("shows actual current status even after earlier completion",async()=>{
    const data={...fixture,current_status:"cleaning",ready:false,ready_at:null,cleaning_status:"In Progress",defects:[painting,maintenance]};
    mocks.rpc.mockResolvedValue({data,error:null});
    render(await page());
    expect(screen.getByText("Not ready yet")).toBeInTheDocument();
    expect(screen.getByText("Cleaning reopened")).toBeInTheDocument();
  });
  it("rejects malformed reference before any database read",async()=>{
    render(await page("A101"));
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("not available");
  });
  it.each([{...fixture,block:"C",room:"C101"},{...fixture,defects:[painting]},{...fixture,defects:[{...painting,description:"Private tenant phone"}]}])("fails closed for unauthorized or invalid records",async data=>{
    mocks.rpc.mockResolvedValue({data,error:null});
    render(await page());
    expect(screen.getByRole("alert")).toHaveTextContent("not available");
    expect(screen.queryByText("C101")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading",{name:"Timeline Status"})).not.toBeInTheDocument();
    expect(screen.queryByRole("heading",{name:"Defect Details"})).not.toBeInTheDocument();
  });
});

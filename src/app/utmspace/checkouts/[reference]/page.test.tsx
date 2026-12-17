import {beforeEach,describe,it,expect,vi} from "vitest";
import {fireEvent,render,screen,within} from "@testing-library/react";
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),createClient:vi.fn(),rpc:vi.fn(),loadPhotos:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole}));
vi.mock("@/lib/supabase/server",()=>({createClient:mocks.createClient}));
vi.mock("@/lib/utmspace-photos",()=>({loadUtmspaceCheckoutPhotos:mocks.loadPhotos}));
import Page from "./page";
import {CheckoutRoomHero,CheckoutRoomHistory} from "@/components/checkout-room-detail";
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
const defectRegion=()=>screen.getByRole("region",{name:"Defect register"});
const rows=()=>within(within(defectRegion()).getByRole("list",{name:"Defect details"})).getAllByRole("listitem");
beforeEach(()=>{vi.clearAllMocks();mocks.requireRole.mockResolvedValue({});mocks.createClient.mockResolvedValue({rpc:mocks.rpc});mocks.loadPhotos.mockResolvedValue([]);});
describe("Read-only check-out timeline page",()=>{
  it("shows all five A108 items with actual separate repair and room cleaning statuses, in the approved immediately visible panel",async()=>{
    mocks.rpc.mockResolvedValue({data:fixture,error:null});
    const {container}=render(await page());
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("utmspace_checkout_timeline",{p_reference:reference});
    expect(screen.getByRole("heading",{name:"History"})).toBeInTheDocument();
    expect(screen.getByText("Cleaning reopened")).toBeInTheDocument();
    expect(screen.getByText("2/2 repair defects completed")).toBeInTheDocument();
    expect(screen.getByText("5 items")).toBeInTheDocument();
    expect(rows()).toHaveLength(5);
    expect(rows().map(row=>row.querySelector("strong")?.textContent)).toEqual(["Floor dirty","wall damp","Cobwebs on ceiling","Toilet dirty","study light missing"]);
    expect(within(rows()[1]).getByText("Painting-type defect")).toBeVisible();
    expect(within(rows()[1]).getByText("Completed")).toBeVisible();
    expect(within(rows()[1]).getByText(/13 Dec 2026.*10:00 am/i)).toBeVisible();
    expect(within(rows()[4]).getByText("Maintenance")).toBeVisible();
    expect(within(defectRegion()).getAllByText("Completed — room cleaning")).toHaveLength(3);
    expect(rows()[0].querySelector("time")).toBeNull();
    expect(rows()[2].querySelector("time")).toBeNull();
    expect(rows()[3].querySelector("time")).toBeNull();
    expect([...container.querySelectorAll("h3")].map(h=>h.textContent)).toEqual(["Defect register","Current room progress","Photo evidence"]);
    expect(container.querySelector(".checkout-hero")).toHaveTextContent("Block A · Room A108Ready for Occupancy");
    expect(container.querySelector(".checkout-grid .defect-list")).not.toBeNull();
    expect(within(screen.getByRole("region",{name:"History"})).getAllByRole("columnheader").map(th=>th.textContent)).toEqual(["Activity","Staff","Date & time","Notes"]);
    expect(screen.getByRole("link",{name:"Back to Check-out Rooms"})).toHaveAttribute("href","/utmspace/checkouts");
    expect(container.querySelector("form,input,textarea,select,button,img")).toBeNull();
    expect(mocks.loadPhotos).toHaveBeenCalledExactlyOnceWith(reference);
    expect(screen.getByText("No original PDF report photos recorded for this room.")).toBeVisible();
    expect(screen.getByText("No completion photos recorded for this room.")).toBeVisible();
  });
  it("shows only scoped original PDF and completion evidence, with clickable full-sized photos and no write controls",async()=>{
    mocks.rpc.mockResolvedValue({data:fixture,error:null});
    const photos=[
      {id:"original1",kind:"original",url:"/utmspace/photo/original1",caption:"PDF page 3 · Furniture",createdAt:null},
      {id:"complete1",kind:"completion",url:"/utmspace/photo/complete1",caption:"Repaired study light",createdAt:completedAt},
      {id:"clean1",kind:"cleaning",url:"/utmspace/photo/clean1",caption:"Room cleaning photo",createdAt:completedAt},
      {id:"paint1",kind:"painting",url:"/utmspace/photo/paint1",caption:null,createdAt:completedAt},
      {id:"unrelated",kind:"inspection",url:"/unrelated",caption:"Unrelated inspection evidence",createdAt:null},
    ];
    mocks.loadPhotos.mockResolvedValue(photos);
    const {container}=render(await page());
    const evidence=screen.getByRole("region",{name:"Photo evidence"});
    const originals=within(evidence).getByRole("region",{name:"Original PDF report photos"});
    const completions=within(evidence).getByRole("region",{name:"Completion photos"});
    expect(within(originals).getAllByRole("img")).toHaveLength(1);
    expect(within(completions).getAllByRole("img")).toHaveLength(3);
    for(const photo of photos.slice(0,4)){
      const caption=photo.caption||"Painting completion photo";
      const img=screen.getByRole("img",{name:caption});
      expect(img).toHaveAttribute("src",photo.url);
      expect(img).toHaveAttribute("loading","lazy");
      expect(img).toHaveAttribute("referrerPolicy","no-referrer");
      expect(img.closest("a")).toHaveAttribute("href",photo.url);
      expect(img.closest("a")).toHaveAttribute("target","_blank");
      expect(img.closest("a")).toHaveAttribute("rel","noopener noreferrer");
    }
    const original=within(originals).getByRole("img");
    fireEvent.error(original);
    expect(within(originals).getByRole("status")).toHaveTextContent("Photo could not be loaded");
    expect(original.closest("a")).toHaveAttribute("href",photos[0].url);
    fireEvent.load(original);
    expect(within(originals).queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText("Unrelated inspection evidence")).not.toBeInTheDocument();
    expect(container.querySelector("form,input,textarea,select,button")).toBeNull();
    expect(screen.getByRole("region",{name:"History"})).toBeVisible();
    expect(rows()).toHaveLength(5);
  });
  it.each([false,true])("distinguishes a failed evidence load (throws: %s) from recorded zero photos, without hiding room progress or history",async throws=>{
    mocks.rpc.mockResolvedValue({data:fixture,error:null});
    if(throws) mocks.loadPhotos.mockRejectedValueOnce(new Error("photo RPC unavailable"));
    else mocks.loadPhotos.mockResolvedValue(null);
    render(await page());
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to load room photos.");
    expect(screen.queryByText("No original PDF report photos recorded for this room.")).not.toBeInTheDocument();
    expect(screen.queryByText("No completion photos recorded for this room.")).not.toBeInTheDocument();
    expect(screen.getByRole("region",{name:"History"})).toBeVisible();
    expect(rows()).toHaveLength(5);
  });
  it("shows the exact recorded check-out staff and assignments without changing uploaded findings or timelines",async()=>{
    const events=[
      {label:"Maintenance assigned",at:"2026-12-03T01:00:00Z",actor_name:"Fikri",assigned_to_name:"Abdullah"},
      {label:"Repair work completed",at:"2026-12-03T02:00:23Z",actor_name:"Abdullah",notes:"private raw notes",internal_id:"3cff2a9c-1234-1234-1234-7e7751e4240f"},
      {label:"Painting completed",at:"2026-12-03T03:00:00Z",actor_name:"Kevin Lee",performed_by_name:"General Worker"},
      {label:"Cleaner assigned",at:"2026-12-03T04:00:00Z",actor_name:"Fikri",assigned_to_name:"Ariffin"},
      {label:"Cleaner reassigned",at:"2026-12-03T05:00:00Z",actor_name:"Mary Tan",previous_assignee_name:"Ariffin",assigned_to_name:"Cleaner Two"},
      {label:"Cleaning completed",at:"2026-12-14T04:44:00Z",actor_name:"Cleaner Two"},
      {label:"Inspection completed",at:null,actor_name:"Private 1234",notes:"secret"},
    ];
    mocks.rpc.mockResolvedValue({data:{...fixture,events},error:null});
    render(await page());
    const timeline=screen.getByRole("region",{name:"History"});
    const eventRows=within(timeline).getAllByRole("row").slice(1);
    const cells=(row:HTMLElement)=>within(row).getAllByRole("cell").map(cell=>cell.textContent);
    expect(eventRows.map(row=>cells(row)[0])).toEqual(["Cleaning completed","Cleaner reassigned","Cleaner assigned","Painting completed","Repair work completed","Maintenance assigned","Inspection completed"]);
    expect(cells(eventRows[0])[1]).toBe("Cleaner Two");
    expect(cells(eventRows[1])[1]).toBe("Mary Tan");
    expect(cells(eventRows[1])[3]).toBe("Previously assigned to: Ariffin\nAssigned to: Cleaner Two");
    expect(cells(eventRows[2])[1]).toBe("Fikri");
    expect(cells(eventRows[2])[3]).toBe("Assigned to: Ariffin");
    expect(cells(eventRows[3])[1]).toBe("Kevin Lee");
    expect(cells(eventRows[3])[3]).toBe("Completed by: General Worker\nRecorded by: Kevin Lee");
    expect(cells(eventRows[4])[1]).toBe("Abdullah");
    expect(cells(eventRows[4])[2]).toMatch(/03\/12\/2026.*10:00:23 am/i);
    expect(eventRows[4].querySelector("time")).toHaveAttribute("dateTime","2026-12-03T02:00:23Z");
    expect(cells(eventRows[5])[1]).toBe("Fikri");
    expect(cells(eventRows[5])[3]).toBe("Assigned to: Abdullah");
    expect(cells(eventRows[6]).slice(1)).toEqual(["—","Date not recorded","—"]);
    expect(timeline).not.toHaveTextContent("private raw notes");
    expect(timeline).not.toHaveTextContent("3cff2a9c");
    expect(timeline).not.toHaveTextContent("secret");
    expect(timeline).not.toHaveTextContent("Private 1234");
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
    expect(screen.getByRole("heading",{name:"History"})).toBeVisible();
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
    expect(within(rows()[0]).getByText(/Date not recorded/)).toBeVisible();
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
    expect(screen.getByText("Cleaning",{selector:".checkout-hero .status-badge"})).toBeVisible();
    expect(screen.getByText("Cleaning reopened")).toBeInTheDocument();
  });
  it("keeps the existing Admin history display contract and exact time with seconds",()=>{
    render(<><CheckoutRoomHero reference="KLGCR-COR-ADMIN" block="D" room="D123" status="ready_for_occupancy" statusLabel="Ready for Occupancy" description="This record is independent of maintenance complaints and jobs."/><CheckoutRoomHistory rows={[{id:"a",activity:"cleaning completed",staff:"Example Cleaner",at:"2026-12-08T04:05:20Z",notes:"Existing Admin-authorized note"}]}/></>);
    const history=screen.getByRole("region",{name:"History"});
    const row=within(history).getAllByRole("row")[1];
    expect(within(row).getAllByRole("cell").map(cell=>cell.textContent)).toEqual(["Cleaning completed","Example Cleaner","08/12/2026, 12:05:20 pm","Existing Admin-authorized note"]);
    expect(screen.getByRole("heading",{name:"Block D · Room D123"})).toBeVisible();
    expect(screen.getByText("This record is independent of maintenance complaints and jobs.")).toBeVisible();
    expect(screen.getByRole("region",{name:"Check-out room history table"})).toHaveAttribute("tabIndex","0");
  });
  it("rejects unauthorized role before creating a database client",async()=>{
    mocks.requireRole.mockRejectedValue(new Error("unauthorized"));
    await expect(page()).rejects.toThrow("unauthorized");
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.loadPhotos).not.toHaveBeenCalled();
  });
  it("keeps actual unfinished repair/painting discrepancy visible for a ready room",async()=>{
    mocks.rpc.mockResolvedValue({data:{...fixture,remaining_count:1,painting_status:"assigned",defects:[{...painting,status:"pending",completed_at:null,completion_basis:null},maintenance]},error:null});
    render(await page());
    expect(screen.getByRole("status")).toHaveTextContent("some linked work is still unfinished");
    expect(screen.getByText("Ready for Occupancy",{selector:".checkout-hero .status-badge"})).toBeVisible();
    expect(within(defectRegion()).getByText("Pending Repair")).toBeVisible();
  });
  it("rejects malformed reference before any database read",async()=>{
    render(await page("A101"));
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.loadPhotos).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("not available");
  });
  it.each([{...fixture,block:"C",room:"C101"},{...fixture,defects:[painting]},{...fixture,defects:[{...painting,description:"Private tenant phone"}]}])("fails closed for unauthorized or invalid records",async data=>{
    mocks.rpc.mockResolvedValue({data,error:null});
    render(await page());
    expect(screen.getByRole("alert")).toHaveTextContent("not available");
    expect(screen.queryByText("C101")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading",{name:"History"})).not.toBeInTheDocument();
    expect(screen.queryByRole("heading",{name:"Defect register"})).not.toBeInTheDocument();
    expect(mocks.loadPhotos).not.toHaveBeenCalled();
    expect(screen.queryByRole("region",{name:"Photo evidence"})).not.toBeInTheDocument();
  });
});

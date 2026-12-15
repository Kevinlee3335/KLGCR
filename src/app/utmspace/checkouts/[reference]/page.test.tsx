import {beforeEach,describe,it,expect,vi} from "vitest";
import {render,screen} from "@testing-library/react";
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),createClient:vi.fn(),rpc:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole}));
vi.mock("@/lib/supabase/server",()=>({createClient:mocks.createClient}));
import Page from "./page";
const reference="KLGCR-COR-0123ABCD";
const fixture={reference,block:"A",room:"A101",current_status:"cleaning",repair_count:2,remaining_count:0,
  maintenance_status:"Completed",cleaning_status:"In Progress",painting_status:"completed",ready:false,ready_at:null,
  events:[{label:"Check-out record created",at:"2026-12-03T01:00:00Z"},{label:"Cleaning completed",at:"2026-12-03T03:00:00Z"},{label:"Cleaning reopened",at:"2026-12-04T07:00:00Z"}],
};
beforeEach(()=>{vi.clearAllMocks();mocks.requireRole.mockResolvedValue({});mocks.createClient.mockResolvedValue({rpc:mocks.rpc});});
describe("Read-only check-out timeline page",()=>{
  it("shows actual current status even after earlier completion and no write controls",async()=>{
    mocks.rpc.mockResolvedValue({data:fixture,error:null});
    render(await Page({params:Promise.resolve({reference})}));
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(screen.getByRole("heading",{name:"Timeline Status"})).toBeInTheDocument();
    expect(screen.getByText("Cleaning reopened")).toBeInTheDocument();
    expect(screen.getByText("Not ready yet")).toBeInTheDocument();
    expect(screen.getByText("2/2 repair defects completed")).toBeInTheDocument();
    expect(screen.getByRole("link",{name:"Back to Check-out Rooms"})).toHaveAttribute("href","/utmspace/checkouts");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
  it("rejects malformed reference before any database read",async()=>{
    render(await Page({params:Promise.resolve({reference:"A101"})}));
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("not available");
  });
  it("fails closed for a record outside the authorized block",async()=>{
    mocks.rpc.mockResolvedValue({data:{...fixture,block:"C",room:"C101"},error:null});
    render(await Page({params:Promise.resolve({reference})}));
    expect(screen.getByRole("alert")).toHaveTextContent("not available");
    expect(screen.queryByText("C101")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading",{name:"Timeline Status"})).not.toBeInTheDocument();
  });
});

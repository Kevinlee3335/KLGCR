import {beforeEach,describe,expect,it,vi} from "vitest";
import {render,screen} from "@testing-library/react";
import type {ImportedCheckoutReport} from "@/lib/checkout-imported-summary";
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),from:vi.fn(),frame:vi.fn(),select:vi.fn(),is:vi.fn(),in:vi.fn(),order:vi.fn(),range:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:mocks.from})}));
vi.mock("@/components/checkout-summary-frame",()=>({CheckoutSummaryFrame:({blocks,reports,fullPage}:{blocks:string;reports:ImportedCheckoutReport[];fullPage?:boolean})=>{mocks.frame({blocks,reports,fullPage});return <div>Summary frame</div>;}}));
import Page from "./page";
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.requireRole.mockResolvedValue({});
  const query={select:mocks.select,is:mocks.is,in:mocks.in,order:mocks.order,range:mocks.range};
  mocks.from.mockReturnValue(query);
  mocks.select.mockReturnValue(query);
  mocks.is.mockReturnValue(query);
  mocks.in.mockReturnValue(query);
  mocks.order.mockReturnValue(query);
});
const source=(block:string,room_no:string)=>({
  id:"10000000-0000-4000-8000-000000000001",status:"ready_for_occupancy",room_no,created_at:"2026-12-15T01:00:00.000Z",blocks:{code:block},
  utmspace_pdf_source:{source:"UTMSPACE PDF",filename:"private original name",privateMeta:"secret"},
  checkout_defects:[{id:"20000000-0000-4000-8000-000000000001",description:"Fan dirty",status:"open",work_scope:"housekeeping",utmspace_source_id:"DF01",utmspace_pdf_source:{originalItem:"Kipas",photo:"private.png"}}]
});
describe("UTMSPACE AB summary projection",()=>{
  it("checks role then applies AB and active-batch filter before using the existing read-only summary frame",async()=>{
    mocks.range.mockResolvedValue({data:[source("A","A101"),source("B","B202")],error:null});
    render(await Page());
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(mocks.in).toHaveBeenCalledWith("blocks.code",["A","B"]);
    expect(mocks.is).toHaveBeenCalledWith("deleted_at",null);
    expect(mocks.is).toHaveBeenCalledWith("batch_archived_at",null);
    const shown=mocks.frame.mock.calls[0][0] as {blocks:string;reports:ImportedCheckoutReport[];fullPage?:boolean};
    expect(shown.blocks).toEqual("AB");
    expect(shown.fullPage).toBe(true);
    expect(screen.getByRole("heading",{name:"Room Summary Status · Block A & B"}).closest(".utm-summary-page")).not.toBeNull();
    expect(shown.reports.map(r=>r.roomNo)).toEqual(["A101","B202"]);
    expect(shown.reports.map(r=>r.defects[0].completed)).toEqual([true,true]);
    expect(shown.reports.every(r=>/^[0-9a-f-]{36}$/.test(r.checkoutId))).toBe(true);
    expect(JSON.stringify(shown)).not.toMatch(/private original|privateMeta|private.png|10000000-0000-4000|20000000-0000-4000/);
  });
  it("fails closed rather than transmitting an unexpectedly out-of-scope result",async()=>{
    mocks.range.mockResolvedValue({data:[source("A","A101"),source("C","C101")],error:null});
    render(await Page());
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load");
    expect(mocks.frame).not.toHaveBeenCalled();
  });
});

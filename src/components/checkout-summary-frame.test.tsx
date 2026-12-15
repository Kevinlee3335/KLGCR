import {describe,expect,it,vi} from "vitest";
import {fireEvent,render,screen} from "@testing-library/react";
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
import {CheckoutSummaryFrame} from "./checkout-summary-frame";
import type {ImportedCheckoutReport} from "@/lib/checkout-imported-summary";

describe("CheckoutSummaryFrame presentation",()=>{
  it("opts the AB UTMSPACE full-page frame into the read-only wide layout",()=>{
    render(<CheckoutSummaryFrame blocks="AB" reports={[]} fullPage/>);
    const frame=screen.getByTitle("Block AB Summary · View only");
    expect(frame).toHaveAttribute("src","/checkout-ab-inspection.html?summary=1&layout=wide");
    expect(frame).toHaveClass("utm-summary-frame");
    expect(frame).not.toHaveAttribute("style");
  });
  it("preserves the original legacy Summary sizing and URL",()=>{
    const {rerender}=render(<CheckoutSummaryFrame blocks="AB" reports={[]}/>);
    const frame=screen.getByTitle("Block AB Summary · View only");
    expect(frame).toHaveAttribute("src","/checkout-ab-inspection.html?summary=1");
    expect(frame).not.toHaveClass("utm-summary-frame");
    expect(frame).toHaveStyle({minHeight:"600px"});
    rerender(<CheckoutSummaryFrame blocks="CD" reports={[]} fullPage/>);
    const cd=screen.getByTitle("Block CD Summary · View only");
    expect(cd).toHaveAttribute("src","/checkout-cd-inspection.html?summary=1");
    expect(cd).not.toHaveClass("utm-summary-frame");
  });
  it("sends refreshed report data to the existing AB iframe without remounting it",()=>{
    const {rerender}=render(<CheckoutSummaryFrame blocks="AB" reports={[]} fullPage/>);
    const frame=screen.getByTitle("Block AB Summary · View only") as HTMLIFrameElement;
    const post=vi.spyOn(frame.contentWindow!,"postMessage");
    const reports:ImportedCheckoutReport[]=[{checkoutId:"test",roomNo:"A101",block:"A",roomStatus:"ready_for_occupancy",createdAt:"2026-12-15T00:00:00Z",reportedDate:null,filename:null,defects:[]}];
    rerender(<CheckoutSummaryFrame blocks="AB" reports={reports} fullPage/>);
    expect(screen.getByTitle("Block AB Summary · View only")).toBe(frame);
    expect(post).toHaveBeenCalledWith({type:"klg-inspection-records",records:[],importedReports:reports},window.location.origin);
    post.mockClear();fireEvent.load(frame);
    expect(post).toHaveBeenCalledWith({type:"klg-inspection-records",records:[],importedReports:reports},window.location.origin);
    post.mockRestore();
  });
});

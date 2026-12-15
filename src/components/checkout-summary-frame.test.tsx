import {describe,expect,it,vi} from "vitest";
import {render,screen} from "@testing-library/react";
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
import {CheckoutSummaryFrame} from "./checkout-summary-frame";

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
});

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { blankQuotation, type Quotation } from "@/lib/quotations/model";
import { QuotationPanel } from "./quotation-panel";

vi.mock("./signature-pad", () => ({ SignaturePad: () => null }));

function savedQuote(phone: string): Quotation {
  return {...blankQuotation(), id:"quote", number:"2612-0001", customer:"Contact test", phone, createdBy:"Admin", createdAt:"2026-12-07T00:00:00Z"};
}

describe("quotation contact", () => {
  it("opens a saved customer phone without editing, approving or sending the quotation", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    render(<QuotationPanel initialData={{quotes:[savedQuote("+65 8123 4567")], customers:[]}}/>);
    fireEvent.click(screen.getByRole("button", {name:"Open"}));
    expect(screen.getByLabelText("Mobile / fax number")).toBeDisabled();
    expect(screen.getByLabelText("Mobile / fax number")).toHaveValue("+65 8123 4567");
    expect(screen.getByRole("link", {name:"WhatsApp +65 8123 4567"})).toHaveAttribute("href", "https://wa.me/6581234567");
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
  });
  it("does not turn a combined mobile/fax value into one contact destination", () => {
    render(<QuotationPanel initialData={{quotes:[savedQuote("0123456789 / Fax 0312345678")], customers:[]}}/>);
    fireEvent.click(screen.getByRole("button", {name:"Open"}));
    expect(screen.queryByRole("link", {name:/WhatsApp/})).not.toBeInTheDocument();
    expect(screen.getByLabelText("Mobile / fax number")).toHaveValue("0123456789 / Fax 0312345678");
  });
});

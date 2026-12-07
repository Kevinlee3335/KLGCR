import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WhatsAppPhoneLink } from "./whatsapp-phone-link";

describe("WhatsAppPhoneLink", () => {
  it("preserves the contact label and opens an isolated chat without fetching or sending", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const submit = vi.fn();
    render(<form onSubmit={submit}><WhatsAppPhoneLink phone="018-401 5512" /></form>);
    const link = screen.getByRole("link", { name: "WhatsApp 018-401 5512" });
    expect(link).toHaveTextContent("018-401 5512");
    expect(link).toHaveAttribute("href", "https://wa.me/60184015512");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("referrerPolicy", "no-referrer");
    expect(link.getAttribute("href")).not.toContain("text=");
    fireEvent.click(link);
    expect(submit).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
  });
  it("keeps missing, email and mixed contact values readable without links", () => {
    render(<><p><WhatsAppPhoneLink phone={null} fallback="—" /></p><p><WhatsAppPhoneLink phone="person@example.com" /></p><p><WhatsAppPhoneLink phone="0123456789 / 0198765432" /></p></>);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("person@example.com")).toBeInTheDocument();
    expect(screen.getByText("0123456789 / 0198765432")).toBeInTheDocument();
  });
});

// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({usePathname: () => "/utmspace/jobs"}));
import {PortalNavigation} from "./portal-navigation";

describe("UTMSPACE external navigation", () => {
  it("shows exactly the approved read-only page destinations, marking the active page", () => {
    render(<PortalNavigation/>);
    const links = screen.getAllByRole("link");
    expect(links.map(link => link.getAttribute("href"))).toEqual(["/utmspace","/utmspace/jobs","/utmspace/checkouts","/utmspace/summary"]);
    expect(screen.getByRole("link", {name:"Maintenance Jobs"}).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByText(/inventory|rental|membership|Block C|Block D/i)).toBeNull();
  });
});

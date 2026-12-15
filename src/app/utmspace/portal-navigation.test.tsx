// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
const path = vi.hoisted(() => ({current:"/utmspace/jobs"}));
vi.mock("next/navigation", () => ({usePathname: () => path.current}));
import {PortalNavigation} from "./portal-navigation";

describe("UTMSPACE external navigation", () => {
  it("shows exactly the approved read-only page destinations, marking the active page", () => {
    path.current = "/utmspace/jobs";
    render(<PortalNavigation/>);
    const links = screen.getAllByRole("link");
    expect(links.map(link => link.getAttribute("href"))).toEqual(["/utmspace","/utmspace/jobs","/utmspace/checkouts","/utmspace/summary"]);
    expect(screen.getByRole("link", {name:"Maintenance Jobs"}).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByText(/inventory|rental|membership|Block C|Block D/i)).toBeNull();
  });
  it.each(["/utmspace/activity","/utmspace/defect"])("keeps the Dashboard active while reading %s without adding a fifth nav destination", (detailPath) => {
    path.current = detailPath;
    render(<PortalNavigation/>);
    expect(screen.getAllByRole("link")).toHaveLength(4);
    expect(screen.getByRole("link", {name:"Dashboard"})).toHaveAttribute("aria-current", "page");
  });
});

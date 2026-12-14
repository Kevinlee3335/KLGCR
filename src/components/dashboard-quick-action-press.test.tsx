import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DashboardQuickActionPress } from "./dashboard-quick-action-press";

function shortcut() {
  const { container, getByRole } = render(<>
    <section style={{ color: "red" }}><div className="quick-actions"><a href="/admin/material-requests">Material Requests</a></div><DashboardQuickActionPress/></section>
  </>);
  // jsdom does not run SSR inline scripts. Execute the exact pre-hydration bytes.
  const script = container.querySelector("script");
  if (!script?.textContent) throw new Error("Missing dashboard shortcut bootstrap");
  const currentScript = Object.getOwnPropertyDescriptor(document, "currentScript");
  Object.defineProperty(document, "currentScript", { configurable: true, value: script });
  try { new Function(script.textContent)(); }
  finally {
    if (currentScript) Object.defineProperty(document, "currentScript", currentScript);
    else Reflect.deleteProperty(document, "currentScript");
  }
  const link = getByRole("link") as HTMLAnchorElement;
  const grid = link.parentElement!;
  const section = grid.parentElement!;
  const originalStyle = section.getAttribute("style");
  expect(grid).toHaveProperty("klgcrDashboardPressReady", true);
  return { link, grid, section, originalStyle };
}

function press(link: HTMLAnchorElement, init: MouseEventInit = {}) {
  const event = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, ...init });
  Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 } });
  link.dispatchEvent(event);
  return event;
}

function aim(link: HTMLAnchorElement, pointerType = "mouse") {
  const event = new MouseEvent("pointermove", { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    isPrimary: { value: true }, pointerId: { value: 1 }, pointerType: { value: pointerType },
  });
  link.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
}

afterEach(() => { window.dispatchEvent(new Event("pointercancel")); });

describe("Dashboard shortcut presses", () => {
  it("holds a mouse target before a press at the top, through the native click only", () => {
    const { link, grid } = shortcut();
    aim(link, "touch");
    expect(grid).not.toHaveAttribute("style");
    aim(link);
    expect(grid.style.position).toBe("fixed");
    grid.getBoundingClientRect = () => new DOMRect(0, 175, 500, 60);
    expect(press(link).defaultPrevented).toBe(false);
    expect(grid.style.top).toBe("0px");
    window.dispatchEvent(new Event("pointerup"));
    window.dispatchEvent(new Event("click"));
    expect(grid).not.toHaveAttribute("style");
  });

  it("releases a targeted shortcut when the mouse leaves or scrolling begins", () => {
    const { link, grid, section, originalStyle } = shortcut();
    for (const type of ["pointerleave", "wheel", "scroll", "blur"]) {
      aim(link);
      expect(grid.style.position).toBe("fixed");
      if (type === "pointerleave") link.dispatchEvent(new Event(type));
      else window.dispatchEvent(new Event(type));
      expect(grid).not.toHaveAttribute("style");
      expect(section.getAttribute("style")).toBe(originalStyle);
    }
  });

  it("holds the original links through pointerup until the native click and restores the layout", () => {
    const { link, grid, section, originalStyle } = shortcut();
    expect(press(link).defaultPrevented).toBe(false);
    expect(grid.style.position).toBe("fixed");
    window.dispatchEvent(new Event("pointerup"));
    expect(grid.style.position).toBe("fixed");
    window.dispatchEvent(new Event("click"));
    expect(grid).not.toHaveAttribute("style");
    expect(section.getAttribute("style")).toBe(originalStyle);
    expect(link).toHaveAttribute("href", "/admin/material-requests");
  });

  it.each(["pointercancel", "scroll", "pagehide", "resize", "contextmenu", "dragstart"])("releases on %s", name => {
    const { link, grid } = shortcut();
    press(link);
    window.dispatchEvent(new Event(name));
    expect(grid).not.toHaveAttribute("style");
  });

  it("leaves modified presses, new tabs and downloads to the browser", () => {
    const { link, grid } = shortcut();
    for (const options of [{ button: 1 }, { button: 2 }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }]) {
      press(link, options);
      expect(grid).not.toHaveAttribute("style");
    }
    link.target = "_blank";
    press(link);
    expect(grid).not.toHaveAttribute("style");
    link.target = "_self";
    link.download = "file.pdf";
    press(link);
    expect(grid).not.toHaveAttribute("style");
  });
});

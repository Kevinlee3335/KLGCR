import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NavigationProgress } from "./navigation-progress";
import { onRouterTransitionStart } from "../instrumentation-client";

// Give the document-level listeners a fresh lifetime in each test.
function install(navigation?: EventTarget) {
  const host = document.createElement("iframe");
  document.body.appendChild(host);
  const page = host.contentWindow!;
  const body = page.document.body;
  body.innerHTML = renderToStaticMarkup(<NavigationProgress />);
  const code = body.querySelector("script")!.textContent!;
  const location = new URL("/admin", window.location.origin);
  Object.defineProperty(page, "navigation", { value: navigation });
  const run = new Function("window", "document", "navigation", "location", code);
  run(page, page.document, navigation, location);
  const bar = body.querySelector<HTMLElement>("#navigation-progress")!;
  return { page, body, location, bar };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

it("observes an accepted document visit and clears on abort, history, return and timeout", () => {
  const navigation = new EventTarget();
  const { page, bar } = install(navigation);
  function visit() {
    const attempt = new AbortController();
    const navigate = Object.assign(new Event("navigate", { cancelable: true }), {
      destination: { url: "/admin/jobs", sameDocument: false }, signal: attempt.signal,
    });
    expect(navigation.dispatchEvent(navigate)).toBe(true);
    expect(bar.hidden).toBe(false);
    return attempt;
  }
  visit().abort();
  expect(bar.hidden).toBe(true);
  visit();
  navigation.dispatchEvent(new Event("currententrychange"));
  expect(bar.hidden).toBe(true);
  visit();
  page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  expect(bar.hidden).toBe(true);
  visit();
  vi.advanceTimersByTime(30_000);
  expect(bar.hidden).toBe(true);
});

it("tracks accepted Next transitions, including query-only updates, until commit", () => {
  const { page, bar, location } = install();
  window.addEventListener("klgcr:route-start", event => {
    page.dispatchEvent(new CustomEvent("klgcr:route-start", { detail: (event as CustomEvent).detail }));
  }, { once: true });
  onRouterTransitionStart("/admin?page=2", "push");
  expect(bar.hidden).toBe(false);
  location.search = "?page=2";
  vi.advanceTimersByTime(100);
  expect(bar.hidden).toBe(true);
});

it("excludes download, same-document and cancelled browser navigations", () => {
  const navigation = new EventTarget();
  const { bar } = install(navigation);
  for (const url of ["/admin/members/export?format=csv", "/api/finance", "/admin/file.pdf", "https://elsewhere.example/admin"]) {
    navigation.dispatchEvent(Object.assign(new Event("navigate"), {
      destination: { url }, signal: new AbortController().signal,
    }));
    expect(bar.hidden).toBe(true);
  }
  for (const extra of [{ downloadRequest: "" }, { destination: { sameDocument: true } }, { cancelled: true }]) {
    const event = Object.assign(new Event("navigate", { cancelable: true }), {
      destination: { url: "/admin/jobs" }, signal: new AbortController().signal, ...extra,
    });
    if (extra.cancelled) event.preventDefault();
    navigation.dispatchEvent(event);
    expect(bar.hidden).toBe(true);
  }
});

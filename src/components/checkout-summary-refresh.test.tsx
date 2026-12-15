import {act,cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {SummaryRefresh} from "./checkout-summary-refresh";

const {router}=vi.hoisted(()=>({router:{refresh:vi.fn()}}));
vi.mock("next/navigation",()=>({useRouter:()=>router}));
let visibility:DocumentVisibilityState;
const tick=(ms:number)=>act(()=>{vi.advanceTimersByTime(ms)});

beforeEach(()=>{
 vi.clearAllMocks();vi.useFakeTimers();visibility="visible";
 vi.spyOn(document,"visibilityState","get").mockImplementation(()=>visibility);
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});

describe("SummaryRefresh",()=>{
 it("renders no controls or text in automatic-only mode and refreshes every visible minute",()=>{
  const view=render(<SummaryRefresh automaticOnly/>);
  expect(view.container).toBeEmptyDOMElement();
  tick(59_999);expect(router.refresh).not.toHaveBeenCalled();
  tick(1);expect(router.refresh).toHaveBeenCalledTimes(1);
  tick(60_000);expect(router.refresh).toHaveBeenCalledTimes(2);
  visibility="hidden";
  tick(120_000);expect(router.refresh).toHaveBeenCalledTimes(2);
  fireEvent(window,new Event("focus"));
  fireEvent(document,new Event("visibilitychange"));
  expect(router.refresh).toHaveBeenCalledTimes(2);
  visibility="visible";
  fireEvent(document,new Event("visibilitychange"));
  fireEvent(window,new Event("focus"));
  expect(router.refresh).toHaveBeenCalledTimes(3);
  tick(1000);
  fireEvent(window,new Event("focus"));
  expect(router.refresh).toHaveBeenCalledTimes(4);
  view.unmount();
  tick(120_000);
  fireEvent(window,new Event("focus"));
  fireEvent(document,new Event("visibilitychange"));
  expect(router.refresh).toHaveBeenCalledTimes(4);
 });
 it("retains controls, manual refresh, timer and focus behavior for existing non-portal callers",()=>{
  render(<SummaryRefresh/>);
  const button=screen.getByRole("button",{name:"Refresh status"});
  expect(screen.getByText("Updates every minute and when you return to this page.")).toBeInTheDocument();
  fireEvent.click(button);expect(router.refresh).toHaveBeenCalledTimes(1);
  tick(60_000);expect(router.refresh).toHaveBeenCalledTimes(2);
  visibility="hidden";
  tick(60_000);expect(router.refresh).toHaveBeenCalledTimes(2);
  visibility="visible";
  fireEvent(document,new Event("visibilitychange"));
  expect(router.refresh).toHaveBeenCalledTimes(2);
  fireEvent(window,new Event("focus"));
  expect(router.refresh).toHaveBeenCalledTimes(3);
 });
});

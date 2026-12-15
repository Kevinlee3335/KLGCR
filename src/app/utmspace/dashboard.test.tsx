import {render,screen} from "@testing-library/react";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {UTMSPACE_ACTIVITY_METRICS} from "@/lib/utmspace-activity";
const mocks=vi.hoisted(()=>({requireRole:vi.fn(),rpc:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole}));
vi.mock("@/lib/supabase/server",()=>({createClient:()=>({rpc:mocks.rpc})}));
import Page from "./page";
beforeEach(()=>{vi.clearAllMocks();mocks.requireRole.mockResolvedValue({full_name:"UTMSPACE01"});});
describe("UTMSPACE dashboard drill-down",()=>{
  it("links all ten entire KPI tiles, including zero counts, to their own read-only lists",async()=>{
    const counts={new_complaints:3,intake_today:2,kiv_complaints:0,tenant_not_available:0,today_jobs:0,in_progress:1,pending_material:0,under_monitoring:0,completed_today:3,today_appointments:1};
    mocks.rpc.mockResolvedValue({data:[counts],error:null});
    render(await Page());
    expect(mocks.requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
    expect(mocks.rpc).toHaveBeenCalledWith("utmspace_operational_metrics");
    const links=screen.getAllByRole("link");
    expect(links).toHaveLength(10);
    for (const [metric,{title}] of Object.entries(UTMSPACE_ACTIVITY_METRICS)) {
      const link=links.find(item=>item.getAttribute("href") === `/utmspace/activity?metric=${metric}`)!;
      expect(link).toBeVisible();
      expect(link).toHaveTextContent(title);
      expect(link.querySelector("strong")).toHaveTextContent(String(counts[metric as keyof typeof counts]));
      expect(link).toHaveClass("kpi-card","utm-kpi-link");
    }
    expect(screen.queryByText("Completion Photos")).toBeNull();
  },15000);
  it("shows an error rather than fabricated disabled/zero links when metrics fail",async()=>{
    mocks.rpc.mockResolvedValue({data:null,error:{message:"denied"}});
    render(await Page());
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });
});

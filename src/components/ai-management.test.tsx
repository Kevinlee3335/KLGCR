import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  AIManagementDashboard, AIManagementIndicator, managementEvidenceHref,
  managementSnapshotState, type AIManagementData,
} from "./ai-management";

const now = new Date("2026-12-23T07:15:00Z");
const report: AIManagementData = {
  latest: {
    checkedAt: "2026-12-23T07:10:00Z",
    findings: [
      { key: "cron", agent: "it", severity: "critical", title: "Scheduled mail check overdue", detail: "A recorded automated check is older than its expected interval.", href: "/admin/notifications" },
      { key: "approval", agent: "manager", severity: "warning", title: "Approval delivery needs review", detail: "Review the evidence in the approved workflow.", href: "/admin/billing" },
      { key: "unknown", agent: "it", severity: "unknown", title: "Unable to verify a source", detail: "The read did not return verifiable evidence.", href: "https://outside.test/private" },
      { key: "read", agent: "manager", severity: "info", title: "Check evidence", detail: "Read-only record." },
    ],
    analysisStatus: "ready",
    analysis: "Review recorded failures; do not resend uncertain deliveries.",
    analysisAt: "2026-12-23T01:30:00Z",
  },
  budget: { month: "2026-12", capMyr: 15, usedMyr: 3.19, reservedMyr: .4, reviewRequired: false, enabled: true, byFeature: { manager: { heldMyr: .4, estimatedMyr: 1.25, requests: 2, tokens: 1000 }, it: { heldMyr: 0, estimatedMyr: 1.94, requests: 3, tokens: 2000 } } },
};

describe("AI Management shared read-only report", () => {
  it("never displays technical findings or fee values to a normal admin",()=>{
    render(<AIManagementDashboard data={{...report,latest:{...report.latest!,analysisStatus:'budget-blocked',analysis:null}}} now={now} isSuperAdmin={false}/>);
    expect(screen.queryByRole('region',{name:'AI IT Engineer'})).not.toBeInTheDocument();
    expect(screen.queryByText('Scheduled mail check overdue')).not.toBeInTheDocument();
    expect(screen.queryByText(/spending limit/)).not.toBeInTheDocument();
    expect(screen.queryByText('RM 15.00')).not.toBeInTheDocument();
    expect(screen.getByRole('region',{name:'AI Safety'})).toBeVisible();
    expect(screen.getByText('Daily, Weekly & Monthly Reports')).toBeVisible();
  });
  it("groups IT and Manager evidence for Kevin and exposes only internal record links", () => {
    render(<AIManagementDashboard data={report} now={now} isSuperAdmin/>);
    const itPanel = screen.getByRole("region", { name: "AI IT Engineer" });
    const manager = screen.getByRole("region", { name: "AI General Manager" });
    expect(within(itPanel).getByText("Scheduled mail check overdue")).toBeVisible();
    expect(within(itPanel).getByText("Unverified")).toBeVisible();
    expect(within(itPanel).getAllByRole("link")).toHaveLength(1);
    expect(within(itPanel).getByRole("link")).toHaveAttribute("href", "/admin/notifications");
    expect(within(manager).getByText("Approval delivery needs review")).toBeVisible();
    expect(within(manager).getByRole("link")).toHaveAttribute("href", "/admin/billing");
    expect(screen.getByText(/Review recorded failures/)).toBeVisible();
    expect(screen.getByText(/Analysis as of/)).toHaveTextContent("MYT");
    expect(screen.getByText("RM 15.00")).toBeVisible();
    expect(screen.getByText("RM 3.19")).toBeVisible();
  });

  it("shows budget data solely in the super-admin panel and labels internal accounting", () => {
    render(<AIManagementDashboard data={report} now={now} isSuperAdmin/>);
    const budget = screen.getByRole("region", { name: "AI spending control" });
    expect(within(budget).getByText("RM 15.00")).toBeVisible();
    expect(within(budget).getByText("RM 3.19")).toBeVisible();
    expect(within(budget).getByText("RM 0.40")).toBeVisible();
    expect(within(budget).getByText(/not a separate provider invoice/)).toBeVisible();
  });

  it("does not claim a missing snapshot or budget is healthy or zero", () => {
    render(<AIManagementDashboard data={{ latest: null, budget: null }} now={now} isSuperAdmin/>);
    expect(screen.getByText(/No valid monitoring snapshot/)).toBeVisible();
    expect(screen.getByText(/Budget details unavailable/)).toBeVisible();
    expect(screen.queryByText("RM 0.00")).not.toBeInTheDocument();
    expect(screen.queryByText("No findings recorded", { exact: false })).not.toBeInTheDocument();
  });

  it("distinguishes load failure from a never-recorded report", () => {
    render(<AIManagementDashboard data={null} now={now} isSuperAdmin={false}/>);
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to load the monitoring report");
  });

  it("marks older reports stale, rather than presenting their counts as current", () => {
    render(<AIManagementDashboard data={report} now={new Date("2026-12-23T07:41:00Z")} isSuperAdmin={false}/>);
    expect(screen.getByText(/over 30 minutes old/)).toBeVisible();
    expect(screen.getByText("Approval delivery needs review")).toBeVisible();
  });

  it.each([
    ["not-configured", /AI analysis is not configured/],
    ["budget-blocked", /paused by the spending limit/],
    ["failed", /AI analysis was unavailable/],
    ["not-run", /AI analysis has not been recorded/],
  ] as const)("shows %s without hiding actual findings or claiming model success", (analysisStatus, expected) => {
    render(<AIManagementDashboard data={{ latest: { ...report.latest!, analysisStatus, analysis: null } }}
      now={now} isSuperAdmin/>);
    expect(screen.getByText(expected)).toBeVisible();
    expect(screen.getByText("Scheduled mail check overdue")).toBeVisible();
    expect(screen.getByText("Analysis unavailable")).toBeVisible();
  });

  it("treats a ready status with empty analysis text as unavailable", () => {
    render(<AIManagementDashboard data={{ latest: { ...report.latest!, analysis: " " } }}
      now={now} isSuperAdmin={false}/>);
    expect(screen.getByText(/No valid analysis text/)).toBeVisible();
  });

  it("never renders provider prose as HTML", () => {
    const malicious = '<script>alert("test")</script>';
    const { container } = render(<AIManagementDashboard data={{
      latest: { ...report.latest!, analysis: malicious },
    }} now={now} isSuperAdmin={false}/>);
    expect(screen.getByText(malicious)).toBeVisible();
    expect(container.querySelector("script")).toBeNull();
  });
});

describe("AI Management Dashboard indicator", () => {
  it("shows a shared warning and link without budget values or underlying detailed findings", () => {
    render(<AIManagementIndicator data={report} now={now}/>);
    const link = screen.getByRole("link", { name: /AI Management/ });
    expect(link).toHaveAttribute("href", "/admin/ai-management");
    expect(link).toHaveTextContent("0 critical · 1 warning · 0 unverified");
    expect(link).not.toHaveTextContent("Scheduled mail check overdue");
    expect(link).not.toHaveTextContent("RM 15.00");
  });

  it("warns about an out-of-date check without hiding the last recorded issues", () => {
    render(<AIManagementIndicator data={report} now={new Date("2026-12-23T07:41:00Z")}/>);
    expect(screen.getByRole("link", { name: /AI Management/ })).toHaveTextContent("Latest check is stale · Last check: 0 critical · 1 warning · 0 unverified");
  });

  it("distinguishes loading, unavailable and missing records", () => {
    const { rerender } = render(<AIManagementIndicator data={null} loading now={now}/>);
    expect(screen.getByText("Loading monitoring status…")).toBeVisible();
    rerender(<AIManagementIndicator data={null} now={now}/>);
    expect(screen.getByText("Monitoring report unavailable")).toBeVisible();
    rerender(<AIManagementIndicator data={{ latest: null }} now={now}/>);
    expect(screen.getByText("Monitoring check pending or unavailable")).toBeVisible();
    rerender(<AIManagementIndicator data={{ latest: { ...report.latest!, findings: [] } }} now={now}/>);
    expect(screen.getByText("No check evidence recorded · Coverage unverified")).toBeVisible();
    rerender(<AIManagementIndicator data={{ latest: { ...report.latest!, findings: [report.latest!.findings[3]] } }} now={now}/>);
    expect(screen.getByText("No critical, warning or unverified findings recorded")).toBeVisible();
  });
});

describe("safe evidence links and timestamps", () => {
  it.each(["javascript:alert(1)", "//outside.test/admin", "/\\outside.test", "https://outside.test/admin",
    "/api/cron/ai-management", "/admin/../../../outside", "/documents/../api/private", "/admin\n/secret", " /admin"])
    ("blocks unsafe link %s", value => expect(managementEvidenceHref(value)).toBeNull());

  it.each(["/admin", "/admin/billing", "/admin/jobs?id=KLGCR-123#evidence", "/documents"])
    ("permits approved internal path %s", value => expect(managementEvidenceHref(value)).toBe(value));

  it("does not consider absent, future or invalid checked_at timestamps verified", () => {
    expect(managementSnapshotState(null, now)).toBe("unavailable");
    expect(managementSnapshotState({ ...report.latest!, checkedAt: "" }, now)).toBe("unavailable");
    expect(managementSnapshotState({ ...report.latest!, checkedAt: "2026-12-24T00:00:00Z" }, now)).toBe("unavailable");
  });
});

import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AdminDashboardFrame, Dashboard } from "./dashboard";

describe("role dashboards", () => {
  it("keeps scrolled shortcuts and subsequent work eligible for native scroll anchoring", () => {
    const style = document.createElement("style");
    style.textContent = readFileSync("src/app/globals.css", "utf8");
    document.head.appendChild(style);
    try {
      const { container } = render(<div className="admin-shell"><div className="content">
        <section>Mail notices</section>
        <AdminDashboardFrame name="Admin" summary={<section>Counts</section>}
          tenantAlerts={<section>Tenant alerts</section>} monitoringFollowUp={<section>Monitoring</section>}>
          <section>Recent work</section>
        </AdminDashboardFrame>
      </div></div>);
      for (const label of ["Mail notices", "Counts", "Tenant alerts", "Monitoring"]) {
        expect(getComputedStyle(screen.getByText(label)).overflowAnchor).toBe("none");
      }
      for (const selector of [".content", ".admin-dashboard", ".quick-section", ".quick-actions", ".operations-grid"]) {
        expect(getComputedStyle(container.querySelector(selector)!).overflowAnchor).not.toBe("none");
      }
    } finally {
      style.remove();
    }
  });

  it("shows live admin overview with navigable cards", () => {
    render(<Dashboard kind="admin" name="KLG Admin" monitoringFollowUp={<section data-testid="monitoring-slot">Monitoring Follow-up</section>} data={{
      kpis: { tenantNotAvailable: 0, newComplaints: 2, todayJobs: 3, inProgress: 4, pendingMaterial: 1, underMonitoring: 2, completedToday: 5, completionPhotos: 5, kivJobs: 1 },
      complaintIntake: { date: "2026-10-15", total: 10, dispatched: 8, completed: 6, under_monitoring: 1, pending_material: 1, in_progress: 0, assigned: 0, unassigned: 2, rejected: 0, cancelled: 0 },
      jobs: { assigned: 3, in_progress: 4, pending_material: 1, under_monitoring: 2, completed: 5, waiting_checkout: 2, kiv: 1 },
      complaints: [], tasks: [], tenantNoShows: [], inventory: { outOfStock: 1, nearReorder: 2 },
    }}/>)
    expect(screen.getByRole("link", { name: /New complaints/i })).toHaveAttribute("href", "/admin/complaints?status=new");
    expect(screen.getByRole("link", { name: /Completed Today/i })).toHaveAttribute("href", "/admin/jobs?scope=completed-today");
    expect(screen.getByRole("link", { name: /Completed Today/i })).toHaveTextContent("5");
    expect(screen.getByText("Operations Command Centre")).toBeInTheDocument();
    expect(screen.getByTestId("monitoring-slot").compareDocumentPosition(screen.getByText("Quick Actions")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const intake = screen.getByRole("link", { name: /Today's Complaints/i });
    expect(intake).toHaveTextContent("10");
    expect(intake).toHaveClass("kpi-card");
    expect(intake).toHaveAttribute("href", "/admin/complaints?summaryFrom=2026-10-15&summaryTo=2026-10-15");
    expect(screen.queryByRole("region", { name: "Complaints received today" })).not.toBeInTheDocument();
    expect(screen.getByText("Waiting for Check-out")).toBeInTheDocument();
    expect(screen.getByRole("link", {name:/KIV Jobs/})).toHaveAttribute("href","/admin/jobs?status=kiv");
    expect(screen.getByRole("link", {name:/KIV Jobs/})).toHaveTextContent("1");
    expect(screen.getByText("18")).toBeInTheDocument();
  });

  it("shows team report visibility on staff mobile dashboard", () => {
    render(<Dashboard kind="staff" name="Abdullah" blocks="Block A & Block B" values={[1, 0, 0, 0]}/>);
    expect(screen.getByText("Maintenance Reports — Block A & Block B")).toBeInTheDocument();
    expect(screen.getByText("All maintenance staff can view every report. Only the assigned staff member can update a job.")).toBeInTheDocument();
    expect(screen.queryByText("New complaints")).not.toBeInTheDocument();
  });
});

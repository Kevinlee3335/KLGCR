import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FireSafetyCompletionDetails } from "./fire-safety-completion-details";

const mocks = vi.hoisted(() => ({ role: vi.fn(), order: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: mocks.role }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.role.mockResolvedValue({ role: "admin" });
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: mocks.order };
  mocks.admin.mockReturnValue({ from: vi.fn().mockReturnValue(query) });
});
afterEach(cleanup);
const defect = { unit_id: "hose-c-1", block_code: "C", level: 2, location: "Wing A", unit_label: "1/1",
  remark: "Hose leaking", complaint_id: "00000000-0000-4000-8000-000000000001",
  complaint: { complaint_no: "KLGCR-CMP-2026-00001", status: "new" } };

it("shows original faults with admin review links and hides privileged links from inspectors", async () => {
  mocks.order.mockResolvedValue({ data: [defect], error: null });
  render(await FireSafetyCompletionDetails({ scope: "cd", period: "2026-11" }));
  expect(screen.getByRole("link", { name: "Open Defect Form" })).toHaveAttribute("href", `/admin/complaints/${defect.complaint_id}`);
  expect(screen.getByText("Hose leaking")).toBeInTheDocument();
  expect(screen.getByText("Block C · Level 2 · Wing A · 1/1")).toBeInTheDocument();
  cleanup();
  mocks.role.mockResolvedValue({ role: "maintenance_staff" });
  render(await FireSafetyCompletionDetails({ scope: "cd", period: "2026-11" }));
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText(defect.complaint.complaint_no)).toBeInTheDocument();
});

it("never presents a failed lookup as a fault-free inspection, and authorizes before querying", async () => {
  mocks.order.mockResolvedValue({ data: null, error: { message: "Unavailable" } });
  render(await FireSafetyCompletionDetails({ scope: "ab", period: "2026-11" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Unable to load linked Defect Forms");
  expect(screen.queryByText(/No faults/)).toBeNull();
  mocks.role.mockRejectedValue(new Error("Unauthorized"));
  mocks.admin.mockClear();
  await expect(FireSafetyCompletionDetails({ scope: "ab", period: "2026-11" })).rejects.toThrow("Unauthorized");
  expect(mocks.admin).not.toHaveBeenCalled();
});

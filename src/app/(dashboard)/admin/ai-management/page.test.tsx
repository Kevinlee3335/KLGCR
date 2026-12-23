import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Profile } from "@/lib/types";
import AIManagementPage from "./page";

const mocks = vi.hoisted(() => ({ role: vi.fn(), load: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: mocks.role }));
vi.mock("@/lib/ai-management-store", () => ({ loadManagementDashboard: mocks.load }));
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
const activeAdmin: Profile = { id: "admin-id", username: "other-admin", role: "admin", full_name: "Test Admin", is_active: true };
beforeEach(() => {
  mocks.role.mockReset().mockResolvedValue(activeAdmin);
  mocks.load.mockReset().mockResolvedValue({ latest: null });
});
it("checks active admin authorization before loading persisted monitoring reports", async () => {
  render(await AIManagementPage({}));
  expect(mocks.role).toHaveBeenCalledWith(["admin"]);
  expect(mocks.role.mock.invocationCallOrder[0]).toBeLessThan(mocks.load.mock.invocationCallOrder[0]);
  expect(mocks.load).toHaveBeenCalledExactlyOnceWith(false, 1);
  expect(screen.getByText(/No valid monitoring snapshot/)).toBeVisible();
  expect(screen.queryByText("AI spending control")).not.toBeInTheDocument();
});
it("does not read private records when permission check rejects a request", async () => {
  mocks.role.mockRejectedValue(new Error("Redirect to login/authorized home"));
  await expect(AIManagementPage({})).rejects.toThrow("Redirect");
  expect(mocks.load).not.toHaveBeenCalled();
});
it("loads private spend data only for the designated super administrator", async () => {
  mocks.role.mockResolvedValue({ ...activeAdmin, username: "kevinlee3335", is_super_admin: true });
  render(await AIManagementPage({}));
  expect(mocks.load).toHaveBeenCalledExactlyOnceWith(true, 1);
  expect(screen.getByText("AI spending control")).toBeVisible();
});
it("keeps a mismatched super-administrator claim out of the private budget read", async () => {
  mocks.role.mockResolvedValue({ ...activeAdmin, is_super_admin: true });
  render(await AIManagementPage({}));
  expect(mocks.load).toHaveBeenCalledExactlyOnceWith(false, 1);
  expect(screen.queryByText("AI spending control")).not.toBeInTheDocument();
});
it("shows a generic availability problem, never raw private provider or database errors", async () => {
  mocks.load.mockRejectedValue(new Error("PRIVATE-KEY-DO-NOT-RENDER"));
  render(await AIManagementPage({}));
  expect(screen.getByRole("alert")).toHaveTextContent("Unable to load the monitoring report");
  expect(screen.queryByText(/PRIVATE-KEY/)).not.toBeInTheDocument();
});

import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({
  requireRole: vi.fn().mockResolvedValue({ id: "admin-id", role: "admin" }),
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/complaint-form", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/complaint-form")>();
  return { ...actual, ComplaintForm: () => <div>Complaint form</div> };
});
vi.mock("@/components/reject-complaint-form", () => ({ RejectComplaintForm: () => null }));
vi.mock("@/components/phase2-ui", () => ({
  StatusBadge: () => null,
  PriorityBadge: () => null,
}));
vi.mock("../actions", () => ({
  assignComplaint: vi.fn(),
  createAppointment: vi.fn(),
  markComplaintUnderReview: vi.fn(),
  updateAppointment: vi.fn(),
}));

const complaint = {
  id: "complaint-id",
  complaint_no: "CMP-2026-0001",
  source: "manual",
  source_reference: null,
  photo_url: null,
  room_no: "101",
  complainant_name: "Student",
  complainant_contact: "0123456789",
  category: "Plumbing",
  description: "Leaking tap",
  priority: "normal",
  status: "new",
  submitted_at: "2026-09-09T00:00:00Z",
  assigned_at: null,
  block: { id: 1, code: "A" },
  assignee: null,
};

function query(result: unknown) {
  const builder = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    maybeSingle: vi.fn(),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  builder.select.mockReturnValue(builder);
  builder.eq.mockReturnValue(builder);
  builder.order.mockReturnValue(builder);
  builder.maybeSingle.mockReturnValue(builder);
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({
    from: vi.fn((table: string) => {
      if (table === "blocks") return query({ data: [{ id: 1, code: "A" }] });
      if (table === "profiles") return query({ data: [] });
      if (table === "appointments" || table === "maintenance_jobs" || table === "complaint_activity") return query({ data: [], error: null });
      return query({ data: complaint, error: null });
    }),
  }),
}));

import ComplaintDetail from "./page";
import { createClient } from "@/lib/supabase/server";

describe("Complaint Review", () => {
  it("adds distinct defects to one complaint before assignment", async () => {
    render(await ComplaintDetail({ params: Promise.resolve({ id: complaint.id }), searchParams: Promise.resolve({}) }));
    fireEvent.click(screen.getByRole("button", { name: /Add Another Defect/i }));
    fireEvent.change(screen.getAllByLabelText("Defect Item *")[1], { target: { value: "Door Closer" } });
    expect(screen.getByText("Defect 2")).toBeInTheDocument();
    expect(screen.getByText("0123456789").closest("a")).toHaveAttribute("href", "https://wa.me/60123456789");
    const payload = document.querySelector<HTMLInputElement>('input[name="defects"]');
    expect(JSON.parse(payload?.value || "[]")).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[1]);
    expect(JSON.parse(payload?.value || "[]")).toHaveLength(1);
  });

  it("hides appointment inputs for a manual complaint without room access", async () => {
    render(await ComplaintDetail({ params: Promise.resolve({ id: complaint.id }), searchParams: Promise.resolve({}) }));
    expect(screen.queryByLabelText("Maintenance Date")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Maintenance Time")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Assigned Staff *")).toBeRequired();
  });
  it("hides appointment inputs for a Google Form YES when the optional lookup fails", async () => {
    const client = await createClient();
    const googleFormComplaint = { ...complaint, source: "google_form", room_access_permission: "YES" };
    vi.mocked(client.from).mockImplementation((table: string) => {
      if (table === "blocks") return query({ data: [{ id: 1, code: "A" }] }) as never;
      if (table === "profiles") return query({ data: [] }) as never;
      if (table === "appointments" || table === "maintenance_jobs" || table === "complaint_activity") return query({ data: [], error: null }) as never;
      const complaintQuery = query({ data: googleFormComplaint, error: null });
      complaintQuery.select.mockImplementation((columns: string) =>
        columns.startsWith("preferred_date")
          ? query({ data: null, error: { message: "optional column is unavailable" } })
          : complaintQuery,
      );
      return complaintQuery as never;
    });
    render(await ComplaintDetail({ params: Promise.resolve({ id: complaint.id }), searchParams: Promise.resolve({}) }));
    expect(screen.queryByLabelText("Maintenance Date")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Maintenance Time")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Assigned Staff *")).toBeRequired();
    expect(screen.getByText(/Scheduling a visit is optional\./)).toBeInTheDocument();
  });

  it("renders required appointment inputs for a Google Form NO", async () => {
    const client = await createClient();
    const googleFormComplaint = { ...complaint, source: "google_form", room_access_permission: "NO", availability_date: "2026-09-23", availability_time: "10.30 AM - 11.30 AM" };
    vi.mocked(client.from).mockImplementation((table: string) => {
      if (table === "blocks") return query({ data: [{ id: 1, code: "A" }] }) as never;
      if (table === "profiles") return query({ data: [] }) as never;
      if (table === "appointments" || table === "maintenance_jobs" || table === "complaint_activity") return query({ data: [], error: null }) as never;
      const complaintQuery = query({ data: googleFormComplaint, error: null });
      complaintQuery.select.mockImplementation((columns: string) =>
        columns.startsWith("preferred_date")
          ? query({ data: { room_access_permission: "NO", preferred_date: null, preferred_time: null, availability_date: null, availability_time: null, reporter_phone: null }, error: null })
          : complaintQuery,
      );
      return complaintQuery as never;
    });
    render(await ComplaintDetail({ params: Promise.resolve({ id: complaint.id }), searchParams: Promise.resolve({}) }));
    expect(screen.getByLabelText("Maintenance Date *")).toBeRequired();
    expect(screen.getByLabelText("Maintenance Time *")).toBeRequired();
    expect(screen.getByLabelText("Maintenance Date *")).toHaveValue("2026-09-23");
    expect(screen.getByLabelText("Maintenance Time *")).toHaveValue("10:30");
    expect(screen.getByLabelText("Assigned Staff *")).toBeRequired();
    expect(screen.getByText("Appointment Required.")).toBeInTheDocument();
  });

  it("renders the complaint when the optional availability lookup fails", async () => {
    const client = await createClient();
    vi.mocked(client.from).mockImplementation((table: string) => {
      if (table === "blocks") return query({ data: [{ id: 1, code: "A" }] }) as never;
      if (table === "profiles") return query({ data: [] }) as never;
      if (table === "appointments" || table === "maintenance_jobs" || table === "complaint_activity") return query({ data: [], error: null }) as never;

      const complaintQuery = query({ data: complaint, error: null });
      complaintQuery.select.mockImplementation((columns: string) =>
        columns.startsWith("preferred_date")
          ? query({ data: null, error: { message: "optional column is unavailable" } })
          : complaintQuery,
      );
      return complaintQuery as never;
    });

    const page = await ComplaintDetail({
      params: Promise.resolve({ id: complaint.id }),
      searchParams: Promise.resolve({}),
    });

    expect(renderToStaticMarkup(page)).toContain("CMP-2026-0001");
    expect(renderToStaticMarkup(page)).toContain("Complaint form");
  });
});

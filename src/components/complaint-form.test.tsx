import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AssignmentForm } from "./complaint-form";

vi.mock("@/app/(dashboard)/admin/complaints/actions", () => ({
  assignComplaint: vi.fn(),
  createComplaint: vi.fn(),
  reviewComplaint: vi.fn(),
}));

const staff = [{ id: "00000000-0000-4000-8000-000000000001", full_name: "Alex Staff" }];

describe("AssignmentForm", () => {
  it("requires an explicit appointment when room access is denied", () => {
    render(<AssignmentForm complaintId="complaint-id" eligible={staff} requiresAppointment/>);

    expect(screen.getByRole("heading", { name: "Maintenance Appointment" })).toBeInTheDocument();
    expect(screen.getByLabelText("Maintenance Date *")).toBeRequired();
    expect(screen.getByLabelText("Maintenance Time *")).toBeRequired();
    expect(screen.getByLabelText("Assigned Staff *")).toBeRequired();
    expect(screen.getByRole("button", { name: /Add Another Defect/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Assign 1 Defect to Maintenance" })).toBeInTheDocument();
  });

  it("does not require appointment fields when room access is granted", () => {
    render(<AssignmentForm complaintId="complaint-id" eligible={staff}/>);

    expect(screen.queryByLabelText("Maintenance Date *")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Maintenance Time *")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Maintenance Date")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Maintenance Time")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Assigned Staff *")).toBeRequired();
  });

  it("keeps original and external locations available for Common Area defects", () => {
    render(<AssignmentForm complaintId="complaint-id" eligible={staff}/>);

    const area = screen.getByLabelText("Area *");
    fireEvent.change(area, { target: { value: "Common Area" } });

    const location = screen.getByLabelText("Common Area Location *");
    expect(location).toHaveTextContent("Balcony");
    expect(location).toHaveTextContent("Corridor");
    expect(location).toHaveTextContent("Common Bathroom");
    expect(location).toHaveTextContent("Visitor Room");
    expect(location).toHaveTextContent("Drying Area");
    expect(location).toHaveTextContent("Lobby");
    expect(location).toHaveTextContent("Lift");
    expect(location).toHaveTextContent("Bungalow XA3/X3");
  });

  it("prefills actual inspection equipment and preserves the complete source finding for assignment", () => {
    const note = "Hose leaking.\n" + "A".repeat(486);
    const location = "Level 2 · Wing A · Unit 1";
    const { container } = render(<AssignmentForm complaintId="fire-id" eligible={staff} source="flex"
      initialInspectionDefect={{ item: "Hose Reel", note, location }}/>);
    expect(screen.getByLabelText("Area *")).toHaveValue("Common Area");
    expect(screen.getByLabelText("Defect Item *")).toHaveValue("Hose Reel");
    expect(screen.getByLabelText("Common Area Location *")).toHaveValue(location);
    expect(screen.getByLabelText("Describe Other Problem *")).toHaveValue(note);
    const payload = () => JSON.parse((container.querySelector('input[name="defects"]') as HTMLInputElement).value);
    expect(payload()).toEqual([{ area: "Common Area", item: "Hose Reel", issue: "Other", note }]);
    fireEvent.change(screen.getByLabelText("Describe Other Problem *"), { target: { value: "Hose requires replacement" } });
    expect(payload()[0].note).toBe("Hose requires replacement");
    fireEvent.change(screen.getByLabelText("Defect Item *"), { target: { value: "Lighting" } });
    expect(screen.getByLabelText("Problem *")).toHaveValue("Not Working");
  });
});

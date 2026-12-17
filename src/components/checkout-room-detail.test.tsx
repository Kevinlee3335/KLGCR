import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CheckoutRoomHistory } from "./checkout-room-detail";

describe("check-out room History", () => {
  it("renders concise audit reasons, retains history event information and does not render raw record snapshots", () => {
    const reason = "A706: Musty smell goes to housekeeping; original PM finding retained.";
    const privateId = "53c17bf5-6dc4-4324-a549-9336050300ed";
    const audit = JSON.stringify({reason,beforeRoom:{id:privateId,notes:"private".repeat(500)},afterRoom:{id:privateId,notes:"private".repeat(500)}});
    const rows = [
      {id:"history-1",activity:"odour reclassified to housekeeping",staff:"Admin",at:"2026-12-17T04:00:00+00:00",notes:audit},
      {id:"history-2",activity:"rectification completed",staff:"Maintenance",at:"2026-12-16T03:00:00+00:00",notes:"Window handle replaced."},
      {id:"history-3",activity:"unknown event",staff:"Admin",at:null,notes:'{"private":"'+privateId+'"}'},
    ];
    const {container} = render(<CheckoutRoomHistory rows={rows}/>);
    expect(screen.getByText(reason)).toBeVisible();
    expect(screen.getByText("odour reclassified to housekeeping")).toBeVisible();
    expect(screen.getByText("Window handle replaced.")).toBeVisible();
    expect(screen.getByText("Audit update recorded.")).toBeVisible();
    expect(screen.getByText("Maintenance")).toBeVisible();
    expect(screen.getByText("Date not recorded")).toBeVisible();
    expect(container.querySelector('time')?.dateTime).toBe(rows[0].at);
    expect(container.textContent).not.toContain("beforeRoom");
    expect(container.textContent).not.toContain(privateId);
    expect(rows[0].notes).toBe(audit);
  });
});

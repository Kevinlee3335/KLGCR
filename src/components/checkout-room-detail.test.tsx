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
    expect(screen.getByText("Odour moved to housekeeping")).toBeVisible();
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

describe("check-out room History across generated actions", () => {
  it("shows human activity names, the historical assignee not actor, and readable title/painting notes while keeping ordinary notes", () => {
    const uuid = "53c17bf5-6dc4-4324-a549-9336050300ed";
    const rows = [
      {id:"row-1",activity:"bulk_assigned",staff:"Admin",at:null,notes:"maintenance assigned to " + uuid},
      {id:"row-2",activity:"painting_defects_rectified",staff:"Admin",at:null,notes:"Painting task " + uuid + " (GW): 4 matching defects rectified."},
      {id:"row-3",activity:"pdf_english_title_synchronized",staff:"Admin",at:null,notes:"English titles synchronized to the saved defect wording requested by Kevin. Descriptions and source findings unchanged. " + JSON.stringify([{title:"Door handle loose",defectId:uuid,sourceId:"DF-2026-1234"}])},
      {id:"row-4",activity:"cleaning_completed",staff:"Cleaner",at:null,notes:"B108 sudah kemas"},
    ];
    const {container} = render(<CheckoutRoomHistory rows={rows} staffNames={new Map([[uuid,"Abdullah"]])}/>);
    expect(screen.getByText("Maintenance assigned")).toBeVisible();
    expect(screen.getByText("Maintenance assigned to Abdullah.")).toBeVisible();
    expect(screen.getByText("4 matching defects rectified (Painting / General Worker).")).toBeVisible();
    expect(screen.getByText(/Door handle loose \(DF-2026-1234\)/)).toBeVisible();
    expect(screen.getByText("B108 sudah kemas")).toBeVisible();
    expect(screen.getAllByText("Admin")).toHaveLength(3);
    expect(container.textContent).not.toContain(uuid);
    expect(container.textContent).not.toContain("defectId");
  });
});

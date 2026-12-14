import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));

import { ComplianceExpiryFollowUp } from "./compliance-expiry-follow-up";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const reminders = (response: unknown) => rpc.mockImplementation((name: string) => Promise.resolve(
  name === "compliance_fire_safety_checking_status" ? { data: [], error: null } : response,
));

it("shows three reminders until expanded and retains the expiry milestones and record links", async () => {
  reminders({ error: null, data: [
    { cycle_id: "fogging", record_id: "fogging", title: "Fogging Activity", record_type: "servicing", location: null, due_date: "2026-10-10", days_remaining: -3, stage: "daily" },
    { cycle_id: "old", record_id: "fire", title: "Fire extinguisher", record_type: "certificate_license", location: "Block D", due_date: "2026-10-10", days_remaining: -2, stage: "daily" },
    { cycle_id: "today", record_id: "lift", title: "Lift servicing", record_type: "servicing", location: "Block A", due_date: "2026-10-15", days_remaining: 3, stage: "daily" },
    { cycle_id: "second", record_id: "genset", title: "Standby genset", record_type: "servicing", location: null, due_date: "2026-10-27", days_remaining: 15, stage: "fifteen_days" },
    { cycle_id: "first", record_id: "contract", title: "Maintenance agreement", record_type: "agreement", location: null, due_date: "2026-11-12", days_remaining: 31, stage: "month_before" },
  ] });

  render(await ComplianceExpiryFollowUp());
  expect(rpc).toHaveBeenCalledWith("compliance_expiry_follow_ups");
  expect(rpc).toHaveBeenCalledWith("compliance_fire_safety_checking_status");
  expect(screen.getByText("Overdue 2 days")).toBeTruthy();
  expect(screen.getByText("Due in 3 days")).toBeTruthy();
  expect(screen.getByText("15 days before")).toBeTruthy();
  expect(screen.queryByText("One month before")).toBeNull();
  expect(screen.queryByText("Fogging Activity")).toBeNull();
  expect(screen.getAllByRole("link", { name: "Follow up" })).toHaveLength(3);
  expect(screen.getByText("Upcoming").textContent).toBe("3 Upcoming");

  const toggle = screen.getByRole("button", { name: "Show 2 more" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(screen.getByRole("button", { name: "Show less" })).toBe(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getAllByRole("link", { name: "Follow up" })).toHaveLength(5);
  expect(screen.getAllByRole("row").slice(1)[4].textContent).toContain("Fogging Activity");
  expect(screen.getByText("One month before")).toBeTruthy();
  const contractRow = screen.getByRole("row", { name: /Maintenance agreement/ });
  expect(within(contractRow).getByRole("link", { name: "Follow up" }).getAttribute("href"))
    .toBe("/admin/cert-servicing/records/contract");
  expect(screen.getByText("Upcoming").textContent).toBe("3 Upcoming");

  fireEvent.click(toggle);
  expect(screen.getByRole("button", { name: "Show 2 more" }).getAttribute("aria-expanded")).toBe("false");
  expect(screen.getAllByRole("link", { name: "Follow up" })).toHaveLength(3);
});

it("omits the toggle when all reminders fit in the preview", async () => {
  reminders({ error: null, data: [
    { cycle_id: "old", record_id: "fire", title: "Fire extinguisher", record_type: "certificate_license", location: "Block D", due_date: "2026-10-10", days_remaining: -2, stage: "daily" },
  ] });

  render(await ComplianceExpiryFollowUp());
  expect(screen.getByRole("link", { name: "Follow up" })).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("hides the follow-up when there are no outstanding reminders for the date", async () => {
  reminders({ data: [], error: null });
  expect(await ComplianceExpiryFollowUp()).toBeNull();
});


const completedInspection = {
  record_id: "exit", title: "Emergency Exit Signage (KELUAR)", period: "2026-12",
  ab_checked_on: "2026-12-11", cd_checked_on: "2026-12-11", checked_on: "2026-12-11",
  next_due_date: "2027-01-01", link_enabled: true, review_note: null, completed_cycle_id: "cycle-1",
};

it("hides fully completed fire safety checks while keeping other servicing reminders", async () => {
  rpc.mockImplementation((name: string) => Promise.resolve({ error: null, data: name === "compliance_expiry_follow_ups" ? [
    { cycle_id: "lift-cycle", record_id: "lift", title: "Lift Homing Inspection", record_type: "servicing", location: null, due_date: "2026-11-01", days_remaining: -43, stage: "daily" },
  ] : [
    completedInspection,
    { ...completedInspection, record_id: "equipment", title: "Fire Extinguisher & Hose Reel Room" },
    { ...completedInspection, record_id: "routine", title: "Routine Fire Fighting Inspection for 4 Blocks", next_due_date: "2027-01-07" },
  ] }));
  render(await ComplianceExpiryFollowUp());
  expect(screen.queryByRole("region", { name: "Linked fire safety checking" })).not.toBeInTheDocument();
  expect(screen.getByText("Lift Homing Inspection")).toBeInTheDocument();
  expect(screen.getByText("Overdue")).toHaveTextContent("1 Overdue");
});

it("hides the entire panel if fully completed checks are the only records", async () => {
  rpc.mockImplementation((name: string) => Promise.resolve({ error: null, data: name === "compliance_expiry_follow_ups" ? [] : [completedInspection] }));
  expect(await ComplianceExpiryFollowUp()).toBeNull();
});

it("shows the same inspection as pending when the next monthly period opens", async () => {
  rpc.mockImplementation((name: string) => Promise.resolve({ error: null, data: name === "compliance_expiry_follow_ups" ? [] : [{
    ...completedInspection, period: "2027-01", ab_checked_on: null, cd_checked_on: null, checked_on: null, completed_cycle_id: null,
  }] }));
  render(await ComplianceExpiryFollowUp());
  expect(screen.getByText("Inspection month: 2027-01")).toBeInTheDocument();
  expect(screen.getAllByText("Checking pending")).toHaveLength(2);
  expect(screen.getByRole("link", { name: /Block A & B/ })).toHaveAttribute("href", "/flex-inspections?scope=ab&period=2027-01");
});

it("keeps the follow-up warning when checks are recorded but the linked cycle has not settled", async () => {
  rpc.mockImplementation((name: string) => Promise.resolve({ error: null, data: name === "compliance_expiry_follow_ups" ? [] : [{
    ...completedInspection, checked_on: null, completed_cycle_id: null,
  }] }));
  render(await ComplianceExpiryFollowUp());
  expect(screen.getByText("Checking recorded · Follow-up link pending")).toBeInTheDocument();
});

it("shows which required block check is pending without treating recorded checks as overdue counts", async () => {
  rpc.mockImplementation((name: string) => Promise.resolve({ error: null, data: name === "compliance_expiry_follow_ups" ? [
    {cycle_id:"open",record_id:"exit",title:"Emergency Exit Signage (KELUAR)",record_type:"servicing",location:null,due_date:"2026-11-01",days_remaining:-29,stage:"daily"},
  ] : [{record_id:"exit",title:"Emergency Exit Signage (KELUAR)",period:"2026-11",ab_checked_on:"2026-11-29",cd_checked_on:null,
    checked_on:null,next_due_date:"2026-11-01",link_enabled:true,review_note:null,completed_cycle_id:null}] }));
  render(await ComplianceExpiryFollowUp());
  expect(screen.getByText("Checking in progress")).toBeInTheDocument();
  expect(screen.getByRole("link",{name:/Block C & D/})).toHaveTextContent("Checking pending");
  expect(screen.getByText("Overdue").textContent).toBe("1 Overdue");
  expect(screen.queryByText(/Checking completed/)).toBeNull();
});

it("reports a checking-status read failure and preserves ordinary reminder data", async () => {
  rpc.mockImplementation((name: string) => Promise.resolve(name === "compliance_expiry_follow_ups"
    ? {error:null,data:[]} : {error:{code:"XX000"},data:null}));
  render(await ComplianceExpiryFollowUp());
  expect(screen.getByRole("alert")).toHaveTextContent("Unable to load linked checking dates");
});

it("shows AB Completed while only CD remains in follow-up for that month", async () => {
  rpc.mockImplementation((name: string) => Promise.resolve({error:null,data:name === "compliance_expiry_follow_ups" ? [
    {cycle_id:"open",record_id:"exit",title:"Emergency Exit Signage (KELUAR) — CD",record_type:"servicing",location:"Block C & D",due_date:"2026-12-01",days_remaining:-1,stage:"daily"},
  ] : [{record_id:"exit",title:"Emergency Exit Signage (KELUAR)",period:"2026-12",ab_checked_on:"2026-12-02",cd_checked_on:null,
    checked_on:null,next_due_date:"2026-12-01",link_enabled:true,review_note:null,completed_cycle_id:null}]}));
  render(await ComplianceExpiryFollowUp());
  expect(screen.getByRole("link",{name:/Block A & B/})).toHaveTextContent("AB Completed");
  expect(screen.getByRole("link",{name:/Block C & D/})).toHaveTextContent("Checking pending");
  const pending=screen.getByRole("region",{name:"Expiry reminders"});
  expect(within(pending).queryByText("Block A & B")).toBeNull();
  expect(within(pending).getByText("Block C & D")).toBeInTheDocument();
  expect(screen.getByText("Overdue").textContent).toBe("1 Overdue");
});


it('shows scheduled visits without an overdue badge and counts an uncompleted visit on its scheduled day',async()=>{
  reminders({error:null,data:[
    {cycle_id:'ab',record_id:'ab',title:'Pest Control Activity — Block AB',record_type:'servicing',location:'Block A & B',due_date:'2026-12-18',days_remaining:0,stage:'scheduled_overdue'},
    {cycle_id:'cd',record_id:'cd',title:'Pest Control Activity — Block CD',record_type:'servicing',location:'Block C & D',due_date:'2026-12-19',days_remaining:1,stage:'scheduled'},
  ]});
  render(await ComplianceExpiryFollowUp());
  expect(screen.getByText('Overdue').textContent).toBe('1 Overdue');
  expect(screen.getByText('Overdue today')).toBeInTheDocument();
  expect(screen.getByText('Scheduled')).toBeInTheDocument();
  expect(screen.queryByText('Due today')).toBeNull();
});

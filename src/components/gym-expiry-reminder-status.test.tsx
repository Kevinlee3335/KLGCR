import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GymExpiryReminderStatus } from "./gym-expiry-reminder-status";

const member = "10000000-0000-4000-8000-000000000001";
const base = {
  checkedOn: "2026-12-08", eligibleCount: 2, counts: { pending: 2, sending: 0, sent: 1, skipped: 0, uncertain: 0 },
  schedule: { enabledFrom: "2026-12-08", firstDueOn: "2026-12-01", finalDueOn: "2026-12-15", deadlineOn: "2026-12-31", timezone: "Asia/Kuala_Lumpur", sendTime: "09:00" },
};
const memberState = { ...base, member: { id: member, memberType: "outsider", expiresOn: "2026-11-30", cardReturn: null, history: [] } };
let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => { fetcher = vi.fn().mockResolvedValue(Response.json(base)); vi.stubGlobal("fetch", fetcher); });
afterEach(() => vi.unstubAllGlobals());

describe("Gym expiry reminder status", () => {
  it("loads and refreshes status with read-only requests and preserves the visible 1st/15th schedule", async () => {
    render(<GymExpiryReminderStatus/>);
    expect(await screen.findByText("31 Dec 2026", { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/1st and 15th of each month, 9:00 AM Malaysia time/)).toBeInTheDocument();
    expect(screen.getByText(/renewal link and QR code/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh email status" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    for (const [, options] of fetcher.mock.calls) expect(options?.method).toBeUndefined();
    expect(screen.queryByRole("button", { name: /Send/ })).not.toBeInTheDocument();
  });
  it("offers retry after a read failure without queueing mail", async () => {
    fetcher.mockResolvedValueOnce(Response.json({ error: "Status unavailable" }, { status: 503 }));
    render(<GymExpiryReminderStatus/>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Status unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Refresh email status" }));
    expect(await screen.findByText(/Current return deadline:/)).toBeInTheDocument();
    expect(fetcher.mock.calls.every(([, options]) => !options.method)).toBe(true);
  });
  it("checks mail capability only after clicking the separate read-only connection button", async () => {
    render(<GymExpiryReminderStatus/>);
    await screen.findByText(/Current return deadline:/);
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValueOnce(Response.json({ connection: { ready: true, code: "connected" } }));
    fireEvent.click(screen.getByRole("button", { name: "Check email connection" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Expiry email connection ready.");
    expect(fetcher.mock.calls[1][0]).toBe("/api/membership/expiry-reminders?connection=1");
    expect(fetcher.mock.calls.every(([, options]) => !options.method)).toBe(true);
  });
  it("requires a physical-card confirmation before recording and leaves refunds separate", async () => {
    fetcher.mockResolvedValue(Response.json(memberState));
    render(<GymExpiryReminderStatus memberId={member}/>);
    const button = await screen.findByRole("button", { name: "Record access card return" });
    expect(button).toBeDisabled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(`/api/membership/expiry-reminders?member=${member}`);
    fireEvent.change(screen.getByLabelText("Card return date"), { target: { value: "2026-12-08" } });
    fireEvent.change(screen.getByLabelText("Return note (optional)"), { target: { value: "Card received by Admin" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /physically received/ }));
    fetcher.mockResolvedValueOnce(Response.json({ ok: true })).mockResolvedValueOnce(Response.json({ ...memberState, member: { ...memberState.member, cardReturn: { id: "return", returned_on: "2026-12-08", expires_on: "2026-11-30" } } }));
    fireEvent.click(button);
    await waitFor(() => expect(fetcher.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1));
    const request = fetcher.mock.calls.find(([, options]) => options?.method === "POST")!;
    expect(JSON.parse(request[1].body)).toEqual({ action: "record_card_return", member_id: member, confirmed: true, returned_on: "2026-12-08", note: "Card received by Admin" });
    expect(await screen.findByText(/Access card returned on/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record access card return" })).not.toBeInTheDocument();
  });
  it("shows an existing return without offering another record or a refund action", async () => {
    fetcher.mockResolvedValue(Response.json({ ...memberState, member: { ...memberState.member, cardReturn: { id: "return", returned_on: "2026-12-08", expires_on: "2026-11-30" } } }));
    render(<GymExpiryReminderStatus memberId={member}/>);
    expect(await screen.findByText(/Access card returned on/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1].method).toBeUndefined();
  });
  it("explains a held reminder using clear review wording", async () => {
    fetcher.mockResolvedValue(Response.json({ ...memberState, member: { ...memberState.member, history: [{ id: "reminder", stage: "first", due_on: "2026-12-01", status: "pending", sent_at: null, last_error: "membership_request_pending" }] } }));
    render(<GymExpiryReminderStatus memberId={member}/>);
    expect(await screen.findByText("A renewal or cancellation request is awaiting Admin review.")).toBeInTheDocument();
    expect(screen.queryByText("membership_request_pending")).not.toBeInTheDocument();
    expect(fetcher.mock.calls.every(([, options]) => !options.method)).toBe(true);
  });
});

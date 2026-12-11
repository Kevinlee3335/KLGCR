import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { prerender } from "react-dom/static";
import { requireRole } from "@/lib/auth";
import { beforeEach, expect, it, vi } from "vitest";
import { Children, isValidElement, type ReactNode } from "react";
import { CalendarTool } from "@/components/calendar-tool";

const mocks = vi.hoisted(() => ({
  calendar: vi.fn(), reads: vi.fn(), pages: vi.fn(), failRoster: false, dailyTasks: [] as unknown[],
  events: Array.from({ length: 10 }, (_, i) => ({
    id: `event-${i}`, assigned_to: `staff-${i}`, created_by: "admin", subject_staff_id: null, title: "Operation Meeting",
    notes: "Office", starts_at: "2026-10-16T08:30:00Z", ends_at: "2026-10-16T15:59:59Z", event_type: "meeting",
    audience: "individual", staff: { full_name: `Employee ${i + 1}` }, subject: null,
  })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn().mockResolvedValue({ id: "admin", role: "admin" }) }));
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/appointment-calendar", () => ({ CalendarHeading: () => null, CalendarBody: mocks.calendar }));
vi.mock("@/lib/app-notifications", () => ({ createAppNotifications: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  from: (table: string) => {
    mocks.reads(table);
    let selectedEvents = mocks.events;
    const query = {
      select: () => query, gte: () => query, lte: () => query, lt: () => query, not: () => query,
      order: () => query, eq: () => query, is: () => query,
      range: (start: number, end: number) => {
        mocks.pages(start, end);
        selectedEvents = selectedEvents.slice(start, end + 1);
        return query;
      },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({
        data: table === "calendar_events" ? selectedEvents : table === "admin_daily_tasks" ? mocks.dailyTasks : table === "profiles" ? [{ id: "staff-1", full_name: "Employee 1" }] : [],
        error: table === "profiles" && mocks.failRoster ? { message: "offline" } : null,
      }).then(resolve),
    };
    return query;
  },
}) }));
import AdminCalendar from "./page";
beforeEach(() => {
  mocks.calendar.mockClear(); mocks.reads.mockClear(); mocks.pages.mockClear(); mocks.failRoster = false;
  mocks.dailyTasks = []; document.body.replaceChildren();
});

function calendarPage() {
  return AdminCalendar({ searchParams: Promise.resolve({ month: "2026-10" }) });
}
async function showCalendar() {
  const { prelude } = await prerender(await calendarPage());
  document.body.innerHTML = await new Response(prelude).text();
  return document.body;
}
async function showTools() {
  const page = await calendarPage();
  return render(<>{Children.toArray(page.props.children).filter(child => isValidElement(child) && child.type === CalendarTool)}</>);
}
function toggle(summary: string, open: boolean) {
  const details = screen.getByText(summary).closest("details")!;
  details.open = open;
  fireEvent(details, new Event("toggle"));
}

it("renders both collapsed admin tools without fetching recipients or all-time settings, and groups the month correctly", async () => {
  mocks.calendar.mockReturnValue(<div>Calendar</div>);
  const container = await showCalendar();
  expect(container.querySelectorAll("details")).toHaveLength(2);
  expect(screen.getByText("Add calendar item").closest("details")?.open).toBe(false);
  expect(screen.getByText("Calendar Settings").closest("details")?.open).toBe(false);
  expect(mocks.reads.mock.calls.map(([table]) => table)).toEqual(["appointments", "maintenance_jobs", "calendar_events", "recurring_daily_tasks", "admin_daily_tasks"]);
  const props = mocks.calendar.mock.calls[0][0];
  expect(props.items).toHaveLength(1);
  expect(props.items[0]).toMatchObject({ label: "Operation Meeting", detail: "Meeting · 10 employees · Office" });
  for (const event of mocks.events) expect(props.items[0].expandedDetail).toContain(event.staff.full_name);
});

it("loads only the opened settings, groups ten independent employee event IDs and refreshes on reopening", async () => {
  const { container } = await showTools();
  expect(mocks.reads).not.toHaveBeenCalled();
  toggle("Calendar Settings", true);
  await screen.findByText("View employees (10)");
  expect(screen.getByText("Calendar Settings (1)")).toBeInTheDocument();
  const ids = Array.from(container.querySelectorAll<HTMLInputElement>('input[name="event_id"]')).map(input => input.value);
  expect(ids).toEqual(mocks.events.map(event => event.id));
  expect(mocks.reads.mock.calls).toEqual([["calendar_events"]]);
  toggle("Calendar Settings (1)", false);
  toggle("Calendar Settings (1)", true);
  await waitFor(() => expect(mocks.reads.mock.calls).toEqual([["calendar_events"], ["calendar_events"]]));
  await waitFor(() => expect(screen.getByText("My Calendar Settings")).toBeVisible());
});

it("loads the roster on demand, retries failure and retains an unsaved title on reopening", async () => {
  mocks.failRoster = true;
  await showTools();
  toggle("Add calendar item", true);
  expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load calendar recipients");
  mocks.failRoster = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  const input = await screen.findByLabelText("Title");
  fireEvent.change(input, { target: { value: "Draft meeting" } });
  toggle("Add calendar item", false);
  toggle("Add calendar item", true);
  await waitFor(() => expect(screen.getByLabelText("Title")).toBeVisible());
  expect(screen.getByLabelText("Title")).toHaveValue("Draft meeting");
  expect(mocks.reads.mock.calls).toEqual([["profiles"], ["profiles"], ["profiles"]]);
  expect(requireRole).toHaveBeenCalledWith(["admin"]);
});

it("rechecks admin access before loading either tool after the page was opened", async () => {
  await showTools();
  for (const title of ["Add calendar item", "Calendar Settings"]) {
    vi.mocked(requireRole).mockRejectedValueOnce(new Error("Access denied"));
    toggle(title, true);
    await screen.findByRole("alert");
    toggle(title, false);
  }
  expect(mocks.reads).not.toHaveBeenCalled();
});

it("retains each event ID when a simultaneous group spans database pages", async () => {
  const original = mocks.events;
  mocks.events = Array.from({ length: 502 }, (_, index) => ({ ...original[0], id: `id-${index}`, assigned_to: `staff-${index}` }));
  try {
    const { container } = await showTools();
    toggle("Calendar Settings", true);
    await screen.findByText("View employees (502)");
    expect(container.querySelectorAll('input[name="event_id"]')).toHaveLength(502);
    expect(mocks.pages.mock.calls).toEqual([[0, 499], [500, 999]]);
  } finally { mocks.events = original; }
});

it("links Calendar Work to Daily Tasks without displaying the synchronized copy twice",async()=>{
 const original=mocks.events;
 mocks.events=[{...original[0],event_type:"work",title:"SPKA"}];
 mocks.dailyTasks=[{id:1,title:"SPKA",task_date:"2026-10-16",recurrence_id:null,calendar_event_id:original[0].id,status:"pending"}];
 try {
  await showCalendar();
  expect(mocks.calendar.mock.calls[0][0].items).toHaveLength(1);
  expect(mocks.calendar.mock.calls[0][0].items[0]).toMatchObject({label:"SPKA",href:"/admin/daily-tasks?date=2026-10-16"});
 } finally {mocks.events=original;}
});

it("loads the viewer calendar without querying the admin roster or all-time settings", async () => {
  vi.mocked(requireRole).mockResolvedValueOnce({ role: "management_viewer" } as Awaited<ReturnType<typeof requireRole>>);
  mocks.calendar.mockReturnValue(<div>Selected month</div>);
  await showCalendar();
  expect(screen.getByText("Selected month")).toBeInTheDocument();
  expect(mocks.reads).not.toHaveBeenCalledWith("profiles");
  expect(mocks.reads.mock.calls.filter(([table]) => table === "calendar_events")).toHaveLength(1);
});

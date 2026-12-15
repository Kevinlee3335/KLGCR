import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import { companyHolidayItems } from "@/lib/company-holidays";
import { sendMeetingReminders } from "@/lib/send-meeting-reminders";
import { groupCalendarEvents, calendarRecipients, type GroupableCalendarEvent } from "@/lib/calendar-event-groups";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { CalendarBody, CalendarHeading, type CalendarItem } from "@/components/appointment-calendar";
import { CalendarEventForm } from "@/components/calendar-event-form";
import { CalendarTool } from "@/components/calendar-tool";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAppNotifications } from "@/lib/app-notifications";

type AppointmentRow = { id: string; job_id: string | null; appointment_date: string; appointment_time: string; status: string; job: { job_no: string } | null; staff: { full_name: string } | null; complaint: { room_no: string; category: string; block: { code: string } | null } | null; };
type JobRow = { id: string; job_no: string; room_no: string; category: string; scheduled_for: string; status: string; block: { code: string } | null; assignee: { full_name: string } | null; };
type CalendarEvent = GroupableCalendarEvent & { id: string; title: string; notes: string | null; starts_at: string; ends_at: string | null; event_type: "work" | "leave" | "no_leave" | "meeting" | "other"; audience: "individual" | "all_staff"; staff: { full_name: string } | null; subject: { full_name: string } | null; };
type RecurringTask = { id: string; title: string; notes: string | null; frequency: "weekly" | "biweekly" | "monthly"; day_number: number; starts_on: string; assignee: { full_name: string } | null; };
type DailyTask = { id: number; title: string; notes: string | null; task_date: string; status: string; recurrence_id: string | null; calendar_event_id: string | null; assignee: { full_name: string } | null; };

function currentMonth() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit" }).format(new Date()); }
function monthRange(month: string) { const [year, value] = month.split("-").map(Number); const lastDay = new Date(year, value, 0).getDate(); return { start: `${month}-01`, end: `${month}-${String(lastDay).padStart(2, "0")}`, next: `${value === 12 ? year + 1 : year}-${String(value === 12 ? 1 : value + 1).padStart(2, "0")}-01` }; }
const dateFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" });
function malaysiaDate(value: string) { return dateFormatter.format(new Date(value)); }
const timeFormatter = new Intl.DateTimeFormat("en-MY", { timeZone: "Asia/Kuala_Lumpur", hour: "2-digit", minute: "2-digit", hour12: false });
function malaysiaTime(value: string) { return timeFormatter.format(new Date(value)); }
function eventDates(event: CalendarEvent) { const first = malaysiaDate(event.starts_at); const last = malaysiaDate(event.ends_at || event.starts_at); const dates: string[] = []; const cursor = new Date(`${first}T00:00:00Z`); const endDate = new Date(`${last}T00:00:00Z`); while (cursor <= endDate) { dates.push(cursor.toISOString().slice(0, 10)); cursor.setUTCDate(cursor.getUTCDate() + 1); } return dates; }
function recurringDates(task: RecurringTask,start:string,end:string){const dates:string[]=[];const cursor=new Date(`${start}T00:00:00Z`),finish=new Date(`${end}T00:00:00Z`),begins=new Date(`${task.starts_on}T00:00:00Z`);while(cursor<=finish){const day=cursor.toISOString().slice(0,10),dow=cursor.getUTCDay(),monthDay=cursor.getUTCDate(),offset=Math.floor((cursor.getTime()-begins.getTime())/86400000);if(day>=task.starts_on&&((task.frequency==="monthly"&&monthDay===Math.min(task.day_number,new Date(Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth()+1,0)).getUTCDate()))||((task.frequency==="weekly"||task.frequency==="biweekly")&&dow===task.day_number&&(task.frequency!=="biweekly"||offset%14===0))))dates.push(day);cursor.setUTCDate(cursor.getUTCDate()+1);}return dates;}
const eventLabels = { work: "Work", leave: "Leave", no_leave: "No leave", meeting: "Meeting", other: "Other" } as const;

export default async function AdminCalendar({ searchParams }: { searchParams: Promise<{ month?: string; error?: string; reminders?: string }> }) {
  const profile = await requireRole(["admin", "management_viewer"]);
  const query = await searchParams;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month || "") ? query.month! : currentMonth();
  const supabase = await createClient();

  async function createCalendarEvent(formData: FormData) {
    "use server";
    const actor = await requireRole(["admin"]);
    const eventType = String(formData.get("event_type") || "");
    const title = String(formData.get("title") || "").trim();
    const eventDate = String(formData.get("event_date") || "");
    const startTime = String(formData.get("start_time") || "09:00");
    const endDate = String(formData.get("end_date") || "") || eventDate;
    const audience = String(formData.get("audience") || "all_staff");
    const recipients = [...new Set(formData.getAll("recipient").map(String).filter(Boolean))];
    const subjectStaff = String(formData.get("subject_staff") || "") || null;
    const notes = String(formData.get("notes") || "").trim() || null;
    if (!["work", "leave", "meeting", "other"].includes(eventType) || title.length < 2 || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < eventDate || !["all_staff", "individual", "multiple"].includes(audience) || (audience !== "all_staff" && !recipients.length) || (audience === "individual" && recipients.length !== 1) || (eventType === "leave" && !subjectStaff)) redirect(`/admin/calendar?month=${month}&error=Please+complete+the+event+details`);
    const db = await createClient();
    const {data: activeStaff, error: staffError} = await db.from("profiles").select("id,role").eq("is_active",true).is("deleted_at",null);
    if (staffError || recipients.some(id => !activeStaff?.some(person => person.id === id && person.role !== "utmspace_viewer"))) redirect(`/admin/calendar?month=${month}&error=Invalid+recipient`);
    const values = { event_type: eventType, title, notes, starts_at: `${eventDate}T${startTime}:00+08:00`, ends_at: `${endDate}T23:59:59+08:00`, created_by: actor.id, subject_staff_id: eventType === "leave" ? subjectStaff : null };
    const eventRows: (typeof values & {audience:string;assigned_to:string|null})[] = audience === "all_staff" ? [{...values,audience:"all_staff",assigned_to:null}] : recipients.map(id => ({...values,audience:"individual",assigned_to:id}));
    const { data: saved, error } = await db.from("calendar_events").insert(eventRows).select("id,assigned_to");
    if (error) redirect(`/admin/calendar?month=${month}&error=${encodeURIComponent(error.message)}`);
    if (eventType === "work") {
      const { error: syncError } = await db.rpc("materialize_recurring_tasks", { p_date: eventDate });
      if (syncError) redirect(`/admin/calendar?month=${month}&error=${encodeURIComponent("Calendar saved; Daily Task sync failed: " + syncError.message)}`);
      revalidatePath("/admin/daily-tasks");
      revalidatePath("/staff/daily-tasks");
      revalidatePath("/staff");
    }
    try {
      const targets = (activeStaff || []).filter(person => person.role !== "utmspace_viewer" && (audience === "all_staff" || recipients.includes(person.id)));
      await Promise.all(targets.map(person => createAppNotifications({recipientIds:[person.id],type:"calendar_event",title,body:`${eventDate} ${startTime}${notes ? ` · ${notes}` : ""}`,href:person.role === "admin" || person.role === "management_viewer" ? "/admin/calendar" : "/staff/calendar",entityId:saved?.find(event => event.assigned_to === person.id)?.id || saved?.[0]?.id})));
    } catch (notificationError) {
      console.error("Calendar saved but notification failed", notificationError);
      revalidatePath("/admin/calendar");
      redirect(`/admin/calendar?month=${month}&error=Calendar+saved,+but+some+notifications+could+not+be+sent`);
    }
    revalidatePath("/admin/calendar"); redirect(`/admin/calendar?month=${month}`);
  }

  async function sendTodayMeetingReminder() {
    "use server";
    await requireRole(["admin"]);
    if (malaysiaDate(new Date().toISOString()) !== "2026-10-16") redirect("/admin/calendar?error=This+one-time+reminder+has+expired");
    const response = await sendMeetingReminders(true, await createClient());
    const result = await response.json();
    if (!response.ok) redirect(`/admin/calendar?error=${encodeURIComponent("Meeting reminder failed — " + (result.error || "Unknown error"))}`);
    revalidatePath("/admin/calendar");
    redirect(`/admin/calendar?reminders=${Number(result.sent) || 0}`);
  }

  async function deleteCalendarEvent(formData: FormData) {
    "use server";
    await requireRole(["admin"]);
    const eventId = String(formData.get("event_id") || "");
    if (!eventId) return;
    const { error } = await (await createClient()).from("calendar_events").delete().eq("id", eventId);
    if (error) redirect(`/admin/calendar?month=${month}&error=${encodeURIComponent(error.message)}`);
    revalidatePath("/admin/calendar"); redirect(`/admin/calendar?month=${month}`);
  }

  async function loadRecipients() {
    "use server";
    await requireRole(["admin"]);
    const db = await createClient();
    const { data, error } = await db.from("profiles").select("id,full_name,role").eq("is_active", true).is("deleted_at", null).order("full_name");
    if (error) throw new Error("Unable to load calendar recipients.");
    return { content: <section className="calendar-event-card"><div><p className="eyebrow">Add to calendar</p><h2>Leave, Meeting or Other</h2><p className="subtle">All staff arrangements are shown together with maintenance work.</p></div><CalendarEventForm staff={(data ?? []).filter(person => person.role !== "utmspace_viewer")} action={createCalendarEvent}/></section> };
  }

  async function loadSettings() {
    "use server";
    await requireRole(["admin"]);
    const db = await createClient();
    const events: CalendarEvent[] = [];
    const pageSize = 500;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await db.from("calendar_events")
        .select("id,assigned_to,created_by,subject_staff_id,title,notes,starts_at,ends_at,event_type,audience,staff:profiles!calendar_events_assigned_to_fkey(full_name),subject:profiles!calendar_events_subject_staff_id_fkey(full_name)")
        .order("starts_at", { ascending: false }).order("id").range(from, from + pageSize - 1);
      if (error) throw new Error("Unable to load saved calendar settings.");
      events.push(...(data ?? []) as unknown as CalendarEvent[]);
      if (!data || data.length < pageSize) break;
    }
    const groups = groupCalendarEvents(events);
    return { count: groups.length, content: <CalendarSettings savedEventGroups={groups} remove={deleteCalendarEvent}/> };
  }

  // A successful create/delete redirects to this same month. Discard panels from the previous render.
  const toolKey = randomUUID();

  return <AppShell profile={profile} title="Calendar">
    <p className="subtle">KLG company holidays: 12 days per year. Sunday holidays are replaced on the next available working day. {Number(month.slice(0,4)) > 2027 ? "Future dates are provisional; some festival dates await publication." : "Festival dates are subject to official changes."}</p>
    {profile.role === "admin" && <CalendarTool key={`add-${toolKey}`} title="Add calendar item" loadingLabel="calendar recipients" loadAction={loadRecipients}/>}
    {profile.role === "admin" && malaysiaDate(new Date().toISOString()) === "2026-10-16" && <form action={sendTodayMeetingReminder} className="calendar-event-card"><div><strong>Today&apos;s meeting reminder</strong><p className="subtle">Send once to participants of today&apos;s upcoming meetings. Already notified participants are skipped.</p></div><button type="submit" className="button">Send today&apos;s meeting reminders</button></form>}
    {query.reminders !== undefined && <p role="status">Meeting reminders processed: {query.reminders}. Previously notified participants and meetings already started were skipped.</p>}
    {query.error && <p className="error">{query.error}</p>}
    {profile.role === "admin" && <CalendarTool key={`settings-${toolKey}`} title="Calendar Settings" loadingLabel="calendar settings" loadAction={loadSettings}/>}
    <section className="calendar-panel calendar-compact" key={month}>
      <CalendarHeading month={month}/>
      <Suspense fallback={<p className="subtle" role="status">Loading this month’s schedule…</p>}>
        <CalendarMonth db={supabase} month={month}/>
      </Suspense>
    </section>
  </AppShell>;
}

type CalendarDb = Awaited<ReturnType<typeof createClient>>;
type CalendarAction = (form: FormData) => Promise<void>;

function CalendarSettings({ savedEventGroups, remove }: { savedEventGroups: ReturnType<typeof groupCalendarEvents<CalendarEvent>>; remove: CalendarAction }) {
  return <section className="calendar-settings"><header><div><p className="eyebrow">Saved calendar settings</p><h2>My Calendar Settings</h2></div><span>{savedEventGroups.length} items</span></header>{savedEventGroups.length ? <div className="calendar-settings-list">{savedEventGroups.map(group => {
      const event=group.event;
      const deleteForm=(member: CalendarEvent)=><form action={remove}><input type="hidden" name="event_id" value={member.id}/><button className="delete-calendar-event" type="submit">Delete</button></form>;
      return <article key={group.key} className="calendar-setting-row"><div><strong>{event.title}</strong><span>{eventLabels[event.event_type]} · {malaysiaDate(event.starts_at)}{event.ends_at && malaysiaDate(event.ends_at) !== malaysiaDate(event.starts_at) ? ` to ${malaysiaDate(event.ends_at)}` : ""}</span><small>Publish: {group.members.length>1 ? `${group.members.length} employees` : calendarRecipients(group.members)}{event.subject ? ` · On leave: ${event.subject.full_name}` : ""}{event.notes ? ` · ${event.notes}` : ""}</small>
        {group.members.length>1 && <details><summary>View employees ({group.members.length})</summary>{group.members.map(member=><div className="list-row" key={member.id}><span>{member.staff?.full_name || "Selected staff"}</span>{deleteForm(member)}</div>)}</details>}
      </div>{group.members.length===1 && deleteForm(event)}</article>;
    })}</div> : <p className="subtle">No calendar settings yet.</p>}</section>;
}

async function CalendarMonth({ db, month }: { db: CalendarDb; month: string }) {
  const { start, end, next } = monthRange(month);
  const [appointmentResult, jobResult, eventResult, recurrenceResult, dailyTaskResult] = await Promise.all([
    db.from("appointments").select("id,job_id,appointment_date,appointment_time,status,job:maintenance_jobs!appointments_job_id_fkey(job_no),staff:profiles!appointments_assigned_staff_fkey(full_name),complaint:complaints!appointment_complaint_id_fkey(room_no,category,block:blocks!complaints_block_id_fkey(code))").gte("appointment_date", start).lte("appointment_date", end).not("status", "in", '("cancelled","no_show")').order("appointment_date").order("appointment_time"),
    db.from("maintenance_jobs").select("id,job_no,room_no,category,scheduled_for,status,block:blocks!maintenance_jobs_block_id_fkey(code),assignee:profiles!maintenance_jobs_assigned_to_fkey(full_name)").gte("scheduled_for", start).lte("scheduled_for", end).not("status", "in", '("completed","cancelled")').order("scheduled_for"),
    db.from("calendar_events").select("id,assigned_to,created_by,subject_staff_id,title,notes,starts_at,ends_at,event_type,audience,staff:profiles!calendar_events_assigned_to_fkey(full_name),subject:profiles!calendar_events_subject_staff_id_fkey(full_name)").gte("starts_at", `${start}T00:00:00+08:00`).lt("starts_at", `${next}T00:00:00+08:00`).order("starts_at"),
    db.from("recurring_daily_tasks").select("id,title,notes,frequency,day_number,starts_on,assignee:profiles!assigned_to(full_name)").eq("is_active",true).lte("starts_on",end),
    db.from("admin_daily_tasks").select("id,title,notes,task_date,status,recurrence_id,calendar_event_id,assignee:profiles!assigned_to(full_name)").gte("task_date",start).lte("task_date",end),
  ]);
  const appointments = (appointmentResult.data || []) as unknown as AppointmentRow[];
  const appointmentJobIds = new Set(appointments.map((row) => row.job_id).filter((id): id is string => Boolean(id)));
  const jobs = ((jobResult.data || []) as unknown as JobRow[]).filter((job) => !appointmentJobIds.has(job.id));
  const events = (eventResult.data || []) as unknown as CalendarEvent[];
  const eventGroups = groupCalendarEvents(events);
  const recurringTasks = (recurrenceResult.data || []) as unknown as RecurringTask[];
  const dailyTasks = (dailyTaskResult.data || []) as unknown as DailyTask[];
  const items: CalendarItem[] = [
    ...companyHolidayItems(month),
    ...appointments.map((a) => ({ id: `appointment-${a.id}`, date: a.appointment_date, time: a.appointment_time, label: `Block ${a.complaint?.block?.code || "–"} · ${a.complaint?.room_no || "–"}`, detail: `${a.staff?.full_name || "Unassigned"} · ${a.job?.job_no || a.complaint?.category || "Appointment"}`, href: a.job_id ? `/admin/jobs/${a.job_id}` : null, kind: "maintenance" as const, tone: `calendar-${a.status}` })),
    ...jobs.map((job) => ({ id: `job-${job.id}`, date: job.scheduled_for, time: "09:00", label: `Block ${job.block?.code || "–"} · ${job.room_no}`, detail: `${job.assignee?.full_name || "Unassigned"} · ${job.job_no}`, href: `/admin/jobs/${job.id}`, kind: "maintenance" as const, tone: "calendar-work" })),
    ...eventGroups.flatMap(group => {
      const event=group.event;
      const recipients=calendarRecipients(group.members);
      const prefix=`${eventLabels[event.event_type]} · `;
      const notes=event.notes ? ` · ${event.notes}` : "";
      return eventDates(event).filter(date=>date>=start&&date<=end).map((date,index)=>({
        id:`event-${group.key}-${date}`,date,time:index===0?malaysiaTime(event.starts_at):"All day",
        label:event.event_type==="leave"&&event.subject ? `${event.subject.full_name} · ${event.title}` : event.title,
        detail:`${prefix}${group.members.length>1 ? `${group.members.length} employees` : recipients}${notes}`,
        expandedDetail:`${prefix}${recipients}${notes}`,href:event.event_type === "work" ? `/admin/daily-tasks?date=${date}` : null,kind:(event.event_type === "meeting" ? "meeting" : event.event_type === "leave" ? "leave" : "other") as CalendarItem["kind"],tone:`calendar-${event.event_type}`,
      }));
    }),
    ...recurringTasks.flatMap(task=>recurringDates(task,start,end).map(date=>({id:`daily-${task.id}-${date}`,date,time:"09:00",label:task.title,detail:`${task.assignee?.full_name||"Unassigned"} · Daily Task${task.notes?` · ${task.notes}`:""}`,href:`/admin/daily-tasks?date=${date}`,kind:"daily_task" as const,tone:"calendar-work"}))),
    ...dailyTasks.filter(task=>!task.recurrence_id && !task.calendar_event_id).map(task=>({id:`daily-once-${task.id}`,date:task.task_date,time:"09:00",label:task.title,detail:`${task.assignee?.full_name||"Unassigned"} · Daily Task · ${String(task.status).replaceAll("_"," ")}${task.notes?` · ${task.notes}`:""}`,href:`/admin/daily-tasks?date=${task.task_date}`,kind:"daily_task" as const,tone:"calendar-work"})),
  ];
  const loadError = appointmentResult.error || jobResult.error || eventResult.error || recurrenceResult.error || dailyTaskResult.error;

  return loadError ? <p className="error">Calendar could not load: {loadError.message}</p> : <CalendarBody month={month} items={items} compact/>;
}

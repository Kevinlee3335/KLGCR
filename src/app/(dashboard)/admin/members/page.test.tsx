import type { ReactNode } from "react";
import { PassThrough } from "node:stream";
import { prerenderToNodeStream } from "react-dom/static";
import { renderToPipeableStream } from "react-dom/server";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { authorize, requestDatabase } = vi.hoisted(() => ({ authorize: vi.fn(), requestDatabase: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: authorize }));
vi.mock("@/lib/supabase/admin", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { createAdminClient: () => createClient("https://database.example.test", "fake-key", {
    auth: { persistSession: false }, global: { fetch: requestDatabase },
  }) };
});
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("./actions", () => ({
  reviewPayment: vi.fn(), retryMembershipEmails: vi.fn(), reviewMemberRequest: vi.fn(),
  updateMemberStatus: vi.fn(), replaceMemberPhoto: vi.fn(),
}));

import MembersPage from "./page";

async function renderPage(search: { id?: string;month?:string;year?:string;q?:string;status?:string;page?:string;paymentPage?:string } = {}) {
  const page = await MembersPage({ searchParams: Promise.resolve(search) });
  const { prelude } = await prerenderToNodeStream(page, {progressiveChunkSize: Number.MAX_SAFE_INTEGER});
  const chunks: Buffer[] = [];
  for await (const chunk of prelude) chunks.push(Buffer.from(chunk));
  document.body.innerHTML = Buffer.concat(chunks).toString('utf8');
  return { container: document.body };
}
async function renderWhileWaiting(search: { id?: string }, block: (url: URL) => boolean, verify: (html: () => string) => Promise<void>) {
  const fetch = requestDatabase.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  requestDatabase.mockImplementation(async (input, init) => {
    if (block(new URL(input))) await gate;
    return fetch(input, init);
  });
  const page = await MembersPage({ searchParams: Promise.resolve(search) });
  let html = '';
  const output = new PassThrough();
  output.setEncoding('utf8').on('data', chunk => { html += chunk; });
  const complete = new Promise<void>((resolve, reject) => {
    output.on('end', resolve).on('error', reject);
    const stream = renderToPipeableStream(<html><body>{page}</body></html>, { onShellReady: () => stream.pipe(output), onError: reject });
  });
  try { await verify(() => html); } finally { release(); await complete; }
}

const memberId = "55e422b3-06b4-4cfa-9ee9-396d02a55f0a";
const paymentId = "2778ee9a-22f5-4617-b807-c9e7016df6b7";
const requestId = "ec32502b-dca7-4811-b008-e2bbf9569241";
const createdAt = "2026-11-01T00:00:00.000Z";
const member = {
  id: memberId, full_name: "Gym Member", email: "member@example.test", room_no: "A101",
  member_type: "resident", status: "active", created_at: createdAt, expires_on: "2026-11-30",
  photo_path: "protected-portrait.jpg", access_card_path: "protected-card.jpg", phone_number:"0123456789",
  membership_payments:[{kind:"registration",period_start:"2026-11-01",status:"approved"},{kind:"renewal",period_start:"2026-12-01",status:"approved"}],
};
const payment = {
  id: paymentId, member_id: memberId, period_start: "2026-11-01", amount: 40,
  kind: "registration", status: "pending_verification", created_at: createdAt,
  receipt_path: "protected-payment.pdf", memberships: member,
};
const request = {
  id: requestId, member_id: memberId, full_name: member.full_name, room_no: member.room_no,
  request_type: "renew", receipt_path: "protected-renewal.pdf", status: "pending", created_at: createdAt,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.setSystemTime(new Date("2026-11-02T04:00:00Z"));
  vi.stubEnv("KLGCR_MEMBERSHIP_ENABLED", "true");
  vi.stubEnv("KLGCR_MEMBERSHIP_EMAIL_ENABLED", "false");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test");
  vi.stubEnv("VERCEL_ENV", "production");
  authorize.mockResolvedValue({ id: "admin", role: "admin" });
  requestDatabase.mockImplementation(async (input: string) => {
    const { pathname, searchParams } = new URL(input);
    if (pathname.startsWith("/storage/v1/object/sign/membership-photos/")) {
      return Response.json({ signedURL: "/object/sign/membership-photos/photo.jpg?token=fake" });
    }
    const table = pathname.split("/").at(-1);
    let rows = table === "memberships" ? [member]
      : table === "membership_payments" ? [payment]
      : table === "membership_requests" ? [request]
      : table === "membership_activity" ? [{ id: "activity", event: "payment_approved", actor_id: "actor", actor: { full_name: "Reviewer" }, created_at: createdAt, details: {} }]
      : [];
    if(table === "memberships" && searchParams.get("select")?.includes("!inner")) {
      const period=searchParams.get("membership_payments.period_start")?.replace(/^eq\./,"");
      const payments=member.membership_payments.filter(payment=>payment.period_start===period && ["approved","pending_verification"].includes(payment.status));
      rows=payments.length?[{...member,membership_payments:payments}]:[];
    }
    // Detail's maybeSingle GET expects a JSON array. Exact counts are read from the range header.
    if (table === "memberships" && searchParams.get("id") === "eq.missing") return Response.json([]);
    return Response.json(rows, { headers: { "Content-Range": `0-${Math.max(0, rows.length-1)}/${rows.length}` } });
  });
});

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.useRealTimers(); });

it("loads the overview metadata and creates protected links without signing any files", async () => {
  const { container } = await renderPage();
  expect(authorize).toHaveBeenCalledWith(["admin"]);
  expect(screen.getByRole("heading", { name: "Payment verification (1)" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Member list (1)" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View personal photo" }))
    .toHaveAttribute("href", `/api/membership/admin-media/member-photo/${memberId}`);
  expect(screen.getAllByRole("link", { name: "View receipt" }).map(link => link.getAttribute("href"))).toEqual([
    `/api/membership/admin-media/request-receipt/${requestId}`,
    `/api/membership/admin-media/payment-receipt/${paymentId}`,
  ]);
  expect(screen.getByRole("button", { name: "Approve payment" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Approve request" })).toBeEnabled();
  expect(requestDatabase.mock.calls.map(([url]) => new URL(url).pathname).sort()).toEqual([
    "/rest/v1/membership_emails", "/rest/v1/membership_payments", "/rest/v1/membership_requests", "/rest/v1/memberships",
  ]);
  expect(container.innerHTML).not.toContain("protected-");
});

it("opens only the selected member detail and signs their portrait and card, with receipts still on demand", async () => {
  await renderPage({ id: memberId });
  expect(screen.getByRole("heading", { name: "Gym Member" })).toBeInTheDocument();
  expect(screen.getByRole("img", { name: /Personal photo of/ })).toBeInTheDocument();
  expect(screen.getByRole("img", { name: /Uploaded Access Card/ })).toBeInTheDocument();
  expect(screen.getByText(/Management · Reviewer/)).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: /Payment verification/ })).not.toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: /View receipt/ }).map(link => link.getAttribute("href"))).toEqual([
    `/api/membership/admin-media/payment-receipt/${paymentId}`,
    `/api/membership/admin-media/request-receipt/${requestId}`,
  ]);
  const requests = requestDatabase.mock.calls.map(([url]) => new URL(url));
  expect(requests.filter(url => url.pathname.startsWith("/storage/")).map(url => url.pathname)).toEqual([
    "/storage/v1/object/sign/membership-photos/protected-portrait.jpg",
    "/storage/v1/object/sign/membership-photos/protected-card.jpg",
  ]);
  expect(requests.filter(url => url.pathname.startsWith("/rest/v1/"))).toHaveLength(4);
  expect(requests.some(url => url.pathname.endsWith("/membership_emails"))).toBe(false);
});

it("shows the directory and usable navigation while verification and reminders are loading", async () => {
  await renderWhileWaiting({}, url => !url.pathname.endsWith("/memberships"), async html => {
    await waitFor(() => expect(html()).toContain("Gym Member"));
    for (const label of ["Search members", "Gym patrol", "Master report", "Deposits &amp; refunds"]) expect(html()).toContain(label);
    expect(html()).not.toContain("Approve payment");
  });
});

it("renders selected member identity and status controls before storage and history respond", async () => {
  await renderWhileWaiting({ id: memberId }, url => !url.pathname.endsWith("/memberships"), async html => {
    await waitFor(() => expect(html()).toContain("Personal information"));
    expect(html()).toContain("Gym Member");
    expect(html()).toContain("Manage membership status");
    expect(html()).not.toContain("Management · Reviewer");
  });
});


it("filters membership periods at the database, so historical registration and subsequent renewal show once in their own months", async () => {
  await renderPage({month:"2026-11"});
  let table=screen.getByRole("table");
  expect(within(table).getAllByRole("link",{name:member.full_name})).toHaveLength(1);
  expect(within(table).getByText("New registration")).toBeInTheDocument();
  expect(within(table).queryByText("Renewal")).not.toBeInTheDocument();
  expect(screen.getByRole("link",{name:"Nov"})).toHaveAttribute("aria-current","page");
  document.body.innerHTML="";
  await renderPage({month:"2026-12"});
  table=screen.getByRole("table");
  expect(within(table).getAllByRole("link",{name:member.full_name})).toHaveLength(1);
  expect(within(table).getByText("Renewal")).toBeInTheDocument();
  expect(within(table).queryByText("New registration")).not.toBeInTheDocument();
  expect(within(table).getByText(member.phone_number).closest("a")).toHaveAttribute("href","https://wa.me/60123456789");
  const directoryRequests=requestDatabase.mock.calls.map(([url])=>new URL(url)).filter(url=>url.searchParams.get("select")?.includes("!inner"));
  expect(directoryRequests.map(url=>url.searchParams.get("membership_payments.period_start"))).toEqual(["eq.2026-11-01","eq.2026-12-01"]);
  for(const url of directoryRequests){
    expect(url.searchParams.get("membership_payments.status")).toBe("in.(approved,pending_verification)");
    expect(url.searchParams.get("created_at")).toBeNull();
    expect(url.searchParams.get("expires_on")).toBeNull();
    expect(url.searchParams.get("id")).toContain("not.in.");
    expect(url.searchParams.get("limit")).toBe("50");
  }
  document.body.innerHTML="";
  await renderPage({month:"2027-01"});
  expect(screen.getByText("No matching members for January 2027.")).toBeInTheDocument();
  expect(screen.getByRole("heading",{name:"Member list (0)"})).toBeInTheDocument();
});

it("preserves the selected month and filters across search, year, profile and pagination controls", async () => {
  const original=requestDatabase.getMockImplementation()!;
  requestDatabase.mockImplementation(async (input,init)=>{
    const url=new URL(input);
    const response=await original(input,init);
    if(url.searchParams.get("select")?.includes("!inner"))return new Response(await response.text(),{headers:{"Content-Type":"application/json","Content-Range":"50-50/101"}});
    return response;
  });
  await renderPage({month:"2026-12",q:"Gym",status:"active",page:"2"});
  const table=screen.getByRole("table");
  const href=within(table).getByRole("link",{name:member.full_name}).getAttribute("href")!;
  const params=new URL(href,"https://app.example.test").searchParams;
  expect(Object.fromEntries(params)).toEqual({month:"2026-12",q:"Gym",status:"active",page:"2",id:memberId});
  for(const label of ["Previous","Next"]){
    const link=screen.getByRole("link",{name:label});
    const url=new URL(link.getAttribute("href")!,"https://app.example.test");
    expect(url.searchParams.get("month")).toBe("2026-12");
    expect(url.searchParams.get("status")).toBe("active");
    expect(url.searchParams.get("q")).toBe("Gym");
  }
  const search=screen.getByRole("button",{name:"Search / Filter"}).closest("form")!;
  expect(new FormData(search).get("month")).toBe("2026-12");
  expect(screen.getByRole("combobox",{name:"Member list year"})).toHaveValue("2026");
  const call=requestDatabase.mock.calls.map(([url])=>new URL(url)).find(url=>url.searchParams.get("select")?.includes("!inner"))!;
  expect(call.searchParams.get("offset")).toBe("50");
  expect(call.searchParams.get("limit")).toBe("50");
  expect(call.searchParams.get("status")).toBe("eq.active");
  expect(call.searchParams.getAll("or")).toHaveLength(2);
});

it("links member and emergency phones to WhatsApp while displaying protected student card photos inline",async()=>{
  const original=requestDatabase.getMockImplementation()!;
  requestDatabase.mockImplementation(async(input,init)=>{
    const url=new URL(input);
    const response=await original(input,init);
    const table=url.pathname.split("/").at(-1)!;
    if(table==="membership_payments"){
      const rows=await response.json();
      return Response.json(rows.map((row:Record<string,unknown>)=>({...row,memberships:{...member,member_type:"outsider",student_card_path:"secret-student-card.jpg"}})),{headers:{"Content-Range":"0-0/1"}});
    }
    if(!["memberships","membership_requests"].includes(table))return response;
    const rows=await response.json();
    return Response.json(rows.map((row:Record<string,unknown>)=>({...row,member_type:"outsider",phone_number:"0123456789",emergency_contact:"0198765432",student_card_path:"secret-student-card.jpg"})),{headers:{"Content-Range":"0-0/1"}});
  });
  await renderPage({month:"2026-12"});
  expect(screen.getByRole("img",{name:"Submitted student card"})).toHaveAttribute("src",`/api/membership/admin-media/request-student-card/${requestId}`);
  expect(screen.getByRole("img",{name:"Student card"})).toHaveAttribute("src",`/api/membership/admin-media/student-card/${memberId}`);
  expect(screen.getByRole("link",{name:"Enlarge submitted student card"})).toHaveAttribute("href",`/api/membership/admin-media/request-student-card/${requestId}`);
  expect(document.body.innerHTML).not.toContain("secret-student-card.jpg");
  const overviewPhones=screen.getAllByText("0123456789");
  expect(overviewPhones).toHaveLength(3);
  for(const phone of overviewPhones) {
    expect(phone.closest("a")).toHaveAttribute("href","https://wa.me/60123456789");
    expect(phone.closest("a")).toHaveAttribute("target","_blank");
  }
  document.body.innerHTML="";
  await renderPage({id:memberId,month:"2026-12",q:"Gym",page:"2"});
  expect(screen.getByText("Phone number")).toBeInTheDocument();
  expect(screen.getByText("0123456789").closest("a")).toHaveAttribute("href","https://wa.me/60123456789");
  expect(screen.getByText("0198765432").closest("a")).toHaveAttribute("href","https://wa.me/60198765432");
  expect(screen.getByRole("img",{name:"Student card"})).toHaveAttribute("src",`/api/membership/admin-media/student-card/${memberId}`);
  expect(screen.getByRole("link",{name:"Enlarge student card"})).toHaveAttribute("href",`/api/membership/admin-media/student-card/${memberId}`);
  const back=new URL(screen.getByRole("link",{name:"Back to members"}).getAttribute("href")!,"https://app.example.test");
  expect(Object.fromEntries(back.searchParams)).toEqual({month:"2026-12",q:"Gym",page:"2"});
  expect(requestDatabase.mock.calls.map(([url])=>String(url)).join(" ")).not.toContain("sign/membership-photos/secret-student-card.jpg");
});

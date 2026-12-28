// @vitest-environment node
import { PassThrough } from "node:stream";
import { renderToPipeableStream } from "react-dom/server";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import CompanyArchive from "./page";
import SupplierEmail from "./emails/[id]/page";
import {splitSupplierMessage} from "@/lib/supplier-mail/message-body";

const mocks = vi.hoisted(() => ({ db: vi.fn(), role: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.db }));
vi.mock("@/lib/auth", () => ({ requireRole: mocks.role }));
vi.mock("next/navigation", () => ({ notFound: () => { throw Error("Not found"); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/acknowledge-incoming-email", () => ({
  AcknowledgeIncomingEmail: ({sourceKind,sourceId}:{sourceKind:string;sourceId:string}) =>
    <button type="button" data-source-kind={sourceKind} data-source-id={sourceId}>Acknowledge</button>,
}));

const company = "sigma";
const id = "1234567890abcdef";
const archiveDocument = { id: "doc-1", file_name: "Service report.pdf", folder: "Service Report", size_bytes: 5000,
  supplier_mail_attachments: [{ message_id: id, supplier_emails: { subject: "Annual inspection", received_at: "2026-10-12T02:00:00Z" } }] };
const email = { id, company, subject: "Annual inspection", sender: "supplier@example.com", received_at: "2026-10-12T02:00:00Z",
  body_text: "Please check the enclosed inspection report." };
let quotationReview: Record<string, unknown> | null = null;
let attachmentRows: Record<string, unknown>[] | null = null;
let candidates: Record<string,unknown>[] | null = null;
const requests: URL[] = [];
const gates = new Map<string, Promise<void>>();
function pause(table: string) {
  const gate = Promise.withResolvers<void>();
  gates.set(table, gate.promise);
  return gate.resolve;
}
function reads(table: string) { return requests.filter(url => url.pathname.endsWith("/" + table)); }

beforeEach(() => {
  gates.clear(); requests.length = 0; quotationReview=null; attachmentRows=null; candidates=null; archiveDocument.folder="Service Report";
  mocks.role.mockReset().mockResolvedValue({ role: "admin" });
  mocks.db.mockReset().mockResolvedValue(createClient("https://archive.example", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async input => {
      const url = new URL(String(input));
      const table = url.pathname.split("/").pop()!;
      requests.push(url);
      await gates.get(table);
      switch (table) {
        case "supplier_acknowledgement_outbox":
          return Response.json([{status:"pending"}]);
        case "supplier_mail_review_candidates":
          return Response.json(candidates??[{document_id:archiveDocument.id,source_message_id:id}]);
        case "supplier_mail_suppliers":
          return Response.json([{ id: url.searchParams.get("id")?.slice(3), name: "Test supplier" }]);
        case "supplier_emails":
          return Response.json(url.searchParams.get("company") === "eq.sigma" ? [email] : []);
        case "supplier_mail_documents":
          return Response.json([archiveDocument], { headers: { "Content-Range": "50-50/105" } });
        case "supplier_mail_attachments":
          return Response.json(attachmentRows ?? [{ file_name: archiveDocument.file_name, document_id: archiveDocument.id, issue: null, supplier_mail_documents:{folder:archiveDocument.folder} }]);
        case "compliance_cycle_documents":
          return Response.json(quotationReview ? [quotationReview] : [{ id: "existing-link", supplier_document_id: archiveDocument.id,
            cycle: { id: "cycle-1", due_date: null, record: { id: "record-1", title: "Lift verification" } } }]);
        default: throw new Error("Unexpected table " + table);
      }
    } },
  }));
});

async function stream(content: Promise<React.ReactNode>, onChunk: (html: string) => void) {
  const page = await content;
  return new Promise<string>((resolve, reject) => {
    let html = "";
    const output = new PassThrough();
    output.setEncoding("utf8").on("data", chunk => { html += chunk; onChunk(html); });
    output.on("end", () => resolve(html)).on("error", reject);
    const result = renderToPipeableStream(<html><body>{page}</body></html>, {
      onShellReady: () => result.pipe(output), onError: reject,
    });
  });
}

it("shows email content first and lets readers open a PDF before its cert links finish loading", async () => {
  const releaseFiles = pause("supplier_mail_attachments");
  const releaseReply = pause("supplier_acknowledgement_outbox");
  const releaseLinks = pause("compliance_cycle_documents");
  let emitted = "";
  const done = stream(SupplierEmail({ params: Promise.resolve({ company, id }) }), html => { emitted = html; });
  try {
    await vi.waitFor(() => expect(emitted).toContain(email.body_text));
    expect(emitted).toContain("Open original in Gmail");
    expect(emitted).not.toContain("No archived PDF attachments");
    releaseFiles();
    await vi.waitFor(() => expect(emitted).toContain("Open PDF"));
    expect(emitted).toContain(archiveDocument.file_name);
    expect(emitted).not.toContain("Lift verification");
  } finally { releaseFiles(); releaseLinks(); releaseReply(); }
  expect(await done).toContain("Lift verification");
  expect(reads("supplier_mail_attachments")[0].searchParams.get("message_id")).toBe("eq." + id);
  expect(mocks.role).toHaveBeenCalledWith(["admin", "management_viewer"]);
});

it("offers exact-email acknowledgement to Admins only while preserving the original message", async () => {
  const page=()=>SupplierEmail({params:Promise.resolve({company,id})});
  const admin=await stream(page(),()=>{});
  expect(admin).toContain('data-source-kind="supplier"');
  expect(admin).toContain('data-source-id="'+id+'"');
  expect(admin).toContain('>Acknowledge</button>');
  expect(admin).toContain(email.body_text);
  mocks.role.mockResolvedValue({role:"management_viewer"});
  const viewer=await stream(page(),()=>{});
  expect(viewer).not.toContain('>Acknowledge</button>');
  expect(viewer).toContain(email.body_text);
});

it("rejects a valid message id owned by another company before reading its attachments", async () => {
  await expect(SupplierEmail({ params: Promise.resolve({ company: "mfe", id }) })).rejects.toThrow("Not found");
  expect(reads("supplier_emails")[0].searchParams.get("company")).toBe("eq.mfe");
  expect(reads("supplier_emails")[0].searchParams.get("id")).toBe("eq." + id);
  expect(reads("supplier_mail_attachments")).toHaveLength(0);
  expect(reads("compliance_cycle_documents")).toHaveLength(0);
});

it("keeps the historical folder, pagination and email URLs available independently of cert links", async () => {
  mocks.role.mockResolvedValue({ role: "management_viewer" });
  const releaseFiles = pause("supplier_mail_documents");
  const releaseLinks = pause("compliance_cycle_documents");
  let emitted = "";
  const done = stream(CompanyArchive({ params: Promise.resolve({ company }), searchParams: Promise.resolve({ folder: "Service Report", page: "2" }) }), html => { emitted = html; });
  try {
    await vi.waitFor(() => expect(emitted).toContain("Search item, description or number"));
    expect(emitted).not.toContain("No documents found");
    releaseFiles();
    await vi.waitFor(() => expect(emitted).toContain(archiveDocument.file_name));
    expect(emitted).toContain('/documents/suppliers/sigma/emails/' + id);
    expect(emitted).toContain('folder=Service+Report&amp;page=3');
    expect(emitted).not.toContain("Link to Cert");
    expect(emitted).not.toContain("Lift verification");
  } finally { releaseFiles(); releaseLinks(); }
  expect(await done).toContain("Lift verification");
  const request = reads("supplier_mail_documents")[0];
  expect(request.searchParams.get("company")).toBe("eq.sigma");
  expect(request.searchParams.get("folder")).toBe("eq.Service Report");
  expect(request.searchParams.get("offset")).toBe("50");
  expect(reads("compliance_cycle_documents")).toHaveLength(1);
});

it("stops before any data query if the management role check fails", async () => {
  mocks.role.mockRejectedValue(new Error("Access denied"));
  await expect(SupplierEmail({ params: Promise.resolve({ company, id }) })).rejects.toThrow("Access denied");
  await expect(CompanyArchive({ params: Promise.resolve({ company }), searchParams: Promise.resolve({}) })).rejects.toThrow("Access denied");
  expect(mocks.db).not.toHaveBeenCalled();
});


it('shows Verify only to Kevin/Fikri on an unverified quotation and keeps viewers read-only',async()=>{
 archiveDocument.folder='Quotation';
 mocks.role.mockResolvedValue({id:'7a40e00f-2e95-4c27-83d9-0f7dba788b77',role:'admin'});
 const page=()=>CompanyArchive({params:Promise.resolve({company}),searchParams:Promise.resolve({folder:'Quotation'})});
 const html=await stream(page(),()=>{});
 expect(html).toContain('Awaiting Kevin or Fikri Verify');expect(html).toContain('>Verify</button>');
 mocks.role.mockResolvedValue({id:'eeab5f04-30c3-42bd-a095-58e56c814358',role:'management_viewer'});
 const viewer=await stream(page(),()=>{});expect(viewer).not.toContain('>Verify</button>');expect(viewer).not.toContain('>Approve</button>');
});
it('shows James Approve for a standalone quotation without fabricating a certificate cycle link',async()=>{
 archiveDocument.folder='Quotation';
 mocks.role.mockResolvedValue({id:'eeab5f04-30c3-42bd-a095-58e56c814358',role:'admin'});
 quotationReview={id:'review',supplier_document_id:archiveDocument.id,source_message_id:id,kind:'quotation',source:'supplier_email',review_stage:'james',cycle:null,
 kevin_verified_at:'2026-12-01T05:00:00Z',fikri_verified_at:null,james_approved_at:null,compliance_document_delivery:null};
 const html=await stream(CompanyArchive({params:Promise.resolve({company}),searchParams:Promise.resolve({folder:'Quotation'})}),()=>{});
 expect(html).toContain('Awaiting James Approve');expect(html.replace(/<!--.*?-->/g,'')).toContain('Verified by Kevin');expect(html).toContain('>Approve</button>');expect(html).not.toContain('/records/undefined');
});


it('automatically embeds the exact original quotation before review status finishes, without a PDF click',async()=>{
 archiveDocument.folder='Quotation';
 mocks.role.mockResolvedValue({id:'7a40e00f-2e95-4c27-83d9-0f7dba788b77',role:'admin'});
 const release=pause('compliance_cycle_documents');let emitted='';
 const done=stream(SupplierEmail({params:Promise.resolve({company,id})}),html=>{emitted=html;});
 try{
  await vi.waitFor(()=>expect(emitted).toContain('title="Quotation preview: Service report.pdf"'));
  expect(emitted).toContain(`/api/supplier-mail/documents/${archiveDocument.id}?messageId=${id}`);
  expect(emitted).toContain('loading="eager"');expect(emitted).toContain('referrerPolicy="no-referrer"');
  expect(emitted).toContain('Quotation PDF');expect(emitted).toContain('Open original');
  expect(emitted).toContain(`messageId=${id}&amp;original=1`);
  expect(emitted).not.toContain('>Verify</button>');
 }finally{release();}
 expect(await done).toContain('>Verify</button>');
 expect(reads('supplier_mail_attachments')).toHaveLength(1);
});
it('keeps service report attachments on the existing layout without embedding a PDF',async()=>{
 const html=await stream(SupplierEmail({params:Promise.resolve({company,id})}),()=>{});
 expect(html).toContain('Open PDF');expect(html).not.toContain('<iframe');
});
it('embeds multiple quotation PDFs independently, supports read-only viewers and preserves download issues',async()=>{
 mocks.role.mockResolvedValue({id:'viewer',role:'management_viewer'});
 attachmentRows=[
 {file_name:'Original.pdf',document_id:'original',issue:null,supplier_mail_documents:{folder:'Quotation'}},
 {file_name:'Revision.pdf',document_id:'revision',issue:null,supplier_mail_documents:[{folder:'Quotation'}]},
 {file_name:'Missing.pdf',document_id:null,issue:'Awaiting download',supplier_mail_documents:null},
 ];
 const html=await stream(SupplierEmail({params:Promise.resolve({company,id})}),()=>{});
 expect(html.match(/<iframe/g)).toHaveLength(2);
 expect(html).toContain(`documents/original?messageId=${id}`);expect(html).toContain(`documents/revision?messageId=${id}`);
 expect(html).toContain('loading="lazy"');expect(html).toContain('Awaiting download');
 expect(html).not.toContain('>Verify</button>');expect(html).not.toContain('>Approve</button>');
});

it('shows a queued quotation failure reason and permits James to check/retry without approving again',async()=>{
 archiveDocument.folder='Quotation';
 mocks.role.mockResolvedValue({id:'eeab5f04-30c3-42bd-a095-58e56c814358',role:'admin'});
 quotationReview={id:'review',supplier_document_id:archiveDocument.id,source_message_id:id,kind:'quotation',source:'supplier_email',review_stage:'approved',cycle:null,
 kevin_verified_at:'2026-12-01T05:00:00Z',fikri_verified_at:null,james_approved_at:'2026-12-01T05:01:00Z',
 compliance_document_delivery:{status:'pending',recipient:null,error:'The company Gmail gateway needs the current supplier PDF support.'}};
 const html=await stream(CompanyArchive({params:Promise.resolve({company}),searchParams:Promise.resolve({folder:'Quotation'})}),()=>{});
 expect(html).toContain('Approved by James');expect(html).toContain('Supplier email queued');
 expect(html).toContain('The company Gmail gateway needs the current supplier PDF support.');
 expect(html).toContain('>Retry email</button>');expect(html).not.toContain('>Approve</button>');
});
it.each([
 {id:'7a40e00f-2e95-4c27-83d9-0f7dba788b77',role:'admin'},
 {id:'a21286a7-56fd-48e4-9571-ffeacf825692',role:'admin'},
 {id:'eeab5f04-30c3-42bd-a095-58e56c814358',role:'management_viewer'},
])('keeps the queued failure visible without granting another role delivery retry access',async profile=>{
 archiveDocument.folder='Quotation';mocks.role.mockResolvedValue(profile);
 quotationReview={id:'review',supplier_document_id:archiveDocument.id,source_message_id:id,kind:'quotation',source:'supplier_email',review_stage:'approved',cycle:null,
 kevin_verified_at:'2026-12-01T05:00:00Z',fikri_verified_at:null,james_approved_at:'2026-12-01T05:01:00Z',
 compliance_document_delivery:{status:'pending',recipient:null,error:'Gateway unavailable; delivery is queued.'}};
 const html=await stream(CompanyArchive({params:Promise.resolve({company}),searchParams:Promise.resolve({folder:'Quotation'})}),()=>{});
 expect(html).toContain('Gateway unavailable; delivery is queued.');expect(html).not.toContain('>Retry email</button>');
});
it('keeps an in-flight quotation protected from a second retry action while showing its connection error',async()=>{
 archiveDocument.folder='Quotation';mocks.role.mockResolvedValue({id:'eeab5f04-30c3-42bd-a095-58e56c814358',role:'admin'});
 quotationReview={id:'review',supplier_document_id:archiveDocument.id,source_message_id:id,kind:'quotation',source:'supplier_email',review_stage:'approved',cycle:null,
 kevin_verified_at:'2026-12-01T05:00:00Z',fikri_verified_at:null,james_approved_at:'2026-12-01T05:01:00Z',
 compliance_document_delivery:{status:'sending',recipient:null,error:'Connection check in progress.'}};
 const html=await stream(CompanyArchive({params:Promise.resolve({company}),searchParams:Promise.resolve({folder:'Quotation'})}),()=>{});
 expect(html).toContain('Connection check in progress.');expect(html).not.toContain('>Retry email</button>');
});

it('displays the supplier invoice preview and correct reviewer controls without requiring a service cycle',async()=>{
 archiveDocument.folder='Invoice';
 mocks.role.mockResolvedValue({id:'7a40e00f-2e95-4c27-83d9-0f7dba788b77',role:'admin'});
 const page=()=>SupplierEmail({params:Promise.resolve({company,id})});
 const verified=await stream(page(),()=>{});
 expect(verified).toContain('Invoice PDF');expect(verified).toContain('>Verify</button>');
 expect(verified).not.toContain('agree with the quotation and price');
 quotationReview={id:'review',supplier_document_id:archiveDocument.id,source_message_id:id,kind:'supplier_document',supplier_review_folder:'Invoice',source:'supplier_email',review_stage:'james',cycle:null,
 kevin_verified_at:'2026-12-28T03:00:00Z',fikri_verified_at:null,james_approved_at:null,compliance_document_delivery:null};
 mocks.role.mockResolvedValue({id:'eeab5f04-30c3-42bd-a095-58e56c814358',role:'admin'});
 const awaiting=await stream(page(),()=>{});
 expect(awaiting).toContain('Awaiting James Approve');expect(awaiting).toContain('>Approve</button>');
});

it('displays historical documents as archive-only in folder and email and still allows opening the PDF',async()=>{
 candidates=[];
 archiveDocument.folder='Quotation';
 mocks.role.mockResolvedValue({role:'admin',id:'7a40e00f-2e95-4c27-83d9-0f7dba788b77'});
 for(const page of [CompanyArchive({params:Promise.resolve({company}),searchParams:Promise.resolve({folder:'Quotation'})}),SupplierEmail({params:Promise.resolve({company,id})})]){
  const html=await stream(page,()=>{});
  expect(html).toContain('Archived · No new approval required');expect(html).toContain('Open PDF');expect(html).not.toContain('>Verify</button>');expect(html).not.toContain('>Approve</button>');
 }
});
it('keeps an existing James review actionable even if the archived source predates cutover',async()=>{
 candidates=[];
 archiveDocument.folder='Quotation';
 mocks.role.mockResolvedValue({role:'admin',id:'eeab5f04-30c3-42bd-a095-58e56c814358'});
 quotationReview={id:'review',supplier_document_id:archiveDocument.id,source_message_id:id,kind:'quotation',source:'supplier_email',review_stage:'james',cycle:null,kevin_verified_at:'2026-12-01T05:00:00Z',fikri_verified_at:null,james_approved_at:null,compliance_document_delivery:null};
 const html=await stream(SupplierEmail({params:Promise.resolve({company,id})}),()=>{});
 expect(html).toContain('Awaiting James Approve');expect(html).toContain('>Approve</button>');
});
it('provides searchable supplier inbox, reading pane and unopened quoted conversation without dropping source text',async()=>{
 const old=email.body_text;
 email.body_text='New message.\n\nOn Sat, 10 Oct 2026 at 12:22, KLG Residence <enquiry@example.com>\nwrote:\n> Previous message.\n';
 try{
  const html=await stream(SupplierEmail({params:Promise.resolve({company,id})}),()=>{});
  expect(html).toContain('aria-label="Email inbox"');expect(html).toContain('Search emails');expect(html).toContain('Unread');
  expect(html).toContain('New message.');expect(html).toContain('<details class="supplier-quoted-history">');expect(html).toContain('Show previous conversation');expect(html).toContain('Previous message.');
  expect(html.indexOf('PDF attachments')).toBeLessThan(html.indexOf('Show previous conversation'));
 }finally{email.body_text=old;}
});

it.each([
 'Latest.\n\nOn Sat, 10 Oct 2026 at 12:22, KLG Residence <enquiry@example.com>\nwrote:\n> Old message.',
 'Latest.\r\n\r\n-----Original Message-----\r\nOld message.',
 'Latest.\nFrom: Old sender\nSent: Monday\nTo: KLG\nSubject: Older subject\nOld message.',
 'Latest.\n> Old message.\n> Further quote.',
])('keeps the entire exact message across current and collapsed history',body=>{
 const parts=splitSupplierMessage(body);
 expect(parts.current).toContain('Latest.');
 expect(parts.history).toContain('Old message.');
 expect(parts.current+parts.history).toBe(body);
});
it('does not hide ambiguous ordinary body content',()=>{
 const body='Latest.\nOn Monday we will install.\nFrom: Supplier scheduling.\nLine two.';
 expect(splitSupplierMessage(body)).toEqual({current:body,history:''});
});

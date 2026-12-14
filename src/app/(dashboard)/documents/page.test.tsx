import type { ReactNode } from "react";
import { PassThrough } from "node:stream";
import { text } from "node:stream/consumers";
import { renderToPipeableStream } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static.node";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DocumentsPage from "./page";

const mocks = vi.hoisted(() => ({
  folderLink: vi.fn(),
  from: vi.fn(), quotationSelect: vi.fn(), documentPage: vi.fn(),
  listSupplierCompanies: vi.fn(), supplierResult: vi.fn(), requireRole: vi.fn(),
}));
vi.mock("next/link", async importOriginal => {
  const { default: Link } = await importOriginal<typeof import("next/link")>();
  return {
    default: (props: React.ComponentProps<typeof Link>) => {
      mocks.folderLink(props.href, props.prefetch);
      return <Link {...props} />;
    },
  };
});
vi.mock("@/lib/auth", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: mocks.from, rpc: mocks.documentPage }) }));
vi.mock("@/lib/supplier-mail/queries", () => ({ listSupplierCompanies: mocks.listSupplierCompanies }));
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({
  prepareDocument: vi.fn(), saveDocument: vi.fn(), documentUrl: vi.fn(), deleteDocument: vi.fn(), updateDocumentCategories: vi.fn(),
}));

const file = { id: "doc-1", file_name: "Plan.pdf", size_bytes: 128, created_at: "2026-11-12", category: null, effective_category: "Other Documents" };
const firstPage = { documents: [file], counts: { "Other Documents": 1 }, total: 1, matched: 1, page: 1, pages: 1, selection: null };
const companies = [{ id: "sigma", name: "Sigma" }, { id: "mfe", name: "MFE" }, { id: "lab-testing", name: "Lab Testing" }];

beforeEach(() => {
  mocks.requireRole.mockReset().mockResolvedValue({ role: "admin" });
  mocks.documentPage.mockReset().mockResolvedValue({ data: firstPage, error: null });
  mocks.listSupplierCompanies.mockReset().mockResolvedValue(companies);
  mocks.supplierResult.mockReset().mockResolvedValue({
    data: companies.map((company, index) => ({ ...company, documents: [{ count: index }] })), error: null,
  });
  mocks.quotationSelect.mockReset().mockReturnValue({
    eq: () => ({ maybeSingle: async () => ({ data: { quotes: [{}, {}] }, error: null }) }),
  });
  mocks.from.mockReset().mockImplementation((table: string) => {
    switch (table) {
      case "supplier_mail_suppliers":
        return { select: () => ({ order: () => ({ order: mocks.supplierResult }) }) };
      case "quotation_registry":
        return { select: mocks.quotationSelect };
      case "inventory_purchase_orders":
        return { select: async () => ({ count: 5, error: null }) };
      case "billing_document_index":
        return { select: () => ({ eq: async (_column: string, kind: string) => ({ count: kind === "rental" ? 3 : 0, error: null }) }) };
      case "supplier_mail_documents":
        return { select: () => ({ eq: async (_column: string, company: string) => ({ count: 7, error: company === "mfe" ? { message: "Unable to load MFE" } : null }) }) };
      default:
        throw new Error(`Unexpected table ${table}`);
    }
  });
});
afterEach(() => { document.body.replaceChildren(); });

it("keeps every folder clickable without requesting all the destinations on page load", async () => {
  mocks.folderLink.mockClear();
  await renderPage();
  const hrefs = screen.getAllByRole("link").map(link => link.getAttribute("href"));
  expect(hrefs).toContain("/documents/suppliers/mfe");
  expect(hrefs).toContain("/documents/billing/utility");
  for (const href of hrefs) expect(mocks.folderLink).toHaveBeenCalledWith(href, false);
});

async function renderPage() {
  const { prelude } = await prerenderToNodeStream(await DocumentsPage(), { progressiveChunkSize: Number.MAX_SAFE_INTEGER });
  document.body.innerHTML = await text(prelude);
}

async function streamPage(onChunk: (html: string) => void) {
  const page = await DocumentsPage();
  return new Promise<string>((resolve, reject) => {
    let html = "";
    const output = new PassThrough();
    output.setEncoding("utf8").on("data", chunk => { html += chunk; onChunk(html); });
    output.on("end", () => resolve(html)).on("error", reject);
    const stream = renderToPipeableStream(<html><body>{page}</body></html>, {
      onShellReady: () => stream.pipe(output), onError: reject,
    });
  });
}

it("opens folder links, search and upload while files and folder counts load, then shows files independently", async () => {
  const files = Promise.withResolvers<{ data: typeof firstPage; error: null }>();
  const suppliers = Promise.withResolvers<{ data: never[]; error: null }>();
  const quotations = Promise.withResolvers<{ data: { quotes: never[] }; error: null }>();
  mocks.documentPage.mockReturnValueOnce(files.promise);
  mocks.supplierResult.mockReturnValueOnce(suppliers.promise);
  mocks.quotationSelect.mockReturnValueOnce({ eq: () => ({ maybeSingle: () => quotations.promise }) });

  let received = "";
  const rendering = streamPage(html => { received = html; });
  try {
    await vi.waitFor(() => {
      expect(received).toContain('href="/documents/quotations"');
      expect(received).toContain('href="/documents/purchase-orders"');
      expect(received).toContain('id="document-search"');
      expect(received).toContain("Choose documents");
      expect(received).toContain("Clear filters");
    });
    expect(received).not.toContain("No documents uploaded yet.");
    expect(mocks.supplierResult).toHaveBeenCalledOnce();
    expect(mocks.quotationSelect).toHaveBeenCalledWith("quotes:value->quotes");
    files.resolve({ data: firstPage, error: null });
    await vi.waitFor(() => expect(received).toContain(file.file_name));
  } finally {
    files.resolve({ data: firstPage, error: null });
    suppliers.resolve({ data: [], error: null });
    quotations.resolve({ data: { quotes: [] }, error: null });
    await rendering;
  }
});

it("keeps all business and supplier folders in order, loading all supplier counts in one lookup", async () => {
  mocks.requireRole.mockResolvedValue({ role: "management_viewer" });
  await renderPage();
  expect(screen.getByText("1 files")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
  expect(screen.queryByText("Delete")).toBeNull();
  expect(screen.getAllByRole("link").map(link => [link.querySelector("span")?.textContent, link.querySelector("strong")?.textContent])).toEqual([
    ["Check-out Batch Reports", "—"], ["Utility Reading History", "—"], ["Receipts", "—"], ["Deposit Receipts", "—"],
    ["Payment Vouchers", "—"], ["TM Unifi Payment Receipts", "—"], ["Rental", "3"], ["Utilities", "0"], ["Purchase Orders", "5"],
    ["Quotations", "2"], ["Sigma", "0"], ["MFE", "1"], ["Lab Testing", "2"], ["Fire Safety Inspections", "—"],
  ]);
  expect(mocks.from).not.toHaveBeenCalledWith("supplier_mail_documents");
  expect(mocks.listSupplierCompanies).not.toHaveBeenCalled();
});

it("shows unavailable counts separately from a confirmed empty folder", async () => {
  mocks.supplierResult.mockResolvedValueOnce({
    data: [{ ...companies[0], documents: [{ count: 0 }] }, companies[1], { ...companies[2], documents: [] }],
    error: null,
  });
  mocks.quotationSelect.mockReturnValueOnce({ eq: () => ({ maybeSingle: async () => ({ data: {}, error: null }) }) });
  await renderPage();
  for (const name of ["MFE", "Lab Testing", "Quotations"]) {
    expect(screen.getByRole("link", { name: new RegExp(name) })).toHaveTextContent("—");
  }
  expect(screen.getByRole("link", { name: /Sigma/ })).toHaveTextContent("0");
});

it("preserves legacy supplier folders and distinguishes failed counts from zero", async () => {
  mocks.supplierResult.mockResolvedValueOnce({ data: null, error: { message: "Unknown relationship" } });
  await renderPage();
  expect(screen.getByRole("link", { name: /MFE/ })).toHaveTextContent("—");
  expect(screen.getByRole("link", { name: /Lab Testing/ })).toHaveTextContent("7");
});

it.each(["cleaner", "maintenance_staff"])("skips management folders and editing controls for %s", async role => {
  mocks.requireRole.mockResolvedValue({ role });
  await renderPage();
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.documentPage).toHaveBeenCalledOnce();
  expect(mocks.listSupplierCompanies).not.toHaveBeenCalled();
  expect(screen.getByText(file.file_name)).toBeInTheDocument();
  expect(screen.getByText("Download")).toBeInTheDocument();
  if (role === "maintenance_staff") {
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /Fire Safety Inspections/ })).toHaveAttribute("href", "/documents/fire-safety-inspections");
  } else expect(screen.queryAllByRole("link")).toHaveLength(0);
  expect(screen.queryByText("Upload")).toBeNull();
});

it("keeps folder links usable if the document list fails and does not present partial data as a complete list", async () => {
  mocks.documentPage.mockResolvedValueOnce({ data: null, error: { message: "Unable to read archive" } });
  await renderPage();
  expect(mocks.documentPage).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert")).toHaveTextContent("Unable to read archive");
  expect(screen.getByRole("link", { name: /Check-out Batch Reports/ })).toBeInTheDocument();
  expect(screen.queryByText(file.file_name)).toBeNull();
  expect(screen.queryByText("No documents uploaded yet.")).toBeNull();
});

it("streams only the first page of metadata and shows archive-wide counts for more than a thousand files", async () => {
  mocks.requireRole.mockResolvedValue({ role: "cleaner" });
  const documents = Array.from({ length: 25 }, (_, index) => ({ ...file, id: `doc-${index}`, file_name: `File-${index}.pdf` }));
  mocks.documentPage.mockResolvedValueOnce({ data: { ...firstPage, documents, counts: { "Other Documents": 1001 }, total: 1001, matched: 1001, pages: 41 }, error: null });
  await renderPage();
  expect(screen.getByText("1001 files")).toBeInTheDocument();
  expect(screen.getByText("Page 1 of 41")).toBeInTheDocument();
  expect(screen.getAllByText("Download")).toHaveLength(25);
  expect(mocks.documentPage).toHaveBeenCalledExactlyOnceWith("document_library_page", expect.objectContaining({ p_page: 1, p_selection: false }));
});

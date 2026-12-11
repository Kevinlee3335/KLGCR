import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { updateDocumentCategories } from "@/app/(dashboard)/documents/actions";
import { classifyDocument } from "@/lib/document-classification";
import type { DocumentLibrary, DocumentResult, LibraryDocument } from "@/lib/document-library";
import { DocumentsPanel } from "./documents-panel";

vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock("@/app/(dashboard)/documents/actions",()=>({prepareDocument:vi.fn(),saveDocument:vi.fn(),documentUrl:vi.fn(),deleteDocument:vi.fn(),updateDocumentCategories:vi.fn()}));
const baseFiles = ["Block A Level 2 Floor Plan.pdf","Pump Manual.docx","Block D (Approved Bomba Plan) - Level 4 - 6.pdf"];
function row(name: string, i: number): LibraryDocument {
  return { id: String(i+1), file_name: name, size_bytes: 1024, created_at: "2026-10-12T00:00:00Z", category: null, effective_category: classifyDocument(name).category };
}
let files: LibraryDocument[];
function result(url = ""): DocumentResult {
  const p = new URLSearchParams(url.split("?")[1]);
  const found = files.filter(doc => {
    const meta = classifyDocument(doc.file_name);
    return (!p.get("category") || p.get("category") === doc.effective_category)
      && (!p.get("block") || meta.blocks.includes(p.get("block")!))
      && (!p.get("level") || meta.levels.includes(Number(p.get("level"))))
      && (!p.get("format") || p.get("format") === meta.format)
      && (p.get("search") || "").toLowerCase().split(/\s+/).every(w => doc.file_name.toLowerCase().includes(w));
  });
  const counts: DocumentLibrary["counts"] = {};
  for (const doc of files) counts[doc.effective_category] = (counts[doc.effective_category] ?? 0) + 1;
  const page = Number(p.get("page") || "1");
  return { error: null, data: { documents: found.slice((page-1)*25,page*25), counts, total: files.length, matched: found.length, page, pages: Math.max(1,Math.ceil(found.length/25)), selection: p.has("selection") ? found.map(d => d.id) : null } };
}
beforeEach(() => {
  files = baseFiles.map(row);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(result(url))));
  vi.mocked(updateDocumentCategories).mockReset().mockImplementation(async (ids,category) => {
    files = files.map(doc => ids.includes(doc.id) ? { ...doc, category, effective_category: category || classifyDocument(doc.file_name).category } : doc);
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

it("saves and refreshes categories and counts, keeping failed edits out of the list",async()=>{
  render(<DocumentsPanel documents={result()} canManage/>);
  fireEvent.change(screen.getByLabelText(`Category for ${baseFiles[0]}`),{target:{value:"Clinic Plans"}});
  await screen.findByText("Category saved successfully for 1 document(s).");
  expect(updateDocumentCategories).toHaveBeenCalledWith(["1"],"Clinic Plans");
  await screen.findByRole("button",{name:/Clinic Plans 1/});
  fireEvent.click(screen.getByRole("button",{name:/Clinic Plans/}));
  expect(await screen.findByText(baseFiles[0])).toBeInTheDocument();
  vi.mocked(updateDocumentCategories).mockRejectedValueOnce(new Error("Save failed"));
  fireEvent.change(screen.getByLabelText(`Category for ${baseFiles[0]}`),{target:{value:"Other Documents"}});
  await screen.findByText("Save failed");
  expect(screen.getByLabelText(`Category for ${baseFiles[0]}`)).toHaveValue("Clinic Plans");
});

it("combines category, block, level, file type and filename keywords across the archive",async()=>{
  render(<DocumentsPanel documents={result()} canManage={false}/>);
  fireEvent.click(screen.getByRole("button",{name:/Bomba Approved Plans/}));
  fireEvent.change(screen.getByLabelText("Block"),{target:{value:"D"}});
  fireEvent.change(screen.getByLabelText("Level"),{target:{value:"5"}});
  fireEvent.change(screen.getByLabelText("Search Documents"),{target:{value:"bomba D"}});
  expect(await screen.findByText(baseFiles[2])).toBeInTheDocument();
  expect(screen.queryByText(baseFiles[0])).toBeNull();
  fireEvent.change(screen.getByLabelText("File type"),{target:{value:"Excel"}});
  await screen.findByText("No matching documents.");
  fireEvent.click(screen.getByText("Clear filters"));
  expect(screen.getAllByText("Download")).toHaveLength(3);
  expect(screen.getAllByText("Preview")).toHaveLength(2);
  expect(screen.queryByText("Upload")).toBeNull();
  expect(screen.queryByText("Delete")).toBeNull();
});
it("offers management only the files selected across pages and clears selection when filtering",async()=>{
  files = Array.from({length:30},(_,i) => row(`clinic ${i+1}.pdf`,i));
  render(<DocumentsPanel documents={result()} canManage/>);
  expect(screen.getByText("Upload")).toBeInTheDocument();
  expect(screen.getAllByText("Delete")).toHaveLength(25);
  fireEvent.click(screen.getByLabelText("Select shown files"));
  fireEvent.click(screen.getByText("Next"));
  await screen.findByText("Page 2 of 2");
  expect(screen.getAllByText("Delete")).toHaveLength(5);
  expect(screen.getByText("25 selected")).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Select clinic 29.pdf"));
  expect(screen.getByText("26 selected")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("File type"),{target:{value:"PDF"}});
  await screen.findByText("0 selected");
  fireEvent.click(screen.getByText("Select all 30 matching files"));
  await screen.findByText("30 selected");
  fireEvent.change(screen.getByLabelText("Bulk category"),{target:{value:"Lift Documents"}});
  fireEvent.click(screen.getByText("Apply category"));
  await screen.findByText("Category saved successfully for 30 document(s).");
  expect(updateDocumentCategories).toHaveBeenCalledWith(files.map(doc=>doc.id),"Lift Documents");
});

it("keeps search and filters usable while the initial streamed page is pending and ignores its late response", async () => {
  const source = Promise.withResolvers<DocumentResult>();
  const chunk: typeof source.promise = Object.assign(Object.create(Promise.prototype), {
    then(resolve: (data: DocumentResult) => void, reject: (error: unknown) => void) { void source.promise.then(resolve, reject); },
  });
  await act(async () => { render(<DocumentsPanel documents={chunk} canManage/>); });
  const search = screen.getByLabelText("Search Documents");
  await act(async () => {
    fireEvent.change(search,{target:{value:"floor"}});
    fireEvent.change(screen.getByLabelText("Block"),{target:{value:"A"}});
  });
  await screen.findByText(baseFiles[0]);
  await act(async () => source.resolve(result()));
  expect(screen.queryByText(baseFiles[1])).toBeNull();
  expect(screen.getByLabelText("Search Documents")).toBe(search);
  expect(screen.getByLabelText("Block")).toHaveValue("A");
});

it("lets a failed page be retried without clearing its filters",async()=>{
  render(<DocumentsPanel documents={result()} canManage={false}/>);
  vi.mocked(fetch).mockRejectedValueOnce(new Error("temporarily unavailable"));
  fireEvent.change(screen.getByLabelText("Search Documents"),{target:{value:"pump"}});
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("Retry"));
  await waitFor(()=>expect(screen.getByText(baseFiles[1])).toBeInTheDocument());
  expect(screen.getByLabelText("Search Documents")).toHaveValue("pump");
});

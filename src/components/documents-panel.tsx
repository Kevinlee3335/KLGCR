"use client";
import { Suspense, use, useEffect, useRef, useState, type ReactNode } from "react";
import { FolderOpen, UploadCloud, Search, FileText } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { prepareDocument, saveDocument, documentUrl, deleteDocument, updateDocumentCategories } from "@/app/(dashboard)/documents/actions";
import { classifyDocument, documentCategories } from "@/lib/document-classification";
import { emptyDocumentFilters, type DocumentFilters, type DocumentResult, type LibraryDocument } from "@/lib/document-library";

const documentDateFormatter = new Intl.DateTimeFormat("en-MY",{timeZone:"Asia/Kuala_Lumpur",dateStyle:"medium"});
type LibrarySource = DocumentResult | Promise<DocumentResult> | null;

function StreamedLibraryValue({ source, children }: {
  source: Promise<DocumentResult>; children: (result: DocumentResult) => ReactNode;
}) {
  return children(use(source));
}

function LibraryValue({ source, children, pending = "…" }: {
  source: LibrarySource; children: (result: DocumentResult) => ReactNode; pending?: ReactNode;
}) {
  if (!source) return pending;
  return "then" in source ? <StreamedLibraryValue source={source}>{children}</StreamedLibraryValue> : children(source);
}

async function fetchPage(query: string, signal?: AbortSignal): Promise<DocumentResult> {
  const response = await fetch(`/api/documents/library?${query}`, { signal, cache: "no-store" });
  const result = await response.json();
  if (!response.ok || !result.data) throw new Error(result.error || "Unable to load documents.");
  return { data: result.data, error: null };
}

export function DocumentsPanel({ documents, canManage, companyFolders }: {
  documents: Exclude<LibrarySource, null>; canManage: boolean; companyFolders?: ReactNode;
}) {
  const [uploadCategory,setUploadCategory] = useState("");
  const [marked,setMarked] = useState<string[]>([]);
  const [bulkCategory,setBulkCategory] = useState("");
  const [filters,setFilters] = useState(emptyDocumentFilters);
  const [page,setPage] = useState(1);
  const [revision,setRevision] = useState(0);
  const [loaded,setLoaded] = useState<{ key: string; result: DocumentResult } | null>(null);
  const [selected,setSelected] = useState<string[]>([]);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const lastRequestedSearch = useRef("");
  const { category, block, level, format, search } = filters;
  const query = new URLSearchParams({ ...filters, page: String(page) }).toString();
  const key = `${revision}:${query}`;
  const initial = !revision && page === 1 && Object.values(filters).every(value => !value);
  const source = initial ? documents : loaded?.key === key ? loaded.result : null;
  const countsSource = source ?? loaded?.result ?? documents;
  const markedIds = new Set(marked);

  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    const delay = search && search !== lastRequestedSearch.current ? 180 : 0;
    const timer = setTimeout(async () => {
      lastRequestedSearch.current = search;
      try {
        const result = await fetchPage(query, controller.signal);
        if (!controller.signal.aborted) setLoaded({ key, result });
      } catch (error) {
        if (!controller.signal.aborted) setLoaded({ key, result: { data: null, error: error instanceof Error ? error.message : "Unable to load documents." } });
      }
    }, delay);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [initial, key, query, search]);

  function changeFilters(next: DocumentFilters) {
    setFilters(next); setPage(1); setMarked([]);
  }
  function refreshLibrary() {
    setRevision(previous => previous + 1);
  }
  async function selectMatches() {
    setBusy(true); setMessage("");
    try {
      const { data } = await fetchPage(`${query}&selection=1`);
      if (!data?.selection) throw new Error("Select up to 1,000 documents. Narrow the filters and try again.");
      setMarked(data.selection);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to select documents."); }
    finally { setBusy(false); }
  }
  async function upload() {
    const files = Array.from(input.current?.files || []);
    if (!files.length) return;
    setBusy(true); setMessage("");
    const failures: string[] = []; let count = 0;
    for (const file of files) {
      setMessage(`Uploading ${count + failures.length + 1}/${files.length}: ${file.name}`);
      try {
        const prepared = await prepareDocument(file.name,file.size);
        const result = await createClient().storage.from("system-documents").uploadToSignedUrl(prepared.path,prepared.token,file,{contentType:file.type || "application/octet-stream"});
        if (result.error) throw result.error;
        await saveDocument(prepared.id,prepared.path,file.name,uploadCategory || null); count++;
      } catch (error) { failures.push(`${file.name}: ${error instanceof Error ? error.message : "Upload failed"}`); }
    }
    setMessage(`${count} file(s) uploaded.${failures.length ? ` Failed: ${failures.join("; ")}` : ""}`);
    if (input.current) input.current.value = "";
    setSelected([]); setBusy(false); if (count) refreshLibrary();
  }
  async function changeCategories(ids: string[], value: string) {
    if (!ids.length) return;
    setBusy(true); setMessage("");
    try {
      await updateDocumentCategories(ids,value || null);
      setMarked([]); setMessage(`Category saved successfully for ${ids.length} document(s).`); refreshLibrary();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to save category."); }
    finally { setBusy(false); }
  }
  async function open(doc: LibraryDocument, download: boolean) {
    const tab = window.open("about:blank","_blank");
    setBusy(true);
    try { const url = await documentUrl(doc.id,download); if (tab) { tab.opener = null; tab.location.href = url; } else window.location.href = url; }
    catch (error) { tab?.close(); setMessage(error instanceof Error ? error.message : "Unable to open file."); }
    finally { setBusy(false); }
  }
  async function remove(doc: LibraryDocument) {
    if (!window.confirm(`Delete ${doc.file_name}?`)) return;
    setBusy(true);
    try { await deleteDocument(doc.id); setMarked(previous => previous.filter(id => id !== doc.id)); setMessage("Document deleted."); refreshLibrary(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Unable to delete file."); }
    finally { setBusy(false); }
  }
  return <div className="documents-panel">
    <div className="documents-heading"><div><span className="documents-eyebrow">FILE CENTER</span><h2>Your documents, in one place.</h2><p>Browse by category, block and level, or search across all documents.</p></div><span className="documents-count"><FolderOpen size={20}/><Suspense fallback="…"><LibraryValue source={countsSource}>{({ data }) => data ? `${data.total} files` : "—"}</LibraryValue></Suspense></span></div>
    {canManage && <section className="documents-upload-card"><div className="documents-upload-icon"><UploadCloud size={30}/></div><div className="documents-upload-copy"><h3>Upload Documents</h3><p>Keep the original filename. Multiple files · Up to 50 MB each</p><small>PDF, images, Word, Excel and CAD drawings</small></div><div className="document-upload"><label className="documents-category-label">Upload category<select value={uploadCategory} disabled={busy} onChange={event => setUploadCategory(event.target.value)}><option value="">Auto-detect from filename</option>{documentCategories.map(item => <option key={item}>{item}</option>)}</select></label><input className="documents-file-input" id="documents-files" ref={input} type="file" multiple aria-label="Choose documents" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt,.dwg,.dxf" disabled={busy} onChange={event => setSelected(Array.from(event.target.files || []).map(file => file.name))}/><label className={`documents-choose${busy ? " is-disabled" : ""}`} htmlFor="documents-files">Choose files</label><button className="button primary" onClick={upload} disabled={busy || !selected.length}>{busy ? "Please wait…" : "Upload"}</button></div>{selected.length > 0 && <div className="documents-selected">{selected.length} selected · {selected.join(" · ")}</div>}</section>}
    {message && <p className="documents-message" role="status">{message}</p>}
    <nav className="documents-categories" aria-label="Document categories">
      {companyFolders}
      {["All Documents", ...documentCategories].map(item => <button key={item} type="button" disabled={busy} aria-pressed={(category || "All Documents") === item} onClick={() => changeFilters({...filters,category: item === "All Documents" ? "" : item})}>
        <FolderOpen size={20}/><span>{item}</span><strong><Suspense fallback="…"><LibraryValue source={countsSource}>{({ data }) =>
          !data ? "—" : item === "All Documents" ? data.total : data.counts[item] ?? 0
        }</LibraryValue></Suspense></strong></button>)}

    </nav>
    <div className="documents-filters">
      <label>Block<select disabled={busy} value={block} onChange={event => changeFilters({...filters,block: event.target.value})}><option value="">All Blocks</option>{["A","B","C","D"].map(item => <option key={item} value={item}>Block {item}</option>)}</select></label>
      <label>Level<select disabled={busy} value={level} onChange={event => changeFilters({...filters,level: event.target.value})}><option value="">All Levels</option>{Array.from({length:8},(_,i) => <option key={i+1} value={i+1}>Level {i+1}</option>)}<option value="roof">Roof / Motor Room</option></select></label>
      <label>File type<select disabled={busy} value={format} onChange={event => changeFilters({...filters,format: event.target.value})}><option value="">All File Types</option>{["PDF","Excel","Images","Word","CAD","Other"].map(item => <option key={item}>{item}</option>)}</select></label>
      <button className="button secondary" disabled={busy} onClick={() => changeFilters(emptyDocumentFilters)}>Clear filters</button>
    </div>
    <section className="documents-library"><div className="documents-toolbar"><div><h3>{category || "All Documents"}</h3><p><Suspense fallback="…"><LibraryValue source={source}>{({ data }) => data && `${data.matched} of ${data.total} document(s)`}</LibraryValue></Suspense></p></div><div className="documents-search"><Search size={20}/><label className="documents-sr-only" htmlFor="document-search">Search Documents</label><input id="document-search" type="search" placeholder="Search filename, e.g. Block A floor plan" disabled={busy} value={search} onChange={event => changeFilters({...filters,search: event.target.value})}/></div></div>
    <Suspense fallback={<p className="subtle" role="status">Loading documents…</p>}><LibraryValue source={source} pending={<p className="subtle" role="status">Loading documents…</p>}>{({ data, error }) => {
      if (!data) return <div className="card" role="alert">Unable to load documents: {error} <button className="button" onClick={refreshLibrary}>Retry</button></div>;
      const visible = data.documents;
      return <>{canManage && <div className="documents-bulk"><label><input type="checkbox" disabled={busy || !visible.length} checked={visible.length > 0 && visible.every(doc => markedIds.has(doc.id))} onChange={event => {
        const ids = new Set(marked); for (const doc of visible) { if (event.target.checked) ids.add(doc.id); else ids.delete(doc.id); }
        if (ids.size <= 1000) setMarked([...ids]); else setMessage("Select up to 1,000 documents at a time.");
      }}/> Select shown files</label>{data.matched > visible.length && data.matched <= 1000 && <button className="button" disabled={busy} onClick={selectMatches}>Select all {data.matched} matching files</button>}<span>{marked.length} selected</span>{marked.length > 0 && <button className="button" disabled={busy} onClick={() => setMarked([])}>Clear selection</button>}<select aria-label="Bulk category" value={bulkCategory} disabled={busy} onChange={event => setBulkCategory(event.target.value)}><option value="">Auto-detect from filename</option>{documentCategories.map(item => <option key={item}>{item}</option>)}</select><button className="button" disabled={busy || !marked.length} onClick={() => changeCategories(marked,bulkCategory)}>Apply category</button></div>}
    <div className="document-list">{visible.map(doc => <article className="document-row" key={doc.id}><div className="document-info">{canManage && <input type="checkbox" aria-label={`Select ${doc.file_name}`} disabled={busy || (!markedIds.has(doc.id) && marked.length >= 1000)} checked={markedIds.has(doc.id)} onChange={event => setMarked(previous => event.target.checked ? [...previous,doc.id] : previous.filter(id => id !== doc.id))}/>}<span className="document-file-icon"><FileText size={24}/></span><div><strong>{doc.file_name}</strong><small>{doc.effective_category} · {classifyDocument(doc.file_name).format}</small><small>{(doc.size_bytes / 1024 / 1024).toFixed(2)} MB · {documentDateFormatter.format(new Date(doc.created_at))}</small></div></div><div className="document-actions">{canManage && <select aria-label={`Category for ${doc.file_name}`} disabled={busy} value={doc.category || ""} onChange={event => changeCategories([doc.id],event.target.value)}><option value="">Auto-detect category</option>{documentCategories.map(item => <option key={item}>{item}</option>)}</select>}{ /\.(pdf|png|jpe?g|webp)$/i.test(doc.file_name) && <button className="button secondary" disabled={busy} onClick={() => open(doc,false)}>Preview</button>}<button className="button secondary" disabled={busy} onClick={() => open(doc,true)}>Download</button>{canManage && doc.effective_category !== "Check-out Batch Reports" && <button className="button danger" disabled={busy} onClick={() => remove(doc)}>Delete</button>}</div></article>)}</div>
    {data.pages > 1 && <nav className="documents-bulk" aria-label="Document pages">
      <button type="button" className="button secondary" disabled={busy || data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
      <span>Page {data.page} of {data.pages}</span>
      <button type="button" className="button secondary" disabled={busy || data.page >= data.pages} onClick={() => setPage(data.page + 1)}>Next</button>
    </nav>}
    {!visible.length && <div className="documents-empty"><span><FolderOpen size={36}/></span><h3>{data.total ? "No matching documents." : "No documents uploaded yet."}</h3><p>{data.total ? "Try another keyword or clear the filters." : canManage ? "Choose your files above to add the first document." : "Uploaded documents will appear here."}</p></div>}</>;
    }}</LibraryValue></Suspense></section>
  </div>;
}

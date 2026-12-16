import { parseCheckoutPdfDetailHeading, parseCheckoutPdfPages, type CheckoutPdfPage, type CheckoutPdfRoom } from "./checkout-pdf-parser";
import { containsCheckoutDfReportContent, isCheckoutPmReportPage, parseCheckoutPmHeader } from "./checkout-pm-pdf-parser";

/** The exact one-based pages of independently extractable original room reports.
 * An absent key means the room cannot safely be separated (e.g. the original
 * DF report starts the next room on the same page). Never infer page ranges
 * from a finding's pageNumber alone: the appendix/evidence may span pages. */
export type CheckoutPdfRoomPages = Record<string, number[]>;
const key = (room: Pick<CheckoutPdfRoom, "blockCode" | "roomNo">) => `${room.blockCode}:${room.roomNo}`;
const clean = (text: string) => text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const identity = (block: string, room: string) => `${block.toUpperCase()}:${clean(room).replace(/[ -]/g, "").toUpperCase()}`;

function hasExactDefects(room: CheckoutPdfRoom, extracted: CheckoutPdfRoom) {
  // Keep the original reported dates, aliases, notes, and conflict history.
  // A source summary or continuation lost in the extract must not silently
  // change the original finding or metadata. Compare independently reparsed
  // rows, ignoring reviewReason (cross-room duplicate warnings can differ).
  const sourceRecords = (r: CheckoutPdfRoom) => r.defects.map(d => {
    const { reviewReason: _review, needsReview: _needsReview, ...original } = d;
    return JSON.stringify(original);
  }).sort();
  return key(room) === key(extracted) && JSON.stringify(sourceRecords(room)) === JSON.stringify(sourceRecords(extracted));
}

export function buildCheckoutPdfRoomPages(pages: readonly CheckoutPdfPage[], parsedRooms: readonly CheckoutPdfRoom[]): CheckoutPdfRoomPages {
  const ordered = [...pages].sort((a,b)=>a.pageNumber-b.pageNumber);
  if (!ordered.length || ordered.some((page,i)=>page.pageNumber !== i+1)) return {};
  if (ordered.some(page=>isCheckoutPmReportPage(page.lines))) {
    if (ordered.some(page=>containsCheckoutDfReportContent(page.lines))) return {};
    // A validated PM upload has unique authoritative room / inspection
    // headers, with every following physical page belonging to that room
    // until the next complete header; local item/photo numbers restart.
    const result: CheckoutPdfRoomPages = {};
    const parsed = new Map(parsedRooms.map(room=>[key(room),room]));
    const headerIds = new Set<string>();
    const inspections = new Set<string>();
    let active: ReturnType<typeof parseCheckoutPmHeader> = null;
    for (const page of ordered) {
      if (isCheckoutPmReportPage(page.lines)) {
        // A complete PM header starts an original physical page; non-running
        // text before that title could be another room's continuation.
        const firstTitle=page.lines.findIndex(line=>isCheckoutPmReportPage([line]));
        if (page.lines.slice(0,firstTitle).some(line=>{
          const text=clean(line.text);
          return text && !/^(?:https?:\/\/|\d+\s*\/\s*\d+$)/i.test(text)
            && !/Sistem Pemeriksaan Bilik\s*$/i.test(text) && !/^SEKSYEN FASILITI$/i.test(text);
        })) return {};
        active = parseCheckoutPmHeader(page.lines);
        if (!active) return {};
        const roomKey = identity(active.blockCode,active.roomNo);
        if (headerIds.has(roomKey) || inspections.has(active.inspectionId)) return {};
        headerIds.add(roomKey); inspections.add(active.inspectionId);
        const room = parsed.get(roomKey);
        if (room?.defects.every(defect=>defect.inspectionId === active?.inspectionId)) result[roomKey]=[];
      }
      if (!active) return {};
      result[identity(active.blockCode,active.roomNo)]?.push(page.pageNumber);
    }
    // Do not attach unmatched findings to an adjacent room.
    for (const room of parsedRooms) {
      const roomPages = result[key(room)];
      if (!roomPages || room.defects.some(defect=>!roomPages.includes(defect.pageNumber))) delete result[key(room)];
    }
    return result;
  }

  // A DF extract may omit the report-wide summary, but needs its complete
  // individual room section (header/table, detail and all continuations). Mark
  // every page's owners before looking at pending selections. Recognize room
  // boundaries by the same original location fields used by reconciliation,
  // never by English titles or source filenames.
  const owners = new Map<number, Set<string>>();
  const outside = "outside-room-section";
  let active: string | undefined;
  let preHeaderPages: number[] = [];
  const mark = (n: number, owner: string) => {
    const existing=owners.get(n) || new Set<string>();
    existing.add(owner); owners.set(n,existing);
  };
  const running = (text: string) => /^(?:https?:\/\/|\d+\s*\/\s*\d+$)/i.test(text)
    || /Sistem Pemeriksaan Bilik\s*$/i.test(text) || /^SEKSYEN FASILITI$/i.test(text);
  for (const page of ordered) {
    for (let i=0;i<page.lines.length;i++) {
      const text=clean(page.lines[i].text);
      if (!text || running(text)) continue;
      if (/^REKOD KEROSAKAN BILIK\b/i.test(text)) {
        if(preHeaderPages.length) return {};
        active=undefined;
        preHeaderPages=[page.pageNumber];
        continue;
      }
      const location=text.match(/^Bilik\s+(.+?)\s+Blok\s*\/\s*Aras\s+(?:Blok\s+)?([A-Z0-9]+)\s*\/\s*Aras\s+(.+)$/i);
      if(location) {
        active=identity(location[2],location[1]);
        for(const n of preHeaderPages) mark(n,active);
        preHeaderPages=[];
        mark(page.pageNumber,active);
        continue;
      }
      if(/^RINGKASAN MENGIKUT BILIK\b/i.test(text)) {
        if(preHeaderPages.length) return {};
        active=undefined;
        mark(page.pageNumber,outside);
        continue;
      }
      let detail=parseCheckoutPdfDetailHeading(text);
      if(!detail && /^DF[-\u2010-\u2014]\d{4}[-\u2010-\u2014]\d+\s+[\u2013\u2014-]\s+/i.test(text)) {
        detail=parseCheckoutPdfDetailHeading(`${text} ${clean(page.lines[i+1]?.text||"")}`);
      }
      if(detail && identity(detail.blockCode,detail.roomNo)!==active) mark(page.pageNumber,identity(detail.blockCode,detail.roomNo));
      if(preHeaderPages.length) {
        if(!preHeaderPages.includes(page.pageNumber)) preHeaderPages.push(page.pageNumber);
        continue;
      }
      mark(page.pageNumber,active || outside);
    }
    // An image-only continuation belongs to its preceding room too. No own
    // text here is NOT proof it can be dropped.
    if(!owners.has(page.pageNumber)) {
      if(preHeaderPages.length) {
        if(!preHeaderPages.includes(page.pageNumber)) preHeaderPages.push(page.pageNumber);
      } else mark(page.pageNumber,active || outside);
    }
  }
  if(preHeaderPages.length) return {};

  const result: CheckoutPdfRoomPages = {};
  for(const room of parsedRooms) {
    const roomKey=key(room);
    const section=ordered.filter(page=>owners.get(page.pageNumber)?.has(roomKey));
    // Including a page with a second room would export already-processed rows
    // as if pending. Removing it would truncate the pending room instead.
    if(!section.length || section.some(page=>owners.get(page.pageNumber)?.size!==1)
      || room.defects.some(defect=>!section.some(page=>page.pageNumber===defect.pageNumber))) continue;
    const reparsed=parseCheckoutPdfPages(section);
    if(reparsed.blockingErrors.length || reparsed.skippedRooms.length || reparsed.rooms.length!==1
      || !hasExactDefects(room,reparsed.rooms[0])) continue;
    result[roomKey]=section.map(page=>page.pageNumber);
  }
  return result;
}

/** Extraction already associates every decoded evidence photo with its
 * original room and physical page. Independently reconcile those known photo
 * pages against our textual boundaries. In an ambiguous layout, invalidate
 * both sides rather than omit evidence or include another room's photos. */
export function restrictCheckoutPdfRoomPagesByEvidence(roomPages: CheckoutPdfRoomPages, photoPagesByRoom: CheckoutPdfRoomPages): CheckoutPdfRoomPages {
  const result = {...roomPages};
  const owners = new Map<number, Set<string>>();
  for(const [room,pages] of Object.entries(roomPages)) for(const n of pages) {
    const set=owners.get(n)||new Set<string>(); set.add(room); owners.set(n,set);
  }
  for(const [room,pages] of Object.entries(photoPagesByRoom)) for(const n of pages) {
    if(roomPages[room] && !roomPages[room].includes(n)) delete result[room];
    for(const owner of owners.get(n)||[]) if(owner!==room) {
      delete result[owner]; delete result[room];
    }
  }
  return result;
}

/** Browser-local; no request, upload, rasterized replacement or edited form.
 * Preserve original complete pages; fail rather than downloading a partial
 * report when any requested room cannot be extracted safely. */
export async function createCheckoutPendingPdf(file: File, roomPages: CheckoutPdfRoomPages, roomKeys: readonly string[]): Promise<Blob> {
  if(!roomKeys.length || !file.size) throw new Error("No pending room PDFs are available.");
  const requested=new Set<number>();
  for(const room of new Set(roomKeys)) {
    const pages=Object.hasOwn(roomPages,room) ? roomPages[room] : undefined;
    if(!pages?.length || pages.some(n=>!Number.isSafeInteger(n) || n<1)) {
      throw new Error("The pending rooms cannot be safely separated from this original PDF. Download the original report for review instead.");
    }
    for(const n of pages) {
      if(requested.has(n)) throw new Error("Pending rooms share an original PDF page. Keep the original report for review.");
      requested.add(n);
    }
  }
  // Lazily load the existing PDF library only when an administrator clicks
  // Download. Avoid touching the original File while parsing/saving rooms.
  const { PDFDocument }=await import("pdf-lib");
  const source=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false});
  const ordered=[...requested].sort((a,b)=>a-b);
  const total=source.getPageCount();
  if(ordered.some(n=>n>total)) throw new Error("The source PDF no longer matches its original page boundaries. Read it again.");
  // If all source pages were requested, return the exact original bytes.
  if(ordered.length===total) return file.slice(0,file.size,"application/pdf");
  const output=await PDFDocument.create();
  const copied=await output.copyPages(source,ordered.map(n=>n-1));
  copied.forEach(page=>output.addPage(page));
  const bytes=await output.save();
  return new Blob([new Uint8Array(bytes)],{type:"application/pdf"});
}

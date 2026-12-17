/** Parser for one or more complete UTMSPACE rooms' original PM checklists (not a DF report).
 * Checklist rows, source IDs and appendix cards are independent evidence; do not
 * manufacture DF numbers or infer an unchecked / completed repair. */
import type {
  CheckoutPdfDefect, CheckoutPdfLine, CheckoutPdfPage, CheckoutPdfParseResult, CheckoutPdfTranslation,
} from "./checkout-pdf-parser";
import { getCheckoutPdfConfirmedFinding, CHECKOUT_PDF_UNCONFIRMED_PM_NOTE } from "./checkout-pdf-confirmed-findings";

export type CheckoutPmPosition = CheckoutPdfLine & { width?: number };
export type CheckoutPmPhotoCard = {
  number: number;
  itemNo: number;
  originalItem: string;
  originalFinding: string;
  xMin: number;
  xMax: number;
  y: number;
};
export type CheckoutPmHeader = {
  inspectionId: string;
  blockCode: string;
  roomNo: string;
  level: string;
  inspectionDate: string;
};

const clean = (value: string) => value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const normalized = (value: string) => clean(value).toLowerCase();
const titlePattern = /^CHECKLIST PREVENTIVE MAINTENANCE BILIK ASRAMA$/i;
const reportHeading = /^(?:REKOD TINDAKAN PEMBETULAN|LAMPIRAN GAMBAR|Catatan\s*:|Disediakan oleh|Nota\s*:)/i;
const isFooter = (text: string) => /^(?:https?:\/\/|\d{1,2}\/\d{1,2}\/\d{2,4},)|Sistem Pemeriksaan Bilik\s*$/i.test(text);
const itemNumber = "[1-9]\\d{0,2}";
const photoRefPattern = /\[Gambar\s+(\d+)\]/gi;

export function isCheckoutPmReportPage(lines: readonly CheckoutPdfLine[]) {
  return lines.some(line => titlePattern.test(clean(line.text)));
}
function isoDate(value: string) {
  const m = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return undefined;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const date = new Date(iso + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : undefined;
}
export function parseCheckoutPmHeader(lines: readonly CheckoutPdfLine[]): CheckoutPmHeader | null {
  const values = lines.map(line => clean(line.text));
  // Read only the structured header fields, never filename or summary text.
  const blockMatches = values.map(line => line.match(/^Blok\s*\/\s*Bangunan\s+Blok\s+([A-Z0-9]+)\s+Aras\s+(\d+)$/i)).filter(Boolean);
  const roomMatches = values.map(line => line.match(/^No\.\s*Bilik\s+([A-Z]\s*-?\s*\d{3,4})\s+Kapasiti\s+\d+$/i)).filter(Boolean);
  const refMatches = values.map(line => line.match(/^No\.\s*Rujukan\s+(PM-\d{4}-\d{4,8})$/i)).filter(Boolean);
  const dateMatches = values.map(line => line.match(/^Tarikh Pemeriksaan\s+(\d{2}\/\d{2}\/\d{4})(?:\s+Pemeriksa\s*\/\s*PIC\b.*)?$/i)).filter(Boolean);
  if (blockMatches.length !== 1 || roomMatches.length !== 1 || refMatches.length !== 1 || dateMatches.length !== 1) return null;
  const inspectionDate = isoDate(dateMatches[0]![1]);
  if (!inspectionDate) return null;
  return {
    inspectionId: refMatches[0]![1].toUpperCase(),
    blockCode: blockMatches[0]![1].toUpperCase(),
    roomNo: roomMatches[0]![1].replace(/[\s-]/g, "").toUpperCase(),
    level: blockMatches[0]![2],
    inspectionDate,
  };
}
export const checkoutPmItemSourceId = (inspectionId: string, number: number) => `${inspectionId}-ITEM-${number}`;

/** Appendix headings occupy independent cards at the same vertical coordinate.
 * Retain x boundaries to prevent left/right photos from being swapped. */
export function parseCheckoutPmPhotoCards(positions: readonly CheckoutPmPosition[], pageWidth: number): CheckoutPmPhotoCard[] {
  const rows: { y: number; items: CheckoutPmPosition[] }[] = [];
  for (const pos of [...positions].filter(pos => pos.text.trim()).sort((a,b) => b.y-a.y || a.x-b.x)) {
    const row = rows[rows.length-1];
    if (row && Math.abs(row.y-pos.y) <= 1.5) row.items.push(pos);
    else rows.push({ y: pos.y, items: [pos] });
  }
  const cards: CheckoutPmPhotoCard[] = [];
  for (const row of rows) {
    const items = row.items.sort((a,b) => a.x-b.x);
    const starts = items.flatMap((item, i) => /^Gambar\s+\d+\b/i.test(clean(item.text)) ? [i] : []);
    for (let i=0; i<starts.length; i++) {
      const start=starts[i];
      const heading=clean(items.slice(start, starts[i+1] ?? items.length).map(item=>item.text).join(" "));
      const match=heading.match(/^Gambar\s+(\d+)\s+[\u2013\u2014-]\s+Bil\.\s*(\d+)\s*:\s*(.+)$/i);
      if (!match) continue;
      cards.push({ number:Number(match[1]), itemNo:Number(match[2]), originalItem:clean(match[3]), originalFinding:"", xMin:items[start].x, xMax:pageWidth, y:row.y });
    }
  }
  for (const card of cards) {
    // Include other card columns below this row as well, for lone cards on the last row.
    const nextX = cards.map(other => other.xMin).filter(x=>x>card.xMin+40).sort((a,b)=>a-b)[0];
    card.xMax = nextX ?? pageWidth;
    const following = rows.filter(row => row.y<card.y && row.y>=card.y-45);
    for (const row of following) {
      const text=clean(row.items.filter(item=>item.x>=card.xMin-2 && item.x<card.xMax-2).map(item=>item.text).join(" "));
      const finding=text.match(/^Penemuan\s*:\s*(.*)$/i);
      if (finding) { card.originalFinding=clean(finding[1]); break; }
    }
  }
  return cards;
}

type Row = {
  number: number; item: string; status: "OK" | "Not OK" | "N/A"; owner: string; action: string;
  finding: string; findingStarted: boolean; pageNumber: number; y: number;
};
type Translate = (item: string, finding: string, room: string) => CheckoutPdfTranslation;

type PmOwner = NonNullable<CheckoutPdfDefect["pmSourceResponsibility"]>;
type CorrectionRow = NonNullable<CheckoutPdfDefect["pmCorrectionReference"]> & { ordinal: number; item: string; finding: string };

/** Only accept the original PM action-register layout for *new* source
 * defects: exact row tail (date, no completion date, Baru), real DF number,
 * and original PIC matching the checklist owner. Any ambiguity is rejected.
 * Physical line-wrap is retained in the raw source, then reconciled here. */
function parseNewPmCorrectionRows(lines: readonly {text:string;pageNumber:number;y:number}[]): CorrectionRow[] | null {
  const content=lines.filter(line=>!/^Bil\.\s+Item\s*\/\s*Penemuan\s+Tindakan(?: Pembetulan)?\s+PIC\s+Tarikh(?: Aduan)?\s+Tarikh(?: Siap)?\s+Verification$/i.test(line.text)
    && !/^Pembetulan Aduan Siap$/i.test(line.text));
  if(content.length===1 && /^Tiada$/i.test(content[0].text)) return [];
  if(!content.length) return null;
  const rows:CorrectionRow[]=[];
  let active:{ordinal:number;item:string;pic:string;date:string;pageNumber:number;y:number;parts:string[]}|undefined;
  const finish=()=>{
    if(!active) return true;
    let pic=active.pic;
    const parts=[...active.parts];
    if(pic==="K-"){
      // Narrowly accommodate the observed UTM export's two-line K-/Hotel.
      if(!parts[0]?.endsWith(" Hotel")) return false;
      parts[0]=parts[0].slice(0,-6); pic="K-Hotel";
    }
    // DF references themselves can wrap mid-number; join only this literal tail.
    const joined=clean(parts.join(" ")).replace(/(DF-\d{4}-)\s+(\d{4,8}\))/g,"$1$2");
    const detail=joined.match(/^(.+?)\s+\((DF-\d{4}-\d{4,8})\)$/);
    const date=isoDate(active.date);
    if(!detail || !date || rows.some(row=>row.sourceId===detail[2])) return false;
    rows.push({
      ordinal:active.ordinal,item:active.item,finding:clean(detail[1]),sourceId:detail[2],reportedDate:date,
      sourceStatus:"Baru",pageNumber:active.pageNumber,y:active.y,
      ...(pic?{pic:pic as PmOwner}:{}),
    });
    return true;
  };
  for(const line of content){
    const row=line.text.match(/^([1-9]\d{0,2})\s+(.+?)\s+(?:(K-Hotel|K-|UTMSPACE)\s+)?(\d{2}\/\d{2}\/\d{4})\s+-\s+Baru$/);
    if(row){
      if(!finish() || Number(row[1])!==rows.length+1) return null;
      active={ordinal:Number(row[1]),item:clean(row[2]),pic:row[3]||"",date:row[4],pageNumber:line.pageNumber,y:line.y,parts:[]};
    } else {
      // Not a recognised row start: only accept a finding continuation,
      // which must later match the exact checklist item, owner and finding.
      if(!active || /^[1-9]\d{0,2}\s/.test(line.text)) return null;
      active.parts.push(line.text);
    }
  }
  return finish() && rows.length ? rows : null;
}
function pmTranslate(item: string, finding: string, room: string, translate: Translate): CheckoutPdfTranslation {
  const id = normalized(item), condition = normalized(finding);
  // Exact context-specific wording; preserve Malay separately. Extra PM variants
  // need human English confirmation before they create work.
  // PM-only exact equivalents of already approved wording. In particular the
  // two floor phrases express ordinary dirt, not an additional defect; retain
  // their intensity/recurrence in the original source and in mandatory review.
  if (id === "kebersihan lantai" && ["masih kotor","sangat kotor"].includes(condition)) {
    const qualifier=condition==="masih kotor"?"still dirty":"very dirty";
    return { description:"Floor dirty",title:`Floor dirty ${room}`,needsReview:true,reviewReason:`Source specifies ${qualifier}; confirm the original PM finding and English wording.` };
  }
  const wording = id === "sinki" && condition === "air perlahan" ? "Low water pressure"
    : id === "bau pengudaraan" && condition === "masih hapak" ? "Room still smells musty"
    : id === "kebersihan dinding" && condition === "masih berkulat" ? "Wall still moldy"
    : id === "tandas" && condition === "lampu rosak" ? "Toilet light not working"
    : id === "kebersihan lantai" && condition === "basah / bocor" ? "Floor wet / leaking"
    : id === "kebersihan siling" && condition === "siling berair" ? "Ceiling wet"
    : id === "almari" && condition === "almari berkulat" ? "Wardrobe moldy" : "";
  return wording ? { description:wording, title:`${wording} ${room}`, needsReview:true, reviewReason:"Confirm this English wording against the original PM finding." }
    : translate(item,finding,room);
}
/** A legacy DF summary/detail is not a continuation of a PM checklist. */
export function containsCheckoutDfReportContent(lines: readonly CheckoutPdfLine[]) {
  return lines.some(line => /^(?:REKOD KEROSAKAN BILIK|RINGKASAN MENGIKUT BILIK|BUTIRAN\s*&\s*BUKTI PEMBAIKAN)\b|^DF[-\u2010-\u2014]\d{4}[-\u2010-\u2014]\d+\s*[-\u2010-\u2014]/i.test(clean(line.text)));
}

/** Partition a combined PM PDF by the authoritative headers, never by a
 * filename, a previous room's findings, or the restarting item/photo numbers.
 * Keep physical PDF page numbers intact throughout parsing and provenance. */
export function parseCheckoutPmReport(pages: CheckoutPdfPage[], translate: Translate): CheckoutPdfParseResult {
  const errors = new Set<string>(), warnings = new Set<string>();
  const rooms: CheckoutPdfParseResult["rooms"] = [];
  const result = (): CheckoutPdfParseResult => ({ rooms, skippedRooms:[], warnings:[...warnings], blockingErrors:[...errors] });
  const ordered = [...pages].sort((a,b)=>a.pageNumber-b.pageNumber);
  if (ordered[0]?.pageNumber!==1 || !isCheckoutPmReportPage(ordered[0].lines) || ordered.some(page=>containsCheckoutDfReportContent(page.lines))) {
    errors.add("Upload complete original PM room checklists; do not mix PM and DF reports.");
    return result();
  }
  const sections: {header: CheckoutPmHeader; pages: CheckoutPdfPage[]}[] = [];
  const roomIds = new Set<string>(), inspectionIds = new Set<string>();
  for (const page of ordered) {
    if (isCheckoutPmReportPage(page.lines)) {
      const header = parseCheckoutPmHeader(page.lines);
      if (!header) {
        errors.add(`Page ${page.pageNumber}: the PM room header, inspection date or reference is missing or inconsistent.`);
        return result();
      }
      const identity = `${header.blockCode}/${header.roomNo}`;
      if (roomIds.has(identity)) {
        errors.add(`${header.roomNo}: duplicate PM room header in this upload. Include only one inspection per room.`);
        return result();
      }
      if (inspectionIds.has(header.inspectionId)) {
        errors.add(`${header.inspectionId}: duplicate PM inspection reference in this upload.`);
        return result();
      }
      roomIds.add(identity); inspectionIds.add(header.inspectionId);
      sections.push({header, pages:[]});
    }
    sections[sections.length-1].pages.push(page);
  }
  const dfReferences = new Set<string>();
  for (const section of sections) {
    const parsed = parseCheckoutPmRoom(section.pages, section.header, translate);
    for (const room of parsed.rooms) for (const defect of room.defects) {
      const ref=defect.pmCorrectionReference?.sourceId;
      if(ref && dfReferences.has(ref)) errors.add(`${room.roomNo}: duplicate DF action-register reference ${ref} in this upload.`);
      if(ref) dfReferences.add(ref);
    }
    rooms.push(...parsed.rooms);
    parsed.warnings.forEach(warning=>warnings.add(warning));
    parsed.blockingErrors.forEach(error=>errors.add(error));
  }
  return result();
}

/** Keep all reconciliation and review gates scoped to one original room. */
function parseCheckoutPmRoom(pages: CheckoutPdfPage[], header: CheckoutPmHeader, translate: Translate): CheckoutPdfParseResult {
  const errors = new Set<string>(), warnings:string[] = [];
  const result = (rooms: CheckoutPdfParseResult["rooms"] = []): CheckoutPdfParseResult => ({
    rooms, skippedRooms:[], warnings, blockingErrors:[...errors],
  });
  if (!/^[AB]$/.test(header.blockCode) || !/^[AB]\d{3,4}$/.test(header.roomNo) || header.roomNo[0]!==header.blockCode || header.roomNo[1]!==header.level) {
    errors.add(`The PM Block / Level / Room header does not match the supported A/B room format: ${header.blockCode} / ${header.level} / ${header.roomNo}.`);
    return result();
  }
  const room=header.roomNo;
  const rows: Row[]=[];
  let active:Row|undefined, section:"header"|"summary"|"checklist"|"correction"|"note"|"other"="header";
  const summaries = new Map<PmOwner,{count:number;items:string[]}>();
  let summaryOwner: PmOwner | undefined;
  const notes:{ text:string; pageNumber:number; y:number }[]=[];
  const correction:{text:string;pageNumber:number;y:number}[]=[];
  const finish=()=>{ if(active) rows.push(active); active=undefined; };
  for (const page of pages) {
    for (const line of page.lines) {
      const text=clean(line.text);
      if (!text || isFooter(text)) continue;
      if (/^RINGKASAN TINDAKAN MENGIKUT PIHAK BERTANGGUNGJAWAB$/i.test(text)) { finish(); section="summary"; continue; }
      if (/^[A-Z]\.\s+.+/.test(text)) { finish(); section="checklist"; continue; }
      if (/^REKOD TINDAKAN PEMBETULAN$/i.test(text)) { finish(); section="correction"; continue; }
      if (/^SEMAKAN INVENTORI BILIK \(KUANTITI\)$/i.test(text)) { finish(); section="other"; continue; }
      if (/^Catatan\s*:/i.test(text)) { finish(); section="note"; const note=clean(text.replace(/^Catatan\s*:\s*/i,"")); notes.push({ text:note,pageNumber:page.pageNumber,y:line.y }); continue; }
      if(reportHeading.test(text)) { finish(); section="other"; continue; }
      if(section==="summary"){
        const count=text.match(/^(K-Hotel|UTMSPACE)\s+(\d+)\b\s*(.*)$/i);
        if(count){
          summaryOwner=normalized(count[1])==="k-hotel"?"K-Hotel":"UTMSPACE";
          if(summaries.has(summaryOwner)) errors.add(`${room}: duplicated ${summaryOwner} summary responsibility.`);
          summaries.set(summaryOwner,{count:Number(count[2]),items:count[3]?[count[3]]:[]});
        } else if(/^\d+\.\s+/.test(text) && summaryOwner) summaries.get(summaryOwner)!.items.push(text);
        else if(!/^(?:Pihak Bil\. (?:item )?Item\s*\/\s*Penemuan|item)$/i.test(text)) {
          errors.add(`${room}: unrecognised summary responsibility or finding: ${text}.`);
        }
        continue;
      }
      if(section==="note"){ const note=notes[notes.length-1]; if(note) note.text=clean(note.text+" "+text); continue; }
      if(section==="correction"){
        correction.push({text,pageNumber:page.pageNumber,y:line.y});
        continue;
      }
      if(section!=="checklist") continue;
      if(/^Bil\.\s+Item Pemeriksaan\b/i.test(text)) { finish(); continue; }
      const row=text.match(new RegExp(`^(${itemNumber})\\s+(.+?)\\s+(?:Bulanan|Mingguan|Harian|Tahunan|Suku\\s*Tahunan|Semester)\\s+([☐☑])\\s*OK\\s*([☐☑])\\s*Not OK\\s+(?:Rendah|Sederhana|Tinggi|Kritikal)(?:\\s+(.*))?$`,"i"));
      if(row){
        finish();
        if(row[3]===row[4]) { errors.add(`${room}: invalid OK / Not OK selection in item ${row[1]}.`); continue; }
        const tail=clean(row[5]||"");
        // Grouped row text cannot safely separate an unknown/mixed owner
        // from an action. Only exact source ownership is recognized;
        // mixed, unknown or extra ownership text remains blocked.
        const ownerMatch=tail.match(/^(K-Hotel|UTMSPACE)(?:\s+(Bersihkan))?$/i);
        const owner=ownerMatch?(normalized(ownerMatch[1])==="k-hotel"?"K-Hotel":"UTMSPACE"):tail;
        active={number:Number(row[1]),item:clean(row[2]),status:row[4]==="☑"?"Not OK":"OK",owner,action:ownerMatch?clean(ownerMatch[2]||""):"",finding:"",findingStarted:false,pageNumber:page.pageNumber,y:line.y};
        continue;
      }
      const notApplicable=text.match(new RegExp(`^(${itemNumber})\\s+(.+?)\\s+(?:Bulanan|Mingguan|Harian|Tahunan|Suku\\s*Tahunan|Semester)\\s+N/A\\s+(?:Rendah|Sederhana|Tinggi|Kritikal)$`,"i"));
      if(notApplicable){
        finish();
        active={number:Number(notApplicable[1]),item:clean(notApplicable[2]),status:"N/A",owner:"",action:"",finding:"",findingStarted:false,pageNumber:page.pageNumber,y:line.y};
        continue;
      }
      if(/[☐☑]\s*(?:Not )?OK|\bN\/A\b/i.test(text)) { finish(); errors.add(`${room}: unrecognised checklist row on page ${page.pageNumber}.`); continue; }
      if(active){
        const finding=text.match(/^Penemuan\s*:\s*(.*)$/i);
        if(finding){ if(active.findingStarted) errors.add(`${room}: duplicate finding line for item ${active.number}.`); active.findingStarted=true; active.finding=clean(finding[1]); }
        else if(active.findingStarted) active.finding=clean(active.finding+" "+text);
      }
    }
  }
  finish();
  if(!rows.length) errors.add(`${room}: no complete checklist rows were found.`);
  if(new Set(rows.map(row=>row.number)).size!==rows.length) errors.add(`${room}: duplicated checklist item numbers.`);
  const actionRows=parseNewPmCorrectionRows(correction);
  if(actionRows===null) errors.add(`${room}: the correction record is missing or not an exact new (Baru) entry. Review the original completion/verification details before creating work.`);
  const defects:CheckoutPdfDefect[]=[];
  const expectedPhotos=new Map<number,{ itemNo:number; item:string; finding:string }>();
  const summaryExpected:Record<PmOwner,string[]>={"K-Hotel":[],UTMSPACE:[]};
  for(const row of rows){
    const refs=[...row.finding.matchAll(photoRefPattern)].map(match=>Number(match[1]));
    const finding=clean(row.finding.replace(photoRefPattern,""));
    if(row.status!=="Not OK"){
      if(finding||refs.length) errors.add(`${room}: item ${row.number} is checked ${row.status} but also contains a finding. Review the source.`);
      continue;
    }
    if(row.owner!=="K-Hotel" && row.owner!=="UTMSPACE"){
      errors.add(`${room}: item ${row.number} has unconfirmed or mixed responsibility. Review its ownership before import.`);
      continue;
    }
    if(!finding) { errors.add(`${room}: Not OK item ${row.number} has no detailed finding.`); continue; }
    const owner=row.owner;
    summaryExpected[owner].push(normalized(`${row.item} (${finding})`));
    for(const ref of refs){
      if(!Number.isSafeInteger(ref)||ref<1||expectedPhotos.has(ref)) errors.add(`${room}: duplicate or invalid Gambar ${ref} references.`);
      else expectedPhotos.set(ref,{itemNo:row.number,item:row.item,finding});
    }
    const translated=pmTranslate(row.item,finding,room,translate);
    defects.push({
      ...translated, sourceId:checkoutPmItemSourceId(header.inspectionId,row.number), inspectionId:header.inspectionId,
      originalItem:row.item, originalFinding:finding,
      originalAction:[row.action,`Tanggungjawab (PM): ${owner}`].filter(Boolean).join(" · "),
      ...(/^Bersihkan$/i.test(row.action)?{translatedAction:"Clean"}:{}),
      sourceStatus:"Not OK", sourceStatusEnglish:"Not OK", reportedDate:header.inspectionDate, pageNumber:row.pageNumber, y:row.y,
      needsReview:true, reviewReason:[translated.reviewReason,"Confirm the original PM checklist finding and responsibility before creating work."].filter(Boolean).join(" "),
      pmSourceKind:"checklist", pmPhotoNumbers:refs, pmSourceResponsibility:owner,
    });
  }
  for(const owner of ["K-Hotel","UTMSPACE"] as const){
    const expected=summaryExpected[owner], shown=summaries.get(owner);
    if((shown?.count??0)!==expected.length) errors.add(`${room}: ${owner} summary count (${shown?.count??"missing"}) does not match ${expected.length} detailed Not OK rows for that responsibility.`);
    const shownItems=(shown?.items||[]).map(text=>normalized(text.replace(/^\d+\.\s+/,""))).sort();
    if(JSON.stringify(shownItems)!==JSON.stringify(expected.sort())) errors.add(`${room}: ${owner} summary items/findings or responsibility do not match the detailed checklist.`);
  }
  if(actionRows?.length){
    // Resolve by exact item/finding and owner, not the action ordinal. A new
    // action entry is original source evidence for this PM finding, not extra
    // work, and its genuine DF ID must be retained for duplicate review.
    const matched=new Set<CheckoutPdfDefect>();
    if(actionRows.length!==defects.length) errors.add(`${room}: new correction record count does not match all detailed Not OK rows.`);
    for(const entry of actionRows){
      const candidates=defects.filter(defect=>normalized(defect.originalItem)===normalized(entry.item)
        && normalized(defect.originalFinding)===normalized(entry.finding)
        && (defect.pmSourceResponsibility==="K-Hotel" ? entry.pic==="K-Hotel" : entry.pic===undefined || entry.pic==="UTMSPACE"));
      if(candidates.length!==1 || matched.has(candidates[0]) || entry.reportedDate!==header.inspectionDate){
        errors.add(`${room}: correction record ${entry.sourceId} does not exactly match one current Not OK finding, responsibility and inspection date.`);
        continue;
      }
      const defect=candidates[0]; matched.add(defect);
      const {item,finding,sourceId,reportedDate,sourceStatus,pageNumber,y,pic}=entry;
      defect.pmCorrectionReference={sourceId,reportedDate,sourceStatus,pageNumber,y,...(pic?{pic}:{})};
      // Existing durable original-field provenance: no invented completion or
      // replacement of the stable PM item ID with the action-table DF number.
      defect.conflictingDetails=[...(defect.conflictingDetails||[]),{
        originalItem:item,originalFinding:finding,
        originalAction:`Source DF: ${entry.sourceId} · PIC: ${entry.pic||"(blank)"} · Tarikh Aduan: ${entry.reportedDate} · Tarikh Siap: -`,
        sourceStatus:entry.sourceStatus,pageNumber:entry.pageNumber,y:entry.y,
      }];
      defect.reviewReason=[defect.reviewReason,`Source action register: ${entry.sourceId} (Baru, no completion). Confirm it is not duplicate existing work.`].filter(Boolean).join(" ");
    }
    if(matched.size!==defects.length) errors.add(`${room}: new correction records are incomplete or inconsistent with the detailed checklist.`);
  }
  for(const [index,note] of notes.entries()){
    const detail=clean(note.text.replace(/^\[Semakan pembetulan\]\s*/i,""));
    if(!detail) continue;
    if(normalized(detail)==="almari berkulat"){
      const translated=pmTranslate("Almari",detail,room,translate);
      defects.push({
        ...translated,sourceId:`${header.inspectionId}-NOTE-${index+1}`,inspectionId:header.inspectionId,originalItem:"Almari",originalFinding:detail,
        sourceStatus:/^\[Semakan pembetulan\]/i.test(note.text)?"Catatan [Semakan pembetulan]":"Catatan",sourceStatusEnglish:"Inspection note",reportedDate:header.inspectionDate,pageNumber:note.pageNumber,y:note.y,
        needsReview:true,reviewReason:"This is a separate inspection note, not a Not OK checklist row. Confirm it as an additional finding before import; no photo is supplied.",pmSourceKind:"note",pmPhotoNumbers:[],
      });
      warnings.push(`${room}: an additional wardrobe finding is in Catatan, outside the checklist total. It requires explicit review.`);
    } else {
      // Substantive Catatan without an item number or ownership is visible
      // in the preview only. It must never silently become a new KLG task.
      const known=normalized(detail)==="holder tingkap tiada"?{item:"Tingkap",description:"Window holder missing"}
        : normalized(detail)==="lampu belajar tak menyala"?{item:"Lampu belajar",description:"Study light not working"}:undefined;
      const block=CHECKOUT_PDF_UNCONFIRMED_PM_NOTE;
      defects.push({
        sourceId:`${header.inspectionId}-NOTE-${index+1}`,inspectionId:header.inspectionId,
        originalItem:known?.item||"Catatan",originalFinding:detail,description:known?.description||"",
        title:known?`${known.description} ${room}`:`English translation required ${room}`,sourceStatus:/^\[Semakan pembetulan\]/i.test(note.text)?"Catatan [Semakan pembetulan]":"Catatan",
        sourceStatusEnglish:"Inspection note",reportedDate:header.inspectionDate,pageNumber:note.pageNumber,y:note.y,
        needsReview:true,reviewReason:block,importBlockReason:block,pmSourceKind:"note",pmPhotoNumbers:[],
      });
      warnings.push(`${room}: an unconfirmed inspection note is displayed for review only, outside the checklist total.`);
    }
  }
  const seenCards=new Set<number>();
  for(const page of pages){
    for(const card of page.pmPhotoCards||[]){
      const expected=expectedPhotos.get(card.number);
      if(!expected||seenCards.has(card.number)||expected.itemNo!==card.itemNo||normalized(expected.item)!==normalized(card.originalItem)||normalized(expected.finding)!==normalized(card.originalFinding)){
        errors.add(`${room}: Gambar ${card.number} appendix heading or finding does not match its checklist row.`);
      } else seenCards.add(card.number);
    }
  }
  for(const number of expectedPhotos.keys()) if(!seenCards.has(number)) errors.add(`${room}: Gambar ${number} is referenced but its matching appendix card is missing.`);
  // These explicit decisions affect only their exact original source fields.
  // Do not clear report-level structural errors or skip the Admin review.
  for (const defect of defects) {
    const confirmed = getCheckoutPdfConfirmedFinding(header.blockCode, room, defect);
    if (!confirmed || (defect.importBlockReason && defect.importBlockReason !== CHECKOUT_PDF_UNCONFIRMED_PM_NOTE)) continue;
    defect.description = confirmed.description;
    defect.title = `${confirmed.description} ${room}`;
    defect.needsReview = true;
    defect.reviewReason = [confirmed.approvedReason, defect.pmCorrectionReference
      ? `Source action register: ${defect.pmCorrectionReference.sourceId} (Baru, no completion). Confirm it is not duplicate existing work.`
      : undefined].filter(Boolean).join(" ");
    if (defect.importBlockReason === CHECKOUT_PDF_UNCONFIRMED_PM_NOTE) {
      delete defect.importBlockReason;
      const warning = `${room}: an unconfirmed inspection note is displayed for review only, outside the checklist total.`;
      const index = warnings.indexOf(warning);
      if (index >= 0) warnings.splice(index, 1);
      warnings.push(`${room}: Kevin confirmed the separate inspection note for this finding; review it before creating work. It is outside the original checklist total.`);
    }
  }
  return result(defects.length?[{blockCode:header.blockCode as "A"|"B",roomNo:room,level:header.level,defects}]:[]);
}

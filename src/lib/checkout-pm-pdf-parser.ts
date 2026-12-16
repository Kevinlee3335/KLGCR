/** Parser for a single UTMSPACE room's original PM checklist (not a DF report).
 * Checklist rows, source IDs and appendix cards are independent evidence; do not
 * manufacture DF numbers or infer an unchecked / completed repair. */
import type {
  CheckoutPdfDefect, CheckoutPdfLine, CheckoutPdfPage, CheckoutPdfParseResult, CheckoutPdfTranslation,
} from "./checkout-pdf-parser";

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
  number: number; item: string; status: "OK" | "Not OK"; owner: string; action: string;
  finding: string; findingStarted: boolean; pageNumber: number; y: number;
};
type Translate = (item: string, finding: string, room: string) => CheckoutPdfTranslation;
function pmTranslate(item: string, finding: string, room: string, translate: Translate): CheckoutPdfTranslation {
  const id = normalized(item), condition = normalized(finding);
  // Exact context-specific wording; preserve Malay separately. Extra PM variants
  // need human English confirmation before they create work.
  const wording = id === "kebersihan dinding" && condition === "masih berkulat" ? "Wall still moldy"
    : id === "tandas" && condition === "lampu rosak" ? "Toilet light not working"
    : id === "kebersihan lantai" && condition === "basah / bocor" ? "Floor wet / leaking"
    : id === "kebersihan siling" && condition === "siling berair" ? "Ceiling wet"
    : id === "almari" && condition === "almari berkulat" ? "Wardrobe moldy" : "";
  return wording ? { description:wording, title:`${wording} ${room}`, needsReview:true, reviewReason:"Confirm this English wording against the original PM finding." }
    : translate(item,finding,room);
}
export function parseCheckoutPmReport(pages: CheckoutPdfPage[], translate: Translate): CheckoutPdfParseResult {
  const errors = new Set<string>(), warnings:string[] = [];
  const result = (rooms: CheckoutPdfParseResult["rooms"] = []): CheckoutPdfParseResult => ({
    rooms, skippedRooms:[], warnings, blockingErrors:[...errors],
  });
  const headers=pages.filter(page=>isCheckoutPmReportPage(page.lines));
  if (headers.length!==1 || headers[0]?.pageNumber!==1 || pages.some(page=>page.lines.some(line=>/^REKOD KEROSAKAN BILIK\b/i.test(clean(line.text))))) {
    errors.add("Upload one original PM room checklist at a time; do not mix PM and DF reports.");
    return result();
  }
  const header=parseCheckoutPmHeader(headers[0].lines);
  if (!header) { errors.add("The PM room header, inspection date or reference is missing or inconsistent."); return result(); }
  if (!/^[AB]$/.test(header.blockCode) || !/^[AB]\d{3,4}$/.test(header.roomNo) || header.roomNo[0]!==header.blockCode || header.roomNo[1]!==header.level) {
    errors.add(`The PM Block / Level / Room header does not match the supported A/B room format: ${header.blockCode} / ${header.level} / ${header.roomNo}.`);
    return result();
  }
  const room=header.roomNo;
  const rows: Row[]=[];
  let active:Row|undefined, section:"header"|"summary"|"checklist"|"correction"|"note"|"other"="header";
  let expectedCount:number|undefined;
  const summary:string[] = [];
  const notes:{ text:string; pageNumber:number; y:number }[]=[];
  const correction:string[]=[];
  const finish=()=>{ if(active) rows.push(active); active=undefined; };
  for (const page of pages) {
    for (const line of page.lines) {
      const text=clean(line.text);
      if (!text || isFooter(text)) continue;
      if (/^RINGKASAN TINDAKAN MENGIKUT PIHAK BERTANGGUNGJAWAB$/i.test(text)) { finish(); section="summary"; continue; }
      if (/^[A-Z]\.\s+.+/.test(text)) { finish(); section="checklist"; continue; }
      if (/^REKOD TINDAKAN PEMBETULAN$/i.test(text)) { finish(); section="correction"; continue; }
      if (/^Catatan\s*:/i.test(text)) { finish(); section="note"; const note=clean(text.replace(/^Catatan\s*:\s*/i,"")); notes.push({ text:note,pageNumber:page.pageNumber,y:line.y }); continue; }
      if(reportHeading.test(text)) { finish(); section="other"; continue; }
      if(section==="summary"){
        const count=text.match(/^K-Hotel\s+(\d+)\b\s*(.*)$/i);
        if(count){ if(expectedCount!==undefined) errors.add(`${room}: duplicated K-Hotel summary.`); expectedCount=Number(count[1]); if(count[2]) summary.push(count[2]); }
        else if(/^\d+\.\s+/.test(text)) summary.push(text);
        continue;
      }
      if(section==="note"){ const note=notes[notes.length-1]; if(note) note.text=clean(note.text+" "+text); continue; }
      if(section==="correction"){
        if(!/^Bil\.\s+Item\s*\/\s*Penemuan\b/i.test(text)) correction.push(text);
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
        // from an action. Accept only the observed one-owner layout and its
        // explicit known action; do not infer that "K-Hotel / UTM" is KLG work.
        const ownerMatch=tail.match(/^K-Hotel(?:\s+(Bersihkan))?$/i);
        active={number:Number(row[1]),item:clean(row[2]),status:row[4]==="☑"?"Not OK":"OK",owner:ownerMatch?"K-Hotel":tail,action:ownerMatch?clean(ownerMatch[1]||""):"",finding:"",findingStarted:false,pageNumber:page.pageNumber,y:line.y};
        continue;
      }
      if(/[☐☑]\s*(?:Not )?OK/i.test(text)) { finish(); errors.add(`${room}: unrecognised checklist row on page ${page.pageNumber}.`); continue; }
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
  if(correction.length!==1 || !/^Tiada$/i.test(correction[0])) errors.add(`${room}: the correction record is missing or non-empty. Review the original completion/verification details before creating work.`);
  const defects:CheckoutPdfDefect[]=[];
  const expectedPhotos=new Map<number,{ itemNo:number; item:string; finding:string }>();
  const summaryExpected:string[]=[];
  for(const row of rows){
    const refs=[...row.finding.matchAll(photoRefPattern)].map(match=>Number(match[1]));
    const finding=clean(row.finding.replace(photoRefPattern,""));
    if(row.status==="OK"){
      if(finding||refs.length) errors.add(`${room}: item ${row.number} is checked OK but also contains a finding. Review the source.`);
      continue;
    }
    if(row.owner!=="K-Hotel"){
      errors.add(`${room}: item ${row.number} has unconfirmed or non-K-Hotel responsibility. Review its ownership before import.`);
      continue;
    }
    if(!finding) { errors.add(`${room}: Not OK item ${row.number} has no detailed finding.`); continue; }
    summaryExpected.push(normalized(`${row.item} (${finding})`));
    for(const ref of refs){
      if(!Number.isSafeInteger(ref)||ref<1||expectedPhotos.has(ref)) errors.add(`${room}: duplicate or invalid Gambar ${ref} references.`);
      else expectedPhotos.set(ref,{itemNo:row.number,item:row.item,finding});
    }
    const translated=pmTranslate(row.item,finding,room,translate);
    defects.push({
      ...translated, sourceId:checkoutPmItemSourceId(header.inspectionId,row.number), inspectionId:header.inspectionId,
      originalItem:row.item, originalFinding:finding, ...(row.action?{originalAction:row.action,...(/^Bersihkan$/i.test(row.action)?{translatedAction:"Clean"}:{})}:{}),
      sourceStatus:"Not OK", sourceStatusEnglish:"Not OK", reportedDate:header.inspectionDate, pageNumber:row.pageNumber, y:row.y,
      needsReview:true, reviewReason:[translated.reviewReason,"Confirm the original PM checklist finding and responsibility before creating work."].filter(Boolean).join(" "), pmSourceKind:"checklist", pmPhotoNumbers:refs,
    });
  }
  if(expectedCount!==summaryExpected.length) errors.add(`${room}: K-Hotel summary count (${expectedCount??"missing"}) does not match ${summaryExpected.length} detailed Not OK rows.`);
  const shownSummary=summary.map(text=>normalized(text.replace(/^\d+\.\s+/,""))).sort();
  if(JSON.stringify(shownSummary)!==JSON.stringify(summaryExpected.sort())) errors.add(`${room}: summary items/findings do not match the detailed checklist.`);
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
    } else errors.add(`${room}: the original report contains an unrecognised inspection note. Review it before import: ${detail}`);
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
  return result(defects.length?[{blockCode:header.blockCode as "A"|"B",roomNo:room,level:header.level,defects}]:[]);
}

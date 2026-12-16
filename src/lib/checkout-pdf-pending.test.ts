// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { parseCheckoutPdfPages, type CheckoutPdfPage } from "./checkout-pdf-parser";
import { buildCheckoutPdfRoomPages, createCheckoutPendingPdf, restrictCheckoutPdfRoomPagesByEvidence } from "./checkout-pdf-pending";

const page=(pageNumber:number, texts:string[]):CheckoutPdfPage=>({
  pageNumber,width:595,height:842,lines:texts.map((text,i)=>({text,x:24,y:800-i*18})),
});
const pmSection=(room:string,ref:string,start:number)=>[
  page(start,[
    "CHECKLIST PREVENTIVE MAINTENANCE BILIK ASRAMA","SEKSYEN FASILITI",
    `Blok / Bangunan Blok ${room[0]} Aras ${room[1]}`,`No. Bilik ${room} Kapasiti 2`,
    "Tarikh Pemeriksaan 14/12/2026 Pemeriksa / PIC Inspector",`No. Rujukan ${ref}`,
    "RINGKASAN TINDAKAN MENGIKUT PIHAK BERTANGGUNGJAWAB","Pihak Bil. Item / Penemuan","item",
    "K-Hotel 1 1. Kebersihan Dinding (kulat)",
    "A. KEBERSIHAN","Bil. Item Pemeriksaan Kekerapan Status Kritikaliti Tanggungjawab Tindakan Pembetulan PIC",
    "1 Kebersihan Dinding Bulanan ☐ OK ☑ Not OK Rendah K-Hotel",
    "Penemuan: kulat [Gambar 1]","REKOD TINDAKAN PEMBETULAN",
    "Bil. Item / Penemuan Tindakan Pembetulan PIC Tarikh Aduan Tarikh Siap Verification","Tiada",
    "Catatan: [Semakan pembetulan]","Disediakan oleh (Pemeriksa) Disemak oleh Disahkan oleh",
  ]),
  {...page(start+1,["LAMPIRAN GAMBAR"]),pmPhotoCards:[
    {number:1,itemNo:1,originalItem:"Kebersihan Dinding",originalFinding:"kulat",xMin:38,xMax:595,y:769},
  ]},
];
const dfSection=(room:string,id:string)=>[
  "REKOD KEROSAKAN BILIK","SEKSYEN FASILITI",
  `Bilik ${room} Blok / Aras Blok ${room[0]} / Aras ${room[1]}`,
  "Kerosakan 1 (1 belum selesai) Susunan Bilik 1 daripada 75",
  `1 ${id} 04/11/2026 Kipas Tinggi K-Hotel 09/11/2026 - Baru`,"PM-2026-0010 Kotor",
  "BUTIRAN & BUKTI PEMBAIKAN",
  `${id} — Blok ${room[0]} / Aras ${room[1]} / ${room} — Kipas`,
  "Penemuan: Kotor","Status: Baru","Log kemaskini:",
  "Disediakan oleh Disemak oleh Disahkan oleh (Pengurusan)",
];
function map(pages:CheckoutPdfPage[]) {
  const parsed=parseCheckoutPdfPages(pages);
  expect(parsed.blockingErrors).toEqual([]);
  return buildCheckoutPdfRoomPages(pages,parsed.rooms);
}
async function sourcePdf(count:number) {
  const doc=await PDFDocument.create();
  const font=await doc.embedFont(StandardFonts.Helvetica);
  for(let n=1;n<=count;n++) doc.addPage([400+n,600+n]).drawText(`Original page ${n}`,{font});
  return new File([new Uint8Array(await doc.save())],"source.pdf",{type:"application/pdf"});
}
describe("original pending-room PDF page selection",()=>{
  it("assigns all physical PM pages including repeated local card numbers and appendix pages",()=>{
    const pages=[...pmSection("A108","PM-2026-0492",1),...pmSection("A220","PM-2026-0491",3),...pmSection("A430","PM-2026-0471",5)];
    expect(map(pages)).toEqual({"A:A108":[1,2],"A:A220":[3,4],"A:A430":[5,6]});
  });
  it("handles 100 validated PM rooms without mixing room-local photo ordinals",()=>{
    const pages=Array.from({length:100},(_,i)=>pmSection(`A${100+i}`,`PM-2026-${4000+i}`,2*i+1)).flat();
    const result=map(pages);
    expect(Object.keys(result)).toHaveLength(100);
    expect(result["A:A100"]).toEqual([1,2]);
    expect(result["A:A199"]).toEqual([199,200]);
  });
  it("does not offer partial mixed PM/DF or ambiguous header pages for export",()=>{
    const pages=[...pmSection("A108","PM-2026-0492",1),...pmSection("A220","PM-2026-0491",3)];
    const rooms=parseCheckoutPdfPages(pages).rooms;
    expect(buildCheckoutPdfRoomPages([...pages,page(5,dfSection("A430","DF-2026-0043"))],rooms)).toEqual({});
    const ambiguous=[...pages];
    ambiguous[2]={...ambiguous[2],lines:[{text:"Previous room photo and note",x:20,y:830},...ambiguous[2].lines]};
    expect(buildCheckoutPdfRoomPages(ambiguous,rooms)).toEqual({});
    expect(buildCheckoutPdfRoomPages(pages.filter(p=>p.pageNumber!==3),rooms)).toEqual({});
  });
  it("extracts complete independently paginated DF reports, dropping the global summary",()=>{
    const pages=[
      page(1,["RINGKASAN MENGIKUT BILIK (2 bilik · 2 kerosakan)","1 Blok A 1 A108 1 1","2 Blok A 2 A220 1 1"]),
      page(2,dfSection("A108","DF-2026-0041")),
      page(3,[]), // photo-only original continuation
      page(4,dfSection("A220","DF-2026-0042")),
    ];
    expect(map(pages)).toEqual({"A:A108":[2,3],"A:A220":[4]});
  });
  it("rejects DF rooms sharing physical pages even when the original report itself validates",()=>{
    const pages=[
      page(1,[...dfSection("A108","DF-2026-0041"),...dfSection("A220","DF-2026-0042")]),
      page(2,dfSection("A430","DF-2026-0043")),
    ];
    expect(map(pages)).toEqual({"A:A430":[2]});
  });
  it("rejects a source summary sharing the first room page; later complete rooms remain separable",()=>{
    const pages=[
      page(1,["RINGKASAN MENGIKUT BILIK","1 Blok A 1 A108 1 1",...dfSection("A108","DF-2026-0041")]),
      page(2,dfSection("A220","DF-2026-0042")),
    ];
    expect(map(pages)).toEqual({"A:A220":[2]});
  });
  it("does not borrow another room's original pages, including an out-of-scope DF room",()=>{
    const nonAb=dfSection("A999","DF-2026-0044").map(t=>t.replace(/A999/g,"C999").replace(/Blok A/g,"Blok C"));
    const pages=[page(1,dfSection("A108","DF-2026-0041")),page(2,nonAb),page(3,dfSection("A220","DF-2026-0042"))];
    expect(map(pages)).toEqual({"A:A108":[1],"A:A220":[3]});
  });
  it("rejects ranges if decoded evidence lies outside its room pages or overlaps another room",()=>{
    const ranges={"A:A108":[1,2],"A:A220":[3,4],"A:A430":[5,6]};
    expect(restrictCheckoutPdfRoomPagesByEvidence(ranges,{"A:A108":[2],"A:A220":[3],"A:A430":[6]})).toEqual(ranges);
    expect(restrictCheckoutPdfRoomPagesByEvidence(ranges,{"A:A108":[3],"A:A220":[4],"A:A430":[5]})).toEqual({"A:A430":[5,6]});
    expect(restrictCheckoutPdfRoomPagesByEvidence(ranges,{"A:A999":[6]})).toEqual({"A:A108":[1,2],"A:A220":[3,4]});
    expect(restrictCheckoutPdfRoomPagesByEvidence(ranges,{"A:A108":[7]})).toEqual({"A:A220":[3,4],"A:A430":[5,6]});
    expect(ranges).toEqual({"A:A108":[1,2],"A:A220":[3,4],"A:A430":[5,6]});
  });
  it("copies genuine original PDFs in physical order and preserves original page geometry",async()=>{
    const source=await sourcePdf(6);
    const result=await createCheckoutPendingPdf(source,{"A:A108":[1,2],"A:A220":[3,4],"A:A430":[5,6]},["A:A430","A:A108"]);
    expect(result.type).toBe("application/pdf");
    const bytes=new Uint8Array(await result.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0,5))).toBe("%PDF-");
    const output=await PDFDocument.load(bytes);
    expect(output.getPages().map(page=>page.getSize())).toEqual([1,2,5,6].map(n=>({width:400+n,height:600+n})));
  });
  it("preserves the byte-exact original when all pages are selected and rejects unsafe selection",async()=>{
    const source=await sourcePdf(4);
    const all=await createCheckoutPendingPdf(source,{"A:A108":[1,2],"A:A220":[3,4]},["A:A108","A:A220"]);
    expect(new Uint8Array(await all.arrayBuffer())).toEqual(new Uint8Array(await source.arrayBuffer()));
    await expect(createCheckoutPendingPdf(source,{"A:A108":[1,2]},["A:A108","A:A220"])).rejects.toThrow(/cannot be safely separated/);
    await expect(createCheckoutPendingPdf(source,{"A:A108":[1,2],"A:A220":[2,3]},["A:A108","A:A220"])).rejects.toThrow(/share an original PDF page/);
    await expect(createCheckoutPendingPdf(source,{"A:A108":[1,5]},["A:A108"])).rejects.toThrow(/no longer matches/);
    await expect(createCheckoutPendingPdf(source,{},[])).rejects.toThrow(/No pending/);
  });
});

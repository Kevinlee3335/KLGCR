// @vitest-environment node
// @ts-expect-error jsdom is a runtime test dependency without bundled declarations.
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const helper = readFileSync("public/checkout-imported-reports.js", "utf8");
function setup(blocks = "AB", staff = false, summaryOnly = false, wide = false) {
  let html = readFileSync(`public/checkout-${blocks.toLowerCase()}-inspection.html`, "utf8")
    .replace(/<script(?: defer)? src="\/checkout-imported-reports.js"><\/script>/, () => `<script>${helper}</script>`);
  if (blocks === "CD") html = html.replace('<script defer src="/checkout-cd-inspection.js"></script>', () => `<script>${readFileSync("public/checkout-cd-inspection.js", "utf8")}</script>`);
  const params = new URLSearchParams();
  if (summaryOnly) params.set("summary", "1");
  else if (staff) params.set("lang", "ms");
  if (wide) params.set("layout", "wide");
  const dom = new JSDOM(html, { url: `https://example.org/checkout-${blocks.toLowerCase()}-inspection.html${params.size ? "?" + params : ""}`, runScripts: "dangerously", beforeParse(w: Window & typeof globalThis) { w.structuredClone = structuredClone; } });
  return { dom, w: dom.window };
}
function source(roomNo = "B101", n = 1, index = 1) {
  return { checkoutId: `00000000-0000-4000-8000-${String(index).padStart(12,"0")}`, roomNo, block: roomNo[0],
    createdAt: "2026-11-30T03:00:00Z", reportedDate: "2026-11-27", filename: "Original report.pdf",
    defects: Array.from({ length: n }, (_, i) => ({ id: `defect-${i}`, description: i === 0 ? "Fan dirty" : `Floor stain ${i}`,
      sourceId: `DF-2026-${String(i + 1).padStart(4,"0")}`, originalItem: i === 0 ? "Kipas" : "Kebersihan Lantai", status: "pending", work_scope: undefined as string | undefined })) };
}
function render(w: ReturnType<typeof setup>["w"], blocks: string, rows: unknown[], imported: unknown[], query = "") {
  w.eval(`mergeSubmitted(${JSON.stringify(rows)},${JSON.stringify(imported)});${blocks === "AB" ? `block='B';tab='sum';query=${JSON.stringify(query)};` : `S.blk='C';S.tab='sum';S.query=${JSON.stringify(query)};`}render();`);
}
it("shows 50 imported rooms and all 273 reports without fabricating checked or owner-confirmed items", () => {
  const { dom, w } = setup();
  try {
    expect(w.document.querySelector('link[href="/checkout-imported-reports.css"]')).not.toBeNull();
    const rooms = w.eval("Object.keys(ROOMS).filter(r=>r.startsWith('B')).slice(0,50)") as string[];
    const imported = rooms.map((room, i) => source(room, i < 23 ? 6 : 5, i + 1));
    render(w, "AB", [], imported);
    expect(w.document.querySelectorAll('.st b')[1].textContent).toBe("50");
    expect(w.document.querySelector('[aria-label="PDF import counts"]').textContent).toContain("50 rooms · 273 reports");
    expect(w.document.querySelectorAll('.imported-report-source li')).toHaveLength(273);
    expect(w.document.querySelectorAll('.st b')[2].textContent).toBe("0");
    expect(w.document.querySelectorAll('.st b')[3].textContent).toBe("0%");
    const row = w.document.querySelector('[onclick*="B101"]')!.closest('tr')!;
    expect(row.querySelector('[title="Fan"]').textContent).toBe("❌");
    expect(row.querySelector('[title="Room Light"]').textContent).toBe("—");
    expect(w.localStorage.length).toBe(0);
    expect(w.eval("currentInspections.length")).toBe(0);
    expect(w.eval("totals()")).not.toContain('Owner Confirmed: 50');
    render(w, "AB", [], imported, "B101");
    expect(w.document.querySelectorAll('.imported-report-source li')).toHaveLength(6);
    expect(w.document.querySelectorAll('.st b')[1].textContent).toBe("1");
    render(w, "AB", [], []);
    expect(w.document.querySelector('.imported-reports')).toBeNull();
    expect(w.document.querySelectorAll('.st b')[1].textContent).toBe("0");
  } finally { dom.window.close(); }
});

it("uses only exact known fields and live rectification, keeps every unsupported finding and escapes source content", () => {
  const { dom, w } = setup();
  try {
    const imported = source();
    imported.defects.push({ ...imported.defects[0], id: "second", description: "Fan noisy", status: "rectified" });
    imported.defects.push({ ...imported.defects[0], id: "toilet", description: "Toilet dirty", originalItem: "Tandas" });
    imported.defects.push({ ...imported.defects[0], id: "floor", description: '<img src=x onerror="alert(1)"> Floor dirty', originalItem: "Kebersihan Lantai" });
    render(w, "AB", [], [imported]);
    const row = () => w.document.querySelector('[onclick*="B101"]')!.closest('tr')!;
    expect(row().querySelector('[title="Fan"]').textContent).toBe("❌");
    expect(row().querySelector('[title="WC"]').textContent).toBe("—");
    expect(w.document.querySelectorAll('.imported-reports img')).toHaveLength(0);
    expect(w.document.querySelector('.imported-reports').textContent).toContain('<img src=x');
    expect(w.document.querySelector('.imported-reports').textContent).toContain("Toilet dirty");
    expect(w.document.querySelector('.imported-reports').textContent).not.toContain("awaiting repair");
    const link = w.document.querySelector('.imported-defect-link')!;
    expect(link.getAttribute('href')).toBe('/admin/checkouts/' + imported.checkoutId);
    expect(link.getAttribute('target')).toBe('_top');
    imported.defects.filter(d => d.originalItem === "Kipas").forEach(d => d.status = "rectified");
    render(w, "AB", [], [imported]);
    expect(row().querySelector('[title="Fan"]').textContent).toBe("✅");
    expect(row().textContent).toContain('0%');
    w.document.querySelector('[data-imported-room="B101"]')!.click();
    expect(w.document.querySelector('#pdf-import-B101')!.open).toBe(true);
  } finally { dom.window.close(); }
});

it("does not combine older manual Good checks with a newer partial report, counts the room once and preserves manual history", () => {
  const { dom, w } = setup();
  try {
    w.eval("start('B106');cur.by='Inspector';");
    const manual = w.eval("structuredClone(cur)");
    const imported = source("B106");
    render(w, "AB", [{ checklist: manual, created_at: "2026-11-28T03:00:00Z" }], [imported]);
    const row = () => w.document.querySelector('[onclick*="B106"]')!.closest('tr')!;
    expect(w.document.querySelectorAll('.st b')[1].textContent).toBe("1");
    expect(row().querySelector('[title="Room Light"]').textContent).toBe("—");
    expect(row().querySelector('[title="Fan"]').textContent).toBe("❌");
    expect(row().textContent).toContain("0%");
    expect(row().querySelector('[onclick^="view"]')).not.toBeNull();
    expect(w.eval("latest('B106',true).fac.Fan.status")).toBe("good");
    render(w, "AB", [{ checklist: manual, created_at: "2026-12-01T03:00:00Z" }], [imported]);
    expect(row().querySelector('[title="Room Light"]').textContent).toBe("✅");
    expect(row().querySelector('[title="Fan"]').textContent).toBe("✅");
    expect(w.document.querySelectorAll('.imported-report-source li')).toHaveLength(1);
  } finally { dom.window.close(); }
});

it("shows the same independent PDF data in CD desktop/mobile views and uses staff-authorized links", () => {
  const { dom, w } = setup("CD", true);
  try {
    expect(w.document.querySelector('link[href="/checkout-imported-reports.css"]')).not.toBeNull();
    const imported = source("C101");
    imported.defects.push({ ...imported.defects[0], id: "door", description: "Door faulty", originalItem: "Pintu" });
    render(w, "CD", [], [imported]);
    expect(w.document.querySelectorAll('.st b')[1].textContent).toBe("1");
    expect(w.document.querySelectorAll('.imported-report-source li')).toHaveLength(2);
    const row = w.document.querySelector('[data-a="go"][data-v="C101"]')!.closest('tr')!;
    expect(row.querySelector('[title^="Wall Fans"]').textContent).toBe("❌");
    expect(row.querySelector('[title^="Lightings"]').textContent).toBe("—");
    expect(row.textContent).not.toContain('100%');
    expect(w.document.querySelector('.summary-rooms').textContent).toContain('Imported PDF report');
    expect(w.document.querySelector('.imported-defect-link').getAttribute('href')).toBe('/staff/checkouts/' + imported.checkoutId);
    expect(w.eval("S.recs.length")).toBe(0);
    render(w, "CD", [], []);
    expect(w.document.querySelector('.imported-reports')).toBeNull();
  } finally { dom.window.close(); }
});

it("keeps UTM SPACE source history without marking its furniture as our outstanding or completed repair", () => {
  for (const blocks of ["AB","CD"]) {
    const {dom,w}=setup(blocks);
    try {
      const room=blocks==="AB"?"B101":"C101";
      const imported={...source(room),defects:[
        {id:"external",description:"Wardrobe moldy",originalItem:"Almari",sourceId:"DF-external",status:"open",work_scope:"utmspace_reference"},
        {id:"external-chair",description:"Chair missing",originalItem:"Kerusi",sourceId:"DF-chair",status:"rectified",work_scope:"utmspace_reference"},
        {id:"cleaner",description:"Wardrobe dirty",originalItem:"Almari",status:"open",work_scope:"housekeeping"},
      ]};
      render(w,blocks,[],[imported]);
      expect(w.document.querySelectorAll('.imported-report-source li')).toHaveLength(3);
      const panel=w.document.querySelector('.imported-reports').textContent;
      expect(panel).toContain("Wardrobe moldy");expect(panel).toContain("Chair missing");
      expect(panel).toContain("UTM SPACE · Reference only");expect(panel).toContain("Cleaner work");
      expect(w.KLGImportedReports.symbol([imported],"Chair","—",null)).toBe("—");
      expect(w.KLGImportedReports.symbol([imported],"Wardrobe","—",null)).toBe("❌");
      imported.defects=imported.defects.filter(d=>d.id!=="cleaner");
      expect(w.KLGImportedReports.symbol([imported],"Wardrobe","—",null)).toBe("—");
      expect(w.KLGImportedReports.counts([imported]).reports).toBe(2);
    } finally {dom.window.close();}
  }
});

it("synchronizes report percentages, repair ticks, cleaning ticks and Ready/reopened rooms in both block pairs",()=>{
 for(const blocks of ['AB','CD']){
  const {dom,w}=setup(blocks);
  try{
   const room=blocks==='AB'?'B101':'C101';
   const imported={...source(room),roomStatus:'cleaning',defects:[
    {id:'repair',description:'Fan noisy',originalItem:'Kipas',status:'rectified',work_scope:'maintenance',completed:true},
    {id:'clean',description:'Cobwebs on ceiling',originalItem:'Kebersihan Siling',status:'open',work_scope:'housekeeping',completed:false},
    {id:'other',description:'Floor dirty',originalItem:'Kebersihan Lantai',status:'open',work_scope:'housekeeping',completed:false},
    {id:'ref',description:'Chair missing',originalItem:'Kerusi',status:'open',work_scope:'utmspace_reference',completed:false},
   ]};
   render(w,blocks,[],[imported],room);
   expect(w.KLGImportedReports.progress(w.eval('importedReports'))).toEqual({done:1,total:3,pct:33});
   expect(w.document.querySelector('.matrix,.summary-table').textContent).toContain('33%');
   expect(w.document.querySelector('.imported-reports').textContent).toContain('✅ Completed');
   expect(w.KLGImportedReports.symbol(w.eval('importedReports'),blocks==='AB'?'Room Ceiling':'Ceiling','—')).toBe('❌');
   imported.roomStatus='ready_for_occupancy';render(w,blocks,[],[imported],room);
   expect(w.KLGImportedReports.progress(w.eval('importedReports'))).toEqual({done:3,total:3,pct:100});
   expect(w.document.querySelector('.matrix,.summary-table').textContent).toContain('100%');
   expect(w.document.querySelector('.imported-reports').textContent).toContain('✅ Cleaned');
   expect(w.KLGImportedReports.symbol(w.eval('importedReports'),blocks==='AB'?'Room Ceiling':'Ceiling','—')).toBe('✅');
   expect(w.KLGImportedReports.symbol(w.eval('importedReports'),'Chair','—')).toBe('—');
   expect(w.KLGImportedReports.symbol(w.eval('importedReports'),'Power Socket','—')).toBe('—');
   imported.roomStatus='cleaning';render(w,blocks,[],[imported],room);
   expect(w.KLGImportedReports.progress(w.eval('importedReports')).pct).toBe(33);
   expect(w.eval(blocks==='AB'?'currentInspections.length':'S.recs.length')).toBe(0);
  }finally{dom.window.close();}
 }
},15000);


it("limits the external AB/CD workspaces to the same live Summary with no inspection, cost, backup, export or private links",()=>{
 for(const blocks of ['AB','CD']) {
  const {dom,w}=setup(blocks,false,true);
  try {
   const room=blocks==='AB'?'B101':'C101';
   const imported={...source(room),roomStatus:'ready_for_occupancy'};
   render(w,blocks,[],[imported],room);
   const buttons=[...w.document.querySelectorAll('button')].map(b=>b.textContent);
   for(const forbidden of ['Inspect','Start inspection','Cost Reference','Furniture Totals','Backup','Import','Export CSV','Export PDF + Excel ZIP','Submit Inspection'])expect(buttons).not.toContain(forbidden);
   expect(w.document.querySelector('.imported-defect-link')).toBeNull();
   expect(w.document.querySelector('[onclick*="checkRecentInspection"],[data-a="go"],input[type="file"]')).toBeNull();
   expect(w.document.querySelector('.matrix,.summary-table').textContent).toContain('100%');
   expect(w.document.querySelector('.imported-reports').textContent).toContain('✅ Completed');
   expect(w.localStorage.length).toBe(0);
  }finally{dom.window.close();}
 }
},15000);

it('filters the actual AB Summary input event and retains focus after rerender',()=>{
 const {dom,w}=setup('AB',false,true);
 try {
  render(w,'AB',[],[{...source('B509'),roomStatus:'ready_for_occupancy'}]);
  const input=w.document.querySelector('input[aria-label="Search room"]');
  input.value='B509';input.dispatchEvent(new w.Event('input',{bubbles:true}));
  expect(w.document.querySelector('.st b').textContent).toBe('1');
  expect(w.document.querySelector('.matrix tbody').textContent).toContain('B509');
  expect(w.document.querySelector('.matrix tbody').textContent).toContain('100%');
  expect(w.document.querySelector('input[aria-label="Search room"]').value).toBe('B509');
  expect(w.document.activeElement).toBe(w.document.querySelector('input[aria-label="Search room"]'));
 }finally{dom.window.close();}
});

it("opts into the wide AB read-only matrix without changing the normal summary, admin or CD inspector", () => {
  for (const [blocks, summaryOnly, wide, expected] of [
    ["AB", true, true, true],
    ["AB", true, false, false],
    ["AB", false, true, false],
    ["CD", true, true, false],
  ] as const) {
    const { dom, w } = setup(blocks, false, summaryOnly, wide);
    try {
      expect(w.document.documentElement.classList.contains("utmspace-summary-wide")).toBe(expected);
      if (expected) {
        render(w, "AB", [], [{...source("B101"),roomStatus:"ready_for_occupancy"}], "B101");
        expect(w.document.querySelector(".matrix thead").textContent).toContain("Done %");
        expect(w.document.querySelector(".matrix tbody").textContent).toContain("100%");
        expect(w.document.querySelector("#nv").textContent).toBe("Summary · View only");
        expect(w.document.querySelector(".imported-defect-link,input[type=file]")).toBeNull();
        expect(w.localStorage.length).toBe(0);
      }
    } finally { dom.window.close(); }
  }
}, 15000);


it("shows the occupied-room remark and keeps the unperformed finding pending before and after a future round",async()=>{
 const {A706_OCCUPANCY_EXCEPTION_REMARK}=await import("./checkout-occupancy-exception");
 const {dom,w}=setup('AB');
 try{
  const imported={...source('A706'),roomStatus:'ready_for_occupancy',occupancyException:A706_OCCUPANCY_EXCEPTION_REMARK,defects:[
   {id:'repair',description:'Fan noisy',originalItem:'Kipas',status:'rectified',work_scope:'maintenance',completed:true},
   {id:'clean',description:'Room still smells musty',originalItem:'Bau Pengudaraan',status:'open',work_scope:'housekeeping',completed:false,occupancyException:true},
  ]};
  render(w,'AB',[],[imported],'A706'); w.eval("block='A';render()");
  expect(w.KLGImportedReports.progress(w.eval('importedReports'))).toEqual({done:1,total:2,pct:50});
  const panel=w.document.querySelector('.imported-reports').textContent;
  expect(panel).toContain(A706_OCCUPANCY_EXCEPTION_REMARK);
  expect(panel).toContain('Not performed — already occupied');
  expect(panel).not.toContain('✅ Cleaned');
  render(w,'AB',[],[{...imported,occupancyException:undefined}],'A706');
  expect(w.KLGImportedReports.progress(w.eval('importedReports')).pct).toBe(50);
 }finally{dom.window.close();}
});

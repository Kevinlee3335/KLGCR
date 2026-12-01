// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {gymReportPdf} from './gym-report-pdf';
import type {CommitteeReport} from './committee-report';
import type {PaymentListRow} from './membership-payment-list';
import {documentReviewers} from './document-review-status';
import type {Signature} from './purchase-orders/signature';

beforeEach(()=>{
 vi.stubEnv('KLGCR_COMMITTEE_SALIM_PASSPORT','B00000000');
 vi.stubEnv('KLGCR_COMMITTEE_SALIM_ACCOUNT','00000000000000');
});
afterEach(()=>vi.unstubAllEnvs());

const signature:Signature={strokes:[[[.1,.15],[.5,.7],[.9,.2]]]};
function report(month='2026-11-01',count=30):CommitteeReport{
 return {month,generated_at:'2026-12-01T01:00:00Z',template_version:1,
  entries:Array.from({length:count},(_,i)=>({member_id:String(i+1),full_name:'Member '+String(i+1).padStart(3,'0'),amount:40,payments:[]})),
  payment_count:count,member_count:count,total_amount:count*40,remuneration:480,calculation_rule:''};
}
async function extract(bytes:Buffer){
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true});
 const doc=await task.promise;
 try{
  const pages=[];
  for(let i=1;i<=doc.numPages;i++){
   const page=await doc.getPage(i),viewport=page.getViewport({scale:1});
   const items=(await page.getTextContent()).items.flatMap(item=>'str' in item?[item]:[]);
   pages.push({text:items.map(item=>item.str).join(' '),items,width:viewport.width,height:viewport.height});
  }
  return pages;
 }finally{await doc.destroy();}
}
function withinPaper(pages:Awaited<ReturnType<typeof extract>>){
 for(const page of pages)for(const item of page.items){
  if(!item.str.trim())continue;
  expect(item.transform[4],item.str).toBeGreaterThanOrEqual(30);
  expect(item.transform[4]+item.width,item.str).toBeLessThanOrEqual(page.width-25);
  expect(item.transform[5],item.str).toBeGreaterThanOrEqual(20);
  expect(item.transform[5]+item.height,item.str).toBeLessThanOrEqual(page.height-8);
 }
}

it('fits 30 November members, both prorated bank instructions and genuine approval slots on one A4 page',async()=>{
 const snapshot=report();
 snapshot.entries[18].full_name='MUHAMMAD SAQIF ALIF BIN MOHD HAFIZ F26S1743';
 const pages=await extract(await gymReportPdf({kind:'committee',month:snapshot.month,snapshot,
  approved_at:'2026-12-01T00:03:00Z',signature,
  verifications:[
   {user_id:documentReviewers[1].id,name:'Kevin',verified_at:'2026-12-01T00:02:00Z',signature},
   {user_id:documentReviewers[0].id,name:'Fikri',verified_at:'2026-12-01T00:01:00Z',signature},
  ]}));
 expect(pages).toHaveLength(1);
 expect(pages[0].width).toBeCloseTo(595.2756,3);
 expect(pages[0].height).toBeCloseTo(841.8898,3);
 const text=pages[0].text;
 for(const entry of snapshot.entries)expect(text).toContain(entry.full_name);
 for(const value of ['Muhammad Muhammad','A13124209','25108500025654','Salim Nura','B00000000','00000000000000',
  'RM 314.75','RM 165.25','RM 480.00','1,200.00','15.7377','20 / 30.5 days','10.5 / 30.5 days',
  'Verified by Fikri','Verified by Kevin','Approved by James','08:01:00','08:02:00','08:03:00'])expect(text).toContain(value);
 expect(text.match(/Bank: RHB Bank/g)).toHaveLength(2);
 expect(text).not.toContain('Pending');
 withinPaper(pages);
});

it.each(['2026-12-01','2027-01-01'])('uses only Salim bank instructions for %s even when generation dates differ',async month=>{
 const snapshot={...report(month),generated_at:'2028-03-01T00:00:00Z',remuneration:640};
 const pages=await extract(await gymReportPdf({kind:'committee',month,snapshot}));
 expect(pages).toHaveLength(1);
 expect(pages[0].text).toContain('Salim Nura');
 expect(pages[0].text).toContain('00000000000000');
 expect(pages[0].text).toContain('RM 640.00');
 expect(pages[0].text).not.toMatch(/Muhammad Muhammad|A13124209|25108500025654|Allocation:|Daily rate:/);
 expect(pages[0].text.match(/Pending/g)).toHaveLength(3);
 withinPaper(pages);
});

it('retains Muhammad for historical collection months',async()=>{
 const snapshot=report('2026-10-01',1);
 const pages=await extract(await gymReportPdf({kind:'committee',month:snapshot.month,snapshot}));
 expect(pages[0].text).toContain('Muhammad Muhammad');
 expect(pages[0].text).toContain('25108500025654');
 expect(pages[0].text).not.toContain('Salim Nura');
});

it('wraps long names and continues large member lists without clipping, losing or duplicating entries',async()=>{
 const snapshot=report('2026-11-01',100);
 snapshot.entries[12].full_name='LONG NAME '+('MUHAMMAD ABDULLAH BIN '.repeat(10)).trim();
 const pages=await extract(await gymReportPdf({kind:'committee',month:snapshot.month,snapshot}));
 expect(pages.length).toBeGreaterThan(1);
 const text=pages.map(page=>page.text).join(' '),compact=text.replace(/\s/g,'');
 for(const entry of snapshot.entries){
  const value=entry.full_name.replace(/\s/g,'');
  expect(compact.split(value).length-1).toBe(1);
 }
 expect(text.match(/PAYMENT TO BE MADE TO/g)).toHaveLength(1);
 expect(text.match(/RM 314\.75/g)).toHaveLength(1);
 expect(text.match(/RM 165\.25/g)).toHaveLength(1);
 withinPaper(pages);
});

it('preserves the monthly payment list, receipt references, dates, totals and pending signature slots',async()=>{
 const snapshot:PaymentListRow[]=[{id:'1',collected_on:'2026-11-10',full_name:'Payment Member',member_reference:'GYM26-0042',
  member_type:'residence',source:'system',approved_at:'2026-11-10T00:00:00Z',amount:40,receipt_no:'KLGMR-2600042'}];
 const pages=await extract(await gymReportPdf({kind:'payments',month:'2026-11-01',snapshot}));
 expect(pages).toHaveLength(1);
 for(const value of ['Monthly Payment List','KLGMR-2600042','Payment Member','GYM26-0042','Total collection RM 40.00',
  'Verified by Fikri','Verified by Kevin','Approved by James'])expect(pages[0].text).toContain(value);
 expect(pages[0].text.replace(/\s/g,'')).toContain('10/11/2026');
 expect(pages[0].text.match(/Pending/g)).toHaveLength(3);
 expect(pages[0].text).not.toMatch(/PAYMENT TO BE MADE TO|Salim Nura|Muhammad Muhammad|Passport:/);
 withinPaper(pages);
});

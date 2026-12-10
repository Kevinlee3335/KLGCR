// @vitest-environment node
import { expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { purchaseOrderPdf } from './pdf';
import type { PurchaseOrder } from './schema';

const order: PurchaseOrder = {
  id:'sample',po_no:'SAMPLE - NAME WRAPPING',order_date:'2026-12-10',
  requested_by:'NOR LIZATUL MUK AWANAH BINTI AHMAD YUSUF',approved_by:'',
  requested_date:'2026-12-10',approved_date:'',created_at:'2026-12-10T03:23:23Z',
  items:[{itemId:'sample',code:'KLGCR-B00059',description:'CEILING FAN',specification:'',quantity:1,unit:'unit',location:'BLK A&B'}],
};

async function inspect(po:PurchaseOrder, artifact?:string){
  const bytes=await purchaseOrderPdf(po);
  if(artifact)writeFileSync(artifact,bytes);
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true});
  const pdf=await task.promise;
  try{
    const page=await pdf.getPage(pdf.numPages);
    const items=(await page.getTextContent()).items.flatMap(item=>'str' in item&&item.str.trim()?[item]:[]);
    const names=items.flatMap((item,index)=>item.str.startsWith('Name:')?[index]:[]);
    expect(names).toHaveLength(2);
    for(const [column,index] of names.entries()){
      const nextDate=items.findIndex((item,i)=>i>index&&item.str.startsWith('Date:'));
      const lines=items.slice(index,nextDate);
      const expected=column===0?po.requested_by:po.approved_at?po.approved_by:'Pending approval';
      expect(lines.map(item=>item.str).join('').replace(/\s/g,'')).toBe(`Name:${expected}`.replace(/\s/g,''));
      for(const line of lines){
        expect(line.transform[4]).toBeCloseTo(column===0?50.5:375,1);
        expect(line.transform[4]+line.width).toBeLessThanOrEqual(column===0?345.6:560.1);
        expect(line.height).toBeCloseTo(12,1);
      }
      expect(lines.at(-1)!.transform[5]-items[nextDate].transform[5]).toBeGreaterThanOrEqual(21.9);
      expect(items[nextDate].str).toContain(column===0?'2026-12-10':po.approved_at?'2026-12-10':'Date:');
      expect(items[nextDate+1].str).toMatch(/^Time:/);
      expect(items[nextDate+1].transform[5]).toBeGreaterThanOrEqual(36);
    }
    return {items,pages:pdf.numPages};
  }finally{await task.destroy();}
}

it('wraps the reported requester name within its column and moves date/time below it',async()=>{
  const result=await inspect(order,'/tmp/klgcr-po-name-wrap.pdf');
  expect(result.pages).toBe(1);
  expect(result.items.filter(item=>item.str.startsWith('Name:'))[0].str).not.toContain('YUSUF');
  expect(result.items.some(item=>item.str.includes('11:23:23 MYT'))).toBe(true);
});
it('keeps maximum-length names in both columns on the page without squeezing the font',async()=>{
  await inspect({...order,requested_by:'MUHAMMAD BIN ABDULLAH '.repeat(10).slice(0,200),approved_by:'NUR AFIFAH BINTI ABDULLAH '.repeat(10).slice(0,200),approved_at:'2026-12-10T04:00:00Z'},'/tmp/klgcr-po-long-names.pdf');
});
it('wraps an unusually long single-word name and paginates items above the reserved footer',async()=>{
  const result=await inspect({...order,requested_by:'W'.repeat(200),approved_by:'M'.repeat(200),approved_at:'2026-12-10T04:00:00Z',items:Array.from({length:10},()=>order.items[0])},'/tmp/klgcr-po-name-wrap-multipage.pdf');
  expect(result.pages).toBeGreaterThan(1);
  const label=result.items.find(item=>item.str==='Requested by:')!;
  const itemRows=result.items.filter(item=>item.str==='CEILING FAN');
  for(const item of itemRows)expect(item.transform[5]).toBeGreaterThan(label.transform[5]+14);
});

// @vitest-environment node
import {it,expect,vi} from 'vitest';
import {PDFDocument} from 'pdf-lib';
import {writeFile} from 'node:fs/promises';
import {approvedBillingPdf,renderApprovedBillingPdf,validateBillingPdf} from './billing-approved-pdf';
import {makeSnapshot,defaultBillingConfig,configSchema} from './billing-preview';
import fixture from './billing-preview-fixture.json';
import {BILLING_APPROVER_ID} from './billing-approval';
const keys=['bungalow-l3','umart','laundrette','mmf-cafe','bungalow-l2','norhenany','emma-omar','utm','flextronics','medicassemblage'];
const config=configSchema.parse({...defaultBillingConfig,...fixture,utilityAccounts:fixture.utilityAccounts.map((account,index)=>({...account,id:keys[index]}))});
function snapshot(kind:'rental'|'utility'){
 const value=makeSnapshot(kind,kind==='utility'?'2026-10':'2026-11','2026-11-02',config,'Admin');
 value.approval={run_id:'11111111-1111-4111-8111-111111111111',approved_by_user:BILLING_APPROVER_ID,approved_by:'James',approved_at:'2026-11-02T04:00:00Z',signature:{strokes:[[[.1,.2],[.8,.7]]]}};
 return value;
}
it.each(['rental','utility'] as const)('prints the complete approved %s template to a real A4 PDF',async kind=>{
 const value=snapshot(kind),bytes=await renderApprovedBillingPdf(value);
 const pdf=await PDFDocument.load(bytes);
 expect(bytes.subarray(0,5).toString()).toBe('%PDF-');
 expect(pdf.getPageCount()).toBe(kind==='rental'?value.lines.length:value.lines.reduce((count,line)=>count+1+(line.details?.length?Math.ceil(line.details.length/3):0),0));
 for(const page of pdf.getPages()){expect(page.getWidth()).toBeCloseTo(595.28,0);expect(page.getHeight()).toBeCloseTo(841.89,0)}
 expect(bytes.length).toBeLessThan(11_000_000);
 if(process.env.BILLING_PDF_QA_DIR)await writeFile(`${process.env.BILLING_PDF_QA_DIR}/${kind}.pdf`,bytes);
},90000);
it('refuses unsigned, empty, HTML or incomplete PDFs',async()=>{
 const value=snapshot('rental');delete value.approval;
 await expect(renderApprovedBillingPdf(value)).rejects.toThrow('James');
 await expect(renderApprovedBillingPdf({...snapshot('rental'),lines:[]})).rejects.toThrow();
 await expect(validateBillingPdf(Buffer.from('<html>code</html>'),1)).rejects.toThrow();
 const pdf=await PDFDocument.create();pdf.addPage();
 await expect(validateBillingPdf(Buffer.from(await pdf.save()),2)).rejects.toThrow('incomplete');
});
it('blocks a corrupted embedded meter image instead of emailing an incomplete invoice',async()=>{
 const value=snapshot('utility');value.lines=value.lines.slice(0,1);
 value.lines[0].details![0].photo='data:image/png;base64,aW52YWxpZA==';
 await expect(renderApprovedBillingPdf(value)).rejects.toThrow(/image/i);
},90000);
it('reuses an archived PDF and blocks archive read errors',async()=>{
 const value=snapshot('rental'),pdf=await PDFDocument.create();for(const _line of value.lines)pdf.addPage();
 const bytes=Buffer.from(await pdf.save());const download=vi.fn().mockResolvedValue({data:new Blob([bytes]),error:null});
 const upload=vi.fn();const db={storage:{from:()=>({download,upload})}} as unknown as Parameters<typeof approvedBillingPdf>[0];
 expect(await approvedBillingPdf(db,value.approval!.run_id,value)).toEqual(bytes);expect(upload).not.toHaveBeenCalled();
 download.mockResolvedValue({data:null,error:{statusCode:'503',message:'Storage unavailable'}});
 await expect(approvedBillingPdf(db,value.approval!.run_id,value)).rejects.toThrow('read archived');expect(upload).not.toHaveBeenCalled();
});

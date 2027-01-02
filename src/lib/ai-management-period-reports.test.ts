// @vitest-environment node
import {expect,it} from 'vitest';
import {PDFDocument} from 'pdf-lib';
import {writeFileSync} from 'node:fs';
import {dueManagementPeriods,sumReportReceipts,renderManagementReport,type ReportData} from './ai-management-period-reports';
it('uses completed Malaysia periods, recovers overdue archives, and waits for 09:30',()=>{
 expect(dueManagementPeriods(new Date('2027-01-01T01:29:59Z'))).toEqual([]);
 const p=dueManagementPeriods(new Date('2027-01-01T01:30Z'));
 expect(p).toEqual([
  {kind:'daily',start:'2026-12-31',end:'2027-01-01',priorStart:'2026-12-30'},
  {kind:'weekly',start:'2026-12-21',end:'2026-12-28',priorStart:'2026-12-14'},
  {kind:'monthly',start:'2026-12-01',end:'2027-01-01',priorStart:'2026-11-01'},
 ]);
 expect(dueManagementPeriods(new Date('2027-01-04T01:30Z'))[1].start).toBe('2026-12-28');
});
it('separates mixed receipt amounts without double-counting; rejects missing and duplicate allocations',()=>{
 const receipts=[{id:'a',kind:'billing',amount:135.20},{id:'b',kind:'gym',amount:40},{id:'c',kind:'rental',amount:10}];
 const allocations=[{receipt_id:'a',run_id:'r',line_index:0,amount:100,billing_preview_runs:{kind:'rental'}},{receipt_id:'a',run_id:'u',line_index:0,amount:35.2,billing_preview_runs:{kind:'utility'}}];
 expect(sumReportReceipts(receipts,allocations)).toEqual([110,35.2,40]);
 expect(()=>sumReportReceipts(receipts,allocations.slice(0,1))).toThrow();
 expect(()=>sumReportReceipts(receipts,[...allocations,allocations[0]])).toThrow();
});
it('generates genuine readable multi-page A4 PDF with long evidence and unverified values',async()=>{
 const p=dueManagementPeriods(new Date('2027-01-01T01:30Z'))[0];
 const data:ReportData={priorStart:p.priorStart,metrics:[{label:'Repairs',value:14,previous:null,unit:'count'},{label:'Rental collections',value:32.1,previous:0,unit:'MYR'}],
  observations:Array.from({length:24},(_,i)=>({department:'AI Maintenance',title:'Recorded finding '+(i+1),detail:'Evidence only. '+('Review the original source record and preserve outstanding work. '.repeat(5)),severity:'warning'})),notes:['No technical errors or charges in this shared report.']};
 const pdf=await renderManagementReport(p,'2027-01-01T01:30Z',data);
 expect(Buffer.from(pdf).subarray(0,5).toString()).toBe('%PDF-');
 const parsed=await PDFDocument.load(pdf);expect(parsed.getPageCount()).toBeGreaterThan(1);
 expect(parsed.getPage(0).getWidth()).toBeCloseTo(595.28);
 if(process.env.KLGCR_TEST_PDF_PATH)writeFileSync(process.env.KLGCR_TEST_PDF_PATH,pdf);
});

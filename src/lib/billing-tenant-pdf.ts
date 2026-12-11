import {createHash} from 'node:crypto';
import {PDFDocument, PDFName} from 'pdf-lib';
import type {createAdminClient} from './supabase/admin';
import type {BillingSnapshot} from './billing-preview';
import {approvedPackPath, cachedBillingPdf, readArchivedBillingPdf, renderBillingPdf, validateBillingPdf} from './billing-approved-pdf';

export class BillingEvidenceError extends Error {}

const compact = (value:string) => value.toUpperCase().replace(/\s+/g,'');

// Use the saved PDF's actual invoice boundaries. Evidence can span multiple
// pages, so an archive index is never a PDF page number.
async function originalTenantPages(bytes:Buffer,snapshot:BillingSnapshot,index:number) {
 const {getDocument} = await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task = getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true});
 try {
  const pdf = await task.promise;
  const pages:string[] = [];
  const starts:number[] = [];
  for(let number=1;number<=pdf.numPages;number++) {
   const page=await pdf.getPage(number);
   const content=await page.getTextContent();
   const text=compact(content.items.flatMap(item=>'str' in item ? [item.str] : []).join(' '));
   if(text.includes('BILLNO') || text.includes('UTILITIESSTATEMENT(')) starts.push(pages.length);
   pages.push(text);
  }
  if(starts[0]!==0 || starts.length!==snapshot.lines.length) throw Error('Unrecognized archived invoice boundaries.');
  for (const [position,line] of snapshot.lines.entries()) {
   const start=starts[position], end=starts[position+1]??pages.length;
   const statement=snapshot.kind==='utility' && pages[start].includes('UTILITIESSTATEMENT(');
   if(!statement && !(pages[start].includes(compact(line.billNo)) && pages[start].includes(compact(line.name)))) throw Error('Archived invoice number mismatch.');
   if(snapshot.kind==='rental' && end!==start+1) throw Error('Unexpected pages in archived rental invoice.');
   if(snapshot.kind==='utility' && (end<=start+1 || !pages[start+1].includes(compact(line.name)+'UTILITIESREADING'))) {
    throw Error('Archived utility evidence belongs to another invoice or is missing.');
   }
  }
  const from=starts[index], to=starts[index+1]??pages.length;
  const line=snapshot.lines[index];
  const amount=line.amount.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
  if(!pages[from].includes(amount)) throw Error('The saved invoice total could not be verified.');
  if(snapshot.kind==='utility'){
   const evidence=pages.slice(from+1,to).join('');
   if(evidence.includes('NOPHOTOONFILE') || !line.details?.every(meter=>evidence.includes(compact(meter.label)))){
    throw new BillingEvidenceError('The archived meter evidence is incomplete.');
   }
  }
  const source=await PDFDocument.load(bytes,{updateMetadata:false}), result=await PDFDocument.create({updateMetadata:false});
  const indices=Array.from({length:to-from},(_,i)=>from+i);
  for(const n of indices) {
   // PDF-lib follows references while copying. Remove possible links and
   // page actions before it can traverse into another tenant's page graph.
   const node=source.getPage(n).node;
   node.delete(PDFName.of('Annots'));
   node.delete(PDFName.of('AA'));
  }
  const selected=await result.copyPages(source,indices);
  for(const page of selected) result.addPage(page);
  return validateBillingPdf(Buffer.from(await result.save()),selected.length);
 } finally {
  await task.destroy();
 }
}

export async function tenantBillingPdf(db:ReturnType<typeof createAdminClient>,runId:string,snapshot:BillingSnapshot,index:number) {
 const line=snapshot.lines[index];
 if(!line || !line.billNo || !line.name || !Number.isFinite(line.amount)) throw Error('Incomplete saved invoice.');
 const minimumPages=snapshot.kind==='utility'?2:1;
 const storage=db.storage.from('billing-customer-invoices');
 const selected={...snapshot,lines:[line],total:line.amount};
 const key=createHash('sha256').update(JSON.stringify(selected)).digest('hex');
 const path=`tenant-invoices/${runId}/${index}/v1-${key}.pdf`;
 return cachedBillingPdf(storage,path,minimumPages,async()=>{
  if(snapshot.kind==='utility'){
   const {requireCustomerMeterEvidence}=await import('./billing-customer-meter-pages');
   try{requireCustomerMeterEvidence(line);}catch{throw new BillingEvidenceError('This saved Utilities bill is missing a dated reading or an original meter photo. Please review its evidence.');}
  }
  if(snapshot.approval) {
   const original=await readArchivedBillingPdf(storage,approvedPackPath(runId,snapshot),snapshot.lines.length);
   if(original)return originalTenantPages(original,snapshot,index);
  }
  // Drafts and older approvals with no archived pack use only this tenant's
  // saved snapshot. Revisions and approvals have distinct immutable cache keys.
  const bytes=await renderBillingPdf(selected);
  return validateBillingPdf(bytes,minimumPages);
 });
}

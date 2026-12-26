import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {z} from 'zod';
import type {createAdminClient} from './supabase/admin';
import type {ManagementFinding} from './ai-management-findings';
import {roleLabels} from './ai-management-roles';
type DB=ReturnType<typeof createAdminClient>;
export const reportKind=z.enum(['daily','weekly','monthly']);
export type ReportKind=z.infer<typeof reportKind>;
export type Period={kind:ReportKind;start:string;end:string;priorStart:string};
const day=(date:Date)=>date.toISOString().slice(0,10);
const offset=(date:Date,days:number)=>new Date(date.getTime()+days*86400000);
export function dueManagementPeriods(now:Date):Period[]{
 const local=new Date(now.getTime()+8*3600000);
 if(local.getUTCHours()*60+local.getUTCMinutes()<570)return [];
 const today=new Date(day(local)+'T00:00:00Z');
 const monday=offset(today,-((today.getUTCDay()+6)%7));
 const month=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),1));
 return [
  {kind:'daily',start:day(offset(today,-1)),end:day(today),priorStart:day(offset(today,-2))},
  {kind:'weekly',start:day(offset(monday,-7)),end:day(monday),priorStart:day(offset(monday,-14))},
  {kind:'monthly',start:day(new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()-1,1))),end:day(month),
   priorStart:day(new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()-2,1)))},
 ];
}
const metricSchema=z.object({label:z.string(),value:z.number().nullable(),previous:z.number().nullable(),unit:z.enum(['count','MYR'])});
export const reportDataSchema=z.object({
 metrics:z.array(metricSchema).max(25),observations:z.array(z.object({department:z.string(),title:z.string(),detail:z.string(),severity:z.enum(['critical','warning','info','unknown'])})).max(40),
 priorStart:z.string(),notes:z.array(z.string()).max(15),
});
export type ReportData=z.infer<typeof reportDataSchema>;
type Metric=z.infer<typeof metricSchema>;
const timestamp=(d:string)=>d+'T00:00:00+08:00';
const countSafe=async(read:()=>PromiseLike<{count:number|null;error:unknown}>):Promise<number|null>=>{
 try{const r=await read();return r.error?null:z.number().int().nonnegative().parse(r.count);}catch{return null;}
};
// No joins to personal evidence, bank information, or external services.
async function repeatComplaintLocations(db:DB,start:string,end:string):Promise<number|null>{
 try{
  const r=await db.from('complaints').select('block_id,room_no,category',{count:'exact'}).gte('submitted_at',timestamp(start)).lt('submitted_at',timestamp(end)).limit(1000);
  if(r.error||r.count===null||r.data?.length!==r.count)throw Error('Incomplete repeat coverage');
  const rows=z.array(z.object({block_id:z.number(),room_no:z.string(),category:z.string()})).parse(r.data);
  const groups=new Map<string,number>();
  for(const row of rows){const key=JSON.stringify([row.block_id,row.room_no.trim().toUpperCase(),row.category.trim().toLowerCase()]);groups.set(key,(groups.get(key)??0)+1);}
  return [...groups.values()].filter(n=>n>1).length;
 }catch{return null;}
}
async function periodCounts(db:DB,start:string,end:string):Promise<(number|null)[]>{
 const head={count:'exact',head:true} as const;
 const range=(table:string,col:string)=>db.from(table).select('id',head).gte(col,timestamp(start)).lt(col,timestamp(end));
 return Promise.all([
  countSafe(()=>range('complaints','submitted_at')),
  repeatComplaintLocations(db,start,end),
  countSafe(()=>range('maintenance_jobs','completed_at').eq('status','completed')),
  countSafe(()=>range('checkout_rooms','ready_at').is('deleted_at',null)),
  countSafe(()=>range('inventory_issue_history','issued_at')),
  countSafe(()=>range('inventory_purchase_orders','approved_at')),
  countSafe(()=>range('inventory_po_receipts','received_at')),
  countSafe(()=>range('supplier_mail_documents','created_at').eq('folder','Quotation')),
  countSafe(()=>range('compliance_cycle_documents','james_approved_at').eq('kind','quotation').eq('source','supplier_email').eq('review_stage','approved')),
  countSafe(()=>db.from('fire_safety_compliance_checks').select('record_id',head).gte('completed_at',timestamp(start)).lt('completed_at',timestamp(end))),
  countSafe(()=>db.from('compliance_cycles').select('id,compliance_records!inner(record_type)',head).eq('compliance_records.record_type','servicing').eq('status','completed').gte('completed_at',timestamp(start)).lt('completed_at',timestamp(end))),
 ]);
}
const cents=(x:unknown)=>{const n=z.number().finite().nonnegative().parse(x);const c=Math.round(n*100);if(!Number.isSafeInteger(c)||Math.abs(n*100-c)>0.00001)throw Error('invalid cents');return c};
const receiptsSchema=z.array(z.object({id:z.string(),kind:z.string(),amount:z.number()}));
const allocationsSchema=z.array(z.object({receipt_id:z.string(),run_id:z.string(),line_index:z.number().int().nonnegative(),amount:z.number().positive(),billing_preview_runs:z.union([z.object({kind:z.string()}),z.tuple([z.object({kind:z.string()})])])}));
export function sumReportReceipts(receipts:unknown,allocations:unknown):[number,number,number]{
 const rows=receiptsSchema.parse(receipts),parts=allocationsSchema.parse(allocations);
 const result:number[]=[0,0,0],seen=new Set<string>(),receiptIds=new Set<string>();
 const index=(kind:string)=>kind==='rental'?0:kind==='utility'?1:kind==='gym'?2:-1;
 for(const rec of rows){
  if(receiptIds.has(rec.id))throw Error('duplicate receipt');receiptIds.add(rec.id);
  if(rec.kind==='billing'){
   let total=0;
   for(const a of parts.filter(x=>x.receipt_id===rec.id)){
    const key=a.receipt_id+':'+a.run_id+':'+a.line_index;
    const i=index(Array.isArray(a.billing_preview_runs)?a.billing_preview_runs[0].kind:a.billing_preview_runs.kind);
    if(seen.has(key)||i<0||i===2)throw Error('invalid allocation');
    seen.add(key);const amount=cents(a.amount);total+=amount;result[i]+=amount;
   }
   if(total<=0||total!==cents(rec.amount))throw Error('incomplete allocations');
  }else{const i=index(rec.kind);if(i>=0)result[i]+=cents(rec.amount);}
 }
 return result.map(c=>c/100) as [number,number,number];
}
async function periodCollections(db:DB,start:string,end:string):Promise<(number|null)[]>{
 try{
  const r=await db.from('official_receipts').select('id,kind,amount',{count:'exact'}).gte('paid_on',start).lt('paid_on',end).in('kind',['rental','utility','gym','billing']).limit(1000);
  if(r.error||r.count===null||r.data?.length!==r.count)throw Error('incomplete receipt coverage');
  const rows=receiptsSchema.parse(r.data), ids=rows.filter(x=>x.kind==='billing').map(x=>x.id);
  const parts:unknown[]=[];
  for(let i=0;i<ids.length;i+=50){
   const a=await db.from('billing_payment_allocations').select('receipt_id,run_id,line_index,amount,billing_preview_runs!inner(kind)',{count:'exact'}).in('receipt_id',ids.slice(i,i+50)).limit(1000);
   if(a.error||a.count===null||a.data?.length!==a.count)throw Error('incomplete allocation coverage');
   parts.push(...a.data);
  }
  return sumReportReceipts(rows,parts);
 }catch{return [null,null,null];}
}
const labels=['Complaints received','Repeated complaint location/category groups','Repairs with completed status and completion date','Rooms with recorded ready date','Material issue records','Purchase orders approved','PO receipt records','Supplier quotation documents archived','Linked supplier quotations approved','Fire inspection check rows completed','Servicing cycles completed','Rental official receipt collections','Utilities official receipt collections','Gym official receipt collections'];
function observations(findings:ManagementFinding[],privateReport=false):ReportData['observations']{
 return findings.filter(f=>privateReport||f.agent!=='it').map(f=>({department:roleLabels[f.agent],title:f.title,detail:f.detail,severity:f.severity}));
}
async function buildData(db:DB,period:Period,findings:ManagementFinding[]):Promise<ReportData>{
 const range=async(start:string,end:string)=>{const [counts,collected]=await Promise.all([periodCounts(db,start,end),periodCollections(db,start,end)]);return [...counts,...collected];};
 const [current,prior]=await Promise.all([range(period.start,period.end),range(period.priorStart,period.start)]);
 return {priorStart:period.priorStart,metrics:labels.map((label,i):Metric=>({label,value:current[i],previous:prior[i],unit:i>=11?'MYR':'count'})),observations:observations(findings),
  notes:['Period totals use recorded dates and current source status; they are not reconstructed historical state. End dates are exclusive.','Current observations are the snapshot at report generation, not the historical end-of-period position.','Collections reflect official receipts and verified combined-receipt allocations only; not all payment ledgers, arrears, or actual bank settlement.','Repeated groups use the same recorded block, room and category within the period; not proof of the same recurring defect.','Unverified is not zero. PO and material movement counts are not procurement spending. Supplier document activity is not a service performance score.','Review warning and unverified items in their source modules; this report does not change records.']};
}
export function metricValue(value:number|null,unit:Metric['unit']){return value===null?'Unverified':unit==='MYR'?'RM '+value.toFixed(2):String(value);}
const clean=(v:string)=>v.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[–—]/g,'-').replace(/[’‘]/g,"'").replace(/[“”]/g,'"').replace(/[^\x20-\x7E\n]/g,'?');
export async function renderManagementReport(period:Period,generatedAt:string,data:ReportData,privateReport=false):Promise<Uint8Array>{
 const pdf=await PDFDocument.create();const regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
 const width=595.28,height=841.89,margin=40,ink=rgb(.12,.12,.12),gold=rgb(.76,.61,.31),gray=rgb(.35,.35,.35);
 let page=pdf.addPage([width,height]),y=0;
 const header=()=>{
  page.drawRectangle({x:0,y:height-66,width,height:66,color:ink});page.drawText('KLGCR  |  AI MANAGEMENT',{x:margin,y:height-29,size:15,font:bold,color:gold});
  page.drawText(clean(period.kind.toUpperCase()+' REPORT'+(privateReport?' - KEVIN ONLY':'')+'  |  '+period.start+' to '+period.end+' (exclusive)'),{x:margin,y:height-49,size:10,font:regular,color:rgb(1,1,1)});
  y=height-86;
 };
 header();
 const ensure=(h:number)=>{if(y-h<53){page=pdf.addPage([width,height]);header();}};
 const lines=(value:string,size=10,heading=false)=>{
  const font=heading?bold:regular,words=clean(value).split(/\s+/),limit=width-margin*2;
  let line='';const out:string[]=[];
  for(const word of words){if(font.widthOfTextAtSize(word,size)>limit){if(line){out.push(line);line='';}let piece='';for(const ch of word){if(font.widthOfTextAtSize(piece+ch,size)>limit){out.push(piece);piece='';}piece+=ch;}line=piece;continue;}const next=line?line+' '+word:word;if(font.widthOfTextAtSize(next,size)>limit){out.push(line);line=word;}else line=next;}
  if(line)out.push(line);
  for(const text of out){ensure(size+5);page.drawText(text,{x:margin,y,size,font,color:heading?ink:gray});y-=size+5;}y-=4;
 };
 lines('Malaysia time | Generated: '+new Intl.DateTimeFormat('en-MY',{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'short'}).format(new Date(generatedAt))+' MYT',9);
 lines('Period results and comparison',14,true);
 lines('Previous comparison: '+data.priorStart+' to '+period.start+' (exclusive)',10);
 for(const item of data.metrics){
  ensure(36);lines(item.label,10,true);lines('Current: '+metricValue(item.value,item.unit)+'    |    Previous: '+metricValue(item.previous,item.unit),10);
 }
 lines('Current priorities and observations',14,true);
 const order={critical:0,warning:1,unknown:2,info:3};
 for(const f of [...data.observations].sort((a,b)=>order[a.severity]-order[b.severity])){
  ensure(45);lines(f.department+' - '+f.title+' ['+f.severity+']',10,true);lines(f.detail,10);
 }
 lines('Report scope and follow-up',14,true);
 for(const note of data.notes)lines('- '+note,9);
 const pages=pdf.getPages();pages.forEach((p,i)=>{p.drawLine({start:{x:margin,y:42},end:{x:width-margin,y:42},color:gold,thickness:1});p.drawText('Internal management evidence | '+(i+1)+' / '+pages.length,{x:margin,y:27,font:regular,size:9,color:gray});});
 pdf.setTitle('KLGCR '+period.kind+' AI Management Report');const bytes=await pdf.save();
 if((await PDFDocument.load(bytes)).getPageCount()===0)throw Error('Empty PDF');return bytes;
}
export async function archiveDueManagementReports(db:DB,now:Date,findings:ManagementFinding[]):Promise<boolean>{
 let ok=true;
 for(const period of dueManagementPeriods(now)){
  try{
   const existing=await db.from('ai_management_period_reports').select('id').eq('kind',period.kind).eq('period_start',period.start).eq('period_end',period.end).maybeSingle();
   if(existing.error){ok=false;continue;}if(existing.data)continue;
   const generated=now.toISOString(),data=await buildData(db,period,findings);
   const [publicPdf,privatePdf]=await Promise.all([renderManagementReport(period,generated,data),renderManagementReport(period,generated,{...data,observations:observations(findings,true)},true)]);
   const saved=await db.from('ai_management_period_reports').insert({kind:period.kind,period_start:period.start,period_end:period.end,generated_at:generated,
    data,pdf_base64:Buffer.from(publicPdf).toString('base64'),private_pdf_base64:Buffer.from(privatePdf).toString('base64')});
   if(saved.error&&saved.error.code!=='23505')ok=false;
  }catch{ok=false;}
 }
 return ok;
}

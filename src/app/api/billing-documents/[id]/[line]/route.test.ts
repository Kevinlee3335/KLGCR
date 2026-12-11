// @vitest-environment node
import {beforeEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {PDFDocument, PDFName, PDFPageLeaf, PDFString} from 'pdf-lib';
import {makeSnapshot,defaultBillingConfig,configSchema,type BillingSnapshot} from '@/lib/billing-preview';
import fixture from '@/lib/billing-preview-fixture.json';
import {BILLING_APPROVER_ID,withBillingApproval} from '@/lib/billing-approval';
import {approvedPackPath,renderApprovedBillingPdf} from '@/lib/billing-approved-pdf';
import {writeFile} from 'node:fs/promises';
import sharp from 'sharp';
const mocks=vi.hoisted(()=>({profile:vi.fn(),db:vi.fn(),admin:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:mocks.profile}));
vi.mock('@/lib/supabase/server',()=>({createClient:mocks.db}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:mocks.admin}));
import {GET} from './route';
const id='11111111-1111-4111-8111-111111111111';
const config=configSchema.parse({...defaultBillingConfig,...fixture});
const rental=makeSnapshot('rental','2026-11','2026-11-01',config,'Admin');
const approval={run_id:id,approved_by_user:BILLING_APPROVER_ID,approved_by:'James',approved_at:'2026-10-28T01:00:00Z',signature:{strokes:[[[.1,.2],[.8,.7]] as [number,number][]]}};
const open=(line='0',download=true)=>GET(new NextRequest('https://example.test/doc'+(download?'?download=1':'')),{params:Promise.resolve({id,line})});
function database(snapshot=rental,signed:unknown=null,historical=false){
 mocks.db.mockResolvedValue({from:(table:string)=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:table==='billing_preview_runs'?{id,kind:snapshot.kind,period:snapshot.period,snapshot,historical_balance:historical}:signed,error:null})})});
 const files=new Map<string,Buffer>();
 const download=vi.fn(async(path:string)=>files.has(path)?{data:new Blob([new Uint8Array(files.get(path)!)]),error:null}:{data:null,error:{statusCode:'404',message:'Not found'}});
 const upload=vi.fn(async(path:string,bytes:Buffer)=>{files.set(path,bytes);return {error:null}});
 mocks.admin.mockReturnValue({storage:{from:()=>({download,upload})}});
 return {files,download,upload};
}
async function readPdf(response:Response){
 expect(response.status).toBe(200);expect(response.headers.get('content-type')).toBe('application/pdf');
 expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename=".+\.pdf"$/);
 expect(response.headers.get('cache-control')).toBe('private, no-store');
 const bytes=Buffer.from(await response.arrayBuffer());expect(bytes.subarray(0,5).toString()).toBe('%PDF-');
 const {getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(bytes),useSystemFonts:true,isEvalSupported:false});
 try{
  const pdf=await task.promise,pages:{text:string;images:number}[]=[];
  for(let n=1;n<=pdf.numPages;n++){
   const page=await pdf.getPage(n),content=await page.getTextContent(),drawing=await page.getOperatorList();
   pages.push({text:content.items.flatMap(item=>'str' in item?[item.str]:[]).join(' '),images:drawing.fnArray.filter(op=>op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject).length});
  }
  return {bytes,pages};
 }finally{await task.destroy()}
}
beforeEach(()=>{vi.clearAllMocks();mocks.profile.mockResolvedValue({role:'admin'})});
it.each([null,{role:'cleaner'},{role:'maintenance_staff'}])('denies unauthorized access before reading billing data',async profile=>{
 mocks.profile.mockResolvedValue(profile);expect((await open()).status).toBe(403);expect(mocks.db).not.toHaveBeenCalled();expect(mocks.admin).not.toHaveBeenCalled();
});
it('opens one original HTML preview with the saved James signature and company seal',async()=>{
 database(rental,approval);const response=await open('1',false);const html=await response.text();
 expect(html).toContain(rental.lines[1].billNo);expect(html).not.toContain(rental.lines[0].billNo);
 expect(html).toContain('James approval signature');expect(html).toContain('data:image/png;base64,');expect(mocks.admin).not.toHaveBeenCalled();
});
it('prints a clearly pending single-tenant PDF; a viewer can reuse it and forged snapshot signatures are ignored',async()=>{
 const {upload}=database({...rental,approval});
 const first=await readPdf(await open('1'));expect(first.pages).toHaveLength(1);
 expect(first.pages[0].text).toContain('Pending James approval');expect(first.pages[0].text).toContain(rental.lines[1].billNo);
 expect(first.pages[0].text).not.toContain(rental.lines[0].billNo);
 mocks.profile.mockResolvedValue({role:'management_viewer'});expect(Buffer.from(await (await open('1')).arrayBuffer())).toEqual(first.bytes);
 expect(upload).toHaveBeenCalledTimes(1);
},90000);
it('returns only the selected original approved rental page and its signature and seal',async()=>{
 const {files,upload}=database(rental,approval);
 const original=withBillingApproval(rental,approval);
 const pack=await PDFDocument.load(await renderApprovedBillingPdf(original));
 const privateNote='Private note for a different tenant';
 const link=pack.context.obj({Type:'Annot',Subtype:'Link',Contents:PDFString.of(privateNote),Rect:[0,0,20,20],Dest:[pack.getPage(0).ref,'Fit']});
 pack.getPage(1).node.set(PDFName.of('Annots'),pack.context.obj([pack.context.register(link)]));
 files.set(approvedPackPath(id,original),Buffer.from(await pack.save()));
 const {bytes,pages}=await readPdf(await open('1'));
 const result=await PDFDocument.load(bytes);
 const objects=result.context.enumerateIndirectObjects().map(([,object])=>object);
 expect(objects.filter(object=>object instanceof PDFPageLeaf)).toHaveLength(1);
 expect(objects.some(object=>object.toString().includes(privateNote))).toBe(false);
 expect(pages).toHaveLength(1);expect(pages[0].text).toContain(rental.lines[1].billNo);expect(pages[0].text).toContain(rental.lines[1].name);
 expect(pages[0].text).not.toContain(rental.lines[0].name);expect(pages[0].images).toBeGreaterThanOrEqual(2);
 expect(upload).toHaveBeenCalledOnce();
 if(process.env.BILLING_PDF_QA_DIR)await writeFile(process.env.BILLING_PDF_QA_DIR+'/tenant-rental.pdf',bytes);
},90000);
async function utilityPack(){
 const keys=['bungalow-l3','umart','laundrette','mmf-cafe','bungalow-l2','norhenany','emma-omar','utm','flextronics','medicassemblage'];
 const value=makeSnapshot('utility','2026-10','2026-11-02',configSchema.parse({...config,utilityAccounts:config.utilityAccounts.map((a,i)=>({...a,id:keys[i]}))}),'Admin');
 const sample=(color:string)=>sharp({create:{width:48,height:72,channels:3,background:color}}).png().toBuffer().then(b=>'data:image/png;base64,'+b.toString('base64'));
 const [previous,current]=await Promise.all([sample('red'),sample('blue')]);
 for(const line of value.lines)for(const meter of line.details??[])Object.assign(meter,{previousDate:'2026-09-03',currentDate:'2026-10-03',previousPhoto:previous,photo:current});
 return value;
}
it('extracts the selected Utilities invoice or multi-page statement and all original meter photos from the saved pack',async()=>{
 const value=await utilityPack(),{files}=database(value,approval),original=withBillingApproval(value,approval);
 files.set(approvedPackPath(id,original),await renderApprovedBillingPdf(original));
 for(const idx of [1,value.lines.findIndex(l=>l.accountId==='utm')]){
  const line=value.lines[idx],meters=line.details!;
  const {bytes,pages}=await readPdf(await open(String(idx)));
  expect(pages[0].text.replaceAll(' ','')).toContain(line.amount.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2}));
  expect(pages).toHaveLength(1+Math.ceil(meters.length/3));
  expect(pages[1].text).toContain(line.name);
  const evidence=pages.slice(1).map(p=>p.text).join(' ');
  expect(evidence).toContain('03/09/2026');expect(evidence).toContain('03/10/2026');
  expect(evidence).not.toContain(value.lines[idx+1].name);
  for(const meter of meters)expect(evidence).toContain(meter.label);
  expect(pages.slice(1).reduce((sum,p)=>sum+p.images,0)).toBe(2*meters.length);
  if(process.env.BILLING_PDF_QA_DIR)await writeFile(process.env.BILLING_PDF_QA_DIR+`/tenant-utilities-${idx}.pdf`,bytes);
 }
},90000);
it('blocks incomplete original evidence, invalid stored approvals and historical balances',async()=>{
 const value=await utilityPack();delete value.lines[0].details![0].previousPhoto;const {upload}=database(value,approval);
 expect((await open()).status).toBe(409);expect(upload).not.toHaveBeenCalled();
 database(rental,{...approval,signature:{}});expect((await open()).status).toBe(409);
 database(rental,null,true);expect((await open()).status).toBe(409);
});
it('blocks a mismatched approved pack rather than returning another tenant page',async()=>{
 const {files}=database(rental,approval);const original=withBillingApproval(rental,approval);
 const swapped:BillingSnapshot={...original,lines:[...original.lines].reverse()};
 files.set(approvedPackPath(id,original),await renderApprovedBillingPdf(swapped));expect((await open()).status).toBe(503);
},90000);
it('rejects invalid or missing line numbers',async()=>{
 database();expect((await open('9999')).status).toBe(404);expect((await open('-1')).status).toBe(400);
});

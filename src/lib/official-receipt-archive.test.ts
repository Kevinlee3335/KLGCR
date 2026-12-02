// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
import type {OfficialReceipt} from './official-receipt';
const mocks=vi.hoisted(()=>({render:vi.fn(),admin:vi.fn()}));
vi.mock('./official-receipt',()=>({financialPdf:mocks.render}));
vi.mock('./supabase/admin',()=>({createAdminClient:mocks.admin}));
import {getOfficialReceiptPdf,officialReceiptArchivePath,officialReceiptArchiveMaxBytes} from './official-receipt-archive';
const pdf=(label:string)=>Buffer.from('%PDF-'+label);
const receipt:OfficialReceipt={id:'11111111-1111-4111-8111-111111111111',receipt_no:'KLGCR/2600001',kind:'gym',paid_on:'2026-12-01',payer:'Test Member',email:'test@example.invalid',amount:40,description:'Gym renewal - 2026-12',bank_reference:'REF1',proof_path:'student/proof.jpg',emailed_at:null,email_error:null,issuer_signature:{strokes:[[[.1,.2],[.4,.5]]]}};
function storage(){
 const objects=new Map<string,Buffer>();
 const download=vi.fn(async(path:string)=>objects.has(path)?{data:new Blob([new Uint8Array(objects.get(path)!)]),error:null}:{data:null,error:{statusCode:'404'}});
 const upload=vi.fn(async(path:string,bytes:Buffer)=>{objects.set(path,Buffer.from(bytes));return {error:null};});
 const from=vi.fn(()=>({download,upload}));
 const db={storage:{from}} as unknown as Parameters<typeof getOfficialReceiptPdf>[1];
 return {objects,download,upload,from,db:db!};
}
beforeEach(()=>{vi.resetAllMocks();mocks.render.mockResolvedValue(pdf('new-issued-original'));});
it('reads one existing private original without rendering, writing or looking up other data',async()=>{
 const s=storage(),path=officialReceiptArchivePath(receipt);s.objects.set(path,pdf('first-issued-copy'));
 expect(await getOfficialReceiptPdf(receipt,s.db)).toEqual(pdf('first-issued-copy'));expect(s.download).toHaveBeenCalledExactlyOnceWith(path);expect(s.from).toHaveBeenCalledWith('gym-payment-evidence');expect(mocks.render).not.toHaveBeenCalled();expect(s.upload).not.toHaveBeenCalled();expect(mocks.admin).not.toHaveBeenCalled();
});
it('backfills a genuinely missing original once and reuses the exact archived bytes',async()=>{
 const s=storage(),first=await getOfficialReceiptPdf(receipt,s.db),second=await getOfficialReceiptPdf(receipt,s.db),path=officialReceiptArchivePath(receipt);
 expect(first).toEqual(second);expect(mocks.render).toHaveBeenCalledExactlyOnceWith({receipt});expect(s.upload).toHaveBeenCalledExactlyOnceWith(path,pdf('new-issued-original'),{contentType:'application/pdf',upsert:false,cacheControl:'0'});expect(s.objects.get(path)).toEqual(first);
});
it('does not let delivery status, contact email or proof-path changes regenerate an issued receipt',()=>{
 expect(officialReceiptArchivePath({...receipt,email:'changed@example.invalid',emailed_at:'2026-12-02T00:00:00Z',email_error:'retry',proof_path:'another/proof.pdf'})).toBe(officialReceiptArchivePath(receipt));
 expect(officialReceiptArchivePath({...receipt,issuer_signature:{strokes:receipt.issuer_signature!.strokes}})).toBe(officialReceiptArchivePath(receipt));
 expect(officialReceiptArchivePath({...receipt,amount:'40.00' as unknown as number})).toBe(officialReceiptArchivePath(receipt));
});
it.each(['receipt_no','kind','paid_on','payer','amount','description','bank_reference','issuer_signature'] as const)('preserves old originals and uses a new path if genuine source %s changes',key=>{
 const next={receipt_no:'KLGCR/2600002',kind:'rental',paid_on:'2026-12-02',payer:'Corrected Company',amount:41,description:'Corrected source',bank_reference:'REF2',issuer_signature:{imageDataUrl:'data:image/png;base64,actual'}};
 expect(officialReceiptArchivePath({...receipt,[key]:next[key]})).not.toBe(officialReceiptArchivePath(receipt));
});
it('coalesces concurrent same-client requests and gives callers independent byte buffers',async()=>{
 const s=storage();let finish!:(value:Buffer)=>void;mocks.render.mockImplementation(()=>new Promise<Buffer>(resolve=>{finish=resolve;}));
 const one=getOfficialReceiptPdf(receipt,s.db),two=getOfficialReceiptPdf({...receipt},s.db);await vi.waitFor(()=>expect(mocks.render).toHaveBeenCalledTimes(1));finish(pdf('one'));
 const [a,b]=await Promise.all([one,two]);expect(a).toEqual(b);expect(a).not.toBe(b);expect(s.download).toHaveBeenCalledTimes(1);expect(s.upload).toHaveBeenCalledTimes(1);
});
it.each([{statusCode:'500'},{statusCode:'403'},{statusCode:'400',message:'Unauthorized'},{statusCode:'503',code:'not_found'}])('does not regenerate after non-missing storage failure %j',async error=>{
 const s=storage();s.download.mockResolvedValue({data:null,error} as never);await expect(getOfficialReceiptPdf(receipt,s.db)).rejects.toThrow('Unable to read');expect(mocks.render).not.toHaveBeenCalled();expect(s.upload).not.toHaveBeenCalled();
});
it.each([{statusCode:'400',message:'Object not found'},{statusCode:'400',error:'not_found'},{code:'NoSuchKey'}])('accepts actual Storage missing-object form %j',async error=>{
 const s=storage();s.download.mockResolvedValueOnce({data:null,error} as never);expect(await getOfficialReceiptPdf(receipt,s.db)).toEqual(pdf('new-issued-original'));expect(s.upload).toHaveBeenCalledTimes(1);
});
it('uses a concurrently saved winner after409 without overwriting it',async()=>{
 const s=storage();s.upload.mockImplementation(async(path:string)=>{s.objects.set(path,pdf('durable-winning-original'));return {error:{statusCode:'409'}} as never;});
 expect(await getOfficialReceiptPdf(receipt,s.db)).toEqual(pdf('durable-winning-original'));expect(s.download).toHaveBeenCalledTimes(2);expect(s.upload).toHaveBeenCalledTimes(1);
});
it('does not return an unsaved PDF when upload fails and permits a later safe retry',async()=>{
 const s=storage();s.upload.mockResolvedValueOnce({error:{statusCode:'500'}} as never);await expect(getOfficialReceiptPdf(receipt,s.db)).rejects.toThrow('Unable to save');expect(await getOfficialReceiptPdf(receipt,s.db)).toEqual(pdf('new-issued-original'));expect(mocks.render).toHaveBeenCalledTimes(2);
});
it('blocks invalid archived or generated data instead of regenerating/returning it',async()=>{
 const s=storage();s.objects.set(officialReceiptArchivePath(receipt),Buffer.from('not a PDF'));await expect(getOfficialReceiptPdf(receipt,s.db)).rejects.toThrow('needs review');expect(mocks.render).not.toHaveBeenCalled();
 s.objects.clear();mocks.render.mockResolvedValue(Buffer.alloc(officialReceiptArchiveMaxBytes+1));await expect(getOfficialReceiptPdf(receipt,s.db)).rejects.toThrow('needs review');expect(s.upload).not.toHaveBeenCalled();
});
it('rejects an oversized saved Blob before decoding it',async()=>{
 const s=storage(),arrayBuffer=vi.fn();s.download.mockResolvedValue({data:{size:officialReceiptArchiveMaxBytes+1,arrayBuffer},error:null} as never);await expect(getOfficialReceiptPdf(receipt,s.db)).rejects.toThrow('needs review');expect(arrayBuffer).not.toHaveBeenCalled();expect(mocks.render).not.toHaveBeenCalled();
});
it.each([{id:'../../bad'},{paid_on:'2026-02-31'},{amount:NaN},{payer:''}])('validates source references before storage access %j',async change=>{
 const s=storage();await expect(getOfficialReceiptPdf({...receipt,...change},s.db)).rejects.toThrow(/need.*review/);expect(s.from).not.toHaveBeenCalled();
});
it('uses the configured service client only when no explicit client is supplied',async()=>{const s=storage();mocks.admin.mockReturnValue(s.db);await getOfficialReceiptPdf(receipt);expect(mocks.admin).toHaveBeenCalledOnce();expect(s.upload).toHaveBeenCalledOnce();});

it('archives a legitimate combined billing payment without changing its kind',async()=>{
 const s=storage(),combined={...receipt,kind:'billing',description:'Combined rental and utilities payment'};
 const bytes=await getOfficialReceiptPdf(combined,s.db);
 expect(bytes).toEqual(pdf('new-issued-original'));expect(mocks.render).toHaveBeenCalledExactlyOnceWith({receipt:combined});expect(combined.kind).toBe('billing');
 expect(s.objects.has(officialReceiptArchivePath(combined))).toBe(true);
 expect(await getOfficialReceiptPdf(combined,s.db)).toEqual(bytes);expect(mocks.render).toHaveBeenCalledOnce();
});

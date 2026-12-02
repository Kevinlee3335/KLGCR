// @vitest-environment node
import {createHash} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import {beforeAll,beforeEach,afterEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({db:vi.fn(),gateway:vi.fn(),load:vi.fn(),render:vi.fn(),cache:vi.fn()}));
vi.mock('./supabase/admin',()=>({createAdminClient:mocks.db}));
vi.mock('./billing-mail',()=>({gmailGateway:mocks.gateway}));
vi.mock('./billing-payment-evidence',()=>({loadBillingPaymentEvidence:mocks.load}));
vi.mock('./payment-evidence-cache',()=>({cachedPaymentEvidencePdf:mocks.cache}));
vi.mock('./membership-payment-evidence-pdf',async()=>{
 const original=await vi.importActual<typeof import('./membership-payment-evidence-pdf')>('./membership-payment-evidence-pdf');
 return {...original,membershipPaymentEvidencePdf:mocks.render};
});
import {queueBillingPaymentEvidenceDelivery,queueDueBillingPaymentEvidenceDeliveries,getBillingPaymentEvidenceDeliveryStatus,deliverBillingPaymentEvidenceDelivery,deliverDueBillingPaymentEvidenceDeliveries} from './billing-payment-evidence-delivery';
import {BILLING_MAIL_FROM,BILLING_MAIL_TO} from './billing-mail-settings';
const id='10000000-0000-4000-8000-000000000001',actor='7a40e00f-2e95-4c27-83d9-0f7dba788b77';
const source='a'.repeat(64);
let row:Record<string,unknown>,archives:Map<string,Buffer>,rpc:ReturnType<typeof vi.fn>,uploads:ReturnType<typeof vi.fn>,pdfBytes:Buffer;
let existing:{kind:string;month:string}[],failFinalSave:boolean,failUpload:boolean,tableCalls:string[];
beforeAll(async()=>{const pdf=await PDFDocument.create();pdf.addPage();pdfBytes=Buffer.from(await pdf.save());});
function database(){
 const db={rpc:vi.fn(async(name:string,args:Record<string,string>)=>{
  if(name==='payment_evidence_cache_fingerprint')return {data:source,error:null};
  if(name==='queue_billing_payment_evidence_delivery')return {data:{id,kind:args.p_kind,month:args.p_month,status:row.status,sent_at:row.sent_at},error:null};
  if(row.status==='sent'||(row.status==='sending'&&!row.stale)||(row.next_attempt_at&&Date.parse(String(row.next_attempt_at))>Date.now()))return {data:null,error:null};
  row={...row,status:'sending',lease_token:args.p_lease,attempts:Number(row.attempts)+1,stale:false};return {data:{...row},error:null};
 }),from(table:string){
  tableCalls.push(table);let patch:Record<string,unknown>|null=null,scheduled=false,filterStatuses:string[]=[];
  const chain:Record<string,unknown>={select:(columns:string)=>{if(columns==='kind,month')scheduled=true;return chain;},eq:()=>chain,is:()=>chain,gt:()=>chain,gte:()=>chain,lt:()=>chain,lte:()=>chain,
   in:(_column:string,values:string[])=>{filterStatuses=values;return chain;},order:()=>chain,limit:()=>chain,
   update:(value:Record<string,unknown>)=>{patch=value;return chain;},
   maybeSingle:async()=>{
    if(patch?.status&&failFinalSave){failFinalSave=false;return {data:null,error:{message:'database interrupted'}};}
    if(patch)row={...row,...patch};return {data:{...row},error:null};
   },then:(resolve:(value:unknown)=>unknown,reject:(reason:unknown)=>unknown)=>Promise.resolve({data:scheduled?existing:filterStatuses.includes(String(row.status))&&(!row.next_attempt_at||Date.parse(String(row.next_attempt_at))<=Date.now())?[{id}]:[],error:null}).then(resolve,reject),
  };return chain;
 },storage:{from:(bucket:string)=>({upload:async(path:string,bytes:Buffer,options:unknown)=>uploads(bucket,path,bytes,options),download:async(path:string)=>({data:archives.has(path)?new Blob([new Uint8Array(archives.get(path)!)]):null,error:archives.has(path)?null:{message:'missing'}})})}};
 uploads=vi.fn(async(_bucket:string,path:string,bytes:Buffer)=>{if(failUpload||archives.has(path))return {error:{message:'not uploaded'}};archives.set(path,bytes);return {error:null};});
 rpc=db.rpc;mocks.db.mockReturnValue(db);return db;
}
function entry(index:number,receiptNo:string,amount:number){return {id:`20000000-0000-4000-8000-${String(index).padStart(12,'0')}`,full_name:'Company '+index,receipt_no:receiptNo,collected_on:'2026-11-20',amount,member_reference:'November invoice',originalReceipt:{bytes:pdfBytes},paymentProof:{bytes:pdfBytes}};}
beforeEach(()=>{
 vi.resetAllMocks();vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-02T02:00:00Z'));
 archives=new Map();existing=[];failFinalSave=false;failUpload=false;tableCalls=[];
 row={id,kind:'rental',month:'2026-11-01',sender:BILLING_MAIL_FROM,recipient:BILLING_MAIL_TO,status:'pending',sent_at:null,attempts:0,attachments:null};
 database();mocks.load.mockResolvedValue([entry(1,'KLGCR/2600028',150),entry(2,'KLGCR/2600027',200)]);
 mocks.render.mockResolvedValue(pdfBytes);mocks.cache.mockImplementation(async(input:{build:()=>Promise<Buffer>})=>input.build());
 mocks.gateway.mockImplementation(async(payload:Record<string,unknown>)=>payload.action==='finance-capabilities'?{ok:true,sender:BILLING_MAIL_FROM,capabilities:['financePdf','idempotency']}:{ok:true,status:'sent',sender:BILLING_MAIL_FROM,to:BILLING_MAIL_TO,key:payload.key,sentAt:'2026-12-02T02:01:00Z'});
});
afterEach(()=>vi.useRealTimers());
it('queues a completed month through the administrator RPC without sending or modifying financial records',async()=>{
 expect(await queueBillingPaymentEvidenceDelivery('rental','2026-11',actor)).toMatchObject({id,status:'pending'});
 expect(rpc).toHaveBeenCalledExactlyOnceWith('queue_billing_payment_evidence_delivery',{p_kind:'rental',p_month:'2026-11-01',p_actor:actor});
 expect(mocks.gateway).not.toHaveBeenCalled();expect(uploads).not.toHaveBeenCalled();
 await expect(queueBillingPaymentEvidenceDelivery('rental','2026-12',actor)).rejects.toThrow('completed');
 await expect(queueBillingPaymentEvidenceDelivery('rental','2026-10',actor)).rejects.toThrow('November');
});
it('respects Malaysia midnight, queues both preceding-month reports on the first and catches up missed runs',async()=>{
 expect(await queueDueBillingPaymentEvidenceDeliveries(new Date('2026-11-30T15:59:59Z'))).toEqual([]);
 expect(await queueDueBillingPaymentEvidenceDeliveries(new Date('2026-11-30T16:00:00Z'))).toHaveLength(2);
 expect(rpc.mock.calls.map(call=>call[1])).toEqual([{p_kind:'rental',p_month:'2026-11-01',p_actor:null},{p_kind:'utility',p_month:'2026-11-01',p_actor:null}]);
 rpc.mockClear();existing=[{kind:'rental',month:'2026-11-01'},{kind:'utility',month:'2026-11-01'}];
 expect(await queueDueBillingPaymentEvidenceDeliveries(new Date('2027-01-03T01:00:00Z'))).toHaveLength(2);
 expect(rpc.mock.calls.map(call=>call[1].p_month)).toEqual(['2026-12-01','2026-12-01']);
});
it('prepares the complete ordered evidence, freezes exact private bytes and sends only fixed Joey once',async()=>{
 const result=await deliverBillingPaymentEvidenceDelivery(id);
 expect(result).toMatchObject({id,status:'sent',receipt_count:2,total_amount:350,attempts:1});
 const manifest=row.attachments as Record<string,unknown>;
 expect(manifest).toMatchObject({version:1,receiptCount:2,totalAmount:350,sourceFingerprint:source,sha256:createHash('sha256').update(pdfBytes).digest('hex')});
 expect((manifest.receipts as {receipt_no:string}[]).map(receipt=>receipt.receipt_no)).toEqual(['KLGCR/2600027','KLGCR/2600028']);
 expect(uploads).toHaveBeenCalledWith('gym-payment-evidence',manifest.path,pdfBytes,{contentType:'application/pdf',upsert:false});
 const payload=mocks.gateway.mock.calls[1][0];
 expect(payload).toMatchObject({action:'finance-send',key:'statement_'+id,from:BILLING_MAIL_FROM,to:BILLING_MAIL_TO,fileName:'KLGCR-rental-Receipts-Payment-Proofs-2026-11.pdf',pdfBase64:pdfBytes.toString('base64')});
 expect(payload.text.indexOf('KLGCR/2600027')).toBeLessThan(payload.text.indexOf('KLGCR/2600028'));
 expect(payload).not.toHaveProperty('cc');expect(tableCalls.every(name=>name==='billing_payment_evidence_deliveries')).toBe(true);
 expect(await deliverBillingPaymentEvidenceDelivery(id)).toEqual(result);expect(mocks.gateway).toHaveBeenCalledTimes(2);
});
it('sends a clear zero-payments report for an empty month',async()=>{
 mocks.load.mockResolvedValue([]);row.kind='utility';
 expect(await deliverBillingPaymentEvidenceDelivery(id)).toMatchObject({status:'sent',receipt_count:0,total_amount:0});
 expect(mocks.gateway.mock.calls[1][0].text).toContain('No payments were recorded for this month.');
 expect(mocks.render).toHaveBeenCalledWith({month:'2026-11',entries:[],category:'utility'});
});
it.each(['receipt','proof'])('blocks an incomplete %s and leaves it pending without sending',async(missing)=>{
 const value=entry(1,'KLGCR/2600027',10);mocks.load.mockResolvedValue([{...value,[missing==='receipt'?'originalReceipt':'paymentProof']:null}]);
 expect(await deliverBillingPaymentEvidenceDelivery(id)).toMatchObject({status:'pending',last_error:'preparation_pending'});
 expect(uploads).not.toHaveBeenCalled();expect(mocks.gateway).toHaveBeenCalledTimes(1);
});
it('blocks a changed source fingerprint or invalid PDF before archival and sending',async()=>{
 const original=rpc.getMockImplementation()!;let fingerprints=0;
 rpc.mockImplementation(async(name:string,args:Record<string,string>)=>name==='payment_evidence_cache_fingerprint'?{data:++fingerprints===1?source:'b'.repeat(64),error:null}:original(name,args));
 expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('pending');expect(uploads).not.toHaveBeenCalled();
 vi.setSystemTime(new Date('2026-12-02T02:16:00Z'));rpc.mockImplementation(original);mocks.render.mockResolvedValue(Buffer.from('%PDF-1.7 truncated'));
 expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('pending');expect(uploads).not.toHaveBeenCalled();expect(mocks.gateway).toHaveBeenCalledTimes(2);
});
it('does not send when the gateway capability or immutable archive is unavailable',async()=>{
 mocks.gateway.mockResolvedValueOnce({ok:true,sender:'wrong@gmail.com',capabilities:['financePdf','idempotency']});
 expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('pending');expect(mocks.load).not.toHaveBeenCalled();
 vi.setSystemTime(new Date('2026-12-02T02:16:00Z'));failUpload=true;
 expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('pending');expect(mocks.gateway).toHaveBeenCalledTimes(2);
});
it('reuses pinned bytes, manifest and gateway key on a busy retry even if live sources change',async()=>{
 const original=mocks.gateway.getMockImplementation()!;mocks.gateway.mockImplementationOnce(original).mockResolvedValueOnce({status:'busy'});
 expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('pending');
 const first=mocks.gateway.mock.calls[1][0];mocks.load.mockRejectedValue(Error('live sources have changed'));
 vi.setSystemTime(new Date('2026-12-02T02:16:00Z'));
 expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('sent');
 expect(mocks.gateway.mock.calls[3][0]).toEqual(first);expect(mocks.load).toHaveBeenCalledTimes(1);expect(uploads).toHaveBeenCalledTimes(1);
});
it('rechecks an uncertain gateway receipt with identical bytes and key, without rebuilding or issuing receipts',async()=>{
 const original=mocks.gateway.getMockImplementation()!;mocks.gateway.mockImplementationOnce(original).mockRejectedValueOnce(Error('timeout'));
 expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('uncertain');
 expect(await deliverDueBillingPaymentEvidenceDeliveries()).toEqual([]);
 const first=mocks.gateway.mock.calls[1][0];vi.setSystemTime(new Date('2026-12-02T03:01:00Z'));
 expect(await deliverDueBillingPaymentEvidenceDeliveries()).toEqual([expect.objectContaining({status:'sent'})]);
 expect(mocks.gateway.mock.calls[3][0]).toEqual(first);expect(mocks.render).toHaveBeenCalledTimes(1);
});
it('recovers a sent acknowledgement lost during status-save with the same immutable key',async()=>{
 failFinalSave=true;await expect(deliverBillingPaymentEvidenceDelivery(id)).rejects.toThrow('status needs review');
 expect(row.status).toBe('sending');row.stale=true;
 expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('sent');
 expect(mocks.gateway.mock.calls[3][0]).toEqual(mocks.gateway.mock.calls[1][0]);expect(uploads).toHaveBeenCalledTimes(1);
});
it('rejects altered archived bytes and false destination acknowledgements',async()=>{
 const original=mocks.gateway.getMockImplementation()!;mocks.gateway.mockImplementationOnce(original).mockResolvedValueOnce({status:'busy'});
 await deliverBillingPaymentEvidenceDelivery(id);const manifest=row.attachments as {path:string};archives.set(manifest.path,Buffer.from('%PDF-altered'));
 vi.setSystemTime(new Date('2026-12-02T02:16:00Z'));expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('pending');
 expect(mocks.gateway).toHaveBeenCalledTimes(3);archives.set(manifest.path,pdfBytes);
 vi.setSystemTime(new Date('2026-12-02T02:32:00Z'));mocks.gateway.mockImplementationOnce(original).mockResolvedValueOnce({ok:true,status:'sent',sender:BILLING_MAIL_FROM,to:'someone@example.com',key:'statement_'+id,sentAt:'2026-12-02T02:32:00Z'});
 expect((await deliverBillingPaymentEvidenceDelivery(id)).status).toBe('uncertain');
});
it('reads monthly delivery status without accessing other financial tables or sending',async()=>{
 expect(await getBillingPaymentEvidenceDeliveryStatus('rental','2026-11')).toMatchObject({id,status:'pending'});
 expect(tableCalls).toEqual(['billing_payment_evidence_deliveries']);expect(mocks.gateway).not.toHaveBeenCalled();
});

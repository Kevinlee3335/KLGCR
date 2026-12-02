// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({db:vi.fn(),gateway:vi.fn(),summary:vi.fn(),evidence:vi.fn(),load:vi.fn()}));
vi.mock('./supabase/admin',()=>({createAdminClient:mocks.db}));
vi.mock('./billing-mail',()=>({gmailGateway:mocks.gateway}));
vi.mock('./gym-report-pdf',()=>({gymReportPdf:mocks.summary}));
vi.mock('./membership-payment-evidence',()=>({loadMembershipPaymentEvidence:mocks.load}));
vi.mock('./membership-payment-evidence-pdf',()=>({membershipPaymentEvidencePdf:mocks.evidence}));
import {queueGymPaymentEvidenceDelivery,deliverGymPaymentEvidenceDelivery,getGymPaymentEvidenceDeliveryStatus,deliverDueGymPaymentEvidenceDeliveries} from './gym-payment-evidence-delivery';
import {BILLING_APPROVER_ID} from './billing-approval';
import {BILLING_MAIL_FROM,BILLING_MAIL_TO} from './billing-mail-settings';
const id='10000000-0000-4000-8000-000000000001',reportId='20000000-0000-4000-8000-000000000001',actor='7a40e00f-2e95-4c27-83d9-0f7dba788b77';
let row:Record<string,unknown>,archives:Map<string,Buffer>,tableCalls:string[],uploads:ReturnType<typeof vi.fn>,rpc:ReturnType<typeof vi.fn>,failFinalSave:boolean;
function database(){
 const db={rpc:vi.fn(async(name:string,args:Record<string,string>)=>{
  if(name==='queue_gym_payment_evidence_delivery')return {data:{id,status:row.status,sent_at:row.sent_at},error:null};
  if(row.status!=='pending'&&!(row.status==='sending'&&row.stale))return {data:null,error:null};
  row={...row,status:'sending',lease_token:args.p_lease,stale:false};return {data:{...row},error:null};
 }),from(table:string){
  tableCalls.push(table);let patch:Record<string,unknown>|null=null;
  const chain:Record<string,unknown>={select:()=>chain,eq:()=>chain,is:()=>chain,gt:()=>chain,in:()=>chain,order:()=>chain,limit:()=>chain,
   update:(value:Record<string,unknown>)=>{patch=value;return chain;},
   maybeSingle:async()=>{
    if(patch?.status&&failFinalSave){failFinalSave=false;return {data:null,error:{message:'database interrupted'}};}
    if(patch)row={...row,...patch};return {data:{...row},error:null};
   },then:(resolve:(value:unknown)=>unknown,reject:(error:unknown)=>unknown)=>Promise.resolve({data:['pending','sending'].includes(String(row.status))?[{id}]:[],error:null}).then(resolve,reject),
  };return chain;
 },storage:{from:(bucket:string)=>({upload:async(path:string,bytes:Buffer,options:unknown)=>uploads(bucket,path,bytes,options),download:async(path:string)=>({data:archives.has(path)?new Blob([new Uint8Array(archives.get(path)!)]):null,error:archives.has(path)?null:{message:'missing'}})})}};
 uploads=vi.fn(async(_bucket:string,path:string,bytes:Buffer)=>{if(archives.has(path))return {error:{message:'exists'}};archives.set(path,bytes);return {error:null};});
 rpc=db.rpc;mocks.db.mockReturnValue(db);return db;
}
beforeEach(()=>{
 vi.resetAllMocks();archives=new Map();tableCalls=[];failFinalSave=false;
 row={id,report_id:reportId,status:'pending',sent_at:null,attachments:null,report_snapshot:{kind:'payments',month:'2026-11-01',snapshot:[{id:'ledger'}],approved_at:'2026-12-01T00:00:00Z',approver:BILLING_APPROVER_ID,signature:{strokes:[]},verifications:[]}};
 database();mocks.summary.mockResolvedValue(Buffer.from('%PDF-1.7 summary'));mocks.evidence.mockResolvedValue(Buffer.from('%PDF-1.7 proof'));mocks.load.mockResolvedValue([{id:'ledger'}]);
 mocks.gateway.mockImplementation(async(input:Record<string,unknown>)=>input.action==='gym-payments-capabilities'?{ok:true,sender:BILLING_MAIL_FROM,capabilities:['paymentEvidencePdfs','idempotency']}:{ok:true,status:'sent',key:input.key,sender:BILLING_MAIL_FROM,to:BILLING_MAIL_TO,sentAt:'2026-12-02T04:00:00Z',attachmentHashes:(input.attachments as {sha256:string}[]).map(file=>file.sha256)});
});
it('queues only on explicit invocation, never sends at queue time, and uses the RPC actor check',async()=>{
 expect(await queueGymPaymentEvidenceDelivery(reportId,actor)).toEqual({id,status:'pending',sent_at:null});
 expect(rpc).toHaveBeenCalledExactlyOnceWith('queue_gym_payment_evidence_delivery',{p_report:reportId,p_actor:actor});
 expect(mocks.gateway).not.toHaveBeenCalled();expect(uploads).not.toHaveBeenCalled();
 rpc.mockResolvedValueOnce({error:{message:'Named active reviewer'},data:null});
 await expect(queueGymPaymentEvidenceDelivery(reportId,actor)).rejects.toThrow('named active reviewer');
});
it('archives and pins both PDFs before supplemental delivery, sends only fixed Joey and keeps original report untouched',async()=>{
 const result=await deliverGymPaymentEvidenceDelivery(id);expect(result).toEqual({id,status:'sent',sent_at:'2026-12-02T04:00:00Z'});
 expect(uploads).toHaveBeenCalledTimes(2);
 expect(tableCalls.every(table=>table==='gym_payment_evidence_deliveries')).toBe(true);
 const payload=mocks.gateway.mock.calls[1][0];expect(payload).toMatchObject({action:'gym-payments-send',key:'membership_'+id,to:BILLING_MAIL_TO,from:BILLING_MAIL_FROM});
 expect(payload.attachments).toHaveLength(2);expect((row.attachments as unknown[])).toHaveLength(2);
 expect(mocks.summary).toHaveBeenCalledWith(row.report_snapshot);
 expect(mocks.load).toHaveBeenCalledWith('2026-11',(row.report_snapshot as {snapshot:unknown}).snapshot,mocks.db.mock.results[0].value);
 expect(await deliverGymPaymentEvidenceDelivery(id)).toEqual(result);expect(mocks.gateway).toHaveBeenCalledTimes(2);
});
it('leaves unavailable gateway preparation pending without archiving or sending',async()=>{
 mocks.gateway.mockResolvedValue({ok:false});expect((await deliverGymPaymentEvidenceDelivery(id)).status).toBe('pending');
 expect(mocks.gateway).toHaveBeenCalledTimes(1);expect(uploads).not.toHaveBeenCalled();expect(mocks.load).not.toHaveBeenCalled();
});
it('pins archived bytes across a retry even if current sources subsequently differ',async()=>{
 const impl=mocks.gateway.getMockImplementation()!;
 mocks.gateway.mockImplementationOnce(impl).mockResolvedValueOnce({status:'busy'});
 expect((await deliverGymPaymentEvidenceDelivery(id)).status).toBe('pending');
 const first=mocks.gateway.mock.calls[1][0].attachments;
 mocks.summary.mockResolvedValue(Buffer.from('%PDF-1.7 modified source'));mocks.evidence.mockResolvedValue(Buffer.from('%PDF-1.7 modified proof'));
 expect((await deliverGymPaymentEvidenceDelivery(id)).status).toBe('sent');
 expect(mocks.gateway.mock.calls[3][0].attachments).toEqual(first);
 expect(mocks.summary).toHaveBeenCalledTimes(1);expect(mocks.evidence).toHaveBeenCalledTimes(1);expect(uploads).toHaveBeenCalledTimes(2);
});
it('recovers an interrupted status save via the same archived hashes and stable gateway delivery key',async()=>{
 failFinalSave=true;await expect(deliverGymPaymentEvidenceDelivery(id)).rejects.toThrow('status needs review');
 expect(row.status).toBe('sending');row.stale=true;
 expect((await deliverGymPaymentEvidenceDelivery(id)).status).toBe('sent');
 const payloads=mocks.gateway.mock.calls.map(([payload])=>payload).filter(payload=>payload.action==='gym-payments-send');
 expect(payloads[1].key).toEqual(payloads[0].key);expect(payloads[1].attachments).toEqual(payloads[0].attachments);
 expect(mocks.summary).toHaveBeenCalledTimes(1);expect(uploads).toHaveBeenCalledTimes(2);
});
it('marks interrupted Gmail sends uncertain and does not automatically retry that uncertain entry',async()=>{
 mocks.gateway.mockImplementationOnce(mocks.gateway.getMockImplementation()!).mockRejectedValueOnce(Error('timeout'));
 expect((await deliverGymPaymentEvidenceDelivery(id)).status).toBe('uncertain');
 expect(await deliverDueGymPaymentEvidenceDeliveries()).toEqual([]);
 expect((await deliverGymPaymentEvidenceDelivery(id)).status).toBe('uncertain');expect(mocks.gateway).toHaveBeenCalledTimes(2);
});
it('never sends altered archive bytes or oversized preparation and exposes no private error text',async()=>{
 const impl=mocks.gateway.getMockImplementation()!;mocks.gateway.mockImplementationOnce(impl).mockResolvedValueOnce({status:'busy'});
 await deliverGymPaymentEvidenceDelivery(id);archives.set(id+'/payment-list.pdf',Buffer.from('%PDF-altered'));
 const result=await deliverGymPaymentEvidenceDelivery(id);expect(result).toEqual({id,status:'pending',sent_at:null});expect(mocks.gateway).toHaveBeenCalledTimes(3);
 row.attachments=null;mocks.evidence.mockResolvedValue(Buffer.alloc(12_000_001));
 expect((await deliverGymPaymentEvidenceDelivery(id)).status).toBe('pending');expect(row.last_error).toBe('preparation_pending');
});
it('reads only supplemental status and cron never queues additional approved reports',async()=>{
 expect(await getGymPaymentEvidenceDeliveryStatus(reportId)).toMatchObject({id,status:'pending'});
 await deliverDueGymPaymentEvidenceDeliveries();
 expect(rpc.mock.calls.some(([name])=>name==='queue_gym_payment_evidence_delivery')).toBe(false);
 expect(tableCalls.every(table=>table==='gym_payment_evidence_deliveries')).toBe(true);
});

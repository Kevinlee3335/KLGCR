// @vitest-environment node
import {beforeAll,beforeEach,afterEach,it,expect,vi} from 'vitest';
import {PDFDocument} from 'pdf-lib';
import {createHash} from 'node:crypto';
import {makeSnapshot,defaultBillingConfig,configSchema} from './billing-preview';
import fixture from './billing-preview-fixture.json';
import {BILLING_APPROVER_ID} from './billing-approval';
const mocks=vi.hoisted(()=>({db:vi.fn(),pdf:vi.fn()}));vi.mock('./supabase/admin',()=>({createAdminClient:mocks.db}));
vi.mock('./billing-approved-pdf',async original=>({...await original<typeof import('./billing-approved-pdf')>(),approvedBillingPdf:mocks.pdf}));
let pdf:Buffer;beforeAll(async()=>{const doc=await PDFDocument.create();for(let i=0;i<50;i++)doc.addPage();pdf=Buffer.from(await doc.save())});
import {billingMailConnection,dispatchBillingMail} from './billing-mail';
const sender='klgcr.noreply@gmail.com',to='account1@keanlenggroup.com',cc=['klgcr.kevin@gmail.com','klgcr.fikri@gmail.com'],key='11111111-1111-4111-8111-111111111111';
const capabilities={ok:true,version:3,sender,capabilities:['cc','billingPdf','idempotency']};
const approval={run_id:key,approved_by_user:BILLING_APPROVER_ID,approved_by:'James',approved_at:'2026-10-28T04:00:00Z',signature:{strokes:[[[.1,.2],[.8,.7]]]}};
const pack={id:key,kind:'rental',period:'2026-11',snapshot:makeSnapshot('rental','2026-11','2026-10-28',configSchema.parse({...defaultBillingConfig,...fixture}),'Admin')};
function database(results:unknown[]){const calls:{table:string;write?:unknown}[]=[];mocks.db.mockReturnValue({from(table:string){const call:{table:string;write?:unknown}={table};calls.push(call);const q:Record<string,unknown>={};for(const n of ['select','eq','in'])q[n]=()=>q;q.upsert=q.update=(v:unknown)=>{call.write=v;return q};const next=()=>Promise.resolve(results.shift()??{data:null,error:null});q.single=q.maybeSingle=next;q.then=(resolve:(v:unknown)=>unknown,reject:(v:unknown)=>unknown)=>next().then(resolve,reject);return q}});return calls;}
beforeEach(()=>{vi.clearAllMocks();mocks.pdf.mockResolvedValue(pdf);vi.stubEnv('KLGCR_GMAIL_WEB_APP_URL','https://script.google.com/test/exec');vi.stubEnv('KLGCR_GMAIL_WEB_APP_SECRET','test-secret')});afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});
it('rejects an old gateway or a gateway executing as another account',async()=>{const fetcher=vi.fn(async(_url:string,_options:RequestInit)=>new Response(JSON.stringify({ok:true})));vi.stubGlobal('fetch',fetcher);expect((await billingMailConnection()).ready).toBe(false);fetcher.mockResolvedValue(new Response(JSON.stringify({...capabilities,sender:'other@gmail.com'})));expect((await billingMailConnection()).ready).toBe(false);fetcher.mockResolvedValue(new Response(JSON.stringify(capabilities)));expect((await billingMailConnection()).ready).toBe(true);expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body||'{}')).to).toBeUndefined()});
it('sends only a James approved pack to the fixed To/CC and accepts the exact gateway receipt',async()=>{
 const calls=database([{data:pack},{data:approval},{data:null},{data:{run_id:key,delivery_key:key,status:'pending'}},{data:{run_id:key}},{data:null}]);const payloads:Record<string,unknown>[]=[];vi.stubGlobal('fetch',vi.fn(async(_url:string,options:RequestInit)=>{const payload=JSON.parse(options.body as string);payloads.push(payload);return new Response(JSON.stringify(payload.action==='billing-capabilities'?capabilities:{ok:true,status:'sent',key,sender,to,cc,sha256:createHash('sha256').update(pdf).digest('hex'),sentAt:'2026-10-28T05:00:00Z'}))}));
 expect((await dispatchBillingMail(key)).status).toBe('sent');expect(payloads).toHaveLength(2);expect(payloads[1]).toMatchObject({from:sender,to,cc,key});expect(payloads[1].pdfBase64).toBe(pdf.toString('base64'));expect(payloads[1].invoiceHtml).toBeUndefined();expect(mocks.pdf.mock.calls[0][2].approval).toMatchObject(approval);expect(calls.at(-1)?.write).toMatchObject({status:'sent'});
});
it('does not send an unsigned pack',async()=>{database([{data:pack},{data:null,error:{message:'missing approval'}}]);const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);expect((await dispatchBillingMail(key)).status).toBe('blocked');expect(fetcher).not.toHaveBeenCalled()});
it('blocks delivery when CC/sender capabilities have not been confirmed',async()=>{const calls=database([{data:pack},{data:approval},{data:null},{data:{delivery_key:key,status:'pending'}},{data:null}]);const fetcher=vi.fn(async()=>new Response('OK'));vi.stubGlobal('fetch',fetcher);expect((await dispatchBillingMail(key)).status).toBe('blocked');expect(fetcher).toHaveBeenCalledOnce();expect(calls.at(-1)?.write).toMatchObject({status:'blocked'})});
it('does not deliver a pack that has already been sent',async()=>{database([{data:pack},{data:approval},{data:null},{data:{delivery_key:key,status:'sent'}}]);const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);expect((await dispatchBillingMail(key)).status).toBe('sent');expect(fetcher).not.toHaveBeenCalled()});
it('records an interrupted delivery as uncertain, never sent',async()=>{const calls=database([{data:pack},{data:approval},{data:null},{data:{delivery_key:key,status:'pending'}},{data:{run_id:key}},{data:null}]);let n=0;vi.stubGlobal('fetch',vi.fn(async()=>{if(n++)throw Error('timeout');return new Response(JSON.stringify(capabilities))}));expect((await dispatchBillingMail(key)).status).toBe('uncertain');expect(calls.at(-1)?.write).toMatchObject({status:'uncertain',sent_at:null})});
it.each([
 [{ok:false,error:'Unauthorized'},'gateway_rejected'],
 [{ok:false,error:'Missing email details'},'outdated_gateway'],
 [{...capabilities,sender:'wrong@example.com'},'wrong_sender'],
 [{...capabilities,capabilities:['cc']},'incomplete_gateway']
])('identifies gateway diagnostic %s',async(body,code)=>{vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify(body))));expect(await billingMailConnection()).toMatchObject({ready:false,code})});
it('reports HTML authorization pages and timeouts without disclosing upstream response content',async()=>{vi.stubGlobal('fetch',vi.fn(async()=>new Response('<html>Private Google error details</html>')));const html=await billingMailConnection();expect(html).toMatchObject({ready:false,code:'invalid_gateway_response'});expect(JSON.stringify(html)).not.toContain('Private Google');vi.stubGlobal('fetch',vi.fn(async()=>{throw new DOMException('Timed out','TimeoutError')}));expect(await billingMailConnection()).toMatchObject({ready:false,code:'gateway_timeout'})});

it.each(['rental','utility'] as const)('makes one gateway send for the entire monthly %s pack',async kind=>{
 const keys=['bungalow-l3','umart','laundrette','mmf-cafe','bungalow-l2','norhenany','emma-omar','utm','flextronics','medicassemblage'];
 const config=configSchema.parse({...defaultBillingConfig,...fixture,utilityAccounts:fixture.utilityAccounts.map((a,i)=>({...a,id:keys[i]}))});
 const snapshot=makeSnapshot(kind,kind==='rental'?'2026-11':'2026-10','2026-11-02',config,'Admin');
 expect(snapshot.lines.length).toBeGreaterThan(1);
 database([{data:{...pack,kind,period:snapshot.period,snapshot}},{data:approval},{data:null},{data:{run_id:key,delivery_key:key,status:'pending'}},{data:{run_id:key}},{data:null}]);
 const sends:Record<string,unknown>[]=[];
 vi.stubGlobal('fetch',vi.fn(async(_url:string,options:RequestInit)=>{
  const request=JSON.parse(options.body as string);
  if(request.action==='billing-capabilities')return new Response(JSON.stringify(capabilities));
  sends.push(request);return new Response(JSON.stringify({ok:true,status:'sent',key,sender,to,cc,sha256:createHash('sha256').update(pdf).digest('hex'),sentAt:'2026-11-02T05:00:00Z'}));
 }));
 expect((await dispatchBillingMail(key)).status).toBe('sent');
 expect(sends).toHaveLength(1);
 expect(sends[0]).toMatchObject({action:'billing-send',to,cc,key});
 for(const line of snapshot.lines){expect(sends[0].text).toContain(line.name);expect(mocks.pdf.mock.calls[0][2].lines).toEqual(snapshot.lines)}
 expect(sends[0].text).toContain('GRAND TOTAL:');
 expect(sends[0].fileName).toBe(`KLGCR-${kind}-${snapshot.period}-approved.pdf`);
});

it.each([new Error('Archive failed'),Buffer.from('<html>wrong attachment</html>')])('does not invoke Gmail when PDF preparation fails',async failure=>{
 const calls=database([{data:pack},{data:approval},{data:null},{data:{delivery_key:key,status:'pending'}},{data:{run_id:key}},{data:null}]);
 const fetcher=vi.fn(async()=>new Response(JSON.stringify(capabilities)));vi.stubGlobal('fetch',fetcher);
 if(failure instanceof Error)mocks.pdf.mockRejectedValue(failure);else mocks.pdf.mockResolvedValue(failure);
 expect(await dispatchBillingMail(key)).toMatchObject({status:'failed',error:expect.stringContaining('No email was sent')});
 expect(fetcher).toHaveBeenCalledOnce();expect(calls.at(-1)?.write).toMatchObject({status:'failed',sent_at:null});
});

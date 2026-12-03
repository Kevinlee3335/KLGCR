// @vitest-environment node
import {PDFDocument} from 'pdf-lib';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {analyseCustomerInvoicePdf} from './billing-customer-auto-read';
const {rpc, catalog}=vi.hoisted(()=>({rpc:vi.fn(),catalog:vi.fn()}));
vi.mock('./supabase/admin',()=>({createAdminClient:()=>({rpc})}));
vi.mock('./billing-customer-invoices',async(importOriginal)=>({...await importOriginal<typeof import('./billing-customer-invoices')>(),loadCustomerInvoiceCatalog:catalog}));
async function scan(){const pdf=await PDFDocument.create();pdf.addPage();return new File([Buffer.from(await pdf.save())],'scan.pdf',{type:'application/pdf'});}
beforeEach(()=>{
 vi.resetAllMocks();vi.stubEnv('GEMINI_API_KEY','test-key');
 rpc.mockImplementation(async(name:string)=>({data:name==='klgcr_ai_reserve'?{id:'reservation'}:null,error:null}));
 catalog.mockResolvedValue({accounts:[{id:'run',kind:'rental',index:0,name:'Example Tenant',billNo:'R1',amount:800,email:'registered@example.test',packaged:false}],packages:[]});
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
function ai(pages:unknown,finishReason='STOP'){return new Response(JSON.stringify({usageMetadata:{promptTokenCount:10,candidatesTokenCount:20,totalTokenCount:30},candidates:[{finishReason,content:{parts:[{text:JSON.stringify({pages})}]}}]}));}
const page={page:1,company:'Example Tenant',kind:'rental',invoiceNo:'HQ-1',period:'2026-12',amount:800,confidence:'high',note:''};
it('reads scanned PDF once using central AI budget; matches only registered recipients and never creates or sends',async()=>{
 const fetcher=vi.fn<typeof fetch>(async()=>ai([page]));vi.stubGlobal('fetch',fetcher);
 const result=await analyseCustomerInvoicePdf(await scan(),'2026-12','admin');
 expect(result.groups[0]).toMatchObject({email:'registered@example.test',reasons:[],rental:{page:1,invoiceNo:'HQ-1'}});
 expect(fetcher).toHaveBeenCalledTimes(1);
 const body=JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string || '{}');
 // The AI receives the source PDF, never registered tenant emails or meter photos.
 expect(JSON.stringify(body)).not.toContain('registered@example.test');
 expect(rpc.mock.calls.map(call=>call[0])).toEqual(['klgcr_ai_reserve','klgcr_ai_finish']);
 expect(rpc).toHaveBeenLastCalledWith('klgcr_ai_finish',expect.objectContaining({p_state:'completed',p_total:30}));
});
it('retains accounting on failed or truncated AI output and prepares nothing',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>ai([page],'MAX_TOKENS')));
 await expect(analyseCustomerInvoicePdf(await scan(),'2026-12','admin')).rejects.toThrow('incomplete');
 expect(rpc).toHaveBeenLastCalledWith('klgcr_ai_finish',expect.objectContaining({p_state:'failed',p_total:30}));
});
it('does not call AI with an unavailable budget, invalid PDF or missing key',async()=>{
 const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
 await expect(analyseCustomerInvoicePdf(new File(['not pdf'],'bad.pdf'),'2026-12','admin')).rejects.toThrow('valid Accounts');
 expect(rpc).not.toHaveBeenCalled();
 rpc.mockResolvedValue({error:{message:'budget unavailable'}});
 await expect(analyseCustomerInvoicePdf(await scan(),'2026-12','admin')).rejects.toMatchObject({status:503,code:'AI_ACCOUNTING_UNAVAILABLE',retryable:false});expect(fetcher).not.toHaveBeenCalled();
 vi.stubEnv('GEMINI_API_KEY','');rpc.mockClear();
 await expect(analyseCustomerInvoicePdf(await scan(),'2026-12','admin')).rejects.toThrow('not configured');expect(rpc).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  ['RM20 budget reached',429,'AI_BUDGET_EXHAUSTED',false],
  ['RM40 budget reached',429,'AI_BUDGET_EXHAUSTED',false],
  ['Please wait 10 seconds',429,'AI_RATE_LIMITED',true],
  ['Daily limit reached',429,'AI_DAILY_LIMIT_REACHED',true],
  ['permission denied for function klgcr_ai_reserve',503,'AI_ACCOUNTING_UNAVAILABLE',false],
])('classifies rejected reservations without reading PDF externally or creating/finishing a reservation: %s',async(message,status,code,retryable)=>{
  const provider=vi.fn();vi.stubGlobal('fetch',provider);rpc.mockResolvedValue({data:null,error:{message}});
  await expect(analyseCustomerInvoicePdf(await scan(),'2026-12','admin')).rejects.toMatchObject({status,code,retryable});
  expect(provider).not.toHaveBeenCalled();expect(rpc).toHaveBeenCalledExactlyOnceWith('klgcr_ai_reserve',{p_user_id:'admin'});
});
it('treats an empty successful reservation result as an accounting failure without calling provider or settlement',async()=>{
  const provider=vi.fn();vi.stubGlobal('fetch',provider);rpc.mockResolvedValue({data:{},error:null});
  await expect(analyseCustomerInvoicePdf(await scan(),'2026-12','admin')).rejects.toMatchObject({status:503,code:'AI_ACCOUNTING_UNAVAILABLE',retryable:false});
  expect(provider).not.toHaveBeenCalled();expect(rpc).toHaveBeenCalledOnce();
});

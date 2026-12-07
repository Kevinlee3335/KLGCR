// @vitest-environment node
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({rpc:vi.fn(),actor:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({rpc:mock.rpc,from:()=>({select(){return this},eq(){return this},is(){return this},maybeSingle:mock.actor})})}));
import {extractPaymentAttachment,aggregatePaymentExtractions,unclearPayment} from './extract';
import {paymentReviewReasons} from './review-notice';
const input={bytes:Buffer.from([255,216,255,1]),mimeType:'image/jpeg' as const,actorId:'admin'};
const result={classification:'payment_proof',confidence:'high',amount:107.7,currency:'MYR',paidOn:'2026-12-01',reference:'ABC123',invoiceNumbers:[],bankStatus:'successful',evidenceText:'RM107.70 successful 01 Dec 2026 ABC123',reviewReasons:[]};
const success=()=>new Response(JSON.stringify({usageMetadata:{promptTokenCount:20,candidatesTokenCount:10,totalTokenCount:30},candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(result)}]}}]}));
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv('GEMINI_API_KEY','private-test-key');mock.actor.mockResolvedValue({data:{id:'admin'}});mock.rpc.mockImplementation(async(name:string)=>({data:name==='klgcr_ai_reserve'?{id:'reservation'}:null}));});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();vi.useRealTimers();});
it('records exact safe upstream codes and does not retry a permanent HTTP400',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({error:{status:'INVALID_ARGUMENT',message:'secret private-test-key IMAGE DATA',details:[{reason:'BAD_REQUEST'}]}}),{status:400}));vi.stubGlobal('fetch',fetcher);
 const read=await extractPaymentAttachment(input);expect(fetcher).toHaveBeenCalledTimes(1);
 expect(read.diagnostics).toMatchObject([{kind:'http',httpStatus:400,providerStatus:'INVALID_ARGUMENT',providerReason:'BAD_REQUEST',retryable:false,attempt:1}]);
 expect(JSON.stringify(read)).not.toContain('private-test-key');expect(JSON.stringify(read)).not.toContain('IMAGE DATA');
 expect(read.amount).toBeNull();expect(aggregatePaymentExtractions([read],'').review_reasons).toHaveLength(1);
});
it('retries a temporary503 once under one reservation and keeps the recovered suggestions',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({error:{status:'UNAVAILABLE'}}),{status:503})).mockResolvedValueOnce(success());vi.stubGlobal('fetch',fetcher);
 const pending=extractPaymentAttachment(input);await vi.runAllTimersAsync();const read=await pending;
 expect(read).toMatchObject({...result,source:'ai'});expect(read.diagnostics).toMatchObject([{httpStatus:503,retryable:true},{kind:'completed',attempt:2}]);
 expect(mock.rpc.mock.calls.filter(([name])=>name==='klgcr_ai_reserve')).toHaveLength(1);
 expect(mock.rpc).toHaveBeenCalledWith('klgcr_ai_finish',expect.objectContaining({p_total:30,p_state:'completed'}));
});
it('honors a long Retry-After instead of looping through a quota failure',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({error:{status:'RESOURCE_EXHAUSTED'}}),{status:429,headers:{'retry-after':'60'}}));vi.stubGlobal('fetch',fetcher);
 const read=await extractPaymentAttachment(input);expect(fetcher).toHaveBeenCalledTimes(1);expect(read.diagnostics?.[0]).toMatchObject({httpStatus:429,providerStatus:'RESOURCE_EXHAUSTED'});
});
it('distinguishes truncated model output from an unreadable image',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({usageMetadata:{totalTokenCount:1800},candidates:[{finishReason:'MAX_TOKENS',content:{parts:[{text:'{"amount":'}]}}]}))));
 const read=await extractPaymentAttachment(input);expect(read.diagnostics?.[0]).toMatchObject({kind:'invalid_response',finishReason:'MAX_TOKENS'});expect(read.reviewReasons[0]).toContain('incomplete or invalid result');
});
it('collapses the legacy seven cascaded warnings without hiding explicit failed transfers',()=>{
 const legacy=['Automatic reading failed; Admin can read the saved proof','Confirm the transferred amount','Confirm the payment date','Confirm the bank reference','Currency is not clearly MYR','Payment evidence is unclear','Bank transfer is not clearly successful; check the actual bank account'];
 expect(paymentReviewReasons(legacy)).toMatchObject({systemIssue:expect.any(String),reasons:[]});
 expect(paymentReviewReasons([...legacy,'Transfer status is failed; check the actual bank account']).reasons).toEqual(['Transfer status is failed; check the actual bank account']);
 const unknown=unclearPayment('Automatic reading failed; Admin can read the saved proof');expect(aggregatePaymentExtractions([unknown],'').review_reasons).toHaveLength(1);
});

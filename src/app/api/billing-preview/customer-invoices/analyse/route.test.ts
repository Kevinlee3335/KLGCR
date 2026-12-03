// @vitest-environment node
import {NextRequest} from 'next/server';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {GET, POST} from './route';
const {profile, analyse, rpc}=vi.hoisted(()=>({profile:vi.fn(),analyse:vi.fn(),rpc:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:profile}));
vi.mock('@/lib/billing-customer-auto-read',()=>({analyseCustomerInvoicePdf:analyse}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({rpc})}));
const origin='https://example.test';
function request(period='2026-12', requestOrigin=origin){const form=new FormData();form.set('period',period);form.set('source',new File(['%PDF-1.7'],'source.pdf',{type:'application/pdf'}));return new NextRequest(`${origin}/api/billing-preview/customer-invoices/analyse`,{method:'POST',headers:{origin:requestOrigin},body:form});}
beforeEach(()=>{vi.resetAllMocks();profile.mockResolvedValue({id:'admin',role:'admin'});rpc.mockResolvedValue({data:{reservedMyr:20,budgetMyr:40,requests:40,tokens:1234},error:null});});
it.each([null,{role:'cleaner'},{role:'viewer'},{role:'maintenance'}])('rejects unauthorized roles before reading PDF or spending AI budget: %j',async actor=>{
  profile.mockResolvedValue(actor);expect((await POST(request())).status).toBe(403);expect(analyse).not.toHaveBeenCalled();
});
it('rejects cross-origin requests and the closed manually-sent month',async()=>{
  expect((await POST(request('2026-12','https://other.test'))).status).toBe(403);
  expect((await POST(request('2026-11'))).status).toBe(409);expect(analyse).not.toHaveBeenCalled();
});
it('returns review suggestions without sending or creating packages',async()=>{
  analyse.mockResolvedValue({groups:[],issues:['Page 1 needs review']});const response=await POST(request());
  expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({groups:[],issues:['Page 1 needs review']});
  expect(analyse).toHaveBeenCalledWith(expect.any(File),'2026-12','admin');
});

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('checks provider readiness without uploading a PDF, using AI credit or preparing a package',async()=>{
  vi.stubEnv('GEMINI_API_KEY','fixture-key');const provider=vi.fn().mockResolvedValue(new Response(JSON.stringify({supportedGenerationMethods:['generateContent']})));vi.stubGlobal('fetch',provider);
  const result=await GET();expect(result.status).toBe(200);expect(await result.json()).toEqual({ready:true});
  expect(provider).toHaveBeenCalledOnce();const [,options]=provider.mock.calls[0];expect(options.body).toBeUndefined();expect(analyse).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledExactlyOnceWith('klgcr_ai_usage');
});
it('readiness rejects non-admin and missing configuration without calling provider',async()=>{
  const provider=vi.fn();vi.stubGlobal('fetch',provider);profile.mockResolvedValue({role:'viewer'});expect((await GET()).status).toBe(403);
  profile.mockResolvedValue({role:'admin'});vi.stubEnv('GEMINI_API_KEY','');expect((await GET()).status).toBe(503);expect(provider).not.toHaveBeenCalled();
});
it('reports provider rejection without exposing the key',async()=>{
  vi.stubEnv('GEMINI_API_KEY','fixture-key');vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('invalid key',{status:403})));
  const result=await GET();expect(result.status).toBe(503);expect(JSON.stringify(await result.json())).not.toContain('fixture-key');
});

it('rejects the actual exhausted20/20 ledger before contacting Google and never reserves or writes usage',async()=>{
  vi.stubEnv('GEMINI_API_KEY','fixture-key');const provider=vi.fn();vi.stubGlobal('fetch',provider);
  rpc.mockResolvedValue({data:{reservedMyr:20,budgetMyr:20,requests:40,tokens:1234},error:null});
  const result=await GET();expect(result.status).toBe(429);expect(await result.json()).toMatchObject({code:'AI_BUDGET_EXHAUSTED',retryable:false,error:expect.stringContaining('RM20.00')});
  expect(provider).not.toHaveBeenCalled();expect(rpc).toHaveBeenCalledExactlyOnceWith('klgcr_ai_usage');expect(analyse).not.toHaveBeenCalled();
});
it.each([
  {data:null,error:null},
  {data:{},error:null},
  {data:{reservedMyr:0,budgetMyr:20},error:{message:'permission denied for function klgcr_ai_usage'}},
])('fails closed for empty or inaccessible ledger without exposing database internals: %j',async ledger=>{
  vi.stubEnv('GEMINI_API_KEY','fixture-key');const provider=vi.fn();vi.stubGlobal('fetch',provider);rpc.mockResolvedValue(ledger);
  const result=await GET();expect(result.status).toBe(503);const body=await result.json();expect(body).toMatchObject({code:'AI_ACCOUNTING_UNAVAILABLE',retryable:false});expect(body.error).not.toContain('klgcr_ai_usage');expect(provider).not.toHaveBeenCalled();
});
it('returns distinct retry metadata for the10second limiter without calling analysis again',async()=>{
  const {customerAiReservationError}=await import('@/lib/billing-customer-ai-budget');
  analyse.mockRejectedValue(customerAiReservationError({message:'Please wait 10 seconds'}));const result=await POST(request());
  expect(result.status).toBe(429);expect(result.headers.get('Retry-After')).toBe('10');expect(await result.json()).toMatchObject({code:'AI_RATE_LIMITED',retryable:true,retryAfterSeconds:10});expect(analyse).toHaveBeenCalledOnce();
});

import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const calls=vi.hoisted(()=>({create:vi.fn(),run:vi.fn(),budget:vi.fn(),marker:vi.fn(),model:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:calls.create}));
vi.mock('@/lib/ai-management-runner',()=>({runManagementCheck:calls.run,monitoringSlot:()=> '2026-12-26T03:00:00.000Z'}));
vi.mock('@/lib/ai-management-budget',()=>({readManagementBudget:calls.budget}));
vi.mock('@/lib/ai-management-model',()=>({analyseManagementRole:calls.model}));
vi.mock('@/lib/ai-management-store',()=>({safeStoredFindings:(input:unknown)=>input}));
import {GET,POST} from './route';
const token='a'.repeat(48), ref='yymyhshuqcidargxwamx',url='https://'+ref+'.supabase.co';
const jwt=(role:string,project=ref)=>'header.'+Buffer.from(JSON.stringify({role,ref:project})).toString('base64url')+'.signature';
const request=(value=token)=>new Request('https://qa.example.test/api/qa/ai-management',{method:'POST',headers:{authorization:'Bearer '+value}});
const env:Record<string,string>={
 VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'feat/klg-ai-agents-phase1',
 NEXT_PUBLIC_SUPABASE_URL:url,NEXT_PUBLIC_SB_URL:url,NEXT_PUBLIC_SUPABASE_ANON_KEY:jwt('anon'),NEXT_PUBLIC_SB_KEY:jwt('anon'),
 SUPABASE_SERVICE_ROLE_KEY:jwt('service_role'),KLGCR_AI_MANAGEMENT_ENABLED:'false',KLGCR_EMAIL_ENABLED:'false',KLGCR_MEMBERSHIP_ENABLED:'false',
 KLGCR_GMAIL_WEB_APP_URL:'https://invalid.invalid/gmail',GOOGLE_INVENTORY_APPS_SCRIPT_URL:'https://invalid.invalid/inventory',
 KLGCR_AI_QA_RUN_TOKEN:token,KLGCR_AI_MONTHLY_BUDGET_ENABLED:'true',KLGCR_AI_MANAGEMENT_MODEL_ENABLED:'true',GEMINI_API_KEY:'fixture',
};
beforeEach(()=>{vi.resetAllMocks();for(const [key,value] of Object.entries(env))vi.stubEnv(key,value);
 calls.marker.mockResolvedValue({data:{purpose:'KLGCR_AI_AGENTS_ISOLATED_TEST'},error:null});
 calls.create.mockReturnValue({from:()=>({select:()=>({eq:()=>({maybeSingle:calls.marker})})})});
});
afterEach(()=>vi.unstubAllEnvs());
it.each([
 ['VERCEL_ENV','production'],['VERCEL_GIT_COMMIT_REF','main'],['NEXT_PUBLIC_SUPABASE_URL','https://production.example'],
 ['NEXT_PUBLIC_SB_URL','https://production.example'],['NEXT_PUBLIC_SUPABASE_ANON_KEY',jwt('anon','other')],
 ['NEXT_PUBLIC_SB_KEY',jwt('service_role')],['SUPABASE_SERVICE_ROLE_KEY',jwt('service_role','other')],
 ['KLGCR_AI_MANAGEMENT_ENABLED','true'],['KLGCR_EMAIL_ENABLED','true'],['KLGCR_MEMBERSHIP_ENABLED','true'],
 ['KLGCR_GMAIL_WEB_APP_URL','https://real.example'],['GOOGLE_INVENTORY_APPS_SCRIPT_URL','https://real.example'],
 ['KLGCR_AI_QA_RUN_TOKEN',''],
])('rejects unsafe config (%s) before database or provider access',async(key,value)=>{
 vi.stubEnv(key,value);expect((await GET()).status).toBe(404);expect((await POST(request())).status).toBe(404);
 expect(calls.create).not.toHaveBeenCalled();expect(calls.run).not.toHaveBeenCalled();
});
it('requires token and both enabled flags before accessing the fixture',async()=>{
 expect((await POST(request('wrong'))).status).toBe(401);vi.stubEnv('KLGCR_AI_MONTHLY_BUDGET_ENABLED','false');
 expect((await POST(request())).status).toBe(409);expect(calls.create).not.toHaveBeenCalled();
});
it('GET only serves the isolated form without invoking worker',async()=>{
 expect((await GET()).status).toBe(200);expect(calls.create).not.toHaveBeenCalled();expect(calls.run).not.toHaveBeenCalled();
});
it('blocks absent or incorrect marker before runner',async()=>{
 calls.marker.mockResolvedValue({data:{purpose:'other'},error:null});
 expect((await POST(request())).status).toBe(403);expect(calls.run).not.toHaveBeenCalled();
});
it('invokes the real worker entrypoint only after all safeguards including marker',async()=>{
 calls.run.mockResolvedValue({ok:false});
 expect((await POST(request())).status).toBe(503);expect(calls.run).toHaveBeenCalledTimes(1);
});

const diagnosticRequest=()=>new Request('https://qa.example.test/api/qa/ai-management',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'token='+encodeURIComponent(token)+'&action=manager-diagnostic'});
it('does not run the diagnostic if a second manager request already exists',async()=>{
 calls.budget.mockResolvedValue({reviewRequired:false,byFeature:{manager:{requests:2,tokens:0,heldMyr:1}}});
 expect((await POST(diagnosticRequest())).status).toBe(409);expect(calls.model).not.toHaveBeenCalled();
});
it('diagnostic uses a new request key, genuine previous check evidence, and preserves the old hold',async()=>{
 const findings=[{key:'evidence',agent:'maintenance',title:'Fixture',detail:'Fixture',severity:'warning'}];
 const rows:Record<string,unknown>={klgcr_qa_identity:{purpose:'KLGCR_AI_AGENTS_ISOLATED_TEST'},ai_management_checks:{findings,checked_at:'2026-12-26T03:30:00Z'},ai_management_analyses:{status:'failed'}};
 calls.create.mockReturnValue({from:(name:string)=>{
  const chain={select:()=>chain,eq:()=>chain,order:()=>chain,limit:()=>chain,maybeSingle:async()=>({data:rows[name],error:null})};
  return chain;
 }});
 calls.budget.mockResolvedValueOnce({reviewRequired:false,byFeature:{manager:{requests:1,tokens:0,heldMyr:1}}})
  .mockResolvedValueOnce({reviewRequired:false,estimatedMyr:0.02,byFeature:{manager:{requests:2,tokens:123,heldMyr:1}}});
 calls.model.mockResolvedValue({status:'ready',text:'Verified fixture advice'});
 const result=await POST(diagnosticRequest());
 expect(result.status).toBe(200);
 expect(await result.json()).toMatchObject({mode:'manager-diagnostic',passed:true,newTokens:123,originalHoldPreserved:true});
 expect(calls.run).not.toHaveBeenCalled();
 expect(calls.model).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({role:'manager',requestKey:expect.stringMatching(/^qa-manager-diagnostic:/),findings}));
});

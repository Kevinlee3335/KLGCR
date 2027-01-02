import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({reserve:vi.fn(),finish:vi.fn(),enabled:vi.fn()}));
vi.mock('@/lib/ai-management-budget',()=>({monthlyManagementBudgetEnabled:mocks.enabled,reserveManagementBudget:mocks.reserve,settleManagementBudget:mocks.finish}));
import {analyseManagementRole,parseManagementAdvice} from './ai-management-model';
const db={} as Parameters<typeof analyseManagementRole>[0];
const args={role:'it' as const,requestKey:'daily',checkedAt:'2026-12-23T01:30:00Z',findings:[{key:'mail',agent:'it' as const,severity:'warning' as const,title:'Mail',detail:'Recorded error'}]};
const text=JSON.stringify({assessment:'Review the recorded error.',evidenceKeys:['mail'],recommendedChecks:['Review heartbeat.'],limitations:'Cause unverified.'});
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('KLGCR_AI_MANAGEMENT_MODEL_ENABLED','true');vi.stubEnv('GEMINI_API_KEY','fake-test-key');mocks.enabled.mockReturnValue(true);mocks.reserve.mockResolvedValue({ok:true,id:'reserved'});mocks.finish.mockResolvedValue(true);vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({usageMetadata:{promptTokenCount:100,totalTokenCount:120},candidates:[{content:{parts:[{text}]}}]}),{status:200})));});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it('never accesses provider when disabled or ledger refuses spending',async()=>{
 vi.stubEnv('KLGCR_AI_MANAGEMENT_MODEL_ENABLED','false');expect((await analyseManagementRole(db,args)).status).toBe('not-configured');
 vi.stubEnv('KLGCR_AI_MANAGEMENT_MODEL_ENABLED','true');mocks.reserve.mockResolvedValue({ok:false,reason:'budget_exhausted'});
 expect((await analyseManagementRole(db,args)).status).toBe('budget-blocked');expect(fetch).not.toHaveBeenCalled();
});
it('meters valid provider response, validates evidence and does not claim success when settlement fails',async()=>{
 expect(await analyseManagementRole(db,args)).toMatchObject({status:'ready',text:expect.stringContaining('Evidence: mail')});
 expect(mocks.finish).toHaveBeenCalledWith(db,{ok:true,id:'reserved'},{prompt:100,output:20,total:120,state:'completed'});
 expect(parseManagementAdvice(text.replace('["mail"]','["invented"]'),args.findings)).toBeNull();
});
it('retains an unknown hold after provider timeout',async()=>{vi.mocked(fetch).mockRejectedValue(Error('timeout'));mocks.finish.mockResolvedValue(false);expect(await analyseManagementRole(db,args)).toEqual({status:'failed',text:null});expect(mocks.finish).toHaveBeenCalledWith(db,{ok:true,id:'reserved'},{prompt:0,output:0,total:0,state:'failed'});});

it('states the parser limits to the model and fails safely if an oversized recommendation list is returned',async()=>{
 const tooMany=JSON.stringify({assessment:'Investigate the confirmed incident.',evidenceKeys:['mail'],recommendedChecks:Array.from({length:6},(_,i)=>`Check ${i+1}`),limitations:'Cause unverified.'});
 vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({usageMetadata:{promptTokenCount:100,totalTokenCount:120},candidates:[{content:{parts:[{text:tooMany}]}}]}),{status:200}));
 expect(await analyseManagementRole(db,args)).toEqual({status:'failed',text:null});
 const request=JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
 expect(request.systemInstruction.parts[0].text).toContain('at most 5 nonempty strings');
 expect(request.systemInstruction.parts[0].text).toContain('combine related checks');
 expect(mocks.finish).toHaveBeenCalledWith(db,{ok:true,id:'reserved'},{prompt:100,output:20,total:120,state:'failed'});
 expect(parseManagementAdvice(tooMany,args.findings)).toBeNull();
});

it('reports only bounded diagnostic codes without exposing provider body or secret',async()=>{
 const reason=vi.fn();vi.mocked(fetch).mockResolvedValue(new Response('sensitive provider body',{status:503}));
 mocks.finish.mockResolvedValue(false);
 expect(await analyseManagementRole(db,{...args,onDiagnostic:reason})).toEqual({status:'failed',text:null});
 expect(reason).toHaveBeenCalledWith('HTTP_503');
 expect(mocks.finish).toHaveBeenCalledWith(db,{ok:true,id:'reserved'},{prompt:0,output:0,total:0,state:'failed'});
});
it('fails closed if a valid advisory has no verified metering even if settlement claims success',async()=>{
 vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({candidates:[{content:{parts:[{text}]}}]}),{status:200}));
 expect(await analyseManagementRole(db,args)).toEqual({status:'failed',text:null});
});


it('distinguishes a metered invalid manager answer from an unverified failure and sends the bounded schema',async()=>{
 const managerArgs={...args,role:'manager' as const,findings:[]};
 vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({usageMetadata:{promptTokenCount:100,totalTokenCount:120},candidates:[{finishReason:'MAX_TOKENS',content:{parts:[{text:'truncated'}]}}]}),{status:200}));
 expect(await analyseManagementRole(db,managerArgs)).toEqual({status:'failed',text:null,failureKind:'settled-invalid-advice'});
 const request=JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
 expect(request.generationConfig.maxOutputTokens).toBe(1200);
 expect(request.generationConfig.responseJsonSchema.required).toEqual(['assessment','evidenceKeys','recommendedChecks','limitations']);
 expect(mocks.finish).toHaveBeenCalledWith(db,{ok:true,id:'reserved'},{prompt:100,output:20,total:120,state:'failed'});
});
it('classifies a manager 503 without logging provider content',async()=>{
 const reason=vi.fn();vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({error:{status:'UNAVAILABLE',message:'private'}}),{status:503}));mocks.finish.mockResolvedValue(false);
 expect(await analyseManagementRole(db,{...args,role:'manager',findings:[],onDiagnostic:reason})).toEqual({status:'failed',text:null});
 expect(reason).toHaveBeenCalledWith('HTTP_503_UNAVAILABLE');
});

it('classifies a contractor 503 using only the fixed provider status and does not retry',async()=>{
 const reason=vi.fn();vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({error:{status:'UNAVAILABLE',message:'private'}}),{status:503}));
 mocks.finish.mockResolvedValue(false);
 expect(await analyseManagementRole(db,{...args,role:'contractor',onDiagnostic:reason})).toEqual({status:'failed',text:null});
 expect(reason).toHaveBeenCalledWith('HTTP_503_UNAVAILABLE');
 expect(fetch).toHaveBeenCalledTimes(1);
});

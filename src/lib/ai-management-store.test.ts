import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({profile:vi.fn(),from:vi.fn(),budget:vi.fn(),analysisRoles:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:mocks.profile}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({from:mocks.from})}));
vi.mock('@/lib/ai-management-budget',()=>({readManagementBudget:mocks.budget,monthlyManagementBudgetEnabled:()=>false}));
import {loadManagementDashboard} from './ai-management-store';
const at='2026-12-23T01:30Z';
const privateText='PRIVATE IT EVIDENCE';
beforeEach(()=>{
 vi.resetAllMocks();
 mocks.profile.mockResolvedValue({role:'admin',is_super_admin:false,username:'other-admin'});
 mocks.budget.mockResolvedValue(null);
 mocks.from.mockImplementation((table:string)=>{
  const result=table==='ai_management_checks'?{data:{checked_at:at,status:'complete',findings:[
   {key:'private',agent:'it',severity:'warning',title:privateText,detail:'Technical error only Kevin'},
   {key:'public',agent:'maintenance',severity:'info',title:'Work',detail:'Evidence'}]},error:null}:
   table==='ai_management_analyses'?{data:[{agent:'it',status:'ready',role_text:privateText,analysis_at:at},{agent:'maintenance',status:'ready',role_text:'Review work',analysis_at:at}],error:null}:{data:[],error:null};
  const q={select:()=>q,not:()=>q,order:()=>q,limit:()=>q,eq:()=>q,in:(_col:string,roles:string[])=>{mocks.analysisRoles(roles);return q;},range:()=>q,maybeSingle:()=>Promise.resolve(result),then:(resolve:(v:unknown)=>unknown)=>Promise.resolve(result).then(resolve)};
  return q;
 });
});
it('filters IT rows and model advice at server boundary even if query returns them, and never invokes budget RPC',async()=>{
 const data=await loadManagementDashboard(true,1);
 expect(JSON.stringify(data)).not.toContain(privateText);
 expect(data.latest?.findings.map(f=>f.agent)).toEqual(['maintenance']);
 expect(mocks.analysisRoles.mock.calls[0][0]).not.toContain('it');
 expect(mocks.budget).not.toHaveBeenCalled();
});
it('rejects viewer and forged super admin before private DB reads',async()=>{
 mocks.profile.mockResolvedValue({role:'viewer',username:'kevinlee3335',is_super_admin:true});
 expect(await loadManagementDashboard(true)).toEqual({latest:null});expect(mocks.from).not.toHaveBeenCalled();
 mocks.profile.mockResolvedValue({role:'admin',username:'other-admin',is_super_admin:true});
 expect(JSON.stringify(await loadManagementDashboard(true))).not.toContain(privateText);
 expect(mocks.budget).not.toHaveBeenCalled();
});
it('permits designated Kevin account to access private evidence and accounting',async()=>{
 mocks.profile.mockResolvedValue({role:'admin',username:'kevinlee3335',is_super_admin:true});
 expect(JSON.stringify(await loadManagementDashboard(true))).toContain(privateText);
 expect(mocks.budget).toHaveBeenCalledOnce();
});

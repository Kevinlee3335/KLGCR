import {afterEach,expect,it,vi} from "vitest";
import {monthlyManagementBudgetEnabled,reserveManagementBudget,settleManagementBudget,readManagementBudget} from "./ai-management-budget";
type Client=Parameters<typeof reserveManagementBudget>[0];
const db=()=>{const rpc=vi.fn();return {rpc,client:{rpc} as unknown as Client};};
const reservation={id:"00000000-0000-0000-0000-000000000001",month:"2026-12",holdMyr:1,ok:true};
afterEach(()=>vi.unstubAllEnvs());
it("never calls the new reservation RPC while flag is off",async()=>{
 vi.stubEnv("KLGCR_AI_MONTHLY_BUDGET_ENABLED","false");
 const {rpc,client}=db();
 expect(monthlyManagementBudgetEnabled()).toBe(false);
 expect(await reserveManagementBudget(client,{feature:"manager",requestKey:"daily"})).toEqual({ok:false,reason:"disabled"});
 expect(rpc).not.toHaveBeenCalled();
});
it("validates and fails closed on missing/malformed RPC data",async()=>{
 vi.stubEnv("KLGCR_AI_MONTHLY_BUDGET_ENABLED","true");
 const {rpc,client}=db();
 const args={feature:"manager" as const,requestKey:"daily"};
 rpc.mockResolvedValueOnce({data:reservation,error:null}).mockResolvedValueOnce({data:{ok:false,reason:"duplicate"}}).mockResolvedValueOnce({data:{ok:true,id:"fake"}}).mockRejectedValueOnce(Error("database unavailable"));
 expect(await reserveManagementBudget(client,args)).toEqual(reservation);
 expect(rpc).toHaveBeenCalledWith("klgcr_ai_monthly_reserve",{p_feature:"manager",p_request_key:"daily",p_actor_id:null});
 expect(await reserveManagementBudget(client,args)).toEqual({ok:false,reason:"duplicate"});
 expect(await reserveManagementBudget(client,args)).toEqual({ok:false,reason:"unavailable"});
 expect(await reserveManagementBudget(client,args)).toEqual({ok:false,reason:"unavailable"});
 expect(await reserveManagementBudget(client,{...args,requestKey:"invalid whitespace"})).toEqual({ok:false,reason:"invalid"});
});
it("retains hold if settlement cannot be verified",async()=>{
 const {rpc,client}=db();
 rpc.mockRejectedValueOnce(Error("database unavailable")).mockResolvedValueOnce({data:false}).mockResolvedValueOnce({data:true});
 const usage={prompt:0,output:0,total:0,state:"failed" as const};
 expect(await settleManagementBudget(client,reservation,usage)).toBe(false);
 expect(await settleManagementBudget(client,reservation,usage)).toBe(false);
 expect(await settleManagementBudget(client,reservation,usage)).toBe(true);
 expect(rpc).toHaveBeenCalledWith("klgcr_ai_monthly_finish",{p_id:reservation.id,p_prompt:0,p_output:0,p_total:0,p_state:"failed"});
 expect(await readManagementBudget(client)).toBe(null);
});

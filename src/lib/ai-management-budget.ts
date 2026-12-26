import {z} from "zod";
import {managementRoles,type ManagementRole} from "./ai-management-roles";
import type {createAdminClient} from "./supabase/admin";

type BudgetClient=Pick<ReturnType<typeof createAdminClient>,"rpc">;
export type ManagementBudgetFeature=ManagementRole;
const reasonSchema=z.enum(["budget_exhausted","duplicate","rate_limited","daily_limit","unavailable","disabled","access_denied","invalid","review_required"]);
export type ManagementBudgetBlockedReason=z.infer<typeof reasonSchema>;
const money=z.number().finite().nonnegative();
const counter=z.number().int().nonnegative();
const month=z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);
const reserveSchema=z.discriminatedUnion("ok",[
 z.object({ok:z.literal(true),id:z.string().uuid(),month,holdMyr:money.positive()}),
 z.object({ok:z.literal(false),reason:reasonSchema}),
]);
export type ManagementBudgetReservation=z.infer<typeof reserveSchema>;
const featureUsage=z.object({heldMyr:money,estimatedMyr:money,requests:counter,tokens:counter});
const usageSchema=z.object({
 month,budgetMyr:z.literal(15),heldMyr:money,estimatedMyr:money,availableMyr:money.max(15),
 requests:counter,tokens:counter,reviewRequired:z.boolean(),
 byFeature:z.record(z.enum(managementRoles),featureUsage).refine(r=>managementRoles.every(role=>r[role]!==undefined), "Missing role accounting"),
});
export type ManagementBudgetUsage=z.infer<typeof usageSchema>;

/** Opt-in server-side only after provider billing and hosted RPC are verified. */
export function monthlyManagementBudgetEnabled():boolean {
 return process.env.KLGCR_AI_MONTHLY_BUDGET_ENABLED==="true";
}

/** No provider call until this function returns ok=true. Never retry duplicate reservations. */
export async function reserveManagementBudget(db:BudgetClient,input:{
 feature:ManagementBudgetFeature;requestKey:string;actorId?:string|null;
}):Promise<ManagementBudgetReservation> {
 if(!monthlyManagementBudgetEnabled())return {ok:false,reason:"disabled"};
 if(!/^[A-Za-z0-9_.:-]{1,160}$/.test(input.requestKey))return {ok:false,reason:"invalid"};
 try {
  const {data,error}=await db.rpc("klgcr_ai_monthly_reserve",{
   p_feature:input.feature,p_request_key:input.requestKey,p_actor_id:input.actorId??null,
  });
  const result=reserveSchema.safeParse(data);
  if(error||!result.success)return {ok:false,reason:"unavailable"};
  return result.data;
 } catch {return {ok:false,reason:"unavailable"};}
}

/** A failed/malformed settlement must never free a potentially billed reservation. */
export async function settleManagementBudget(db:BudgetClient,reservation:{id:string},usage:{
 prompt:number;output:number;total:number;state:"completed"|"failed";
}):Promise<boolean> {
 try {
  const {data,error}=await db.rpc("klgcr_ai_monthly_finish",{
   p_id:reservation.id,p_prompt:usage.prompt,p_output:usage.output,p_total:usage.total,p_state:usage.state,
  });
  return !error&&data===true;
 } catch {return false;}
}

/** Service-only read. Only an authorized Super Admin should see the details. */
export async function readManagementBudget(db:BudgetClient):Promise<ManagementBudgetUsage|null> {
 try {
  const {data,error}=await db.rpc("klgcr_ai_monthly_usage");
  const result=usageSchema.safeParse(data);
  return error||!result.success?null:result.data;
 } catch {return null;}
}

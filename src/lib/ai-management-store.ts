import {z} from 'zod';
import {getSessionProfile} from '@/lib/auth';
import {createAdminClient} from '@/lib/supabase/admin';
import {monthlyManagementBudgetEnabled,readManagementBudget} from '@/lib/ai-management-budget';
import type {ManagementFinding} from '@/lib/ai-management-findings';
import type {ManagementModelStatus} from '@/lib/ai-management-model';
import {managementRoles,businessRoles,roleLabels,canReadManagementPrivate,type ManagementRole} from './ai-management-roles';
import {reportDataSchema,reportKind,type ReportData,type ReportKind} from './ai-management-period-reports';

const findingSchema=z.object({key:z.string().min(1).max(150),agent:z.enum(managementRoles),severity:z.enum(['critical','warning','info','unknown']),
 title:z.string().min(1).max(250),detail:z.string().min(1).max(1800),href:z.string().max(250).optional()}).strict();
export type ArchivedReport={id:string;kind:ReportKind;period_start:string;period_end:string;generated_at:string;data:ReportData};
const archivedSchema=z.object({id:z.string().uuid(),kind:reportKind,period_start:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),period_end:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),generated_at:z.string(),data:reportDataSchema});
const analysisStatus=z.enum(['ready','not-configured','budget-blocked','failed','not-run']);
export type ManagementDashboard = {
 latest:null|{checkedAt:string;findings:ManagementFinding[];analysis:string|null;analysisStatus:ManagementModelStatus;analysisAt?:string|null};
 privateModelStatuses?:{role:ManagementRole;status:ManagementModelStatus;at:string|null}[];
 reports?:ArchivedReport[];reportsPage?:number;hasMoreReports?:boolean;
 budget?:{month:string;capMyr:number;usedMyr:number;reservedMyr:number;reviewRequired:boolean;enabled:boolean;byFeature:NonNullable<Awaited<ReturnType<typeof readManagementBudget>>>["byFeature"]}|null;
};
export const unavailableFinding:ManagementFinding={key:'monitoring-unavailable',agent:'it',severity:'unknown',title:'Monitoring evidence unavailable',
 detail:'The monitoring check could not be completed. No conclusion about system health can be made.'};
export function safeStoredFindings(value:unknown):ManagementFinding[] {
 const checked=z.array(findingSchema).max(40).safeParse(value);
 if (!checked.success) return [unavailableFinding];
 return checked.data.map(f=>({...f,href:f.href && /^\/(?:admin|documents)(?:\/|$)/.test(f.href) && !f.href.includes('..') && !f.href.includes('\\') ? f.href : undefined}));
}
export function modelConfigurationStatus():ManagementModelStatus{
 return process.env.KLGCR_AI_MANAGEMENT_MODEL_ENABLED==='true'&&process.env.KLGCR_AI_MONTHLY_BUDGET_ENABLED==='true'&&Boolean(process.env.GEMINI_API_KEY) ? 'not-run':'not-configured';
}
export async function loadManagementDashboard(isSuperAdmin:boolean,reportPage?:number):Promise<ManagementDashboard> {
 const profile=await getSessionProfile();
 if (!profile || profile.role!=='admin') return {latest:null};
 const privateAccess=Boolean(isSuperAdmin&&canReadManagementPrivate(profile));
 const failure:ManagementDashboard={latest:null,...(privateAccess?{budget:null}:{})};
 try {
  const db=createAdminClient(),roles=privateAccess?managementRoles:businessRoles;
  // Shared query never retrieves IT advice, failures, or cost accounting.
  let query=db.from('ai_management_analyses').select('agent,role_text,analysis_at,status').in('agent',[...roles]).order('requested_at',{ascending:false}).limit(100);
  if(!privateAccess)query=query.eq('status','ready');
  const page=Math.min(Math.max(typeof reportPage==="number"&&Number.isSafeInteger(reportPage)?reportPage:1,1),100000);
  const [check,analysis,budget,archives]=await Promise.all([
   db.from('ai_management_checks').select('checked_at,status,findings').not('checked_at','is',null).order('checked_at',{ascending:false}).limit(1).maybeSingle(),
   query,
   privateAccess?readManagementBudget(db).catch(()=>null):Promise.resolve(null),
   reportPage===undefined?Promise.resolve({error:null,data:[]}):db.from('ai_management_period_reports').select('id,kind,period_start,period_end,generated_at,data').order('generated_at',{ascending:false}).order('id',{ascending:false}).range((page-1)*20,page*20),
  ]);
  const reports:ArchivedReport[]=[];
  if(!archives.error)for(const row of (archives.data??[]).slice(0,20)){const parsed=archivedSchema.safeParse(row);if(parsed.success)reports.push({...parsed.data,data:{...parsed.data.data,observations:parsed.data.data.observations.filter(o=>businessRoles.some(role=>roleLabels[role]===o.department))}});}
  const reportView={reports,reportsPage:page,hasMoreReports:!archives.error&&(archives.data?.length??0)>20};
  const budgetView=privateAccess?{budget:budget?{month:budget.month,capMyr:budget.budgetMyr,usedMyr:budget.estimatedMyr,
   reservedMyr:budget.heldMyr,reviewRequired:budget.reviewRequired,enabled:monthlyManagementBudgetEnabled(),byFeature:budget.byFeature}:null}:{};
  if(check.error||!check.data?.checked_at)return {...failure,...budgetView,...reportView};
  const byRole=new Map<ManagementRole,{status:ManagementModelStatus;text:string|null;at:string|null}>();
  for(const a of analysis.error?[]:analysis.data??[]){
   const role=a.agent as ManagementRole,s=analysisStatus.safeParse(a.status);
   if(!roles.some(r=>r===role)||byRole.has(role)||!s.success)continue;
   byRole.set(role,{status:s.data,text:typeof a.role_text==='string'&&a.role_text.length<=6000?a.role_text:null,at:a.analysis_at});
  }
  const ready=[...byRole].filter(([,a])=>a.status==='ready'&&a.text&&a.at);
  const text=ready.map(([role,a])=>roleLabels[role]+' - advisory analysis\n'+a.text).join('\n\n');
  const at=ready.map(([,a])=>a.at!).sort().at(-1)??null;
  const technical=privateAccess?[...byRole].find(([,a])=>a.status!=='ready')?.[1].status:undefined;
  const raw=check.data.status==='failed'?[unavailableFinding]:safeStoredFindings(check.data.findings);
  return {latest:{checkedAt:check.data.checked_at,findings:raw.filter(f=>privateAccess||f.agent!=='it'),
   analysis:text||null,analysisStatus:text?'ready':privateAccess?(analysis.error?'failed':technical??modelConfigurationStatus()):'not-run',analysisAt:at},...(privateAccess?{privateModelStatuses:[...byRole].map(([role,a])=>({role,status:a.status,at:a.at}))}:{}),...budgetView,...reportView};
 } catch { return failure; }
}

import {z} from 'zod';
import {getSessionProfile} from '@/lib/auth';
import {createAdminClient} from '@/lib/supabase/admin';
import {monthlyManagementBudgetEnabled,readManagementBudget} from '@/lib/ai-management-budget';
import type {ManagementFinding} from '@/lib/ai-management-findings';
import type {ManagementModelStatus} from '@/lib/ai-management-model';

const findingSchema=z.object({key:z.string().min(1).max(150),agent:z.enum(['it','manager']),severity:z.enum(['critical','warning','info','unknown']),
  title:z.string().min(1).max(250),detail:z.string().min(1).max(1800),href:z.string().max(250).optional()}).strict();
const analysisStatus=z.enum(['ready','not-configured','budget-blocked','failed','not-run']);
export type ManagementDashboard = {
  latest:null|{checkedAt:string;findings:ManagementFinding[];analysis:string|null;analysisStatus:ManagementModelStatus;analysisAt?:string|null};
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
export async function loadManagementDashboard(isSuperAdmin:boolean):Promise<ManagementDashboard> {
  // The UI already checks requireRole, but this boundary independently enforces
  // a current authenticated Admin role before creating the privileged client.
  const profile=await getSessionProfile();
  if (!profile || profile.role!=='admin') return {latest:null};
  const mayReadBudget=isSuperAdmin&&profile.is_super_admin&&profile.username==='kevinlee3335';
  const failure:ManagementDashboard={latest:null,...(mayReadBudget?{budget:null}:{})};
  try {
    const db=createAdminClient();
    const [check,analysis,budget]=await Promise.all([
      db.from('ai_management_checks').select('checked_at,status,findings').not('checked_at','is',null).order('checked_at',{ascending:false}).limit(1).maybeSingle(),
      db.from('ai_management_analyses').select('requested_at,analysis_at,status,it_text,manager_text').order('requested_at',{ascending:false}).limit(1).maybeSingle(),
      mayReadBudget?readManagementBudget(db).catch(()=>null):Promise.resolve(null),
    ]);
    const budgetView=mayReadBudget?{budget:budget?{month:budget.month,capMyr:budget.budgetMyr,usedMyr:budget.estimatedMyr,
      reservedMyr:budget.heldMyr,reviewRequired:budget.reviewRequired,enabled:monthlyManagementBudgetEnabled(),byFeature:budget.byFeature}:null}:{};
    if(check.error||!check.data?.checked_at) return {...failure,...budgetView};
    const a=analysis.error?null:analysis.data;
    const status=analysisStatus.safeParse(a?.status);
    const text = a?.analysis_at && (a.it_text||a.manager_text)
      ? [a.it_text?'IT Engineer — advisory analysis\n'+a.it_text:null,a.manager_text?'AI General Manager — advisory analysis\n'+a.manager_text:null].filter(Boolean).join('\n\n') : null;
    return {
      latest:{checkedAt:check.data.checked_at,findings:check.data.status==='failed'?[unavailableFinding]:safeStoredFindings(check.data.findings),
        analysis:text,analysisStatus:analysis.error?'failed':status.success?status.data:modelConfigurationStatus(),analysisAt:a?.analysis_at??null},
      ...budgetView,
    };
  } catch { return failure; }
}

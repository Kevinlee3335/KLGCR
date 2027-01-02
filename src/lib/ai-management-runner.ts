import {createAdminClient} from '@/lib/supabase/admin';
import {collectManagementFindings,type ManagementFinding} from '@/lib/ai-management-findings';
import {collectSpecialistFindings} from '@/lib/ai-management-specialists';
import {managementRoles,businessRoles,type ManagementRole} from '@/lib/ai-management-roles';
import {analyseManagementRole,type ManagementModelStatus} from '@/lib/ai-management-model';
import {safeStoredFindings,unavailableFinding} from '@/lib/ai-management-store';
import {archiveDueManagementReports} from '@/lib/ai-management-period-reports';

export const CHECK_INTERVAL_MINUTES=30;
type DB=ReturnType<typeof createAdminClient>;
type PreviousCheck={findings:unknown}|null;

export function monitoringSlot(now:Date){
 return new Date(Math.floor(now.getTime()/(CHECK_INTERVAL_MINUTES*60000))*CHECK_INTERVAL_MINUTES*60000).toISOString();
}
export function malaysiaAnalysisSlot(now:Date) {
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const get=(type:string)=>parts.find(p=>p.type===type)?.value||'';
 return {day:`${get('year')}-${get('month')}-${get('day')}`,minute:Number(get('hour'))*60+Number(get('minute'))};
}
export function assignBusinessRole(f:ManagementFinding):ManagementFinding {
 if(f.agent!=='manager')return f;
 if(f.key.startsWith('payment-evidence-')||f.key.startsWith('invoice-dispatch-'))return {...f,agent:'finance',detail:f.severity==='info'?f.detail:'Delivery completion requires Admin verification in the original workflow. No additional delivery is initiated.'};
 if(f.key==='monitoring-due'||f.key==='operational-workload')return {...f,agent:'maintenance'};
 if(f.key==='checkout-workload')return {...f,agent:'housekeeping'};
 return f;
}
type Candidate={role:ManagementRole;key:string;findings:ManagementFinding[]};
const exceptional=(f:ManagementFinding)=>f.severity==='critical'||f.severity==='warning'||f.severity==='unknown';
export function analysisCandidates(now:Date,findings:ManagementFinding[],previous:PreviousCheck):Candidate[]{
 const {day,minute}=malaysiaAnalysisSlot(now);
 const prior=new Set(previous?safeStoredFindings(previous.findings).filter(exceptional).map(f=>f.agent+':'+f.key+':'+f.severity):[]);
 const newException=(f:ManagementFinding)=>exceptional(f)&&!prior.has(f.agent+':'+f.key+':'+f.severity);
 const business=findings.filter(f=>businessRoles.some(role=>role===f.agent));
 // Daily manager review at 10:00 slot; every specialist is checked every 30 minutes but
 // provider calls only on a new exception, or daily carry-over review of unresolved issues.
 const candidates:Candidate[]=[];
 for(const role of managementRoles){
  const own=role==='manager'?business:findings.filter(f=>f.agent===role);
  if(!own.length)continue;
  const incident=own.some(newException);
  const daily=minute>=600&&(role==='manager'||own.some(exceptional));
  // A daily response can include a new exception; do not duplicate it in the same check.
  if(daily)candidates.push({role,key:day+':daily:'+role,findings:own});
  if(incident)candidates.push({role,key:day+':incident:'+role,findings:own});
 }
 return candidates;
}
export function analysisKeys(now:Date,findings:ManagementFinding[],previous:PreviousCheck):string[]{return analysisCandidates(now,findings,previous).map(c=>c.key);}

// Persist only fixed classifications; raw provider bodies, arbitrary text and credentials are never stored.
const diagnosticCodes=new Set(['PROVIDER_UNVERIFIED','RESPONSE_PARSE_FAILED','USAGE_UNVERIFIED','INVALID_ADVICE','PROVIDER_TIMEOUT','PROVIDER_TRANSPORT_ERROR','SETTLEMENT_UNVERIFIED','HTTP_503_UNAVAILABLE','NO_PROVIDER_DIAGNOSTIC']);
function boundedDiagnostic(reason:string):string {
 return diagnosticCodes.has(reason)||/^HTTP_[1-5][0-9]{2}$/.test(reason)?reason:'NO_PROVIDER_DIAGNOSTIC';
}

async function analyseForCheck(db:DB,candidates:Candidate[],slot:string,checkedAt:string){
 // One call per role per check. If a daily claim already exists, new incident can be claimed.
 // Stop additional groups on an unverified provider/ledger failure.
 const grouped=managementRoles.map(role=>candidates.filter(c=>c.role===role)).filter(group=>group.length);
 // Reserve one candidate for each role at a time, then bounded parallel batches of three.
 let advisoryFailed=false;
 for(let i=0;i<grouped.length;i+=3){
  const outcomes=await Promise.all(grouped.slice(i,i+3).map(async group=>{
   for(const {role,key,findings} of group){
    const claim=await db.from('ai_management_analyses').insert({analysis_key:key,check_slot:slot,status:'running',agent:role});
    if(claim.error?.code==='23505')continue;
    if(claim.error)return 'db-error';
    let status:ManagementModelStatus='failed',text:string|null=null,settledInvalidAdvice=false,diagnosticCode='NO_PROVIDER_DIAGNOSTIC';
    try{const decision=await analyseManagementRole(db,{role,requestKey:'ai-management:'+key,findings,checkedAt,onDiagnostic:reason=>{diagnosticCode=boundedDiagnostic(reason);}});status=decision.status;text=decision.text;settledInvalidAdvice=decision.failureKind==='settled-invalid-advice';}catch{/* evidence retained */}
    const result=await db.from('ai_management_analyses').update({status,analysis_at:new Date().toISOString(),role_text:text,diagnostic_code:status==='failed'?diagnosticCode:null}).eq('analysis_key',key).eq('status','running');
    return result.error?'db-error':settledInvalidAdvice?'settled-invalid-advice':status;
   }
   return 'existing';
  }));
  if(outcomes.includes('settled-invalid-advice'))advisoryFailed=true;
  if(outcomes.includes('db-error')||outcomes.includes('failed'))return false;
  if(outcomes.some(s=>s==='budget-blocked'||s==='not-configured'))break;
 }
 return !advisoryFailed;
}

export async function runManagementCheck(db:DB,now=new Date()):Promise<{ok:boolean;duplicate?:boolean}> {
 const slot=monitoringSlot(now);
 const claimed=await db.from('ai_management_checks').insert({slot,status:'running',started_at:now.toISOString()});
 if(claimed.error?.code==='23505')return {ok:true,duplicate:true};
 if(claimed.error)return {ok:false};
 let findings:ManagementFinding[],status:'complete'|'failed'='complete',previous:PreviousCheck=null;
 try{
  const p=await db.from('ai_management_checks').select('findings').eq('status','complete').lt('slot',slot).order('slot',{ascending:false}).limit(1).maybeSingle();
  if(!p.error)previous=p.data;
  const [core,specialists]=await Promise.all([collectManagementFindings(db,now),collectSpecialistFindings(db,now)]);
  const technical=core.filter(f=>(f.key.startsWith('payment-evidence-')||f.key.startsWith('invoice-dispatch-'))&&f.severity!=='info').map(f=>({...f,agent:'it' as const,key:'technical-'+f.key}));
  findings=safeStoredFindings([...core.map(assignBusinessRole),...technical,...specialists]);
 }catch{findings=[unavailableFinding];status='failed';}
 const checkedAt=new Date().toISOString();
 const saved=await db.from('ai_management_checks').update({status,findings,checked_at:checkedAt}).eq('slot',slot).eq('status','running');
 if(saved.error||status==='failed')return {ok:false};
 // Reports are deterministic, archived before any optional model call.
 const archived=await archiveDueManagementReports(db,now,findings).catch(()=>false);
 if(!archived){
  const reportFinding:ManagementFinding={key:"report-archive-unavailable",agent:"it",severity:"warning",title:"Report archive incomplete",detail:"One or more due report archives could not be confirmed. Review the scheduled check; existing immutable reports are not overwritten."};
  findings=[...findings,reportFinding];
  await db.from("ai_management_checks").update({findings}).eq("slot",slot).eq("status","complete");
 }
 const analysed=await analyseForCheck(db,analysisCandidates(now,findings,previous),slot,checkedAt);
 return {ok:archived&&analysed};
}

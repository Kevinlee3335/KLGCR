import {createAdminClient} from '@/lib/supabase/admin';
import {collectManagementFindings,type ManagementFinding} from '@/lib/ai-management-findings';
import {analyseManagementRole,type ManagementModelStatus} from '@/lib/ai-management-model';
import {safeStoredFindings,unavailableFinding} from '@/lib/ai-management-store';

export const CHECK_INTERVAL_MINUTES=15;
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
export function analysisKeys(now:Date, findings:ManagementFinding[], previous:PreviousCheck):string[] {
  const local=malaysiaAnalysisSlot(now);
  const previousCritical=new Set(previous?safeStoredFindings(previous.findings).filter(x=>(x.severity==='critical'||x.severity==='warning')).map(x=>x.key):[]);
  const newCritical=findings.some(f=>(f.severity==='critical'||f.severity==='warning')&&!previousCritical.has(f.key));
  // At most one daily analysis + one new warning/critical-incident review per MYT date.
  // If the first daily report and incident coincide, the report covers both.
  if(newCritical && local.minute<9*60+45) return [`${local.day}:incident`];
  if(newCritical && local.minute>=9*60+45) return [`${local.day}:daily`,`${local.day}:incident`];
  return local.minute>=9*60+45?[`${local.day}:daily`]:[];
}

async function analyseForCheck(db:DB,keys:string[],slot:string,findings:ManagementFinding[],checkedAt:string) {
  for(const key of keys) {
    const claim=await db.from('ai_management_analyses').insert({analysis_key:key,check_slot:slot,status:'running'});
    if(claim.error?.code==='23505') continue;
    if(claim.error) return false;
    let status:ManagementModelStatus='failed', itText:string|null=null, managerText:string|null=null;
    try {
      const itFindings=findings.filter(f=>f.agent==='it');
      const needsIT=itFindings.some(f=>f.severity==='critical'||f.severity==='warning'||f.severity==='unknown');
      if(needsIT) {
        const it=await analyseManagementRole(db,{role:'it',requestKey:'ai-management:'+key+':it',findings:itFindings,checkedAt});
        status=it.status; itText=it.text;
      } else { status='ready'; }
      // Normal deterministic checks never pay for an IT model response.
      // A provider or ledger failure stops further chargeable calls in this slot.
      if(status==='ready') {
        const manager=await analyseManagementRole(db,{role:'manager',requestKey:'ai-management:'+key+':manager',findings,checkedAt,itAdvice:itText});
        status=manager.status;managerText=manager.text;
      }
    } catch { status='failed'; }
    const result=await db.from('ai_management_analyses').update({status,analysis_at:new Date().toISOString(),it_text:itText,manager_text:managerText}).eq('analysis_key',key).eq('status','running');
    return !result.error;
  }
  return true;
}

export async function runManagementCheck(db:DB,now=new Date()):Promise<{ok:boolean;duplicate?:boolean}> {
  const slot=monitoringSlot(now);
  // Unique claim means retrying a scheduler invocation cannot duplicate an AI
  // request, change completed records or execute a business flow.
  const claimed=await db.from('ai_management_checks').insert({slot,status:'running',started_at:now.toISOString()});
  if(claimed.error?.code==='23505') return {ok:true,duplicate:true};
  if(claimed.error) return {ok:false};
  let findings:ManagementFinding[], status:'complete'|'failed'='complete';
  let previous:PreviousCheck=null;
  try {
    const p=await db.from('ai_management_checks').select('findings').eq('status','complete').lt('slot',slot).order('slot',{ascending:false}).limit(1).maybeSingle();
    if(!p.error) previous=p.data;
    findings=safeStoredFindings(await collectManagementFindings(db,now));
  } catch {
    findings=[unavailableFinding];status='failed';
  }
  const checkedAt=new Date().toISOString();
  const completed=await db.from('ai_management_checks').update({status,findings,checked_at:checkedAt}).eq('slot',slot).eq('status','running');
  if(completed.error||status==='failed')return {ok:false};
  // Persistence comes first: an AI outage must never hide actual operational evidence.
  return {ok:await analyseForCheck(db,analysisKeys(now,findings,previous),slot,findings,checkedAt)};
}

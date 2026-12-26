import {timingSafeEqual} from 'node:crypto';
import {createAdminClient} from '@/lib/supabase/admin';
import {runManagementCheck,monitoringSlot} from '@/lib/ai-management-runner';
import {readManagementBudget} from '@/lib/ai-management-budget';
import {analyseManagementRole} from '@/lib/ai-management-model';
import {safeStoredFindings} from '@/lib/ai-management-store';
import {dueManagementPeriods} from '@/lib/ai-management-period-reports';
import {managementRoles} from '@/lib/ai-management-roles';
import {PDFDocument} from 'pdf-lib';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;
const branch='feat/klg-ai-agents-phase1';
const ref='yymyhshuqcidargxwamx';
const dbUrl='https://'+ref+'.supabase.co';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
function keyMatches(value:string|undefined,role:string){
 try{
  const payload=JSON.parse(Buffer.from(value?.split('.')[1]??'','base64url').toString());
  return payload.ref===ref&&payload.role===role;
 }catch{return false;}
}
function disabledGateway(value:string|undefined){
 try{return new URL(value??'').hostname==='invalid.invalid';}catch{return false;}
}
function isolatedConfiguration(){
 return process.env.VERCEL_ENV==='preview'&&process.env.VERCEL_GIT_COMMIT_REF===branch
  &&process.env.NEXT_PUBLIC_SUPABASE_URL===dbUrl&&process.env.NEXT_PUBLIC_SB_URL===dbUrl
  &&keyMatches(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,'anon')&&keyMatches(process.env.NEXT_PUBLIC_SB_KEY,'anon')
  &&keyMatches(process.env.SUPABASE_SERVICE_ROLE_KEY,'service_role')
  &&process.env.KLGCR_AI_MANAGEMENT_ENABLED==='false'&&process.env.KLGCR_EMAIL_ENABLED==='false'
  &&process.env.KLGCR_MEMBERSHIP_ENABLED==='false'
  &&disabledGateway(process.env.KLGCR_GMAIL_WEB_APP_URL)&&disabledGateway(process.env.GOOGLE_INVENTORY_APPS_SCRIPT_URL)
  &&Boolean(process.env.KLGCR_AI_QA_RUN_TOKEN&&process.env.KLGCR_AI_QA_RUN_TOKEN.length>=32);
}
function authorised(token:string){
 const expected=process.env.KLGCR_AI_QA_RUN_TOKEN??'';
 const a=Buffer.from(token),b=Buffer.from(expected);
 return b.length>=32&&a.length===b.length&&timingSafeEqual(a,b);
}
function modelReady(){
 return process.env.KLGCR_AI_MONTHLY_BUDGET_ENABLED==='true'
  &&process.env.KLGCR_AI_MANAGEMENT_MODEL_ENABLED==='true'&&Boolean(process.env.GEMINI_API_KEY);
}
async function pdfPages(base64:unknown){
 if(typeof base64!=='string'||base64.length>2000000)return 0;
 const bytes=Buffer.from(base64,'base64');
 if(bytes.subarray(0,5).toString()!=='%PDF-')return 0;
 try{return (await PDFDocument.load(bytes)).getPageCount();}catch{return 0;}
}
// Temporary QA-only console. In production it is unconditionally unavailable.
// Only the protected preview with exact test DB, explicit disabled integrations,
// an independent token and server-side fixture marker may run the real worker.
export async function GET(){
 if(!isolatedConfiguration())return reply({error:'Not found'},404);
 return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>KLGCR isolated QA</title><main><h1>KLGCR isolated AI test</h1><p>Test project only. Production worker and integrations disabled.</p><p>Model and budget ready: '+String(modelReady())+'</p><form method="post"><label>QA token <input type="password" name="token" required autocomplete="off"></label><button type="submit" name="action" value="check">Run one isolated check</button><button type="submit" name="action" value="manager-diagnostic">One-time manager diagnostic</button></form></main></html>',{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'"}});
}
export async function POST(request:Request){
 if(!isolatedConfiguration())return reply({error:'Not found'},404);
 let token='',action='check';
 const auth=request.headers.get('authorization');
 if(auth?.startsWith('Bearer '))token=auth.slice(7);
 else if(request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')){
  try{const form=await request.formData(),value=form.get('token');if(typeof value==='string')token=value;if(form.get('action')==='manager-diagnostic')action='manager-diagnostic';}catch{/* invalid form */}
 }
 if(!authorised(token))return reply({error:'Unauthorized'},401);
 if(!modelReady())return reply({error:'Model or budget disabled'},409);
 try{
  const db=createAdminClient();
  const marker=await db.from('klgcr_qa_identity').select('id,purpose').eq('id',true).maybeSingle();
  if(marker.error||marker.data?.purpose!=='KLGCR_AI_AGENTS_ISOLATED_TEST')return reply({error:'QA marker missing'},403);
  if(action==='manager-diagnostic')return await managerDiagnostic(db);
  const now=new Date(),slot=monitoringSlot(now);
  const result=await runManagementCheck(db,now);
  const check=await db.from('ai_management_checks').select('status').eq('slot',slot).maybeSingle();
  const analyses=await db.from('ai_management_analyses').select('agent,status').eq('check_slot',slot);
  const budget=await readManagementBudget(db);
  if(check.error||analyses.error||!budget)return reply({error:'QA evidence unavailable'},503);
  const roles=managementRoles.map(role=>{const usage=budget.byFeature[role];return {role,ready:Boolean(usage&&analyses.data?.some(row=>row.agent===role&&row.status==='ready')),requests:usage?.requests??0,tokens:usage?.tokens??0,heldMyr:usage?.heldMyr??null};});
  const reports=[];
  for(const period of dueManagementPeriods(now)){
   const archive=await db.from('ai_management_period_reports').select('id,pdf_base64,private_pdf_base64').eq('kind',period.kind).eq('period_start',period.start).eq('period_end',period.end).maybeSingle();
   reports.push({kind:period.kind,id:archive.error?null:archive.data?.id??null,pages:archive.error?0:await pdfPages(archive.data?.pdf_base64),privatePages:archive.error?0:await pdfPages(archive.data?.private_pdf_base64)});
  }
  const passed=result.ok&&check.data?.status==='complete'&&roles.every(r=>r.ready&&r.requests>0&&r.tokens>0&&r.heldMyr===0)&&reports.length===3&&reports.every(r=>r.pages>0&&r.privatePages>0)&&!budget.reviewRequired;
  return reply({passed,slot,duplicate:result.duplicate??false,roles,reports,budget:{requests:budget.requests,tokens:budget.tokens,heldMyr:budget.heldMyr,estimatedMyr:budget.estimatedMyr,reviewRequired:budget.reviewRequired}},passed?200:503);
 }catch{return reply({error:'QA test unavailable'},503);}
}

async function managerDiagnostic(db:ReturnType<typeof createAdminClient>){
 // This is a distinct, single acceptance request after an ambiguous first attempt.
 // Do not clear the original hold, overwrite analysis rows, or repeat other roles.
 const before=await readManagementBudget(db),prior=before?.byFeature.manager;
 if(!before||before.reviewRequired||!prior||prior.requests!==1||prior.tokens!==0||prior.heldMyr<=0)
  return reply({error:'Manager diagnostic unavailable or already attempted'},409);
 const check=await db.from('ai_management_checks').select('findings,checked_at').eq('status','complete').order('slot',{ascending:false}).limit(1).maybeSingle();
 if(check.error||!check.data||!check.data.checked_at)return reply({error:'QA evidence unavailable'},503);
 const failed=await db.from('ai_management_analyses').select('status').eq('agent','manager').eq('status','failed').limit(1).maybeSingle();
 if(failed.error||!failed.data)return reply({error:'Original failed manager evidence unavailable'},409);
 const findings=safeStoredFindings(check.data.findings).filter(f=>f.agent!=='it');
 if(!findings.length)return reply({error:'No manager evidence'},503);
 const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 let diagnostic='not-returned';
 const decision=await analyseManagementRole(db,{role:'manager',requestKey:'qa-manager-diagnostic:'+day,
  findings,checkedAt:check.data.checked_at,onDiagnostic:reason=>{diagnostic=reason;}});
 const after=await readManagementBudget(db),current=after?.byFeature.manager;
 const passed=Boolean(decision.status==='ready'&&current&&current.requests===prior.requests+1&&current.tokens>prior.tokens&&current.heldMyr===prior.heldMyr&&!after?.reviewRequired);
 return reply({mode:'manager-diagnostic',passed,status:decision.status,diagnostic,findings:findings.length,
  previousRequests:prior.requests,requests:current?.requests??null,newTokens:current?current.tokens-prior.tokens:null,
  originalHoldPreserved:current?.heldMyr===prior.heldMyr,totalEstimatedMyr:after?.estimatedMyr??null},passed?200:503);
}

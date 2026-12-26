import {timingSafeEqual} from 'node:crypto';
import {createAdminClient} from '@/lib/supabase/admin';
import {runManagementCheck,monitoringSlot} from '@/lib/ai-management-runner';
import {readManagementBudget} from '@/lib/ai-management-budget';
import {analyseManagementRole} from '@/lib/ai-management-model';
import {safeStoredFindings} from '@/lib/ai-management-store';
import {dueManagementPeriods} from '@/lib/ai-management-period-reports';
import {managementRoles} from '@/lib/ai-management-roles';
import {PDFDocument} from 'pdf-lib';
import {createServerClient} from '@supabase/ssr';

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
 return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>KLGCR isolated QA</title><main><h1>KLGCR isolated AI test</h1><p>Test project only. Production worker and integrations disabled.</p><p>Model and budget ready: '+String(modelReady())+'</p><form method="post"><label>QA token <input type="password" name="token" required autocomplete="off"></label><button type="submit" name="action" value="check">Run one isolated check</button><button type="submit" name="action" value="manager-diagnostic">One-time manager diagnostic</button><button type="submit" name="action" value="auth-reports">Verify synthetic role report access</button><button type="submit" name="action" value="arm-schedule">Arm two isolated checks on 27 Dec 10:00 and 10:30 MYT</button></form></main></html>',{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'"}});
}
export async function POST(request:Request){
 if(!isolatedConfiguration())return reply({error:'Not found'},404);
 let token='',action='check';
 const auth=request.headers.get('authorization');
 if(auth?.startsWith('Bearer ')){token=auth.slice(7);if(request.headers.get('x-klgcr-qa-schedule')==='scheduled-check')action='scheduled-check';}
 else if(request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')){
  try{const form=await request.formData(),value=form.get('token');if(typeof value==='string')token=value;if(form.get('action')==='manager-diagnostic')action='manager-diagnostic';if(form.get('action')==='auth-reports')action='auth-reports';if(form.get('action')==='arm-schedule')action='arm-schedule';}catch{/* invalid form */}
 }
 if(!authorised(token))return reply({error:'Unauthorized'},401);
 if(!modelReady())return reply({error:'Model or budget disabled'},409);
 try{
  const db=createAdminClient();
  const marker=await db.from('klgcr_qa_identity').select('id,purpose').eq('id',true).maybeSingle();
  if(marker.error||marker.data?.purpose!=='KLGCR_AI_AGENTS_ISOLATED_TEST')return reply({error:'QA marker missing'},403);
  if(action==='manager-diagnostic')return await managerDiagnostic(db);
  if(action==='auth-reports')return await authReportDiagnostic(db,request);
  if(action==='arm-schedule')return await armSchedule(db,request);
  if(action==='scheduled-check')return await scheduledCheck(db,request);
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


// Temporary live HTTP permission acceptance. Auth links are generated and consumed
// entirely on the server, only for the three exact synthetic QA accounts. No
// credentials, session cookie, auth link, raw response, or report bytes are returned.
// No email is sent and no actual business or production account is touched.
async function authReportDiagnostic(db:ReturnType<typeof createAdminClient>,request:Request){
 const host=process.env.VERCEL_URL??'';
 if(!/^klgcr-maintenance-system-[a-z0-9]+-klgcr\.vercel\.app$/.test(host)||new URL(request.url).hostname!==host)
  return reply({error:'Exact preview hostname required'},403);
 const origin='https://'+host;
 const identity=[
  {role:'kevin',email:'qa-kevin@example.invalid',id:'2048c9db-8c17-4b0f-a35e-4c49d4d9868f',username:'kevinlee3335',appRole:'admin',superAdmin:true},
  {role:'admin',email:'qa-admin@example.invalid',id:'65559d88-0f4a-40a2-bc9e-5f078eeead81',username:'qa-admin',appRole:'admin',superAdmin:false},
  {role:'viewer',email:'qa-viewer@example.invalid',id:'013495c8-f2fe-4b99-b149-022e26d7cc42',username:'qa-viewer',appRole:'management_viewer',superAdmin:false},
 ] as const;
 const profiles=await db.from('profiles').select('id,username,role,is_active,is_super_admin,deleted_at');
 if(profiles.error||profiles.data?.length!==3||identity.some(i=>!profiles.data?.some(p=>p.id===i.id&&p.username===i.username&&p.role===i.appRole&&p.is_active===true&&p.is_super_admin===i.superAdmin&&!p.deleted_at)))
  return reply({error:'Synthetic profile fixtures not exact'},409);
 const ids=['b9568b94-8e1a-490b-988c-b79baad03b2c','2371b314-a352-4268-a70e-b08d52aea57b','5ba83c42-1591-4cfe-9618-a70954d74fdd'];
 const reports=await db.from('ai_management_period_reports').select('id,kind,pdf_base64,private_pdf_base64').in('id',ids);
 if(reports.error||reports.data?.length!==3||new Set(reports.data.map(x=>x.kind)).size!==3)return reply({error:'QA report fixtures unavailable'},409);
 const read=(path:string,cookie:string)=>fetch(origin+path,{method:'GET',cache:'no-store',redirect:'manual',headers:cookie?{cookie}:{},signal:AbortSignal.timeout(12000)});
 const pdfResult=async(path:string,cookie:string,expectedStatus:number,expectedBase64:string)=>{
  const res=await read(path,cookie);
  if(res.status!==expectedStatus||expectedStatus!==200)return {status:res.status,passed:res.status===expectedStatus};
  const bytes=Buffer.from(await res.arrayBuffer());
  const matches=typeof expectedBase64==='string'&&bytes.equals(Buffer.from(expectedBase64,'base64'));
  const valid=res.headers.get('content-type')==='application/pdf'&&res.headers.get('content-disposition')?.startsWith('attachment; filename="KLGCR-AI-')===true&&bytes.subarray(0,5).toString()==='%PDF-';
  let pages=0;if(valid&&matches)try{pages=(await PDFDocument.load(bytes)).getPageCount();}catch{/* unreadable */}
  return {status:res.status,passed:valid&&matches&&pages>0,pages,exactArchive:matches};
 };
 const anon=await pdfResult('/api/ai-management/reports/'+ids[0],'',401,'');
 const results=[];
 for(const i of identity){
  // The guarded service role is pointed only at the exact test project.
  const found=await db.auth.admin.getUserById(i.id);
  if(found.error||found.data.user?.email!==i.email)return reply({mode:'auth-reports',passed:false,error:'Synthetic auth identity mismatch',role:i.role},409);
  const link=await db.auth.admin.generateLink({type:'magiclink',email:i.email});
  if(link.error||link.data.user?.id!==i.id||!link.data.properties?.hashed_token)return reply({mode:'auth-reports',passed:false,error:'Test auth link unavailable',role:i.role},503);
  const jar=new Map<string,string>();
  const client=createServerClient(dbUrl,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{cookies:{
   getAll:()=>Array.from(jar,([name,value])=>({name,value})),
   setAll:items=>{for(const item of items){if(item.value)jar.set(item.name,item.value);else jar.delete(item.name);}},
  }});
  let signed=false;
  try{
   const login=await client.auth.verifyOtp({type:'email',token_hash:link.data.properties.hashed_token});
   signed=Boolean(!login.error&&login.data.session&&login.data.user?.id===i.id);
   if(!signed)return reply({mode:'auth-reports',passed:false,error:'Synthetic login failed',role:i.role},503);
   const verified=await client.auth.getUser();
   if(verified.error||verified.data.user?.id!==i.id||!jar.size)return reply({mode:'auth-reports',passed:false,error:'Synthetic session unverifiable',role:i.role},503);
   const cookie=Array.from(jar,([name,value])=>name+'='+encodeURIComponent(value)).join('; ');
   const publicStatus=i.role==='viewer'?403:200,privateStatus=i.role==='kevin'?200:403;
   const [page,...checks]=await Promise.all([read('/admin/ai-management',cookie),...reports.data.flatMap(r=>[
    pdfResult('/api/ai-management/reports/'+r.id,cookie,publicStatus,r.pdf_base64),
    pdfResult('/api/ai-management/reports/'+r.id+'?private=1',cookie,privateStatus,r.private_pdf_base64),
   ])]);
   const html=await page.text(),hasShared=ids.every(id=>html.includes('/api/ai-management/reports/'+id)),
    hasPrivate=html.includes('id="ai-budget-heading"')&&html.includes('id="it-agent-heading"')&&html.includes('Private model execution status'),
    privateLeak=html.includes('id="ai-budget-heading"')||html.includes('id="it-agent-heading"')||html.includes('Private model execution status')||ids.some(id=>html.includes('/api/ai-management/reports/'+id+'?private=1'));
   const pagePassed=i.role==='viewer'?((page.status>=300&&page.status<400||page.status===200)&&!hasShared&&!privateLeak):
    page.status===200&&hasShared&&(i.role==='kevin'?hasPrivate:!privateLeak);
   const result={role:i.role,authVerified:true,pageStatus:page.status,pagePassed,sharedLinks:hasShared,privatePanels:hasPrivate,privateLeak,
    reports:reports.data.map((r,n)=>({kind:r.kind,shared:checks[n*2],private:checks[n*2+1]})),passed:pagePassed&&checks.every(r=>r.passed)};
   results.push(result);
  }finally{if(signed)await client.auth.signOut({scope:'local'}).catch(()=>{});}
 }
 const passed=anon.passed&&results.length===3&&results.every(r=>r.passed);
 return reply({mode:'auth-reports',passed,anonymous:anon,roles:results},passed?200:503);
}


function exactPreviewOrigin(request:Request){
 const host=process.env.VERCEL_URL??'';
 return /^klgcr-maintenance-system-[a-z0-9]+-klgcr\.vercel\.app$/.test(host)&&new URL(request.url).hostname===host?'https://'+host:null;
}
// No new persistent product schedule: only one SQL job in the existing isolated
// Free DB, exactly two approved QA slots. SQL stores the existing QA token in
// Vault transiently, queues at most two authenticated HTTP requests, then
// unschedules itself and removes only its own Vault copy. No production trigger.
async function armSchedule(db:ReturnType<typeof createAdminClient>,request:Request){
 const origin=exactPreviewOrigin(request);
 if(!origin||Date.now()>=Date.parse('2026-12-27T02:00:00Z'))return reply({error:'Exact preview and future QA window required'},403);
 const budget=await readManagementBudget(db);
 if(!budget||budget.reviewRequired||budget.requests!==10||budget.tokens!==7183||budget.heldMyr!==1)
  return reply({error:'QA ledger checkpoint not exact'},409);
 const token=process.env.KLGCR_AI_QA_RUN_TOKEN??'';
 const result=await db.rpc('klgcr_qa_arm_cron',{target_url:origin+'/api/qa/ai-management',qa_token:token});
 if(result.error||typeof result.data!=='number')return reply({error:'QA schedule unavailable or already armed'},409);
 return reply({mode:'arm-schedule',armed:true,jobId:result.data,slots:['2026-12-27T02:00:00Z','2026-12-27T02:30:00Z'],autoStopAfterSecond:true,production:false});
}
async function scheduledCheck(db:ReturnType<typeof createAdminClient>,request:Request){
 if(!exactPreviewOrigin(request))return reply({error:'Exact preview required'},403);
 const now=new Date(),slot=monitoringSlot(now);
 const first='2026-12-27T02:00:00.000Z',second='2026-12-27T02:30:00.000Z';
 if(slot!==first&&slot!==second||Date.now()-Date.parse(slot)>5*60000)
  return reply({error:'Outside bounded QA schedule'},409);
 const evidence=await db.from('klgcr_qa_cron_dispatch').select('slot,queued_at,request_id').eq('slot',slot).maybeSingle();
 if(evidence.error||!evidence.data||!evidence.data.request_id)return reply({error:'No actual QA dispatch evidence'},403);
 const before=await readManagementBudget(db);
 if(!before||before.reviewRequired||before.heldMyr!==1||before.requests>19)return reply({error:'QA budget checkpoint unsafe'},409);
 const result=await runManagementCheck(db,now);
 const [check,analyses,after]=await Promise.all([
  db.from('ai_management_checks').select('status').eq('slot',slot).maybeSingle(),
  db.from('ai_management_analyses').select('agent,status').eq('check_slot',slot),readManagementBudget(db)]);
 if(check.error||analyses.error||!after)return reply({error:'Scheduled QA evidence unavailable'},503);
 const roles=managementRoles.map(role=>({role,ready:analyses.data?.some(row=>row.agent===role&&row.status==='ready')===true,
  requestDelta:(after.byFeature[role]?.requests??0)-(before.byFeature[role]?.requests??0),
  tokenDelta:(after.byFeature[role]?.tokens??0)-(before.byFeature[role]?.tokens??0)}));
 const reports=[];
 for(const period of dueManagementPeriods(now)){
  const archive=await db.from('ai_management_period_reports').select('id,pdf_base64,private_pdf_base64').eq('kind',period.kind).eq('period_start',period.start).eq('period_end',period.end).maybeSingle();
  reports.push({kind:period.kind,id:archive.error?null:archive.data?.id??null,pages:archive.error?0:await pdfPages(archive.data?.pdf_base64),privatePages:archive.error?0:await pdfPages(archive.data?.private_pdf_base64)});
 }
 const base=result.ok&&check.data?.status==='complete'&&!result.duplicate&&!after.reviewRequired&&after.heldMyr===before.heldMyr&&reports.length===3&&reports.every(r=>r.pages>0&&r.privatePages>0);
 const passed=Boolean(base&&(slot===first?roles.every(r=>r.ready&&r.requestDelta===1&&r.tokenDelta>0):
  roles.every(r=>r.requestDelta===0&&r.tokenDelta===0)));
 return reply({mode:'scheduled-check',passed,slot,cronRequestId:evidence.data.request_id,workerOk:result.ok,duplicate:result.duplicate??false,roles,reports,
  requestsBefore:before.requests,requestsAfter:after.requests,oldHoldPreserved:after.heldMyr===before.heldMyr,estimatedMyr:after.estimatedMyr},passed?200:503);
}

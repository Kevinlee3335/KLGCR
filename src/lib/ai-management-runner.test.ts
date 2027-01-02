import {beforeEach,expect,it,vi} from 'vitest';
import type {ManagementFinding} from './ai-management-findings';
const stubs=vi.hoisted(()=>({collect:vi.fn(),specialists:vi.fn(),archive:vi.fn(),analyse:vi.fn()}));
vi.mock('@/lib/ai-management-findings',()=>({collectManagementFindings:stubs.collect}));
vi.mock('@/lib/ai-management-specialists',()=>({collectSpecialistFindings:stubs.specialists}));
vi.mock('@/lib/ai-management-period-reports',()=>({archiveDueManagementReports:stubs.archive}));
vi.mock('@/lib/ai-management-model',()=>({analyseManagementRole:stubs.analyse}));
vi.mock('@/lib/ai-management-store',()=>({safeStoredFindings:(x:unknown)=>x,unavailableFinding:{key:'unknown',agent:'it',severity:'unknown',title:'Unavailable',detail:'No evidence'}}));
import {analysisKeys,monitoringSlot,runManagementCheck} from './ai-management-runner';
type DB=Parameters<typeof runManagementCheck>[0];
const now=new Date('2026-12-23T02:00:01Z');
const ok:ManagementFinding={key:'mail',agent:'it',severity:'info',title:'Mail',detail:'Recorded heartbeat'};
const warning:ManagementFinding={...ok,severity:'warning'};
const business:ManagementFinding={key:'work',agent:'maintenance',severity:'info',title:'Work',detail:'Recorded work'};
type Row={slot?:string;analysis_key?:string;status?:string;findings?:ManagementFinding[];[k:string]:unknown};
function fixture(){
 const data:{checks:Record<string,Row>;analyses:Record<string,Row>}={checks:{},analyses:{}};
 const from=(table:string)=>{
  const map=table==='ai_management_checks'?data.checks:table==='ai_management_analyses'?data.analyses:null;
  if(!map)throw Error('Unexpected write '+table);
  let updating:Row,filter:string,previousBefore:string;
  const q={
   insert(row:Row){const key=row.slot??row.analysis_key??'';if(map[key])return Promise.resolve({error:{code:'23505'}});map[key]={...row};return Promise.resolve({error:null});},
   update(row:Row){updating=row;return q;},select(){return q;},eq(col:string,value:string){if(col==='slot'||col==='analysis_key')filter=value;return q;},
   lt(_col:string,value:string){previousBefore=value;return q;},order(){return q;},limit(){return q;},
   maybeSingle(){return Promise.resolve({error:null,data:Object.values(map).filter(r=>r.status==='complete'&&(r.slot??'')<previousBefore).sort((a,b)=>(b.slot??'').localeCompare(a.slot??''))[0]??null});},
   then(resolve:(v:{error:null})=>void){if(!updating||!map[filter])throw Error('unexpected update');Object.assign(map[filter],updating);return Promise.resolve({error:null}).then(resolve)}
  };return q;
 };
 return {db:{from} as unknown as DB,data};
}
beforeEach(()=>{vi.resetAllMocks();stubs.collect.mockResolvedValue([ok]);stubs.specialists.mockResolvedValue([business]);stubs.archive.mockResolvedValue(true);stubs.analyse.mockResolvedValue({status:'ready',text:'Advisory'});});
it('uses Malaysian daily date and exact 30 minute slot, even at midnight',()=>{
 expect(monitoringSlot(now)).toBe('2026-12-23T02:00:00.000Z');
 expect(analysisKeys(new Date('2026-12-22T16:15:00Z'),[warning],null)).toEqual(['2026-12-23:incident:it']);
 expect(analysisKeys(new Date('2026-12-23T01:44:00Z'),[ok],null)).toEqual([]);
});
it('ordinary checks persist evidence but make no provider call before daily analysis',async()=>{
 const {db,data}=fixture();expect(await runManagementCheck(db,new Date('2026-12-23T01:30:00Z'))).toEqual({ok:true});
 expect(Object.values(data.checks)[0]).toMatchObject({status:'complete',findings:[ok,business]});expect(stubs.analyse).not.toHaveBeenCalled();
});
it('daily manager analysis has no paid IT call for normal checks; repeats do not duplicate requests',async()=>{
 const {db,data}=fixture();
 expect(await runManagementCheck(db,now)).toEqual({ok:true});
 expect(await runManagementCheck(db,now)).toEqual({ok:true,duplicate:true});
 expect(await runManagementCheck(db,new Date(+now+1800000))).toEqual({ok:true});
 expect(stubs.analyse).toHaveBeenCalledTimes(1);expect(stubs.analyse.mock.calls[0][1].role).toBe('manager');
 expect(Object.keys(data.analyses)).toEqual(['2026-12-23:daily:manager']);
});
it('new warning triggers bounded IT and manager analysis; an unresolved repeat does not create new incident calls',async()=>{
 const {db,data}=fixture();await runManagementCheck(db,now);
 stubs.collect.mockResolvedValue([warning]);
 await runManagementCheck(db,new Date(+now+1800000));await runManagementCheck(db,new Date(+now+3600000));
 expect(stubs.analyse.mock.calls.map(c=>c[1].role)).toEqual(['manager','it']);
 expect(Object.keys(data.analyses)).toEqual(['2026-12-23:daily:manager','2026-12-23:daily:it']);
});
it('persists observations and stops extra provider requests when budget is blocked',async()=>{
 const {db,data}=fixture();stubs.collect.mockResolvedValue([warning]);stubs.analyse.mockResolvedValue({status:'budget-blocked',text:null});
 await runManagementCheck(db,now);expect(stubs.analyse).toHaveBeenCalledTimes(2);
 expect(Object.values(data.checks)[0]).toMatchObject({status:'complete',findings:[warning,business]});
 expect(Object.values(data.analyses)[0]).toMatchObject({status:'budget-blocked'});
});
it('failed read persists unavailable evidence and never invokes a model',async()=>{
 const {db,data}=fixture();stubs.collect.mockRejectedValue(Error('secret source'));
 expect(await runManagementCheck(db,now)).toEqual({ok:false});expect(stubs.analyse).not.toHaveBeenCalled();
 expect(Object.values(data.checks)[0]).toMatchObject({status:'failed'});
 expect(JSON.stringify(data)).not.toContain('secret source');
});

it('runs all specialist reads and archives before model advice; excludes IT evidence from manager request',async()=>{
 const {db}=fixture();await runManagementCheck(db,now);
 expect(stubs.specialists).toHaveBeenCalledWith(db,now);
 expect(stubs.archive).toHaveBeenCalledWith(db,now,[ok,business]);
 expect(stubs.archive.mock.invocationCallOrder[0]).toBeLessThan(stubs.analyse.mock.invocationCallOrder[0]);
 expect(stubs.analyse.mock.calls[0][1].findings).toEqual([business]);
});


it('does not report healthy when the provider fails without verified settlement',async()=>{
 const {db,data}=fixture();stubs.analyse.mockResolvedValue({status:'failed',text:null});
 expect(await runManagementCheck(db,now)).toEqual({ok:false});
 expect(Object.values(data.analyses)[0]).toMatchObject({status:'failed'});
 expect(await runManagementCheck(db,now)).toEqual({ok:true,duplicate:true});
 expect(stubs.analyse).toHaveBeenCalledTimes(1);
});
it('records a settled invalid advisory as a failure without a repeated request',async()=>{
 const {db,data}=fixture();stubs.analyse.mockResolvedValue({status:'failed',text:null,failureKind:'settled-invalid-advice'});
 expect(await runManagementCheck(db,now)).toEqual({ok:false});
 expect(Object.values(data.analyses)[0]).toMatchObject({status:'failed'});
 expect(stubs.analyse).toHaveBeenCalledTimes(1);
});

it('persists only bounded provider failure diagnostics, never a raw provider body, and does not retry',async()=>{
 const {db,data}=fixture();
 stubs.analyse.mockImplementation(async (_db,args)=>{args.onDiagnostic('HTTP_503_UNAVAILABLE');return {status:'failed',text:null};});
 expect(await runManagementCheck(db,now)).toEqual({ok:false});
 expect(Object.values(data.analyses)[0]).toMatchObject({status:'failed',diagnostic_code:'HTTP_503_UNAVAILABLE'});
 expect(await runManagementCheck(db,now)).toEqual({ok:true,duplicate:true});
 expect(stubs.analyse).toHaveBeenCalledTimes(1);
 const another=fixture();
 stubs.analyse.mockImplementation(async (_db,args)=>{args.onDiagnostic('arbitrary sensitive response');return {status:'failed',text:null};});
 expect(await runManagementCheck(another.db,now)).toEqual({ok:false});
 expect(Object.values(another.data.analyses)[0]).toMatchObject({status:'failed',diagnostic_code:'NO_PROVIDER_DIAGNOSTIC'});
 expect(JSON.stringify(another.data)).not.toContain('arbitrary sensitive response');
});
it('does not attach a successful response classification to a ready analysis',async()=>{
 const {db,data}=fixture();
 stubs.analyse.mockImplementation(async (_db,args)=>{args.onDiagnostic('RESPONSE_VALID');return {status:'ready',text:'Advisory'};});
 expect(await runManagementCheck(db,now)).toEqual({ok:true});
 expect(Object.values(data.analyses)[0]).toMatchObject({status:'ready',diagnostic_code:null});
});

// @vitest-environment node
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {expect,it} from 'vitest';
it('checks incoming Unifi mail and retries phone alerts every five minutes without accelerating business mail',()=>{
 const jobs=JSON.parse(readFileSync('vercel.json','utf8')).crons as {path:string;schedule:string}[];
 expect(jobs.filter(j=>j.path==='/api/cron/unifi-invoices')).toEqual([{path:'/api/cron/unifi-invoices',schedule:'*/5 * * * *'}]);
 expect(jobs.find(j=>j.path==='/api/cron/incoming-mail-notifications')?.schedule).toBe('*/5 * * * *');
 expect(jobs.find(j=>j.path==='/api/cron/billing-payment-evidence')?.schedule).toBe('0 1 * * *');
 expect(jobs.find(j=>j.path==='/api/cron/supplier-quotations')?.schedule).toBe('*/15 * * * *');
});

it('retries only transient payment script-lock errors, without bypassing mutual exclusion',()=>{
 const source=readFileSync('public/payment-mail/sync.gs','utf8');
 const transient=()=>new Error('server error occurred. Please wait a bit and try again.');
 const cases=[
  {sequence:[true],work:1,releases:1,sleeps:[],error:false},
  {sequence:[false],work:0,releases:0,sleeps:[],error:false},
  {sequence:[transient(),true],work:1,releases:1,sleeps:[500],error:false},
  {sequence:[transient(),transient(),true],work:1,releases:1,sleeps:[500,1000],error:false},
  {sequence:[transient(),false],work:0,releases:0,sleeps:[500],error:false},
  {sequence:[transient(),transient(),transient()],work:0,releases:0,sleeps:[500,1000],error:true},
  {sequence:[new Error('permission denied')],work:0,releases:0,sleeps:[],error:true},
 ];
 for(const item of cases){
  let work=0,releases=0,attempts=0,heartbeats=0;
  const sleeps:number[]=[];
  const lock={tryLock:(ms:number)=>{expect(ms).toBe(1000);const result=item.sequence[attempts++];if(result instanceof Error)throw result;return result;},releaseLock:()=>{releases++;}};
  const cursor:Record<string,string>={};
  const context={
   LockService:{getScriptLock:()=>lock},
   Utilities:{sleep:(ms:number)=>sleeps.push(ms),newBlob:()=>({getBytes:()=>[]})},
   PropertiesService:{getScriptProperties:()=>({getProperty:(key:string)=>cursor[key],setProperty:(key:string,value:string)=>{cursor[key]=value;}})},
   testMailbox:()=>{work++;},
   testConfig:()=>({}),
   testPost:(_config:unknown,data:{op:string})=>{if(data.op==='heartbeat')heartbeats++;return {senders:[],enabledFrom:'2026-11-01T00:00:00Z',connectionId:'test'};},
   testHash:()=> 'test-hash',
  };
  runInNewContext(source+'\ncheckPaymentMailbox_=testMailbox; paymentMailConfig_=testConfig; paymentMailPost_=testPost; paymentMailHash_=testHash;',context);
  const run=()=>runInNewContext('syncPaymentMail()',context);
  if(item.error)expect(run).toThrow();else expect(run).not.toThrow();
  expect(work).toBe(item.work);
  expect(heartbeats).toBe(item.work);
  expect(releases).toBe(item.releases);
  expect(sleeps).toEqual(item.sleeps);
  expect(attempts).toBe(item.sequence.length);
  expect(Object.keys(cursor).length).toBe(item.work);
 }
});

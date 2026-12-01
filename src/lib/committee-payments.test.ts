import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {committeePayments} from './committee-payments';

beforeEach(()=>{
 vi.stubEnv('KLGCR_COMMITTEE_SALIM_PASSPORT','B00000000');
 vi.stubEnv('KLGCR_COMMITTEE_SALIM_ACCOUNT','00000000000000');
});
afterEach(()=>vi.unstubAllEnvs());

it('splits November 2026 by the confirmed 30.5-day handover and balances cents',()=>{
 const payment=committeePayments({month:'2026-11-01',remuneration:480});
 expect(payment.basisDays).toBe(30.5);
 expect(payment.dailyRate).toBeCloseTo(15.737704918);
 expect(payment.payees.map(p=>[p.name,p.amount,p.days])).toEqual([
  ['Muhammad Muhammad',314.75,20],['Salim Nura',165.25,10.5]
 ]);
 for(const amount of [0,0.01,400,480,500,3000]){
  const split=committeePayments({month:'2026-11-01',remuneration:amount});
  expect(split.payees.reduce((sum,p)=>sum+Math.round(p.amount*100),0)).toBe(Math.round(amount*100));
 }
});
it('retains Muhammad for earlier months and uses only Salim from December onward',()=>{
 const old=committeePayments({month:'2026-10-01',remuneration:500});
 expect(old.payees).toEqual([{name:'Muhammad Muhammad',passport:'A13124209',bank:'RHB Bank',account:'25108500025654',amount:500,days:null}]);
 for(const month of ['2026-12-01','2027-01-01','2027-11-01']){
  const payment=committeePayments({month,remuneration:640});
  expect(payment.basisDays).toBeNull();
  expect(payment.payees).toEqual([{name:'Salim Nura',passport:'B00000000',bank:'RHB Bank',account:'00000000000000',amount:640,days:null}]);
 }
});
it.each(['2026-11-01','2026-12-01','2027-01-01'])('fails closed for %s if either private payment detail is absent or blank',month=>{
 for(const field of ['KLGCR_COMMITTEE_SALIM_PASSPORT','KLGCR_COMMITTEE_SALIM_ACCOUNT']){
  const previous=process.env[field]!;
  for(const missing of [undefined,'','   ']){
   vi.stubEnv(field,missing);
   expect(()=>committeePayments({month,remuneration:480})).toThrow('passport and bank account must be configured');
  }
  vi.stubEnv(field,previous);
 }
});
it('does not require the new private payment configuration for earlier historical months',()=>{
 vi.stubEnv('KLGCR_COMMITTEE_SALIM_PASSPORT',undefined);
 vi.stubEnv('KLGCR_COMMITTEE_SALIM_ACCOUNT',undefined);
 expect(committeePayments({month:'2026-10-01',remuneration:500}).payees[0].name).toBe('Muhammad Muhammad');
});
it('rejects invalid periods or amounts instead of choosing an unintended bank account',()=>{
 for(const month of ['2026-11','2026-13-01','2026-12-02','garbage'])expect(()=>committeePayments({month,remuneration:480})).toThrow();
 for(const remuneration of [-1,NaN,Infinity])expect(()=>committeePayments({month:'2026-11-01',remuneration})).toThrow();
});

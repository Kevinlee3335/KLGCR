// @vitest-environment node
import {expect,it} from 'vitest';
import {customerAiReservationError,requireCustomerAiAllowance} from './billing-customer-ai-budget';
it.each([20,40])('uses the actual returned allowance cap and does not treat reachingRM%s as a temporary retry',cap=>{
  const error=customerAiReservationError({message:`RM${cap} budget reached`});
  expect(error).toMatchObject({status:429,code:'AI_BUDGET_EXHAUSTED',retryable:false});expect(error.message).toContain(`RM${cap.toFixed(2)}`);
});
it('keeps ten-second and rolling-daily limits separate',()=>{
  expect(customerAiReservationError({message:'Please wait 10 seconds'})).toMatchObject({status:429,code:'AI_RATE_LIMITED',retryable:true,retryAfterSeconds:10});
  const daily=customerAiReservationError({message:'Daily limit reached'});expect(daily).toMatchObject({status:429,code:'AI_DAILY_LIMIT_REACHED',retryable:true});expect(daily.retryAfterSeconds).toBeUndefined();
});
it.each([null,undefined,{message:'permission denied for function public.klgcr_ai_reserve'},{message:'relation klgcr_ai.budget does not exist'},{message:'Access denied'}])('does not mislabel accounting/permission failures as rate limiting: %j',input=>{
  const error=customerAiReservationError(input);expect(error).toMatchObject({status:503,code:'AI_ACCOUNTING_UNAVAILABLE',retryable:false});expect(error.message).not.toContain('klgcr_ai');
});
it('accepts20/40 only after the returned limit increases, preserving its source object',()=>{
  const usage={reservedMyr:20,budgetMyr:40,requests:40,tokens:12234};const original=JSON.stringify(usage);
  expect(()=>requireCustomerAiAllowance(usage)).not.toThrow();expect(JSON.stringify(usage)).toBe(original);
  expect(()=>requireCustomerAiAllowance({...usage,budgetMyr:20})).toThrow('exhausted');
});
it('matches the atomic reserve boundary for the finalRM0.50 request',()=>{
  expect(()=>requireCustomerAiAllowance({reservedMyr:39.5,budgetMyr:40})).not.toThrow();
  expect(()=>requireCustomerAiAllowance({reservedMyr:39.51,budgetMyr:40})).toThrow('exhausted');
});
it.each([null,{}, {reservedMyr:20}, {reservedMyr:-1,budgetMyr:40}, {reservedMyr:0,budgetMyr:0}, {reservedMyr:'20',budgetMyr:40}])('fails closed for malformed or missing ledger data: %j',usage=>{
  expect(()=>requireCustomerAiAllowance(usage)).toThrow('accounting is unavailable');
});

it("accepts explicit free-tier accounting even after historic RM40 is exhausted",()=>{
  expect(()=>requireCustomerAiAllowance({reservedMyr:40,budgetMyr:null,freeTier:true})).not.toThrow();
  expect(()=>requireCustomerAiAllowance({reservedMyr:40,budgetMyr:null})).toThrow("accounting is unavailable");
});

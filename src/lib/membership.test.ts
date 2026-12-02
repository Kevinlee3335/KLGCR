// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { membershipFee, reminderDates, nextPeriod, receiptBytes, hashToken, membershipToken, registrationSchema, memberStatus, receiptOptionalForTesting } from "./membership";
import { openToken, sealToken } from "./membership-secrets";
afterEach(()=>vi.unstubAllEnvs());
it('keeps office cash card deposit separate from online membership payments',()=>{
 expect(membershipFee('resident',true)).toBe(40);
 expect(membershipFee('outsider',true)).toBe(40);
 expect(membershipFee('outsider',false)).toBe(40);
});
it.each([
 ['2026-10-28T16:00:00Z',true,'2026-11-01'],
 ['2026-10-28T15:59:59Z',false,'2026-11-01'],
 ['2028-02-26T16:00:00Z',true,'2028-03-01'],
 ['2026-02-25T16:00:00Z',true,'2026-03-01'],
 ['2026-12-28T16:00:00Z',true,'2027-01-01'],
])('calculates third-last day in Malaysia including leap years: %s',(now,due,next)=>{
 expect(reminderDates(new Date(now))).toMatchObject({reminderDue:due,nextMonth:next});
});
it('renews the next uncovered calendar month',()=>{
 expect(nextPeriod(null,'2026-10-16')).toBe('2026-10-01');
 expect(nextPeriod('2026-10-31','2026-10-16')).toBe('2026-11-01');
 expect(nextPeriod('2026-09-30','2026-10-16')).toBe('2026-10-01');
 expect(nextPeriod('2026-12-31','2026-10-16')).toBe('2027-01-01');
});
it('requires all registration fields and normalizes email',()=>{
 const input={full_name:' Kevin ',email:'KEVIN@example.com',member_type:'resident',id_type:'IC',identification:'123',gender:'Male',nationality:'Malaysian',room_no:'A421',student_id:'123',address:'UTM',phone_number:'+60123456789',emergency_contact:'+60123456789',emergency_relationship:'Spouse'};
 expect(registrationSchema.parse(input).email).toBe('kevin@example.com');
 expect(registrationSchema.parse(input).nationality).toBe('Malaysia');
 expect(registrationSchema.parse({...input,id_type:'Passport',nationality:'Singapore'}).nationality).toBe('Singapore');
 expect(registrationSchema.safeParse({...input,id_type:'Passport',nationality:''}).success).toBe(false);
 expect(registrationSchema.safeParse({...input,id_type:'Passport',nationality:'not-a-country'}).success).toBe(false);
 expect(registrationSchema.safeParse({...input,student_id:''}).success).toBe(false);
 expect(registrationSchema.safeParse({...input,emergency_contact:''}).success).toBe(false);
 expect(registrationSchema.safeParse({...input,emergency_relationship:''}).success).toBe(false);
 expect(registrationSchema.safeParse({...input,phone_number:''}).success).toBe(false);
 expect(registrationSchema.safeParse({...input,phone_number:'123'}).success).toBe(false);
 expect(registrationSchema.parse({...input,phone_number:'+60 (12) 345-6789'}).phone_number).toBe('+60123456789');
});
it('does not trust image MIME labels and enforces file size',async()=>{
 await expect(receiptBytes(new File(['hello'],'fake.png',{type:'image/png'}))).rejects.toThrow('valid');
 await expect(receiptBytes(new File([new Uint8Array(3*1024*1024+1)],'huge.pdf',{type:'application/pdf'}))).rejects.toThrow('3 MB');
 expect((await receiptBytes(new File(['%PDF-1.7'],'receipt.pdf',{type:'application/pdf'}))).type).toBe('application/pdf');
});
it('encrypts management tokens and detects modified ciphertext',async()=>{
 vi.stubEnv('KLGCR_MEMBERSHIP_TOKEN_SECRET','a'.repeat(40));
 const token=membershipToken();
 const sealed=await sealToken(token);
 expect(sealed).not.toContain(token);
 expect(await openToken(sealed)).toBe(token);
 expect(hashToken(token)).not.toBe(token);
 const bytes=Buffer.from(sealed,'base64'); bytes[20]^=1;
 await expect(openToken(bytes.toString('base64'))).rejects.toThrow();
});
it('flags expiry at the start of the next Malaysia day',()=>{
 expect(memberStatus({status:'active',expires_on:'2026-10-31'},'2026-11-01')).toContain('block');
 expect(memberStatus({status:'active',expires_on:'2026-10-31'},'2026-10-31')).toBe('active');
});

it('only permits optional receipt testing in preview or local development',()=>{
 vi.stubEnv('NODE_ENV','production');
 vi.stubEnv('VERCEL_ENV','preview');
 expect(receiptOptionalForTesting()).toBe(true);
 vi.stubEnv('VERCEL_ENV','production');
 expect(receiptOptionalForTesting()).toBe(false);
});
it('shows future approved memberships as starting later rather than already active',()=>{
 expect(memberStatus({status:'active',starts_on:'2026-11-01',expires_on:'2026-11-30'},'2026-10-31')).toContain('starts 2026-11-01');
 expect(memberStatus({status:'active',starts_on:'2026-11-01',expires_on:'2026-11-30'},'2026-11-01')).toBe('active');
});

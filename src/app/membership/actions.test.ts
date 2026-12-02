// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks=vi.hoisted(()=>({
 rpc:vi.fn(),from:vi.fn(),upload:vi.fn(),remove:vi.fn(),insert:vi.fn(),member:null as Record<string,unknown>|null,matches:[] as Record<string,unknown>[],saveError:null as {code:string}|null,
}));
vi.mock('next/headers',()=>({headers:async()=>new Headers()}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
vi.mock('next/navigation',()=>({redirect:(path:string)=>{throw new Error('REDIRECT:'+path);}}));
vi.mock('@/lib/membership-secrets',()=>({sealToken:async()=> 'encrypted'}));
vi.mock('@/lib/membership-email',()=>({deliverMembershipEmails:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({rpc:mocks.rpc,from:mocks.from,storage:{from:()=>({upload:mocks.upload,remove:mocks.remove})}})}));
import { registerMember,submitMemberRequest,submitPublicMemberRequest } from './actions';
import { nextPeriod } from '@/lib/membership';
const id='10000000-0000-4000-8000-000000000001';
const state={error:'',success:''};
const jpg=()=>new File([new Uint8Array([255,216,255,0])],'card.jpg',{type:'image/jpeg'});
function baseForm(){const form=new FormData();for(const [key,value] of Object.entries({consent:'yes',full_name:'Alex Test',email:'alex@example.invalid',id_type:'IC',identification:'123',intent:'renew'}))form.set(key,value);form.set('receipt',new File(['%PDF-1.7'],'receipt.pdf',{type:'application/pdf'}));return form;}
beforeEach(()=>{
 vi.clearAllMocks();vi.stubEnv('KLGCR_MEMBERSHIP_ENABLED','true');vi.stubEnv('NEXT_PUBLIC_APP_URL','https://example.invalid');vi.stubEnv('VERCEL','');vi.stubEnv('VERCEL_ENV','production');
 mocks.member={id,room_no:'A1',member_type:'outsider',status:'active',expires_on:null,phone_number:null,student_card_path:null};mocks.matches=[mocks.member];mocks.saveError=null;
 mocks.rpc.mockImplementation(async(name:string)=>({data:name==='membership_rate_limit'?true:null,error:name==='membership_rate_limit'?null:mocks.saveError}));
 mocks.upload.mockResolvedValue({error:null});mocks.remove.mockResolvedValue({error:null});mocks.insert.mockImplementation(async()=>({error:mocks.saveError}));
 mocks.from.mockImplementation(()=>{const query={select:()=>query,eq:()=>query,ilike:()=>query,limit:async()=>({data:mocks.matches,error:null}),maybeSingle:async()=>({data:mocks.member,error:null}),insert:mocks.insert};return query;});
});
it('private renewal rejects missing details before any upload and cannot trust browser flags',async()=>{
 const form=baseForm();form.set('token','a'.repeat(64));form.set('period',nextPeriod(null));form.set('needsPhone','false');form.set('needsStudentCard','false');
 expect(await submitMemberRequest(state,form)).toMatchObject({needsPhone:true,needsStudentCard:true});
 expect(mocks.upload).not.toHaveBeenCalled();expect(mocks.rpc.mock.calls.some(([name])=>name==='submit_membership_receipt_with_details')).toBe(false);
});
it('private renewal validates student image signatures and removes uploaded student card if receipt save fails',async()=>{
 const form=baseForm();form.set('token','a'.repeat(64));form.set('period',nextPeriod(null));form.set('phone_number','+60 12 345 6789');form.set('student_card',new File(['fake'],'fake.png',{type:'image/png'}));
 expect((await submitMemberRequest(state,form)).error).toContain('valid');expect(mocks.upload).not.toHaveBeenCalled();
 form.set('student_card',jpg());mocks.saveError={code:'23505'};
 expect((await submitMemberRequest(state,form)).error).toContain('already pending');
 expect(mocks.upload).toHaveBeenCalledTimes(2);expect(mocks.remove).toHaveBeenCalledTimes(2);
 const args=mocks.rpc.mock.calls.find(([name])=>name==='submit_membership_receipt_with_details')?.[1];expect(args.p_phone_number).toBe('+60123456789');expect(args.p_student_card_path).toMatch(new RegExp('^'+id+'/'));
});
it('public renewal stages missing phone and ID without updating membership and cleans duplicate uploads',async()=>{
 const form=baseForm();
 expect(await submitPublicMemberRequest(state,form)).toMatchObject({needsPhone:true,needsStudentCard:true});expect(mocks.insert).not.toHaveBeenCalled();expect(mocks.upload).not.toHaveBeenCalled();
 form.set('phone_number','012-345 6789');form.set('student_card',jpg());
 expect((await submitPublicMemberRequest(state,form)).success).toContain('Management');
 expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({member_id:id,phone_number:'0123456789',student_card_path:expect.stringMatching(new RegExp('^'+id+'/'))}));
 expect(mocks.rpc.mock.calls.map(([name])=>name)).toEqual(['membership_rate_limit','membership_rate_limit']);
 mocks.saveError={code:'23505'};await submitPublicMemberRequest(state,form);expect(mocks.remove).toHaveBeenCalledTimes(2);
});
it('residence renewals need own phone but no student card; complete existing profiles have no prompt',async()=>{
 mocks.member!.member_type='resident';
 expect(await submitPublicMemberRequest(state,baseForm())).toMatchObject({needsPhone:true,needsStudentCard:false});
 mocks.member!.phone_number='0123456789';expect((await submitPublicMemberRequest(state,baseForm())).success).toContain('Management');
 expect(mocks.upload).toHaveBeenCalledTimes(1);
});
it('unmatched public requests return generic requirements without disclosing values or tokens',async()=>{
 mocks.matches=[];
 const result=await submitPublicMemberRequest(state,baseForm());
 expect(result).toEqual({error:expect.any(String),success:'',needsPhone:true,needsStudentCard:true});expect(JSON.stringify(result)).not.toContain(id);
});
it('cancellation remains available without phone or student card',async()=>{
 const form=baseForm();form.set('intent','cancel');form.delete('receipt');
 expect((await submitPublicMemberRequest(state,form)).success).toContain('Management');expect(mocks.upload).not.toHaveBeenCalled();
});
it('new registrations require own phone and outsiders need a student card',async()=>{
 const form=baseForm();for(const [key,value] of Object.entries({rules_consent:'yes',member_type:'outsider',gender:'Male',nationality:'Malaysia',room_no:'A1',student_id:'DEMO',emergency_contact:'0199999999',emergency_relationship:'Father'}))form.set(key,value);form.set('personal_photo',jpg());
 expect((await registerMember(state,form)).error).toContain('required fields');expect(mocks.upload).not.toHaveBeenCalled();
 form.set('phone_number','0123456789');expect((await registerMember(state,form)).error).toContain('student card');expect(mocks.remove).toHaveBeenCalledTimes(1);
 form.set('student_card',jpg());await expect(registerMember(state,form)).rejects.toThrow('REDIRECT:');
 const args=mocks.rpc.mock.calls.find(([name])=>name==='register_membership_with_details')?.[1];expect(args.p_member.phone_number).toBe('0123456789');expect(args.p_member.student_card_path).toBeTruthy();
});

// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, expect, it } from "vitest";
const db=new PGlite();
const admin='00000000-0000-4000-8000-000000000001';
let sequence=0;
let month:string;
beforeAll(async()=>{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema storage;
 create table storage.buckets(id text,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text);
 create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);`);
 for(const path of [
  '20261016070407_membership_registration.sql','20261017042730_membership_public_requests.sql','20261017044216_membership_declaration_consent.sql',
  '20261020034051_membership_personal_photos.sql','20261020034143_membership_cash_access_card_deposit.sql','20261020035652_membership_emergency_contact.sql',
  '20261020082437_membership_access_card_photo.sql','20261021041410_membership_admin_status.sql','20261023063723_membership_november_transition.sql',
  '20261020042651_membership_request_identity_email.sql',
  '20261202041946_membership_contact_student_card.sql',
  '20261202091106_membership_renewal_review_validation.sql',
 ]) await db.exec(readFileSync('supabase/migrations/'+path,'utf8'));
 await db.query("insert into profiles values($1,'admin',true,null)",[admin]);
 month=(await db.query<{m:string}>("select date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur')::date::text m")).rows[0].m;
},30000);
afterAll(()=>db.close());
async function member(type='outsider',phone:string|null=null,card:string|null=null){
 const id=`10000000-0000-4000-8000-${String(++sequence).padStart(12,'0')}`;
 await db.query("insert into memberships(id,full_name,email,member_type,id_type,identification,gender,nationality,room_no,student_id,address,token_hash,token_ciphertext,status,expires_on,phone_number,student_card_path) values($1::uuid,'Profile Test',$2,$3,'IC',$2,'Male','MY','A1','DEMO','A1',$1::text,'enc','active',$4::date-1,$5,$6)",[id,`profile-${sequence}@example.invalid`,type,month,phone,card]);
 return id;
}
const submit=(id:string,phone:string|null,card:string|null,period=month)=>db.query('select submit_membership_receipt_with_details($1,$2,$3,$4,$5)',[id,id+'/receipt.pdf',period,phone,card]);
it('requires own phone for both types and student card for outsiders; rolls failed completion back',async()=>{
 const outsider=await member();
 await expect(submit(outsider,null,null)).rejects.toThrow('Own phone');
 await expect(submit(outsider,'+60123456789',null)).rejects.toThrow('Student card');
 expect((await db.query('select phone_number from memberships where id=$1',[outsider])).rows[0]).toEqual({phone_number:null});
 await expect(submit(outsider,'+60123456789','another-member/card.jpg')).rejects.toThrow('Student card');
 await submit(outsider,'+60123456789',outsider+'/card.jpg');
 expect((await db.query('select phone_number,student_card_path from memberships where id=$1',[outsider])).rows[0]).toEqual({phone_number:'+60123456789',student_card_path:outsider+'/card.jpg'});
 const resident=await member('resident');
 await expect(submit(resident,'123',null)).rejects.toThrow('Own phone');
 await submit(resident,'0123456789',null);
 expect((await db.query('select student_card_path from memberships where id=$1',[resident])).rows[0]).toEqual({student_card_path:null});
});
it('keeps existing completed details and atomically rolls new details back if period or duplicate receipt fails',async()=>{
 const id=await member();
 await expect(submit(id,'0123456789',id+'/card.jpg','2000-01-01')).rejects.toThrow('changed');
 expect((await db.query('select phone_number,student_card_path from memberships where id=$1',[id])).rows[0]).toEqual({phone_number:null,student_card_path:null});
 await submit(id,'0123456789',id+'/card.jpg');
 await expect(submit(id,'0199999999',id+'/new.jpg')).rejects.toThrow('unique');
 expect((await db.query('select phone_number,student_card_path from memberships where id=$1',[id])).rows[0]).toEqual({phone_number:'0123456789',student_card_path:id+'/card.jpg'});
 expect((await db.query("select * from membership_activity where member_id=$1 and event='membership_details_completed'",[id])).rows).toHaveLength(1);
});
it('stages public details until approval, preserves stored details and rolls failed approval back',async()=>{
 const id=await member();
 const req=(await db.query<{id:string}>("insert into membership_requests(full_name,room_no,request_type,member_id,phone_number,student_card_path,receipt_path) values('Test',$1::text,'renew',$1::uuid,'0123456789',$2,'receipt.pdf') returning id",[id,id+'/card.jpg'])).rows[0].id;
 expect((await db.query('select phone_number from memberships where id=$1',[id])).rows[0]).toEqual({phone_number:null});
 await db.query('select review_membership_request($1,$2,true,null)',[req,admin]);
 expect((await db.query('select phone_number,student_card_path from memberships where id=$1',[id])).rows[0]).toEqual({phone_number:'0123456789',student_card_path:id+'/card.jpg'});
 const missing=await member();
 const invalid=(await db.query<{id:string}>("insert into membership_requests(full_name,room_no,request_type,member_id,receipt_path,phone_number) values('Test',$1::text,'renew',$1::uuid,'receipt.pdf','0123456789') returning id",[missing])).rows[0].id;
 await expect(db.query('select review_membership_request($1,$2,true,null)',[invalid,admin])).rejects.toThrow('Student card');
 expect((await db.query('select status from membership_requests where id=$1',[invalid])).rows[0]).toEqual({status:'pending'});
 expect((await db.query('select * from membership_payments where member_id=$1',[missing])).rows).toHaveLength(0);
 expect((await db.query('select phone_number,status from memberships where id=$1',[missing])).rows[0]).toEqual({phone_number:null,status:'active'});
 await db.query("select review_membership_request($1,$2,false,'Please resubmit with student card')",[invalid,admin]);
});
it('public completion cannot replace existing phone or student card',async()=>{
 const id=await member('outsider','0123456789');
 await db.query('update memberships set student_card_path=$2 where id=$1',[id,id+'/original.jpg']);
 const req=(await db.query<{id:string}>("insert into membership_requests(full_name,room_no,request_type,member_id,phone_number,student_card_path,receipt_path) values('Test',$1::text,'renew',$1::uuid,'0199999999',$2,'receipt.pdf') returning id",[id,id+'/replacement.jpg'])).rows[0].id;
 await db.query('select review_membership_request($1,$2,true,null)',[req,admin]);
 expect((await db.query('select phone_number,student_card_path from memberships where id=$1',[id])).rows[0]).toEqual({phone_number:'0123456789',student_card_path:id+'/original.jpg'});
});
it('new registration wrapper requires details while legacy RPC stays intact for rollout',async()=>{
 const id='20000000-0000-4000-8000-000000000001';
 const data={id,full_name:'New',email:'new@example.invalid',member_type:'outsider',id_type:'IC',identification:'new',gender:'Male',nationality:'MY',room_no:'A1',student_id:'DEMO',address:'A1',token_hash:id,token_ciphertext:'enc',declaration_accepted:true,declaration_version:'2026-10-17-v1',declaration_clauses:['a','b','c','d']};
 await expect(db.query('select register_membership_with_details($1,$2)',[JSON.stringify(data),'receipt.pdf'])).rejects.toThrow('Own phone');
 await expect(db.query('select register_membership_with_details($1,$2)',[JSON.stringify({...data,phone_number:'0123456789'}),'receipt.pdf'])).rejects.toThrow('Student card');
 await db.query('select register_membership_with_details($1,$2)',[JSON.stringify({...data,phone_number:'0123456789',student_card_path:id+'/card.jpg'}),'receipt.pdf']);
 expect((await db.query('select phone_number,student_card_path from memberships where id=$1',[id])).rows[0]).toEqual({phone_number:'0123456789',student_card_path:id+'/card.jpg'});
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  await expect(submit(id,null,null)).rejects.toThrow('permission denied');
  await expect(db.query('select register_membership_with_details($1,$2)',[JSON.stringify(data),'receipt.pdf'])).rejects.toThrow('permission denied');
  await expect(db.query('select phone_number,student_card_path from memberships')).rejects.toThrow('permission denied');
  await db.exec('reset role');
 }
 expect((await db.query("select public from storage.buckets where id='membership-photos'")).rows[0]).toEqual({public:false});
});

// A public upload can precede identity resolution; approval must retain that exact evidence.
async function stagedRequest(id:string,root='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') {
 const email=(await db.query<{email:string}>('select email from memberships where id=$1',[id])).rows[0].email;
 const card=root+'/student.jpg',receipt=root+'/receipt.png';
 await db.query("insert into storage.objects values('membership-photos',$1),('membership-receipts',$2)",[card,receipt]);
 return (await db.query<{id:string}>("insert into membership_requests(full_name,room_no,request_type,member_id,id_type,identification,email,phone_number,student_card_path,receipt_path) values('Profile Test',$1::text,'renew',$1::uuid,'IC',$2,$2,'+60169723401',$3,$4) returning id",[id,email,card,receipt])).rows[0].id;
}
it('approves the exact uniquely matched staged upload with a valid +60 number and preserves evidence for the next renewal',async()=>{
 const id=await member();const request=await stagedRequest(id);
 await db.query('select review_membership_request($1,$2,true,null)',[request,admin]);
 expect((await db.query('select phone_number,student_card_path from memberships where id=$1',[id])).rows[0]).toEqual({phone_number:'+60169723401',student_card_path:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/student.jpg'});
 expect((await db.query('select status from membership_requests where id=$1',[request])).rows[0]).toEqual({status:'approved'});
 expect((await db.query('select receipt_path,status from membership_payments where member_id=$1',[id])).rows).toEqual([{receipt_path:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/receipt.png',status:'approved'}]);
 await expect(db.query('select review_membership_request($1,$2,true,null)',[request,admin])).rejects.toThrow('no longer pending');
 const next=(await db.query<{m:string}>("select ($1::date+interval '1 month')::date::text m",[month])).rows[0].m;
 await submit(id,null,null,next);
 expect((await db.query('select * from membership_payments where member_id=$1',[id])).rows).toHaveLength(2);
});
it.each(['identity','email','missing-card','missing-receipt','different-root','foreign-member'])('blocks unsafe staged evidence (%s) and rolls approval/payment/details back',async reason=>{
 const id=await member();const root=reason==='foreign-member'?await member():'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const request=await stagedRequest(id,root);
 if(reason==='identity')await db.query("update membership_requests set identification='wrong' where id=$1",[request]);
 if(reason==='email')await db.query("update membership_requests set email='wrong@example.invalid' where id=$1",[request]);
 if(reason==='missing-card')await db.query("delete from storage.objects where bucket_id='membership-photos' and name=$1",[root+'/student.jpg']);
 if(reason==='missing-receipt')await db.query("delete from storage.objects where bucket_id='membership-receipts' and name=$1",[root+'/receipt.png']);
 if(reason==='different-root')await db.query("update membership_requests set receipt_path='cccccccc-cccc-4ccc-8ccc-cccccccccccc/receipt.png' where id=$1",[request]);
 await expect(db.query('select review_membership_request($1,$2,true,null)',[request,admin])).rejects.toThrow('Student card');
 expect((await db.query('select status from membership_requests where id=$1',[request])).rows[0]).toEqual({status:'pending'});
 expect((await db.query('select phone_number,student_card_path from memberships where id=$1',[id])).rows[0]).toEqual({phone_number:null,student_card_path:null});
 expect((await db.query('select * from membership_payments where member_id=$1',[id])).rows).toHaveLength(0);
});
it('accepts valid international and local phones but rejects malformed stored values',async()=>{
 const id=await member('resident');
 for(const value of ['+60169723401','0169723401'])await db.query('update memberships set phone_number=$2 where id=$1',[id,value]);
 for(const value of ['123','++60169723401','abc1234567'])await expect(db.query('update memberships set phone_number=$2 where id=$1',[id,value])).rejects.toThrow('check constraint');
});

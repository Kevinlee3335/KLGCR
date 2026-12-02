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
 create table profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz);`);
 for(const path of [
  '20261016070407_membership_registration.sql','20261017042730_membership_public_requests.sql','20261017044216_membership_declaration_consent.sql',
  '20261020034051_membership_personal_photos.sql','20261020034143_membership_cash_access_card_deposit.sql','20261020035652_membership_emergency_contact.sql',
  '20261020082437_membership_access_card_photo.sql','20261021041410_membership_admin_status.sql','20261023063723_membership_november_transition.sql',
  '20261202041946_membership_contact_student_card.sql',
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

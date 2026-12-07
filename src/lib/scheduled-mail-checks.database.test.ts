// @vitest-environment node
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
it('keeps scheduler evidence private, serializes checks and retains failed/expired history',async()=>{
 const db=new PGlite();const claim=async(n:number)=>(await db.query<{claimed:boolean}>('select claim_unifi_scheduled_mail_check($1) claimed',[id(n)])).rows[0].claimed;
 try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
  await db.exec(readFileSync('supabase/migrations/20261207092649_scheduled_mail_check_audit.sql','utf8'));
  await db.exec('set role authenticated');await expect(claim(1)).rejects.toThrow('permission denied');await expect(db.query('select * from unifi_scheduled_mail_checks')).rejects.toThrow('permission denied');
  await db.exec('set role service_role');expect(await claim(1)).toBe(true);expect(await claim(2)).toBe(false);expect(await claim(1)).toBe(false);
  await db.query("update unifi_scheduled_mail_checks set started_at=clock_timestamp()-interval '5 minutes' where id=$1",[id(1)]);
  expect(await claim(2)).toBe(true);
  expect((await db.query<{state:string;finished_at:string}>('select state,finished_at from unifi_scheduled_mail_checks where id=$1',[id(1)])).rows[0]).toMatchObject({state:'failed',finished_at:expect.anything()});
  await db.query("update unifi_scheduled_mail_checks set state='completed',finished_at=clock_timestamp() where id=$1",[id(2)]);
  expect(await claim(2)).toBe(false);expect(await claim(3)).toBe(true);
  expect((await db.query("select * from unifi_scheduled_mail_checks where state='running'")).rows).toHaveLength(1);
 }finally{await db.close();}
},20000);

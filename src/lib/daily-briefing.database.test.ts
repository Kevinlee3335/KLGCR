// @vitest-environment node
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {it,expect} from 'vitest';
it('keeps daily views server-only and atomically prevents duplicate account/day records',async()=>{
 const db=new PGlite();try{
 await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create table profiles(id uuid primary key);insert into profiles values('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');");
 await db.exec(readFileSync('supabase/migrations/20261208045329_daily_briefing_views.sql','utf8'));
 for(const role of ['anon','authenticated']){await db.exec('set role '+role);await expect(db.query('select * from daily_briefing_views')).rejects.toThrow(/permission denied/);await expect(db.exec("insert into daily_briefing_views values('00000000-0000-4000-8000-000000000001','2026-12-08',now())")).rejects.toThrow(/permission denied/);await db.exec('reset role');}
 await db.exec('set role service_role');
 await db.exec("insert into daily_briefing_views(user_id,briefing_date) values('00000000-0000-4000-8000-000000000001','2026-12-08')");
 await expect(db.exec("insert into daily_briefing_views(user_id,briefing_date) values('00000000-0000-4000-8000-000000000001','2026-12-08')")).rejects.toThrow(/duplicate key/);
 await db.exec("insert into daily_briefing_views(user_id,briefing_date) values('00000000-0000-4000-8000-000000000001','2026-12-09'),('00000000-0000-4000-8000-000000000002','2026-12-08')");
 expect((await db.query('select count(*)::int n from daily_briefing_views')).rows).toEqual([{n:3}]);
 await expect(db.exec('delete from daily_briefing_views')).rejects.toThrow(/permission denied/);
 }finally{await db.close();}
});

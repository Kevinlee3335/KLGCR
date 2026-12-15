// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("projects live A/B-only counts and safe paginated room jobs, with a viewer guard", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create function public.is_utmspace_viewer() returns boolean language sql stable as
      $$ select current_setting('test.viewer',true) = 'active' $$;
      create table public.blocks(id smallint primary key,code text);
      create table public.profiles(id integer primary key,full_name text, email text);
      create table public.complaints(id integer primary key,block_id smallint,status text,submitted_at timestamptz,description text);
      create table public.maintenance_jobs(
        id integer primary key, job_no text, block_id smallint, room_no text, category text,
        description text, assigned_to int, priority text, status text,
        assigned_at timestamptz, started_at timestamptz, completed_at timestamptz,
        checkout_date date, scheduled_for date, created_at timestamptz default now()
      );
      create table public.appointments(id integer primary key,job_id int,status text,appointment_date date);
      insert into public.blocks values (1,'A'),(2,'B'),(3,'C'),(4,'D');
      insert into public.profiles values(1,'Abdullah','private1'),(2,'Faiz','private2'),(3,'C only worker','private3');
      insert into public.complaints values
        (1,1,'new',now(),'private A'), (2,2,'kiv',now(),'private B'), (3,1,'closed',now(),'private C'),
        (4,1,'assigned',now() - interval '1 day','previous day'), (5,3,'new',now(),'private D'),
        (6,4,'kiv',now(),'private E'), (7,null,'new',now(),'private external');
      insert into public.maintenance_jobs (id,job_no,block_id,room_no,category,description,assigned_to,priority,status,assigned_at,started_at,completed_at,scheduled_for)
      values
        (1,'JOB-001',1,'a101','Bathroom','private description',1,'normal','completed',now(),now(),now(),(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (2,'JOB-002',1,'102','ELECTRICAL','private description',1,'high','in_progress',now(),now(),null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (3,'JOB-003',2,'ROOM 606','Air Conditioning','private description',2,'normal','pending_material',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (4,'JOB-004',2,'Bathroom · 222','Plumbing','private description',2,'urgent','under_monitoring',now(),null,null,null),
        (5,'JOB-005',1,'Corridor · A112','Common Area','private description',1,'normal','assigned',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (6,'JOB-006',3,'C101','Room Maintenance','private description',3,'normal','in_progress',now(),now(),null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (7,'JOB-007',1,'A452 KLG','Room Maintenance','private description',1,'normal','cancelled',now(),null,null,(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (8,'JOB-008',2,'B 101','Room Maintenance','private description',2,'normal','completed',now(),now(),now()-interval '1 day',null),
        (9,'JOB-009',1,'B422','Electrical','block mismatch',1,'normal','cancelled',now(),null,null,null),
        (10,'JOB-010',2,'B601','Common Area','private description',2,'normal','cancelled',now(),null,null,null),
        (11,'JOB-011',4,'D101','Room Maintenance','private description',3,'normal','assigned',now(),null,null,null);
      insert into public.appointments values
        (1,2,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (2,2,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (3,3,'pending_confirmation',(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (4,4,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (5,4,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (6,6,'confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date),
        (7,1,'no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date);
    `);
    await db.exec(readFileSync("supabase/migrations/20261215070002_utmspace_operational_views.sql", "utf8"));
    expect((await db.query("select utmspace_room_number('A','floor 3 | 319') as room, utmspace_room_number('A','FLOR 3 | 319') as legacy, utmspace_room_number('B','b-123-2') as bed, utmspace_room_number('A','C101') as mismatch, utmspace_room_number('A','Corridor · A123') as corridor, utmspace_room_number('C','C101') as outside")).rows).toEqual([{room:"A319",legacy:"A319",bed:"B123-2",mismatch:null,corridor:null,outside:null}]);
    await db.exec("set test.viewer='inactive'; set role authenticated;");
    await expect(db.query("select * from utmspace_operational_metrics()")).rejects.toThrow(/viewer access required/);
    await expect(db.query("select utmspace_maintenance_jobs()")).rejects.toThrow(/viewer access required/);
    await db.exec("set test.viewer='active'");
    const summary = (await db.query<Record<string,number|string>>("select * from utmspace_operational_metrics()")).rows[0];
    expect(Object.fromEntries(Object.entries(summary).map(([k,v])=>[k,Number(v)]))).toEqual({
      new_complaints:1,intake_today:3,kiv_complaints:1,tenant_not_available:1,today_jobs:3,
      in_progress:1,pending_material:1,under_monitoring:1,completed_today:1,today_appointments:2,
    });
    const page = async (args="") => (await db.query<{result:{rows:Record<string,string>[],staff:string[],total:number,page:number}}>(`select utmspace_maintenance_jobs(${args}) as result`)).rows[0].result;
    const full = await page("p_sort=>'room'");
    expect(full.total).toBe(6);
    expect(full.staff).toEqual(["Abdullah","Faiz"]);
    expect(full.rows.map(r=>r.room)).toEqual(["A101","A102","A452","B101","B222","B606"]);
    expect(Object.keys(full.rows[0]).sort()).toEqual(["assigned_at","block","category","checkout_date","completed_at","job_no","priority","room","staff","started_at","status"].sort());
    expect(JSON.stringify(full)).not.toMatch(/private|C only worker|C101|D101|Corridor/);
    expect((await page("p_block=>'B',p_search=>'606'")).rows.map(r=>r.room)).toEqual(["B606"]);
    expect((await page("p_staff=>'Abdullah',p_status=>'in_progress',p_priority=>'high'")).rows.map(r=>r.room)).toEqual(["A102"]);
    expect((await page("p_search=>'private description'")).total).toBe(0);
    await expect(page("p_block=>'C'")).rejects.toThrow(/Invalid UTMSPACE filter/);
    await expect(page("p_priority=>'unknown'")).rejects.toThrow(/Invalid UTMSPACE filter/);
    await expect(db.query("select public.utmspace_room_number('A','A101')")).rejects.toThrow(/permission denied/);
    // A subsequent change in production source records must be visible without a copy.
    await db.exec("reset role; update maintenance_jobs set status='completed',completed_at=now() where id=2; set role authenticated;");
    expect(Number((await db.query<Record<string,number>>("select * from utmspace_operational_metrics()")).rows[0].completed_today)).toBe(2);
    expect((await page("p_status=>'completed',p_block=>'A'")).rows.map(r=>r.room).sort()).toEqual(["A101","A102"]);
    await db.exec("reset role; insert into maintenance_jobs(id,job_no,block_id,room_no,category,status,priority) select n,'JOB-'||n,1,'A103','Bathroom','assigned','normal' from generate_series(100,175)n;set role authenticated;");
    expect((await page()).rows).toHaveLength(50);
    expect((await page("p_page=>2")).rows).toHaveLength(32);
    await db.exec("reset role;set role anon;");
    await expect(db.query("select utmspace_operational_metrics()")).rejects.toThrow(/permission denied/);
    await expect(db.query("select utmspace_maintenance_jobs()")).rejects.toThrow(/permission denied/);
  } finally { await db.close(); }
}, 30000);

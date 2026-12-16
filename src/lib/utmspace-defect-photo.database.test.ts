// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

const viewer="00000000-0000-4000-8000-000000000001", disabled="00000000-0000-4000-8000-000000000002", admin="00000000-0000-4000-8000-000000000003";
const uuid=(n:number)=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const photo=(n:number)=>"20000000-0000-4000-8000-"+String(n).padStart(12,"0");
const ref=(kind:string,n:number)=>`KLGCR-${kind}-2026-${String(n).padStart(4,"0")}`;
const drive="https://drive.google.com/open?id=1_TEST_Google_Drive_Image_Original";
const modern=(n:number,p:number)=>`${uuid(n)}/completion/${photo(p)}.jpg`;
const legacy=(n:number,p:number)=>`${uuid(n)}/1760000000000-${photo(p)}.jpg`;
type Photo={id:string;kind:"original"|"completion";reference:string;created_at:string|null};

it("keeps the owner-only photo scope predicates identical to the deployed defect-detail gate",()=>{
  const base=readFileSync("supabase/migrations/20261216035000_utmspace_google_form_scope.sql","utf8");
  const deployed=base.slice(base.indexOf("create or replace function public.utmspace_defect_detail("),base.indexOf("revoke all on function public.utmspace_defect_detail"))
    .replace("create or replace function public.utmspace_defect_detail(","create function public.utmspace_defect_photo_scope_private(")
    .replace("security definer","security invoker")
    .replace("  if public.is_utmspace_viewer() is not true then\n    raise exception 'UTMSPACE viewer access required' using errcode='42501';\n  end if;\n","");
  expect(readFileSync("supabase/migrations/20261216043000_utmspace_defect_photo_scope.sql","utf8")).toContain(deployed);
});

it("projects only exact eligible Google Form evidence and exposes private locators only to service_role",async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon;create role authenticated;create role service_role;create role authenticator;
      alter role authenticator set pgrst.db_pre_request='public.check_checkout_summary_request';
      create schema auth;
      create function auth.uid() returns uuid language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub'))::uuid $$;
      create table public.profiles(id uuid primary key,full_name text,role text,is_active boolean,deleted_at timestamptz);
      insert into profiles values('${viewer}','Viewer','utmspace_viewer',true,null),('${disabled}','Disabled','utmspace_viewer',false,null),('${admin}','Admin','admin',true,null);
      create function public.is_utmspace_viewer() returns boolean language sql stable security definer set search_path='' as
      $$ select exists(select 1 from public.profiles where id=auth.uid() and role='utmspace_viewer' and is_active and deleted_at is null) $$;
      create function public.is_utmspace_identity() returns boolean language sql stable as $$ select public.is_utmspace_viewer() $$;
      create function public.is_checkout_summary_viewer() returns boolean language sql stable as $$ select false $$;
      create table public.blocks(id smallint primary key,code text);
      insert into blocks values(1,'A'),(2,'B'),(3,'C'),(4,'D');
      create table public.complaints(id int primary key,complaint_no text,block_id smallint,room_no text,category text,priority text,status text,submitted_at timestamptz,assigned_at timestamptz,assigned_to uuid,description text,complainant_name text,complainant_contact text,photo_url text,source text);
      create table public.maintenance_jobs(id uuid primary key,job_no text,complaint_id int,block_id smallint,room_no text,category text,description text,assigned_to uuid,priority text,status text,assigned_at timestamptz,started_at timestamptz,completed_at timestamptz,checkout_date date,scheduled_for date,created_at timestamptz default now(),action_taken text,monitoring_note text);
      create table public.appointments(id integer primary key,complaint_id int,job_id uuid,status text,appointment_date date,appointment_time time,assigned_staff uuid,remarks text,no_show_remarks text);
      create table public.fire_safety_inspection_defects(complaint_id int unique);
      create table public.maintenance_job_photos(id uuid primary key,job_id uuid,storage_path text,uploaded_by uuid,created_at timestamptz);
      create schema storage;
      create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,metadata jsonb,unique(bucket_id,name));
      revoke all on schema storage from public,anon,authenticated;
      insert into complaints values
      ${[1,2,3,4,5,6,7,8,9,10].map(i=>{
        const block=i===3?3:i===4?4:i===2?2:1;
        const source=i===5?"manual":i===6?"cleaning":"google_form";
        const url=i===8?"https://drive.google.com.evil.test/open?id=PRIVATE_FILE":i===9?"https://drive.google.com/open?id=PRIVATE_FILE&redirect=https://evil.test":i===10?"https://drive.google.com/file/d/1_TEST_Google_Drive_Image_Original/view?usp=sharing":drive;
        return `(${i},'${ref("CMP",i)}',${block},'${["","A","B","C","D"][block]}326','Door','normal','new',now(),now(),null,'Door Handle Loose','PRIVATE_NAME','PRIVATE_CONTACT','${url}','${source}')`;
      }).join(",")};
      insert into fire_safety_inspection_defects values(7);
      insert into maintenance_jobs(id,job_no,complaint_id,block_id,room_no,category,description,priority,status,assigned_at,completed_at) values
      ${[{n:1,c:1,b:1},{n:2,c:1,b:1},{n:3,c:2,b:2},{n:4,c:3,b:3},{n:5,c:4,b:4},{n:6,c:5,b:1},{n:7,c:6,b:1},{n:8,c:7,b:1},{n:9,c:1,b:3},{n:10,c:3,b:1},{n:11,c:1,b:1},{n:12,c:8,b:1},{n:13,c:9,b:1},{n:14,c:10,b:1},{n:15,c:1,b:1},{n:16,c:2,b:2}].map(({n,c,b})=>
        `('${uuid(n)}','${ref("JOB",n)}',${c},${b},'${["","A","B","C","D"][b]}326','${n===11?"Common Area":"Door"}','Door Handle Loose','normal','completed',now(),now())`).join(",")};
      update complaints set status='kiv' where id=2;
      update maintenance_jobs set status='assigned',completed_at=null,scheduled_for=(now() at time zone 'Asia/Kuala_Lumpur')::date where id='${uuid(12)}';
      update maintenance_jobs set status='in_progress',completed_at=null where id in ('${uuid(13)}','${uuid(16)}');
      update maintenance_jobs set status='pending_material',completed_at=null where id='${uuid(14)}';
      update maintenance_jobs set status='under_monitoring',completed_at=null where id='${uuid(15)}';
      insert into appointments values
        (1,9,'${uuid(13)}','no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date,'08:00',null,'PRIVATE','PRIVATE'),
        (2,10,'${uuid(14)}','rescheduled',(now() at time zone 'Asia/Kuala_Lumpur')::date,'09:00',null,'PRIVATE','PRIVATE'),
        (3,2,'${uuid(16)}','no_show',(now() at time zone 'Asia/Kuala_Lumpur')::date,'10:00',null,'PRIVATE','PRIVATE'),
        (4,2,'${uuid(16)}','confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'11:00',null,'PRIVATE','PRIVATE'),
        (5,1,'${uuid(12)}','confirmed',(now() at time zone 'Asia/Kuala_Lumpur')::date,'12:00',null,'PRIVATE','PRIVATE');
    `);
    for(const migration of ["20261215070002_utmspace_operational_views","20261215075148_utmspace_activity","20261215075825_utmspace_activity_level_wing","20261215083000_utmspace_defect_detail","20261216035000_utmspace_google_form_scope","20261216043000_utmspace_defect_photo_scope"])
      await db.exec(readFileSync(`supabase/migrations/${migration}.sql`,"utf8"));
    // Actual owner-side scope parity across all ten activity metrics and the
    // room-only maintenance list; include malformed relation (appointment #5),
    // no-show with a future confirmed visit (#3/#4), and non-completion states.
    await db.exec(`set request.jwt.claim.sub='${viewer}'`);
    const mismatches=await db.query(`
      with choices as (
        select 'complaint' kind,complaint_no reference,ctx from complaints
          cross join unnest(array['new_complaints','intake_today','kiv_complaints']) ctx
        union all
        select 'job',job_no,ctx from maintenance_jobs cross join unnest(array['maintenance_jobs','tenant_not_available','today_jobs',
          'in_progress','pending_material','under_monitoring','completed_today','today_appointments']) ctx
      ) select count(*)::int mismatches from choices
        where public.utmspace_defect_detail(kind,reference,ctx) is distinct from public.utmspace_defect_photo_scope_private(kind,reference,ctx)
    `);
    expect(mismatches.rows).toEqual([{mismatches:0}]);
    const rows=[
      {id:1,job:1,path:modern(1,1),mime:"image/jpeg"},
      {id:2,job:1,path:legacy(1,2),mime:"image/jpeg"},
      {id:3,job:2,path:modern(2,3),mime:"image/jpeg"},
      {id:4,job:3,path:modern(3,4),mime:"image/jpeg"},
      {id:5,job:4,path:modern(4,5),mime:"image/jpeg"},
      {id:6,job:5,path:modern(5,6),mime:"image/jpeg"},
      {id:7,job:6,path:modern(6,7),mime:"image/jpeg"},
      {id:8,job:7,path:modern(7,8),mime:"image/jpeg"},
      {id:9,job:8,path:modern(8,9),mime:"image/jpeg"},
      {id:10,job:9,path:modern(9,10),mime:"image/jpeg"},
      {id:11,job:10,path:modern(10,11),mime:"image/jpeg"},
      {id:12,job:1,path:modern(4,5),mime:null}, // forged cross-room metadata referencing another real object
      {id:13,job:1,path:`${uuid(1)}/completion/../${photo(13)}.jpg`,mime:"image/jpeg"},
      {id:14,job:1,path:modern(1,14),mime:"text/html"},
      {id:15,job:1,path:modern(1,15),mime:null}, // missing object
      {id:16,job:1,path:`${uuid(1)}/other/${photo(16)}.jpg`,mime:"image/jpeg"},
      {id:17,job:11,path:modern(11,17),mime:"image/jpeg"},
      {id:18,job:1,path:modern(1,18),mime:"image/png"}, // filename and MIME disagree
      {id:19,job:1,path:modern(1,19),mime:"image/jpeg"}, // oversize
      {id:20,job:1,path:modern(1,20),mime:"image/jpeg"}, // malformed size
    ];
    for(const row of rows){
      await db.query("insert into maintenance_job_photos values($1,$2,$3,$4,now())",[photo(row.id),uuid(row.job),row.path,admin]);
      if(row.mime) await db.query("insert into storage.objects(bucket_id,name,metadata) values('maintenance-evidence',$1,$2)",[row.path,JSON.stringify({mimetype:row.mime,size:row.id===19?10485761:row.id===20?"garbage":10240})]);
    }
    const list=async(kind:string,reference:string,context:string)=>
      (await db.query<{result:Photo[]|null}>("select public.utmspace_defect_photos($1,$2,$3) result",[kind,reference,context])).rows[0].result;
    const locate=async(kind:string,reference:string,context:string,id:string,identity=viewer)=>
      (await db.query<{result:Record<string,unknown>|null}>("select public.utmspace_defect_photo_locator($1,$2,$3,$4,$5) result",[kind,reference,context,id,identity])).rows[0].result;
    await db.exec(`set role authenticated;set request.jwt.claim.sub='${viewer}'`);
    const complaint=await list("complaint",ref("CMP",1),"new_complaints");
    expect(complaint?.map(x=>[x.id,x.reference])).toEqual([
      ["original-"+ref("CMP",1),ref("CMP",1)],
      [photo(1),ref("JOB",1)],[photo(2),ref("JOB",1)],[photo(3),ref("JOB",2)],[photo(17),ref("JOB",11)]
    ]);
    expect(complaint?.every(x=>Object.keys(x).sort().join(",")==="created_at,id,kind,reference")).toBe(true);
    expect(JSON.stringify(complaint)).not.toMatch(/https|maintenance-evidence|storage_path|PRIVATE|10000000-/);
    const job=await list("job",ref("JOB",1),"maintenance_jobs");
    expect(job?.map(x=>x.id)).toEqual(["original-"+ref("CMP",1),photo(1),photo(2)]);
    expect(await list("job",ref("JOB",3),"completed_today")).toHaveLength(2);
    expect(await list("job",ref("JOB",1),"in_progress")).toBeNull();
    expect(await list("job",ref("JOB",11),"maintenance_jobs")).toBeNull();
    expect(await list("job",ref("JOB",11),"completed_today")).toHaveLength(2);
    for (const n of [3,4,5,6,7]) expect(await list("complaint",ref("CMP",n),"new_complaints")).toBeNull();
    for (const n of [4,5,6,7,8,9,10]) expect(await list("job",ref("JOB",n),"maintenance_jobs")).toBeNull();
    expect(await list("complaint",ref("CMP",8),"new_complaints")).toEqual([]);
    expect(await list("complaint",ref("CMP",9),"new_complaints")).toEqual([]);
    expect(await list("complaint",ref("CMP",10),"new_complaints")).toHaveLength(1);
    await expect(list("job",ref("JOB",1),"new_complaints")).rejects.toThrow(/Invalid UTMSPACE defect reference or context/);
    await expect(locate("job",ref("JOB",1),"maintenance_jobs",photo(1))).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.utmspace_defect_photo_rows_private('job','KLGCR-JOB-2026-0001','{}'::jsonb)")).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.utmspace_defect_photo_scope_private('job','KLGCR-JOB-2026-0001','maintenance_jobs')")).rejects.toThrow(/permission denied/);
    await expect(db.query("select * from public.maintenance_job_photos")).rejects.toThrow(/permission denied/);
    await expect(db.query("select * from storage.objects")).rejects.toThrow(/permission denied/);
    for(const user of [disabled,admin]){
      await db.exec(`set request.jwt.claim.sub='${user}'`);
      await expect(list("job",ref("JOB",1),"maintenance_jobs")).rejects.toThrow(/viewer access required/);
    }
    await db.exec(`reset role;set role service_role;set request.jwt.claim.sub='${admin}';set request.jwt.claims='{"role":"service_role"}'`);
    await expect(list("job",ref("JOB",1),"maintenance_jobs")).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.utmspace_defect_photo_scope_private('job','KLGCR-JOB-2026-0001','maintenance_jobs')")).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.utmspace_defect_photo_rows_private('job','KLGCR-JOB-2026-0001','{}'::jsonb)")).rejects.toThrow(/permission denied/);
    expect(await locate("job",ref("JOB",1),"maintenance_jobs",photo(1))).toMatchObject({id:photo(1),bucket:"maintenance-evidence",storage_path:modern(1,1),external_url:null});
    expect(await locate("job",ref("JOB",1),"maintenance_jobs",photo(2))).toMatchObject({storage_path:legacy(1,2)});
    expect(await locate("job",ref("JOB",1),"maintenance_jobs","original-"+ref("CMP",1))).toMatchObject({kind:"original",bucket:null,storage_path:null,external_url:drive});
    expect(await locate("complaint",ref("CMP",1),"new_complaints",photo(3))).toMatchObject({storage_path:modern(2,3)});
    expect(await locate("complaint",ref("CMP",10),"new_complaints","original-"+ref("CMP",10))).toMatchObject({external_url:drive});
    expect(await locate("job",ref("JOB",1),"maintenance_jobs",photo(3))).toBeNull();
    for(const id of [4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20])
      expect(await locate("job",ref("JOB",1),"maintenance_jobs",photo(id))).toBeNull();
    expect(await locate("job",ref("JOB",1),"in_progress",photo(1))).toBeNull();
    expect(await locate("job",ref("JOB",4),"maintenance_jobs",photo(5))).toBeNull();
    await expect(locate("job",ref("JOB",1),"maintenance_jobs",photo(1),disabled)).rejects.toThrow(/viewer access required/);
    await expect(locate("job",ref("JOB",1),"maintenance_jobs",photo(1),admin)).rejects.toThrow(/viewer access required/);
    await expect(locate("job",ref("JOB",1),"new_complaints",photo(1))).rejects.toThrow(/Invalid UTMSPACE defect reference or context/);
    expect((await db.query("select current_setting('request.jwt.claim.sub',true) as sub,current_setting('request.jwt.claims',true) as claims")).rows[0]).toEqual({sub:admin,claims:'{"role":"service_role"}'});
    await db.exec("reset role;set role anon");
    await expect(list("job",ref("JOB",1),"maintenance_jobs")).rejects.toThrow(/permission denied/);
    await expect(locate("job",ref("JOB",1),"maintenance_jobs",photo(1))).rejects.toThrow(/permission denied/);
    // Duplicate source reference fails closed for both metadata and the locator.
    await db.exec(`reset role;insert into complaints(id,complaint_no,block_id,status,source) values(99,'${ref("CMP",1)}',3,'new','google_form');set role authenticated;set request.jwt.claim.sub='${viewer}'`);
    expect(await list("complaint",ref("CMP",1),"new_complaints")).toBeNull();
    expect((await list("job",ref("JOB",1),"maintenance_jobs"))?.map(x=>x.id)).toEqual([photo(1),photo(2)]);
    await db.exec(`reset role;insert into maintenance_jobs(id,job_no,complaint_id,block_id,status) values('${uuid(99)}','${ref("JOB",1)}',3,3,'completed');set role service_role`);
    expect(await locate("job",ref("JOB",1),"maintenance_jobs",photo(1))).toBeNull();
  }finally{await db.close()}
},120000);

// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect,it } from "vitest";
it("queues only enrolled Drive images, retries failed photos, and retains the first verified archive without granting raw access",async()=>{
  const db=new PGlite(); const one="11111111-1111-4111-8111-111111111111",two="22222222-2222-4222-8222-222222222222",three="33333333-3333-4333-8333-333333333333";
  const file="abcdefghijklmnopqrstuvwxyz_12345",second="12345678901234567890123456789012",hash="a".repeat(64),path=`${one}/${file}/${hash}.jpg`;
  try{
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema storage;create table storage.buckets(id text primary key,name text,public bool,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text); alter table storage.objects enable row level security;
    create policy legacy_allowed on storage.objects for all to authenticated using(true) with check(true);
    grant usage on schema storage to authenticated; grant select,insert on storage.objects to authenticated;
    create table public.complaints(id uuid primary key,source text,photo_url text,submitted_at timestamptz default now());

    insert into complaints(id,source,photo_url) values
      ('${one}','google_form','https://drive.google.com/open?id=${file}, https://drive.google.com/file/d/${second}/view'),
      ('${two}','manual','https://drive.google.com/open?id=${file}'),
      ('${three}','google_form','https://drive.google.com.evil.test/open?id=${file}');
    `);
    await db.exec(readFileSync("supabase/migrations/20261228082500_complaint_photo_archive.sql","utf8"));
    await db.exec(readFileSync("supabase/migrations/20261228084500_complaint_photo_service_columns.sql","utf8"));
    expect((await db.query<{allowed:boolean}>(`select has_table_privilege('service_role','public.complaints','SELECT') allowed`)).rows[0].allowed).toBe(false);
    await db.exec("set role service_role");
    expect((await db.query("select id,source,photo_url,submitted_at from complaints")).rows.length).toBe(3);
    expect((await db.query("select * from pending_complaint_drive_photos(30)")).rows.length).toBe(2);
    await db.exec("reset role");
    const pending=async()=>(await db.query<{drive_id:string}>(`select drive_id from pending_complaint_drive_photos(30)`)).rows.map(x=>x.drive_id).sort();
    expect(await pending()).toEqual([file,second].sort());
    await db.exec(`set role service_role; select record_complaint_photo_failure('${one}','${file}','drive_unavailable'); reset role;`);
    expect(await pending()).toEqual([second]);
    await db.exec(`update complaint_photo_imports set retry_at=now()-interval '1 second';`);
    expect(await pending()).toEqual([file,second].sort());
    const finish=async(id:string,sha:string,p:string)=>(await db.query<{done:boolean}>(`select finish_complaint_photo_archive($1,$2,'image/jpeg',123,$3,$4) as done`,[id,file,sha,p])).rows[0].done;
    expect(await finish(two,hash,path)).toBe(false);
    expect(await finish(one,hash,path)).toBe(true);
    expect(await pending()).toEqual([second]);
    expect(await finish(one,"b".repeat(64),`${one}/${file}/${"b".repeat(64)}.jpg`)).toBe(true);
    await db.exec(`select record_complaint_photo_failure('${one}','${file}','upload_failed');`);
    expect((await db.query("select status,sha256,storage_path from complaint_photo_imports")).rows).toEqual([{status:"archived",sha256:hash,storage_path:path}]);
    expect((await db.query("select photo_url from complaints where id=$1",[one])).rows).toEqual([{photo_url:`https://drive.google.com/open?id=${file}, https://drive.google.com/file/d/${second}/view`}]);
    for(const role of ["anon","authenticated"]){
      expect((await db.query<{allowed:boolean}>(`select has_function_privilege('${role}','public.pending_complaint_drive_photos(integer)','EXECUTE') allowed`)).rows[0].allowed).toBe(false);
      expect((await db.query<{allowed:boolean}>(`select has_table_privilege('${role}','public.complaint_photo_imports','SELECT') allowed`)).rows[0].allowed).toBe(false);
    }
    await db.exec("insert into storage.objects values ('complaint-original-photos'),('other'); set role authenticated;");
    expect((await db.query("select bucket_id from storage.objects")).rows).toEqual([{bucket_id:"other"}]);
    await expect(db.exec("insert into storage.objects values ('complaint-original-photos')")).rejects.toThrow();
    await db.exec("reset role");
    expect((await db.query("select public from storage.buckets")).rows).toEqual([{public:false}]);
  }finally{await db.close();}
},120000);

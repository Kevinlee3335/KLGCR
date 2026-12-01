// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const migration = () => readFileSync("supabase/migrations/20261201040505_checkout_ceiling_wall_confirmed_wording.sql", "utf8");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const admin = id(1), worker = id(2), cleaner = id(3), batch = id(4);
const fileHash = "f1f8dd0d68691c76f95b9709184dd657c8aefa8477839be756d4b1982eb969af";
const importId = "54c85318-2f44-456f-9864-a8e5ffde3809";
let db: PGlite;

const fixture = String.raw`
create schema auth;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
create table public.profiles(id uuid primary key,username text,role text,is_active boolean default true,deleted_at timestamptz);
create type checkout_status as enum('second_inspection','rectification','cleaning','verification','ready_for_occupancy');
create type checkout_defect_status as enum('open','rectified');
create table public.checkout_batches(id uuid primary key,state text);
create table public.blocks(id smallint primary key,code text);
create table public.checkout_rooms(id uuid primary key,reference_no text,block_id smallint,room_no text,
 batch_id uuid,deleted_at timestamptz,batch_archived_at timestamptz,status checkout_status default 'rectification',
 assigned_to uuid,cleaner_id uuid,utmspace_defects text,inspection_notes text,utmspace_pdf_source jsonb,
 created_at timestamptz default now(),updated_at timestamptz default now(),ready_at timestamptz);
create table public.checkout_defects(id uuid primary key,checkout_room_id uuid,description text,
 source text default 'utmspace',status checkout_defect_status default 'open',created_by uuid,
 rectified_by uuid,rectified_at timestamptz,utmspace_source_id text,utmspace_source_key text,
 utmspace_pdf_source jsonb,created_at timestamptz default now());
create table public.checkout_photos(id uuid primary key,checkout_room_id uuid,defect_id uuid,kind text default 'inspection',
 storage_path text,uploaded_by uuid,utmspace_pdf_source jsonb,created_at timestamptz default now());
create table public.checkout_history(id bigint generated always as identity primary key,checkout_room_id uuid,
 actor_id uuid not null,action text,notes text,from_status checkout_status,to_status checkout_status,created_at timestamptz default now());
`;

beforeAll(async () => { db = new PGlite(); await db.exec(fixture); }, 30_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec("truncate checkout_history,checkout_photos,checkout_defects,checkout_rooms,checkout_batches,profiles,blocks;");
  await db.query("insert into profiles(id,username,role) values($1,'kevinlee3335','admin'),($2,'abdullah','maintenance_staff'),($3,'arifin','cleaner')", [admin, worker, cleaner]);
  await db.query("select set_config('app.uid',$1,false)", [admin]);
  await db.query("insert into checkout_batches values($1,'active')", [batch]);
  await db.exec("insert into blocks values(2,'B')");
  // The live cohort has 19 ceiling plus 13 wall findings across 22 rooms.
  for (let room = 0; room < 22; room++) {
    await db.query("insert into checkout_rooms(id,reference_no,block_id,room_no,batch_id,assigned_to,utmspace_pdf_source,inspection_notes) values($1,$2,2,$3,$4,$5,$6,$7)",
      [id(100 + room), `REF-${room}`, `B${101 + room}`, batch, worker,
        { source:"UTMSPACE PDF", fileHash, importId, filename:"Sistem Pemeriksaan Bilik Blok B-271126.pdf", importedAt:"2026-11-30T07:30:15.262911+00:00" }, "Preserve this administrator note"]);
  }
  for (let finding = 0; finding < 32; finding++) {
    const room = finding < 22 ? finding : finding - 22;
    const description = finding < 19 ? "Ceiling dirty" : "Wall dirty";
    const sourceId = `DF-2026-${1000 + finding}`;
    const title = `${description} B${101 + room}`;
    const source = { title, filename:"Sistem Pemeriksaan Bilik Blok B-271126.pdf", sourceId, pageNumber:finding + 1,
      description, inspectionId:`PM-2026-${room}`, originalItem:finding < 19 ? "Kebersihan Siling" : "Kebersihan Dinding",
      originalFinding:"Kotor", sourceStatus:"Baru", reportedDate:"2026-11-27" };
    await db.query("insert into checkout_defects(id,checkout_room_id,description,created_by,utmspace_source_id,utmspace_source_key,utmspace_pdf_source) values($1,$2,$3,$4,$5,$6,$7)",
      [id(1000 + finding), id(100 + room), description, admin, sourceId, `${importId}:${sourceId}`, source]);
    if (finding < 13) await db.query("insert into checkout_photos(id,checkout_room_id,defect_id,storage_path,uploaded_by,utmspace_pdf_source) values($1,$2,$3,$4,$5,$6)",
      [id(2000 + finding), id(100 + room), id(1000 + finding), `original/${finding}.jpg`, admin,
        { title, sourceId, label:"before", filename:source.filename, sourcePage:finding + 1 }]);
  }
  await db.exec("update checkout_rooms r set utmspace_defects=(select string_agg(d.description,E'\\n' order by d.id) from checkout_defects d where d.checkout_room_id=r.id)");
});

async function snapshot() {
  return (await db.query<{snapshot:Record<string, unknown[]>}>(`select jsonb_build_object(
    'rooms',(select jsonb_agg(to_jsonb(r) order by id) from checkout_rooms r),
    'defects',(select jsonb_agg(to_jsonb(d) order by id) from checkout_defects d),
    'photos',(select jsonb_agg(to_jsonb(p) order by id) from checkout_photos p),
    'history',(select coalesce(jsonb_agg(to_jsonb(h) order by id),'[]'::jsonb) from checkout_history h)) snapshot`)).rows[0].snapshot;
}

describe("confirmed ceiling and wall wording correction", () => {
  it("corrects the complete audited cohort and preserves evidence, original source and work state", async () => {
    const before = await snapshot();
    await db.exec(migration());
    const after = await snapshot();
    const roomsBefore = before.rooms as Record<string, unknown>[];
    const roomsAfter = after.rooms as Record<string, unknown>[];
    for (let i = 0; i < roomsBefore.length; i++) {
      const {utmspace_defects: oldNotes, ...oldRoom} = roomsBefore[i];
      const {utmspace_defects: newNotes, ...newRoom} = roomsAfter[i];
      expect(newRoom).toEqual(oldRoom);
      expect(newNotes).toBe(String(oldNotes).replaceAll("Ceiling dirty", "Ceiling moldy").replaceAll("Wall dirty", "Wall stain"));
    }
    const defectsBefore = before.defects as Record<string, unknown>[];
    const defectsAfter = after.defects as Record<string, unknown>[];
    let ceiling = 0, wall = 0;
    for (let i = 0; i < defectsBefore.length; i++) {
      const {description: oldDescription, utmspace_pdf_source: oldSource, ...oldDefect} = defectsBefore[i];
      const {description: newDescription, utmspace_pdf_source: newSource, ...newDefect} = defectsAfter[i];
      const expected = oldDescription === "Ceiling dirty" ? "Ceiling moldy" : "Wall stain";
      expect(newDescription).toBe(expected);
      expect(newDefect).toEqual(oldDefect);
      const {description: _description, title: oldTitle, ...oldOriginal} = oldSource as Record<string, unknown>;
      const {description: sourceDescription, title: newTitle, ...newOriginal} = newSource as Record<string, unknown>;
      expect(newOriginal).toEqual(oldOriginal);
      expect(sourceDescription).toBe(expected);
      expect(newTitle).toBe(String(oldTitle).replace(String(oldDescription), expected));
      if (expected === "Ceiling moldy") ceiling++; else wall++;
    }
    expect({ceiling,wall}).toEqual({ceiling:19,wall:13});
    const photosBefore = before.photos as Record<string, unknown>[];
    const photosAfter = after.photos as Record<string, unknown>[];
    expect(photosAfter).toHaveLength(13);
    for (let i = 0; i < photosBefore.length; i++) {
      const {utmspace_pdf_source: oldSource, ...oldPhoto} = photosBefore[i];
      const {utmspace_pdf_source: newSource, ...newPhoto} = photosAfter[i];
      expect(newPhoto).toEqual(oldPhoto);
      expect(newSource).toEqual({...oldSource as object, title:String((oldSource as Record<string,unknown>).title).replace("Ceiling dirty", "Ceiling moldy")});
    }
    const history = after.history as {checkout_room_id:string;actor_id:string;action:string;notes:string;from_status:string;to_status:string}[];
    expect(history).toHaveLength(22);
    expect(history.every(h => h.actor_id === admin && h.action === "pdf_wording_corrected" && h.from_status === "rectification" && h.to_status === "rectification")).toBe(true);
    const auditedDefects = history.flatMap(h => JSON.parse(h.notes).defects);
    const auditedPhotos = history.flatMap(h => JSON.parse(h.notes).photos);
    expect(auditedDefects).toHaveLength(32);
    expect(auditedPhotos).toHaveLength(13);
    expect(auditedDefects.map(d => d.before)).toEqual(expect.arrayContaining(defectsBefore));
    expect(auditedPhotos.map(p => p.before)).toEqual(expect.arrayContaining(photosBefore));
    // Running the repair again must not duplicate history or touch any row.
    await db.exec(migration());
    expect(await snapshot()).toEqual(after);
  });

  it("preserves custom titles, null or absent titles, and custom photo captions", async () => {
    await db.query("update checkout_defects set utmspace_pdf_source=jsonb_set(utmspace_pdf_source,'{title}',to_jsonb('Custom maintenance caption'::text)) where id=$1", [id(1000)]);
    await db.query("update checkout_defects set utmspace_pdf_source=utmspace_pdf_source-'title' where id=$1", [id(1001)]);
    await db.query("update checkout_defects set utmspace_pdf_source=jsonb_set(utmspace_pdf_source,'{title}','null'::jsonb) where id=$1", [id(1002)]);
    await db.query("update checkout_photos set utmspace_pdf_source=jsonb_set(utmspace_pdf_source,'{title}',to_jsonb('Reviewed close-up'::text)) where id=$1", [id(2003)]);
    const before = await snapshot();
    await db.exec(migration());
    const after = await snapshot();
    const oldDefects = before.defects as {id:string;utmspace_pdf_source:Record<string,unknown>}[];
    const newDefects = after.defects as {id:string;utmspace_pdf_source:Record<string,unknown>}[];
    for (const defectId of [id(1000),id(1001),id(1002)]) {
      const old = oldDefects.find(d => d.id === defectId)!.utmspace_pdf_source;
      const next = newDefects.find(d => d.id === defectId)!.utmspace_pdf_source;
      expect(next).not.toBeNull();
      expect(next).toEqual({...old,description:"Ceiling moldy"});
    }
    const oldPhotos = before.photos as {id:string;utmspace_pdf_source:unknown}[];
    const newPhotos = after.photos as {id:string;utmspace_pdf_source:unknown}[];
    for (const photoId of [id(2000),id(2001),id(2002),id(2003)]) {
      expect(newPhotos.find(p => p.id === photoId)).toEqual(oldPhotos.find(p => p.id === photoId));
    }
  });

  it("only rewrites photograph captions linked to the same defect, room and original source", async () => {
    // A matching caption alone cannot associate historical evidence with this finding.
    await db.query(`insert into checkout_photos(id,checkout_room_id,defect_id,storage_path,uploaded_by,utmspace_pdf_source)
      select $1,checkout_room_id,defect_id,'wrong-source.jpg',uploaded_by,
        jsonb_set(utmspace_pdf_source,'{sourceId}',to_jsonb('OTHER-SOURCE'::text)) from checkout_photos where id=$2`, [id(3000),id(2000)]);
    await db.query(`insert into checkout_photos(id,checkout_room_id,defect_id,storage_path,uploaded_by,utmspace_pdf_source)
      select $1,$2,defect_id,'wrong-room.jpg',uploaded_by,utmspace_pdf_source from checkout_photos where id=$3`, [id(3001),id(101),id(2000)]);
    await db.query(`insert into checkout_photos(id,checkout_room_id,defect_id,storage_path,uploaded_by,utmspace_pdf_source)
      select $1,checkout_room_id,null,'unlinked.jpg',uploaded_by,utmspace_pdf_source from checkout_photos where id=$2`, [id(3002),id(2000)]);
    const before = (await snapshot()).photos as {id:string}[];
    await db.exec(migration());
    const after = (await snapshot()).photos as {id:string}[];
    for (const photoId of [id(3000),id(3001),id(3002)]) {
      expect(after.find(photo => photo.id === photoId)).toEqual(before.find(photo => photo.id === photoId));
    }
    const audit = (await db.query<{n:number}>("select sum(jsonb_array_length(notes::jsonb->'photos'))::int n from checkout_history")).rows[0];
    expect(audit.n).toBe(13);
  });

  it.each([
    ["a changed English description", "update checkout_defects set description='Ceiling leaking' where id='00000000-0000-4000-8000-000000001000'", /plan changed/],
    ["a changed original finding", "update checkout_defects set utmspace_pdf_source=jsonb_set(utmspace_pdf_source,'{originalFinding}',to_jsonb('Bocor'::text)) where id='00000000-0000-4000-8000-000000001000'", /source changed/],
    ["an archived source room", "update checkout_rooms set batch_archived_at=now() where id='00000000-0000-4000-8000-000000000100'", /plan changed/],
    ["a deleted source room", "update checkout_rooms set deleted_at=now() where id='00000000-0000-4000-8000-000000000100'", /plan changed/],
    ["a closing batch", "update checkout_batches set state='closing'", /active batch/],
    ["an inactive audit identity", "update profiles set is_active=false where username='kevinlee3335'", /Kevin audit identity/],
  ])("rolls back all repair writes for %s", async (_label, change, error) => {
    await db.exec(change);
    const before = await snapshot();
    await expect(db.exec(migration())).rejects.toThrow(error);
    expect(await snapshot()).toEqual(before);
  });

  it("does not touch another source file, archived-only records or already revised descriptions", async () => {
    await db.exec("update checkout_rooms set batch_archived_at=now()");
    const before = await snapshot();
    await db.exec(migration());
    expect(await snapshot()).toEqual(before);
    await db.exec("update checkout_rooms set batch_archived_at=null,utmspace_pdf_source=jsonb_set(utmspace_pdf_source,'{fileHash}',to_jsonb('different-file'::text))");
    const otherImport = await snapshot();
    await db.exec(migration());
    expect(await snapshot()).toEqual(otherImport);
  });

  it("identifies the reviewed source by file content even when its generated import identity changes", async () => {
    await db.exec("update checkout_rooms set utmspace_pdf_source=jsonb_set(utmspace_pdf_source,'{importId}',to_jsonb('replacement-generated-identity'::text))");
    await db.exec(migration());
    expect((await db.query("select count(*)::int n from checkout_defects where description in ('Ceiling dirty','Wall dirty')")).rows[0]).toEqual({n:0});
    expect((await db.query("select count(*)::int n from checkout_history where action='pdf_wording_corrected'")).rows[0]).toEqual({n:22});
    expect((await db.query("select distinct utmspace_pdf_source->>'importId' import_id from checkout_rooms")).rows).toEqual([{import_id:"replacement-generated-identity"}]);
  });
});

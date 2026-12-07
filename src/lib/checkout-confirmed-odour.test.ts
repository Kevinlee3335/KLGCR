// @vitest-environment node
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {it,expect} from 'vitest';
import {checkoutResponsibilityFixture} from '@/test/checkout-responsibility-fixture';
import {checkoutProgress,isRepairDefect} from './checkouts';
import {checkoutStaffDefects,checkoutStaffNotes} from './checkout-staff-view';
import {hasOnlyNonRepairCheckoutNotes} from './checkout-work-scope';
const migration=readFileSync('supabase/migrations/20261207044049_checkout_confirmed_odour_cleaner_handover.sql','utf8');
it('keeps accepted odours pending for Cleaner across staff views, handover and counts',()=>{
 const odour={description:'Room musty smell',work_scope:'housekeeping',status:'open'};
 const repair={description:'Wall damp',work_scope:'maintenance',status:'rectified'};
 expect(checkoutProgress([odour,repair])).toEqual({total:1,completed:1,remaining:0,percent:100});
 expect(checkoutStaffDefects([odour,repair],'maintenance_staff')).toEqual([repair]);
 expect(checkoutStaffDefects([odour,repair],'cleaner')).toEqual([odour,repair]);
 expect(checkoutStaffNotes(odour.description,'maintenance_staff',[odour])).toBeNull();
 expect(checkoutStaffNotes(odour.description,'cleaner',[odour])).toBe(odour.description);
 expect(hasOnlyNonRepairCheckoutNotes(odour.description,[odour])).toBe(true);
 for(const work_scope of [undefined,'maintenance','unknown']) expect(isRepairDefect({...odour,work_scope})).toBe(true);
});
it('reopens exactly the two accepted reports, retains evidence and audits, survives reclassification and is idempotent',async()=>{
 const db=new PGlite();
 try {
 await db.exec(checkoutResponsibilityFixture);
 await db.exec(readFileSync('supabase/migrations/20261123081202_checkout_batches_reports.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261130074555_checkout_cleaning_only_routing.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261201044444_checkout_furniture_responsibility_scope.sql','utf8'));
 await db.exec('alter table checkout_defects add column utmspace_source_id text');
 const actor='00000000-0000-4000-8000-000000000001';
 const plan=[['cf942d11-5e84-41b0-93e3-d591f713c46c','A724','806b4f49-3c48-43c8-9019-db2dc1a55482','Room bad smell','DF-2026-1177'],['a9920ef3-9477-414c-b59b-bb3df0628475','A706','99aa1e0d-c0c4-4672-863b-338b8080cd0a','Room musty smell','DF-2026-1226']];
 for(const [roomId,room,defectId,description,sourceId] of plan){
 await db.query("insert into checkout_rooms(id,block_id,room_no,status,created_by,inspection_notes) values($1,1,$2,'verification',$3,$4)",[roomId,room,actor,'7 Dec 2026 — Kevin: room odour accepted as Maintenance done; Cleaner to clean. Awaiting Mary to assign Cleaner; no Cleaner assigned.']);
 await db.query("insert into checkout_defects(id,checkout_room_id,description,status,source,utmspace_source_id,utmspace_pdf_source,rectified_by,rectified_at) values($1,$2,$3,'rectified','utmspace',$4,$5::jsonb,$6,now())",[defectId,roomId,description,sourceId,JSON.stringify({sourceId,originalItem:'Bau Pengudaraan',originalFinding:'Original odour',title:description+' '+room,description}),actor]);
 }
 await db.query("update checkout_rooms set status='cleaning',cleaner_id=$1 where room_no='A724'",['00000000-0000-4000-8000-000000000003']);
 await db.exec(migration);
 const findings=(await db.query<{status:string;work_scope:string;rectified_at:null;rectified_by:null;utmspace_pdf_source:{originalFinding:string}}>('select * from checkout_defects')).rows;
 expect(findings).toHaveLength(2);
 for(const d of findings){expect(d).toMatchObject({status:'open',work_scope:'housekeeping',rectified_at:null,rectified_by:null});expect(d.utmspace_pdf_source.originalFinding).toBe('Original odour');}
 expect((await db.query('select room_no,status,cleaner_id from checkout_rooms order by room_no')).rows).toEqual([{room_no:'A706',status:'verification',cleaner_id:null},{room_no:'A724',status:'cleaning',cleaner_id:'00000000-0000-4000-8000-000000000003'}]);
 await db.exec(migration);
 expect((await db.query<{n:number}>('select count(*)::int n from checkout_history')).rows[0].n).toBe(2);
 await db.exec('update checkout_defects set description=description');
 expect((await db.query<{work_scope:string}>('select work_scope from checkout_defects')).rows.map(d=>d.work_scope)).toEqual(['housekeeping','housekeeping']);
 const other=(await db.query<{s:{work_scope:string}}>("select checkout_derive_defect_scope('A','A999','Room bad smell','utmspace',$1::jsonb,null) s",[JSON.stringify({sourceId:'DF-2026-1177',originalItem:'Bau Pengudaraan',cleanerHandover:{decision:'kevin-2026-12-07-odour-cleaning'}})])).rows[0];
 expect(other.s.work_scope).toBe('maintenance');
 } finally {await db.close();}
},30000);

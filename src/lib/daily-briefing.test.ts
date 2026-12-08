import {checkoutSummaryRouteAllowed} from './checkout-summary-access';
import {gymRouteAllowed} from './gym-patrol';
import {describe,it,expect} from 'vitest';
import {briefingDate,checkoutBriefingCounts,roomKey,type BriefingRoom} from './daily-briefing';
const room=(id:string,changes:Partial<BriefingRoom>={}):BriefingRoom=>({id,block_id:1,room_no:id,status:'rectification',assigned_to:'staff-a',cleaner_id:null,checkout_defects:[{description:'Socket damaged',status:'open',work_scope:'maintenance'}],...changes});
describe('Daily Briefing business counts',()=>{
 it('uses the Malaysia calendar boundary',()=>{expect(briefingDate(new Date('2026-12-08T15:59:59Z'))).toBe('2026-12-08');expect(briefingDate(new Date('2026-12-08T16:00:00Z'))).toBe('2026-12-09');});
 it('counts distinct rooms, excluding housekeeping/references/rectified work',()=>{
  const rooms=[room('101'),room('101'),room('102',{checkout_defects:[{description:'Cobwebs on ceiling',status:'open',work_scope:'housekeeping'}]}),room('103',{checkout_defects:[{description:'Chair missing',status:'open',work_scope:'utmspace_reference'}]}),room('104',{checkout_defects:[{description:'Socket damaged',status:'rectified',work_scope:'maintenance'}]}),room('105',{status:'ready_for_occupancy'})];
  expect(checkoutBriefingCounts(rooms,'maintenance_staff','staff-a')).toEqual({repair:1,cleaning:0,ready:1});
 });
 it('keeps own assignment and excludes completed cleaning awaiting verification',()=>{
  const rooms=[room('101',{assigned_to:'other'}),room('102',{status:'cleaning',cleaner_id:'cleaner-a',checkout_defects:[]}),room('103',{status:'cleaning',cleaner_id:'other',checkout_defects:[]}),room('104',{status:'verification',cleaner_id:'cleaner-a',checkout_defects:[]})];
  expect(checkoutBriefingCounts(rooms,'maintenance_staff','staff-a').repair).toBe(0);
  expect(checkoutBriefingCounts(rooms,'cleaner','cleaner-a').cleaning).toBe(1);
  expect(checkoutBriefingCounts(rooms,'admin','admin').cleaning).toBe(2);
 });
 it('keeps blocks separate and normalizes room formatting',()=>{
  expect(roomKey(room('101'))).toBe(roomKey(room('101',{room_no:' A-101 '})));
  expect(roomKey(room('101'))).not.toBe(roomKey(room('101',{block_id:2})));
 });
});

it('allows only the exact briefing endpoint for restricted identities',()=>{for(const allowed of [checkoutSummaryRouteAllowed,gymRouteAllowed]){expect(allowed('/api/daily-briefing')).toBe(true);for(const path of ['/api/daily-briefing/admin','/api/daily-briefing-else','/api/payment-mail','/admin'])expect(allowed(path)).toBe(false);}});

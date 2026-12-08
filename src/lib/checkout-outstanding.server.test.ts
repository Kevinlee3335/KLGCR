// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
import type {Profile} from './types';
const h=vi.hoisted(()=>({filters:[] as [string,unknown[]][],offset:0,fail:false,rows:[] as unknown[]}));
vi.mock('./supabase/server',()=>({createClient:async()=>({from:()=>{
 const q=new Proxy({}, {get(_,method){
  if(method==='then')return (resolve:(v:unknown)=>void)=>resolve({data:h.rows.slice(h.offset,h.offset+500),error:h.fail&&h.offset>=500?{message:'offline'}:null});
  return(...args:unknown[])=>{h.filters.push([String(method),args]);if(method==='range')h.offset=Number(args[0]);return q;};
 }});return q;
}})}));
import {loadOutstandingCheckoutSource} from './checkout-outstanding.server';
beforeEach(()=>{h.filters=[];h.offset=0;h.fail=false;h.rows=[];});
const profile=(role:Profile['role']):Profile=>({id:'own-id',role,username:'worker',full_name:'Worker',is_active:true});
it('uses session ownership and current nondeleted records on every page beyond the API limit',async()=>{
 h.rows=Array.from({length:1002},(_,id)=>({id}));
 expect(await loadOutstandingCheckoutSource(profile('cleaner'))).toHaveLength(1002);
 expect(h.filters.filter(([m])=>m==='range')).toEqual([['range',[0,499]],['range',[500,999]],['range',[1000,1499]]]);
 expect(h.filters.filter(([m])=>m==='eq')).toEqual(Array(3).fill(['eq',['cleaner_id','own-id']]));
 expect(h.filters).toContainEqual(['is',['deleted_at',null]]);expect(h.filters).toContainEqual(['is',['batch_archived_at',null]]);
});
it('scopes Maintenance to its own assigned rooms',async()=>{
 await loadOutstandingCheckoutSource(profile('maintenance_staff'));expect(h.filters).toContainEqual(['eq',['assigned_to','own-id']]);
});
it('discards partial counts after a later-page failure',async()=>{
 h.rows=Array(501).fill({id:'room'});h.fail=true;
 await expect(loadOutstandingCheckoutSource(profile('admin'))).rejects.toThrow('Unable to load');
});
it('refuses restricted external roles',async()=>{
 await expect(loadOutstandingCheckoutSource(profile('checkout_viewer'))).rejects.toThrow('Access denied');
});

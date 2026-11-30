import {cleanup,render} from '@testing-library/react';
import type {ReactNode} from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({rows:[] as Record<string,unknown>[],inspector:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireCheckoutInspector:async()=>({role:'admin'})}));
vi.mock('@/components/app-shell',()=>({AppShell:({children}:{children:ReactNode})=><main>{children}</main>}));
vi.mock('@/components/checkout-ab-inspector',()=>({CheckoutABInspector:(props:unknown)=>{state.inspector(props);return null;}}));
vi.mock('@/lib/checkout-inspection',()=>({inspectionRepairKeys:()=>[]}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({from:()=>{
 let rows=[...state.rows];
 const q={
  select:()=>q,
  in:(field:string,values:string[])=>{expect(field).toBe("blocks.code");rows=rows.filter(row=>values.includes((row.blocks as {code:string}|null)?.code ?? ""));return q;},
  is:(field:string,value:unknown)=>{rows=rows.filter(row=>row[field]===value);return q;},
  not:(field:string,_operator:string,value:unknown)=>{rows=rows.filter(row=>row[field]!==value);return q;},
  order:()=>q,
  range:async(first:number,last:number)=>({data:rows.slice(first,last+1),error:null}),
 };
 return q;
}})}));
import Page from './page';

beforeEach(()=>{state.rows=[];state.inspector.mockClear();});
afterEach(cleanup);

it.each(['AB','CD'])('loads only current %s inspections while keeping archived rows stored',async blocks=>{
 const b=blocks[0];
 const archived={blocks:{code:b},id:'old',deleted_at:null,batch_archived_at:'2026-11-26T04:00:00Z',created_at:'2026-11-20T03:00:00Z',status:'ready_for_occupancy',inspection_checklist:{id:'old',b,ph:{},...(blocks==='AB'?{items:Array.from({length:5},()=>[{},{}])}:{it:{}})},checkout_defects:[]};
 const current={...archived,id:'new',batch_archived_at:null,inspection_checklist:{id:'new',b,ph:{},...(blocks==='AB'?{items:Array.from({length:5},()=>[{},{}])}:{it:{}})}};
 state.rows=[archived,current,{...current,id:'other-block',blocks:{code:blocks==='CD'?'A':'D'},inspection_checklist:{b:blocks==='CD'?'A':'D'}},{...current,id:'deleted',deleted_at:'2026-11-26T05:00:00Z'}];
 render(await Page({searchParams:Promise.resolve({blocks})}));
 expect(state.inspector.mock.calls.at(-1)![0].initialInspections.map((r:{checkoutId:string})=>r.checkoutId)).toEqual(['new']);
 expect(state.rows).toHaveLength(4);
});

it('passes an empty snapshot immediately after the last batch has closed',async()=>{
 state.rows=[{blocks:{code:'A'},id:'old',deleted_at:null,batch_archived_at:'2026-11-26T04:00:00Z',inspection_checklist:{id:'old',b:'A'},checkout_defects:[]}];
 render(await Page({searchParams:Promise.resolve({})}));
 expect(state.inspector.mock.calls.at(-1)![0]).toMatchObject({initialInspections:[],loadError:false});
});

function pdfRoom(index:number,b='B'){
 const roomNo=String(index<32?201+index:301+index-32);
 return {id:`room-${index}`,status:'rectification',room_no:roomNo,blocks:{code:b},created_at:'2026-11-30T03:00:00Z',
  deleted_at:null,batch_archived_at:null,inspection_checklist:null,
  utmspace_pdf_source:{source:'UTMSPACE PDF',filename:'report.pdf'},
  checkout_defects:Array.from({length:index<23?6:5},(_,i)=>({id:`defect-${index}-${i}`,description:`Original finding ${i}`,
   status:i===0?'rectified':'open',utmspace_source_id:`DF-2026-${index}-${i}`,
   utmspace_pdf_source:{originalItem:i===0?'Kipas':'Unknown item',reportedDate:'2026-11-20'}})),
 };
}

it('includes all 50 current PDF rooms and 273 findings without manufacturing full inspections',async()=>{
 const source=Array.from({length:50},(_,i)=>pdfRoom(i));
 state.rows=[...source,{...pdfRoom(51),id:'archived',batch_archived_at:'2026-11-29T01:00:00Z'},
  {...pdfRoom(52),id:'deleted',deleted_at:'2026-11-30T01:00:00Z'},pdfRoom(53,'C')];
 const before=structuredClone(state.rows);
 render(await Page({searchParams:Promise.resolve({})}));
 const props=state.inspector.mock.calls.at(-1)![0];
 expect(props.initialInspections).toEqual([]);
 expect(props.importedReports).toHaveLength(50);
 expect(props.importedReports.flatMap((r:{defects:unknown[]})=>r.defects)).toHaveLength(273);
 expect(props.importedReports[0]).toMatchObject({roomNo:'B201',block:'B',reportedDate:'2026-11-20',
  defects:[expect.objectContaining({id:'defect-0-0',description:'Original finding 0',status:'rectified'}),
   ...Array.from({length:5},()=>expect.any(Object))]});
 expect(state.rows).toEqual(before);
});

it.each(['AB','CD'])('passes imported reports separately from genuine %s checks and clears both on batch closure',async blocks=>{
 const b=blocks[0];
 state.rows=[pdfRoom(0,b),{...pdfRoom(1,b),utmspace_pdf_source:null,inspection_checklist:blocks==='AB'
  ?{id:'manual',b,room:`${b}202`,items:Array.from({length:5},()=>[{},{}])}
  :{id:'manual',b,room:'202',it:{},ph:{}}}];
 render(await Page({searchParams:Promise.resolve({blocks})}));
 let props=state.inspector.mock.calls.at(-1)![0];
 expect(props.initialInspections).toHaveLength(1);expect(props.importedReports).toHaveLength(1);
 expect(props.importedReports[0].block).toBe(b);
 state.rows=state.rows.map(row=>({...row,batch_archived_at:'2026-11-30T04:00:00Z'}));
 render(await Page({searchParams:Promise.resolve({blocks})}));
 props=state.inspector.mock.calls.at(-1)![0];
 expect(props.initialInspections).toEqual([]);expect(props.importedReports).toEqual([]);
});

it('retains PDF source alongside an actual checklist on the same room row',async()=>{
 const source={...pdfRoom(0),inspection_checklist:{id:'manual',b:'B',room:'B201',items:Array.from({length:5},()=>[{},{}])}};
 state.rows=[source];
 render(await Page({searchParams:Promise.resolve({})}));
 const props=state.inspector.mock.calls.at(-1)![0];
 expect(props.initialInspections).toHaveLength(1);expect(props.importedReports).toHaveLength(1);
 expect(props.initialInspections[0].checkoutId).toBe(source.id);
 expect(props.importedReports[0].checkoutId).toBe(source.id);
});

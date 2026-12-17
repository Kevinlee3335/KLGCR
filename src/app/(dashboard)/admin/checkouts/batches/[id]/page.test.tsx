import {render,screen} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import Page from './page';
import type {BatchSnapshot} from '@/lib/checkout-batches';

const mocks=vi.hoisted(()=>({requireRole:vi.fn(),createClient:vi.fn(),loadCheckoutBatch:vi.fn(),signEvidencePhotos:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireRole:mocks.requireRole}));
vi.mock('@/lib/supabase/server',()=>({createClient:mocks.createClient}));
vi.mock('@/lib/checkout-batches.server',()=>({loadCheckoutBatch:mocks.loadCheckoutBatch}));
vi.mock('@/lib/evidence-urls',()=>({signEvidencePhotos:mocks.signEvidencePhotos}));
vi.mock('@/components/app-shell',()=>({AppShell:({children}:{children:React.ReactNode})=><main>{children}</main>}));
vi.mock('@/components/checkout-batch-close',()=>({CheckoutBatchClose:()=>null}));
vi.mock('./actions',()=>({returnBatchMaterial:vi.fn()}));

const batchId='00000000-0000-4000-8000-000000000001';
function snapshot(scoped=true):BatchSnapshot{
 return {version:1,batch:{id:batchId,batch_no:'COB-2026-0001',name:'Archived source',state:'closed',started_at:'2026-11-30T04:00:00Z',closed_at:'2026-12-01T04:00:00Z',summary_document_id:'s',details_document_id:'d'},
  rooms:[{id:'r',reference_no:'COR-B101',room_no:'B101',block:'B',status:'ready_for_occupancy',created_at:'2026-11-30T04:00:00Z',ready_at:'2026-12-01T04:00:00Z',deleted_at:null,maintenance_name:'Maintenance',cleaner_name:'Cleaner',inspection_checklist:null,utmspace_defects:'Wall stain\nWardrobe moldy'}],
  defects:[{id:'our-defect',checkout_room_id:'r',description:'Wall stain',status:'rectified',source:'utmspace',work_scope:'maintenance'},
   {id:'utm-defect',checkout_room_id:'r',description:'Wardrobe moldy',status:'open',source:'utmspace',...(scoped?{work_scope:'utmspace_reference'}:{}),utmspace_pdf_source:{title:'Original wardrobe finding B101',sourceId:'DF-2026-0001',originalItem:'Almari',originalFinding:'kulat',work_scope:'utmspace_reference'}}],
  photos:[{id:'source-photo',checkout_room_id:'r',defect_id:'utm-defect',kind:'inspection',storage_path:'original-evidence.jpg',utmspace_pdf_source:{title:'Original wardrobe evidence B101',sourceId:'DF-2026-0001'}}],history:[],painting:[],requests:[],request_items:[],decisions:[],issues:[],stockouts:[],returns:[]};
}
beforeEach(()=>{
 vi.clearAllMocks();mocks.requireRole.mockResolvedValue({role:'management_viewer'});mocks.createClient.mockResolvedValue({});
 mocks.signEvidencePhotos.mockImplementation(async(_db,_bucket,photos)=>photos.map((photo:{id:string})=>({...photo,url:'https://evidence.example/'+photo.id})));
});

it('keeps scoped UTM findings in a separate source disclosure and retains all original evidence',async()=>{
 const source=snapshot(),original=JSON.stringify(source);mocks.loadCheckoutBatch.mockResolvedValue(source);
 render(await Page({params:Promise.resolve({id:batchId}),searchParams:Promise.resolve({room:'r'})}));
 const reference=screen.getByText('Original wardrobe finding B101').closest('details')!;
 expect(reference.querySelector('summary')).toHaveTextContent('Original UTMSPACE reference findings');
 expect(reference.open).toBe(false);expect(screen.getByText('Wall stain').closest('details')).toBeNull();
 expect(screen.getByText('repair rooms · 1 defects')).toBeInTheDocument();
 expect(screen.getByRole('img')).toHaveAttribute('src','https://evidence.example/source-photo');
 expect(mocks.signEvidencePhotos.mock.calls[0][2]).toHaveLength(1);
 expect(JSON.stringify(source)).toBe(original);
});

it('does not reinterpret an older snapshot from current ownership or provenance-only scope',async()=>{
 const source=snapshot(false),original=JSON.stringify(source);mocks.loadCheckoutBatch.mockResolvedValue(source);
 render(await Page({params:Promise.resolve({id:batchId}),searchParams:Promise.resolve({room:'r'})}));
 expect(screen.getByText('Original wardrobe finding B101').closest('details')).toBeNull();
 expect(screen.queryByText(/Original UTMSPACE reference findings/)).toBeNull();
 expect(screen.getByText('repair rooms · 2 defects')).toBeInTheDocument();
 expect(JSON.stringify(source)).toBe(original);
});

it('keeps historical occupied-room exceptions and skipped findings distinct from actual completed cleaning',async()=>{
 const source=snapshot(),room=source.rooms[0];
 room.occupancy_exception="UTMSPACE placed a tenant in the room on 17/12/2026. Cleaning was not performed.";
 source.defects.push({id:'skipped-cleaner',checkout_room_id:'r',description:'Room smelly A706',status:'open',source:'utmspace',work_scope:'housekeeping',utmspace_pdf_source:{occupancyException:true}});
 mocks.loadCheckoutBatch.mockResolvedValue(source);
 render(await Page({params:Promise.resolve({id:batchId}),searchParams:Promise.resolve({room:'r'})}));
 expect(screen.getByText(room.occupancy_exception)).toBeInTheDocument();
 expect(screen.getByText('Cleaning not performed — already occupied')).toBeInTheDocument();
 const skipped=screen.getByText('Room smelly A706').parentElement!;
 expect(skipped).toHaveTextContent('Not performed — already occupied');
 expect(skipped).not.toHaveTextContent('Done by');
});

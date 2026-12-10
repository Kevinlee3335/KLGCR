// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { archivedPurchaseOrderPdf } from './archive';
import type { PurchaseOrder } from './schema';

const {createAdminClient,purchaseOrderPdf}=vi.hoisted(()=>({createAdminClient:vi.fn(),purchaseOrderPdf:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient}));
vi.mock('./pdf',()=>({purchaseOrderPdf}));
const order:PurchaseOrder={id:'po',revision:2,po_no:'TEST',order_date:'2026-12-10',requested_by:'Long requester name',approved_by:'James',requested_date:'',approved_date:'',created_at:'2026-12-10T03:00:00Z',items:[]};
const corrected=new Uint8Array([1,2,3]),legacy=new Uint8Array([4,5,6]);
let archive:Map<string,Uint8Array>,download:ReturnType<typeof vi.fn>,upload:ReturnType<typeof vi.fn>;
beforeEach(()=>{
  vi.resetAllMocks();archive=new Map();
  download=vi.fn(async(key:string)=>({data:archive.has(key)?new Blob([new Uint8Array(archive.get(key)!).buffer]):null}));
  upload=vi.fn(async(key:string,bytes:Uint8Array)=>{archive.set(key,bytes);return {error:null};});
  const query={select:vi.fn().mockReturnThis(),in:vi.fn().mockResolvedValue({data:[],error:null})};
  createAdminClient.mockReturnValue({storage:{from:vi.fn().mockReturnValue({download,upload})},from:vi.fn().mockReturnValue(query)});
  purchaseOrderPdf.mockResolvedValue(corrected);
});
it('gives draft previews a new cache key while keeping the old archive and reuses corrected bytes',async()=>{
  download.mockImplementation(async(key:string)=>({data:key.includes('v7-balance')?new Blob([legacy]):archive.has(key)?new Blob([new Uint8Array(archive.get(key)!).buffer]):null}));
  expect(await archivedPurchaseOrderPdf(order)).toEqual(corrected);
  expect(upload.mock.calls[0][0]).toContain('v8-name-wrap-balance.pdf');
  expect(await archivedPurchaseOrderPdf(order)).toEqual(corrected);
  expect(purchaseOrderPdf).toHaveBeenCalledTimes(1);
  expect(upload).toHaveBeenCalledTimes(1);
});
it('keeps the original bytes for an already approved archived PO',async()=>{
  download.mockImplementation(async(key:string)=>({data:key.includes('v7-balance')?new Blob([legacy]):null}));
  expect(await archivedPurchaseOrderPdf({...order,approved_at:'2026-12-10T04:00:00Z'})).toEqual(legacy);
  expect(upload).not.toHaveBeenCalled();expect(purchaseOrderPdf).not.toHaveBeenCalled();
});
it('uses the corrected layout for a future approval with no existing signed archive',async()=>{
  expect(await archivedPurchaseOrderPdf({...order,approved_at:'2026-12-10T05:00:00Z'})).toEqual(corrected);
  expect(upload.mock.calls[0][0]).toContain('v8-name-wrap-balance.pdf');
});

// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {createClient} from '@supabase/supabase-js';
vi.mock('@/lib/supabase/server',()=>({createClient:vi.fn()}));
import {loadSupplierFolderCounts, supplierMailDayWindow} from './queries';
it('switches dashboard mail days at Malaysia midnight, including year boundaries',()=>{
 expect(supplierMailDayWindow(new Date('2026-10-27T15:59:59Z'))).toEqual({start:'2026-10-26T16:00:00.000Z',end:'2026-10-27T16:00:00.000Z'});
 expect(supplierMailDayWindow(new Date('2026-10-27T16:00:00Z'))).toEqual({start:'2026-10-27T16:00:00.000Z',end:'2026-10-28T16:00:00.000Z'});
 expect(supplierMailDayWindow(new Date('2026-12-31T16:00:00Z'))).toEqual({start:'2026-12-31T16:00:00.000Z',end:'2027-01-01T16:00:00.000Z'});
});

it('requests one folder summary for the configured companies and keeps a zero-document company', async () => {
  const companies = [{id:'new-supplier', name:'New Supplier'}, {id:'mfe', name:'MFE'}];
  const counts = {mfe:{Invoice:1001}};
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(companies))
    .mockResolvedValueOnce(Response.json(counts));
  const db = createClient('https://suppliers.example', 'test', {global:{fetch}});
  expect(await loadSupplierFolderCounts(db)).toEqual({companies,counts});
  expect(fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    '/rest/v1/supplier_mail_suppliers', '/rest/v1/rpc/supplier_document_folder_counts',
  ]);
  expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({p_companies:['new-supplier','mfe']});
});

it('preserves the archive links when counts are unavailable, and skips empty registries', async () => {
  const companies = [{id:'mfe', name:'MFE'}];
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(companies))
    .mockResolvedValueOnce(Response.json({message:'Denied'}, {status:403}))
    .mockResolvedValueOnce(Response.json([]));
  const db = createClient('https://suppliers.example', 'test', {global:{fetch}});
  expect(await loadSupplierFolderCounts(db)).toEqual({companies,counts:null});
  expect(await loadSupplierFolderCounts(db)).toEqual({companies:[],counts:{}});
  expect(fetch).toHaveBeenCalledTimes(3);
});

// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
vi.mock('./supabase/admin',()=>({createAdminClient:vi.fn()}));
import {cachedPaymentEvidencePdf} from './payment-evidence-cache';
const a='a'.repeat(64),b='b'.repeat(64);
const rpc=vi.fn(),download=vi.fn(),upload=vi.fn(),build=vi.fn();
const db={rpc,storage:{from:vi.fn(()=>({download,upload}))}} as unknown as Parameters<typeof cachedPaymentEvidencePdf>[1];
const input=()=>({kind:'membership' as const,month:'2026-12',scope:'live',rows:[],build});
afterEach(()=>vi.unstubAllEnvs());
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv('VERCEL_GIT_COMMIT_SHA','test-release');rpc.mockResolvedValue({data:a});download.mockResolvedValue({error:{status:404}});upload.mockResolvedValue({data:{}});build.mockResolvedValue(Buffer.from('%PDF-fresh-evidence'));});
it('returns a private saved PDF without rendering/downloading all source evidence again',async()=>{
 download.mockResolvedValue({data:new Blob(['%PDF-saved-evidence'])});expect((await cachedPaymentEvidencePdf(input(),db)).toString()).toBe('%PDF-saved-evidence');expect(build).not.toHaveBeenCalled();expect(upload).not.toHaveBeenCalled();expect(rpc).toHaveBeenCalledTimes(2);expect(db!.storage.from).toHaveBeenCalledWith('gym-payment-evidence');expect(download.mock.calls[0][0]).toMatch(/^previews\/v2\/membership\/2026-12\/[a-f0-9]{64}\.pdf$/);
});
it('archives only a complete freshly built PDF with overwrite disabled',async()=>{
 expect((await cachedPaymentEvidencePdf(input(),db)).toString()).toBe('%PDF-fresh-evidence');expect(upload).toHaveBeenCalledWith(expect.any(String),Buffer.from('%PDF-fresh-evidence'),{contentType:'application/pdf',upsert:false});
});
it('changes the cache identity when source fingerprint, report scope or deployment changes',async()=>{
 await cachedPaymentEvidencePdf(input(),db);const first=download.mock.calls[0][0];
 rpc.mockResolvedValue({data:b});await cachedPaymentEvidencePdf(input(),db);expect(download.mock.calls[1][0]).not.toBe(first);
 await cachedPaymentEvidencePdf({...input(),scope:'saved:report'},db);expect(download.mock.calls[2][0]).not.toBe(download.mock.calls[1][0]);
 vi.stubEnv('VERCEL_GIT_COMMIT_SHA','another-release');try{await cachedPaymentEvidencePdf(input(),db);expect(download.mock.calls[3][0]).not.toBe(download.mock.calls[1][0]);}finally{vi.unstubAllEnvs();}
});
it('does not serve cached bytes if records or source objects changed during the read',async()=>{
 download.mockResolvedValue({data:new Blob(['%PDF-saved'])});rpc.mockResolvedValueOnce({data:a}).mockResolvedValueOnce({data:b});await expect(cachedPaymentEvidencePdf(input(),db)).rejects.toThrow('changed');expect(upload).not.toHaveBeenCalled();
});
it('never publishes a fresh PDF if the source snapshot changed during rendering',async()=>{
 rpc.mockResolvedValueOnce({data:a}).mockResolvedValueOnce({data:b});await expect(cachedPaymentEvidencePdf(input(),db)).rejects.toThrow('changed');expect(upload).not.toHaveBeenCalled();
});
it('falls back to current evidence rendering rather than an unverifiable stale file when fingerprint RPC is unavailable',async()=>{
 rpc.mockResolvedValue({error:{message:'unavailable'}});await cachedPaymentEvidencePdf(input(),db);expect(build).toHaveBeenCalledOnce();expect(download).not.toHaveBeenCalled();expect(upload).not.toHaveBeenCalled();
});
it('returns complete fresh bytes when optional cache storage is offline',async()=>{
 download.mockRejectedValue(Error('offline'));upload.mockRejectedValue(Error('offline'));expect((await cachedPaymentEvidencePdf(input(),db)).toString()).toBe('%PDF-fresh-evidence');
});
it('blocks incomplete or failed builds without caching them',async()=>{
 build.mockRejectedValue(Error('proof unavailable'));await expect(cachedPaymentEvidencePdf(input(),db)).rejects.toThrow('proof unavailable');expect(upload).not.toHaveBeenCalled();
 build.mockResolvedValue(Buffer.from('<html>login</html>'));await expect(cachedPaymentEvidencePdf(input(),db)).rejects.toThrow('Invalid payment PDF');expect(upload).not.toHaveBeenCalled();
});
it('coalesces concurrent identical requests while retaining source verification',async()=>{
 let release:(value:Buffer)=>void=()=>{};build.mockReturnValue(new Promise<Buffer>(r=>{release=r;}));
 const first=cachedPaymentEvidencePdf(input(),db),second=cachedPaymentEvidencePdf(input(),db);await vi.waitFor(()=>expect(build).toHaveBeenCalledOnce());release(Buffer.from('%PDF-shared'));expect(await first).toEqual(await second);expect(upload).toHaveBeenCalledOnce();
});
it('treats invalid cached content as a miss and never exposes it',async()=>{
 download.mockResolvedValue({data:new Blob(['not a PDF'])});expect((await cachedPaymentEvidencePdf(input(),db)).toString()).toBe('%PDF-fresh-evidence');
});

it('does not reuse persistent artifacts without a renderer deployment identity',async()=>{
 vi.stubEnv('VERCEL_GIT_COMMIT_SHA','');vi.stubEnv('VERCEL_DEPLOYMENT_ID','');vi.stubEnv('VERCEL_URL','');await cachedPaymentEvidencePdf(input(),db);expect(download).not.toHaveBeenCalled();expect(build).toHaveBeenCalledOnce();
});

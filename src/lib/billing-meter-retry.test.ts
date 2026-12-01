import {afterEach,expect,it,vi} from "vitest";
import {configSchema,defaultBillingConfig} from "./billing-preview";
import fixture from "./billing-preview-fixture.json";
import {retryMissingBillingPhotos} from "./billing-meter-retry";

afterEach(()=>vi.unstubAllGlobals());
function config(){const c=configSchema.parse({...defaultBillingConfig,...fixture});c.utilityAccounts=c.utilityAccounts.slice(0,2);for(const a of c.utilityAccounts)for(const m of a.meters){m.curr=null;m.confirmed=false}return c}
it("reuses saved photos one request at a time, scoped by account and with no photo upload",async()=>{
 const c=config();c.utilityAccounts[0].meters=c.utilityAccounts[0].meters.slice(0,1);c.utilityAccounts[1].meters=c.utilityAccounts[1].meters.slice(0,1);
 c.utilityAccounts[1].meters[0].id=c.utilityAccounts[0].meters[0].id;
 const bodies:Record<string,unknown>[]=[];let inFlight=false;
 vi.stubGlobal("fetch",vi.fn(async(_url:string,init:RequestInit)=>{expect(inFlight).toBe(false);inFlight=true;await Promise.resolve();bodies.push(JSON.parse(String(init.body)));inFlight=false;return Response.json({status:"read",reading:123})}));
 const result=await retryMissingBillingPhotos(c,vi.fn());expect(result.read).toBe(2);
 expect(bodies.map(b=>b.accountId)).toEqual(c.utilityAccounts.map(a=>a.id));
 expect(new Set(bodies.map(b=>b.requestId)).size).toBe(2);expect(JSON.stringify(bodies)).not.toContain("data:image");
});
it("keeps existing numbers including zero, confirmed readings and ineligible accounts",async()=>{
 const c=config();c.utilityAccounts[0].meters[0].curr=0;c.utilityAccounts[0].meters[1].confirmed=true;c.utilityAccounts[1].first="2999-01";
 const provider=vi.fn();vi.stubGlobal("fetch",provider);
 expect((await retryMissingBillingPhotos(c,vi.fn())).total).toBe(0);expect(provider).not.toHaveBeenCalled();
});
it("stops the batch on a system or provider failure while retaining completed progress",async()=>{
 const provider=vi.fn().mockResolvedValueOnce(Response.json({status:"read"})).mockResolvedValueOnce(Response.json({status:"unavailable",errorCode:"budget"}));vi.stubGlobal("fetch",provider);
 const result=await retryMissingBillingPhotos(config(),vi.fn());expect(result).toMatchObject({read:1,done:2,stopped:"System safety allowance reached."});expect(provider).toHaveBeenCalledTimes(2);
});
it("counts unclear photos separately and skips meters without a saved photograph",async()=>{
 const c=config();c.utilityAccounts=c.utilityAccounts.slice(0,1);
 vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(Response.json({status:"manual"})).mockResolvedValueOnce(Response.json({status:"photo_missing"},{status:404})));
 expect(await retryMissingBillingPhotos(c,vi.fn())).toMatchObject({manual:1,skipped:1,done:2,stopped:""});
});
it("halts on a failed connection or access denial without repeating a chargeable request",async()=>{
 const provider=vi.fn().mockRejectedValueOnce(Error("Connection lost"));vi.stubGlobal("fetch",provider);
 await expect(retryMissingBillingPhotos(config(),vi.fn())).rejects.toThrow("Connection lost");expect(provider).toHaveBeenCalledTimes(1);
 provider.mockReset().mockResolvedValueOnce(Response.json({error:"Access denied"},{status:403}));
 await expect(retryMissingBillingPhotos(config(),vi.fn())).rejects.toThrow("Access denied");expect(provider).toHaveBeenCalledTimes(1);
});

// @vitest-environment node
import {afterEach,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({db:vi.fn(),archive:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:mocks.db}));
vi.mock('./official-receipt-archive',()=>({getOfficialReceiptPdf:mocks.archive}));
vi.mock('@/lib/membership-secrets',()=>({openToken:async()=> 'test-token'}));
vi.mock('@/lib/membership',()=>({appOrigin:()=> 'https://example.test',escapeHtml:(s:string)=>s,memberLink:()=> 'https://example.test/manage/test-token'}));
import {deliverMembershipEmails} from './membership-email';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks()});
it.each([[true,false],[false,false],[true,true],[false,true]])('marks Gym member email sent only after gateway confirmation: %s (PDF: %s)',async (accepted,withReceipt)=>{
 mocks.archive.mockReset().mockResolvedValue(Buffer.from('%PDF-issued-original-archive'));
 const writes:{table:string;value:Record<string,unknown>}[]=[];
 const replies=[
 {data:[{id:'mail',member_id:'member',kind:'approved',period_start:'2026-10-01',payment_id:'payment',attempts:0}]},
 {data:{id:'mail'}},
 {data:{id:'member',full_name:'Test Member',email:'member@example.test',status:'active',expires_on:'2026-10-31',token_ciphertext:'test'}},
 {data:{kind:'renewal',status:'approved'}},
 {data:withReceipt?{id:'receipt',receipt_no:'KLGCR/260001',paid_on:'2026-10-29',payer:'Test Member',amount:40,description:'Gym renewal - 2026-10',bank_reference:''}:null},{data:null},{data:[]}
 ];
 mocks.db.mockReturnValue({from(table:string){const q:Record<string,unknown>={};for(const name of ['select','eq','gt','order','limit'])q[name]=()=>q;q.update=(value:Record<string,unknown>)=>{writes.push({table,value});return q};const next=()=>Promise.resolve(replies.shift()||{data:[]});q.single=q.maybeSingle=next;q.then=(resolve:(v:unknown)=>unknown,reject:(v:unknown)=>unknown)=>next().then(resolve,reject);return q}});
 vi.stubEnv('KLGCR_GMAIL_WEB_APP_URL','https://script.google.com/test/exec');vi.stubEnv('KLGCR_GMAIL_WEB_APP_SECRET','test-secret');vi.spyOn(console,'error').mockImplementation(()=>{});
 const fetcher=vi.fn(async(_url:unknown,init:RequestInit)=>{const payload=JSON.parse(String(init.body));if(withReceipt){expect(payload.action).toBe('finance-send');expect(payload.pdfBase64).toBe(Buffer.from('%PDF-issued-original-archive').toString('base64'));expect(payload.html).toContain('Your membership QR code');}return new Response(JSON.stringify(accepted?{ok:true,status:'sent',sender:'klgcr.noreply@gmail.com',to:'member@example.test',key:payload.key}:{ok:false,error:'Unauthorized'}));});vi.stubGlobal('fetch',fetcher);
 expect(await deliverMembershipEmails('member')).toBe(accepted?1:0);
 expect(fetcher).toHaveBeenCalledOnce();expect(writes.at(-1)?.value.status).toBe(accepted?'sent':'pending');
 if(withReceipt){expect(mocks.archive).toHaveBeenCalledOnce();expect(mocks.archive.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]);}
 else expect(mocks.archive).not.toHaveBeenCalled();
});

it.each([
 ['resident','2026-11-30',true,'sent'],
 ['resident','2026-12-31',false,'skipped'],
 ['outsider','2026-11-30',false,'skipped'],
] as const)('preserves legacy Residence reminders and skips old Non Residence rows: %s/%s',async(memberType,expiresOn,shouldSend,finalStatus)=>{
 const writes:{table:string;value:Record<string,unknown>}[]=[];
 const replies=[
  {data:[{id:'reminder',member_id:'member',kind:'reminder',period_start:'2026-12-01',payment_id:null,attempts:0}]},
  {data:{id:'reminder'}},
  {data:{id:'member',full_name:'Test Member',email:'member@example.test',member_type:memberType,status:'active',expires_on:expiresOn,token_ciphertext:'test'}},
  {data:null},
 ];
 mocks.db.mockReturnValue({from(table:string){const q:Record<string,unknown>={};for(const name of ['select','eq','gt','order','limit'])q[name]=()=>q;q.update=(value:Record<string,unknown>)=>{writes.push({table,value});return q};const next=()=>Promise.resolve(replies.shift()||{data:[]});q.single=q.maybeSingle=next;q.then=(resolve:(v:unknown)=>unknown,reject:(v:unknown)=>unknown)=>next().then(resolve,reject);return q}});
 vi.stubEnv('KLGCR_GMAIL_WEB_APP_URL','https://script.google.com/test/exec');vi.stubEnv('KLGCR_GMAIL_WEB_APP_SECRET','test-secret');
 const fetcher=vi.fn(async(_url:unknown,init:RequestInit)=>{
  const payload=JSON.parse(String(init.body));
  expect(payload.subject).toContain('Membership renewal reminder');
  expect(payload.text).toContain('Please renew your membership for 2026-12');
  expect(payload.text).not.toContain('forfeited');
  expect(payload.action).toBeUndefined();
  return Response.json({ok:true});
 });
 vi.stubGlobal('fetch',fetcher);
 expect(await deliverMembershipEmails('member')).toBe(shouldSend?1:0);
 expect(fetcher).toHaveBeenCalledTimes(shouldSend?1:0);
 expect(writes.at(-1)?.value.status).toBe(finalStatus);
});

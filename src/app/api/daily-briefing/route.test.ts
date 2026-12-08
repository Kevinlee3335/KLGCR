// @vitest-environment node
import {beforeEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
const h=vi.hoisted(()=>({profile:null as unknown,loaded:vi.fn(),from:vi.fn(),insert:vi.fn()}));
vi.mock('@/lib/auth',()=>({getSessionProfile:async()=>h.profile}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({from:h.from})}));
vi.mock('@/lib/daily-briefing.server',()=>({loadDailyBriefing:h.loaded}));
import {GET,POST} from './route';
import {briefingDate} from '@/lib/daily-briefing';
const origin='https://klgcr-maintenance-system.vercel.app';
function req(method='GET',suffix='',body:unknown={date:briefingDate()}){return new NextRequest(origin+'/api/daily-briefing'+suffix,{method,headers:{origin,'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});}
beforeEach(()=>{vi.clearAllMocks();h.profile={id:'owner',is_active:true,role:'cleaner'};h.insert.mockResolvedValue({error:null});h.from.mockImplementation(()=>{const q={select:()=>q,eq:()=>q,is:()=>q,maybeSingle:async()=>({data:{id:'owner'},error:null}),insert:h.insert};return q;});h.loaded.mockResolvedValue({owner:'owner',sections:[]});});
it('requires authentication before source reads or daily writes',async()=>{h.profile=null;expect((await GET(req())).status).toBe(401);expect((await POST(req('POST'))).status).toBe(401);expect(h.from).not.toHaveBeenCalled();});
it('refuses disabled/deleted profiles before reading work',async()=>{h.from.mockReturnValue({select(){return this;},eq(){return this;},is(){return this;},maybeSingle:async()=>({data:null,error:null})});expect((await GET(req())).status).toBe(401);expect(h.loaded).not.toHaveBeenCalled();});
it('keeps GET read only and private with no shared caching',async()=>{const response=await GET(req());expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('private, no-store');expect(h.insert).not.toHaveBeenCalled();});
it('rejects cross-origin and stale-day claims',async()=>{const cross=new NextRequest(origin+'/api/daily-briefing',{method:'POST',headers:{origin:'https://example.org'}});expect((await POST(cross)).status).toBe(403);expect((await POST(req('POST','',{date:'2000-01-01'}))).status).toBe(409);expect(h.insert).not.toHaveBeenCalled();});
it('ignores supplied identity, preserves account/day uniqueness and handles storage errors',async()=>{
 expect(await(await POST(req('POST','',{date:briefingDate(),user_id:'other'}))).json()).toEqual({claimed:true});expect(h.insert).toHaveBeenCalledWith({user_id:'owner',briefing_date:briefingDate()});
 h.insert.mockResolvedValue({error:{code:'23505'}});expect(await(await POST(req('POST'))).json()).toEqual({claimed:false});h.insert.mockResolvedValue({error:{code:'other'}});expect((await POST(req('POST'))).status).toBe(503);
});

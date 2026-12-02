import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {BillingPanel} from './billing-panel';
import {configSchema,defaultBillingConfig} from '@/lib/billing-preview';
import {documentReviewers} from '@/lib/document-review-status';
import fixture from '@/lib/billing-preview-fixture.json';
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers()});
const financeResponse=()=>new Response(JSON.stringify({accounts:[],message:'Connected'}));
it('saves confirmed readings before submitting for verification, then shows the persistent review status',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const state={config,photosLoaded:true,revision:4,pendingPackCount:0,clock:{date:'2026-11-02',time:'17:00'}};
 const run={id:'new-pack',kind:'utility',period:config.utilityPeriod,issue_date:'2026-11-02',total:50,verifiedCount:0,approved:false,mail:null,snapshot:{kind:'utility',period:config.utilityPeriod,issueDate:'2026-11-02',total:50,lines:[],testMode:true,createdBy:'Kevin'}};
 const actions:unknown[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,options?:RequestInit)=>{
  if(url.startsWith('/api/finance'))return financeResponse();
  if(!options?.body){
   const view=new URL(url,"https://example.test").searchParams.get("view");
   return new Response(JSON.stringify(view==="history"?{runs:[run]}:{...state,revision:5}));
  }
  const body=JSON.parse(String(options.body));actions.push(body);
  return new Response(JSON.stringify(body.action==='save'?{revision:5}:{ok:true,id:run.id,snapshot:run.snapshot}));
 }));
 render(<BillingPanel initialData={state}/>);
 fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
 fireEvent.click(screen.getByRole('button',{name:'Submit for Verification'}));
 await screen.findByText(/Submitted · Pending Fikri and Kevin Verification/);
 expect(actions).toEqual([expect.objectContaining({action:'save',revision:4}),{action:'submit',kind:'utility',period:config.utilityPeriod}]);
 expect(await screen.findByRole('link',{name:'Open review status'})).toHaveAttribute('href','/admin/document-review/billing/new-pack');
 expect(screen.getByText(/Invoice date:.*Pending Fikri and Kevin Verification/)).toBeInTheDocument();
});
it.each([
 [[], 'Pending Fikri and Kevin Verification'],
 [[documentReviewers[0].id], 'Pending Kevin Verification'],
 [[documentReviewers[1].id], 'Pending Fikri Verification'],
 [[documentReviewers[1].id, documentReviewers[0].id], 'Pending James Approval'],
] as const)('loads the review status for signatures %j',async(verifiedBy,label)=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const run={id:'pack',kind:'utility',period:config.utilityPeriod,issue_date:'2026-11-02',total:0,verifiedCount:verifiedBy.length,verifiedBy,approved:false,mail:null};
 const fetcher=vi.fn(async(url:string)=>url.startsWith('/api/finance')?financeResponse():new Response(JSON.stringify({runs:[run]})));
 vi.stubGlobal("fetch",fetcher);
 render(<BillingPanel initialData={{config,revision:1,pendingPackCount:0,clock:{date:'2026-11-02',time:'17:00'}}}/>);
 expect(fetcher).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Invoice history'}));
 expect(await screen.findByText(new RegExp('Invoice date:.*'+label))).toBeInTheDocument();
 expect(fetcher).toHaveBeenCalledWith('/api/billing-preview?view=history',expect.anything());
});
it('reads a complete saved invoice only when opening the pack',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const run={id:'pack',kind:'rental',period:'2026-11',issue_date:'2026-11-03',total:55,verifiedCount:2,approved:true,mail:null};
 const snapshot={kind:'rental',period:'2026-11',issueDate:'2026-11-03',total:55,testMode:true,createdBy:'Kevin',
  lines:[{name:'Saved rental tenant',billNo:'KLG-11',amount:55,description:'Saved rental',addr:[]}]};
 const fetcher=vi.fn(async(url:string)=>url.startsWith('/api/finance')?financeResponse():new Response(JSON.stringify(url.endsWith('view=history')?{runs:[run]}:{pack:{...run,snapshot}})));
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={{config,revision:1,pendingPackCount:0,photosLoaded:false,clock:{date:'2026-11-02',time:'17:00'}}}/>);
 expect(fetcher).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Invoice history'}));
 const view=await screen.findByRole('button',{name:'View pack'});
 expect(fetcher.mock.calls.filter(([url])=>url.startsWith('/api/billing-preview?view=')).map(([url])=>url)).toEqual(['/api/billing-preview?view=history']);
 fireEvent.click(view);
 expect(await screen.findByText('Saved rental tenant')).toBeInTheDocument();
 expect(screen.getByText('Issue date: 2026-11-03 · Approved by James')).toBeInTheDocument();
 expect(fetcher).toHaveBeenCalledWith('/api/billing-preview?view=pack&id=pack',expect.anything());
});


it('defaults rental to the current Malaysia month and saves only tenancies before showing the saved review',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const state={config,photosLoaded:false,revision:194,pendingPackCount:0,clock:{date:'2026-12-02',time:'14:30'}};
 const run={id:'december-pack',kind:'rental',period:'2026-12',issue_date:'2026-12-02',total:6200,verifiedCount:0,approved:false,mail:null};
 const actions:unknown[]=[];
 const fetcher=vi.fn(async(url:string,options?:RequestInit)=>{
  if(url.startsWith('/api/finance'))return financeResponse();
  if(!options?.body){
   if(url.endsWith('view=overview'))return new Promise<Response>(()=>{});
   return new Response(JSON.stringify({runs:[run]}));
  }
  const body=JSON.parse(String(options.body));actions.push(body);
  return new Response(JSON.stringify(body.action==='save_rental'?{revision:195}:{ok:true,id:run.id}));
 });
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={state}/>);
 expect(screen.getByLabelText('Billing month')).toHaveValue('2026-12');
 expect(screen.getByText(/Rental invoices are generated automatically/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Submit for Verification'}));
 expect(await screen.findByText(/Submitted · Pending Fikri and Kevin Verification/)).toBeInTheDocument();
 expect(screen.getByRole('link',{name:'Open verification & approval'})).toHaveAttribute('href','/admin/document-review/billing/december-pack');
 expect(await screen.findByText(/Invoice date:.*Pending Fikri and Kevin Verification/)).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Invoice history'})).toBeEnabled();
 expect(actions).toEqual([
  {action:'save_rental',tenants:config.tenants,revision:194},
  {action:'submit',kind:'rental',period:'2026-12'},
 ]);
 expect(fetcher.mock.calls.some(([url])=>url.endsWith('view=overview'))).toBe(false);
});

it('opens the existing saved pack status without claiming another submission or resetting approval',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const run={id:'existing-pack',kind:'rental',period:'2026-12',issue_date:'2026-12-01',total:6200,verifiedCount:2,approved:true,mail:{status:'sent'}};
 const actions:unknown[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,options?:RequestInit)=>{
  if(url.startsWith('/api/finance'))return financeResponse();
  if(!options?.body)return new Response(JSON.stringify({runs:[run]}));
  const body=JSON.parse(String(options.body));actions.push(body);
  return new Response(JSON.stringify(body.action==='save_rental'?{revision:2}:{ok:true,existing:true,id:run.id}));
 }));
 render(<BillingPanel initialData={{config,revision:1,pendingPackCount:0,clock:{date:'2026-12-02',time:'14:30'}}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Submit for Verification'}));
 expect(await screen.findByText(/The saved 2026-12 invoice pack already exists/)).toBeInTheDocument();
 expect(screen.getByRole('link',{name:'Open verification & approval'})).toHaveAttribute('href','/admin/document-review/billing/existing-pack');
 expect(await screen.findByText(/Invoice date:.*Approved by James/)).toBeInTheDocument();
 expect(screen.queryByText(/Submitted · Pending/)).not.toBeInTheDocument();
 expect(actions.filter(value=>(value as {action:string}).action==='submit')).toHaveLength(1);
});

it('releases disabled controls after a timed-out save and requires history checking before a repeat submission',async()=>{
 vi.useFakeTimers();
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const fetcher=vi.fn((_url:string,options?:RequestInit)=>new Promise<Response>((_resolve,reject)=>{
  options?.signal?.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')));
 }));
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={{config,revision:1,pendingPackCount:0,clock:{date:'2026-12-02',time:'14:30'}}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Submit for Verification'}));
 expect(screen.getByRole('button',{name:'Submit for Verification'})).toBeDisabled();
 expect(screen.getByText('Saving tenancy changes…')).toBeInTheDocument();
 await act(async()=>{await vi.advanceTimersByTimeAsync(30000)});
 expect(screen.getByText(/Open Invoice history to check whether it was saved before submitting again/)).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Submit for Verification'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Invoice history'})).toBeEnabled();
 expect(fetcher).toHaveBeenCalledTimes(1);
 expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

it('retains the saved revision when submission fails, so the next tenancy save uses the current revision',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const actions:{action:string;revision?:number}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(_url:string,options?:RequestInit)=>{
  const body=JSON.parse(String(options?.body));actions.push(body);
  return body.action==='submit'
   ?new Response(JSON.stringify({error:'Unable to create the invoice pack'}),{status:503})
   :new Response(JSON.stringify({revision:actions.length===1?2:3}));
 }));
 render(<BillingPanel initialData={{config,revision:1,pendingPackCount:0,clock:{date:'2026-12-02',time:'14:30'}}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Submit for Verification'}));
 expect(await screen.findByText('Unable to create the invoice pack')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Submit for Verification'})).toBeEnabled();
 fireEvent.click(screen.getByRole('button',{name:'Save tenancy changes'}));
 await screen.findByText('Tenancy changes saved to the system.');
 expect(actions[2]).toMatchObject({action:'save_rental',revision:2});
});

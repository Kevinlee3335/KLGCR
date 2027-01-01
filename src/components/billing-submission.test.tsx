import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {BillingPanel} from './billing-panel';
import {configSchema,defaultBillingConfig} from '@/lib/billing-preview';
import {documentReviewers} from '@/lib/document-review-status';
import fixture from '@/lib/billing-preview-fixture.json';
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers()});
const financeResponse=()=>new Response(JSON.stringify({accounts:[],message:'Connected'}));
const rentalStatusUrl=(url:string)=>url.includes('view=rental-status');
const rentalResponse=(run:unknown=null)=>new Response(JSON.stringify({run}));
it('saves confirmed readings before submitting for verification, then shows the persistent review status',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const state={config,photosLoaded:true,revision:4,pendingPackCount:0,clock:{date:'2026-11-02',time:'17:00'}};
 const run={id:'new-pack',kind:'utility',period:config.utilityPeriod,issue_date:'2026-11-02',total:50,verifiedCount:0,approved:false,mail:null,snapshot:{kind:'utility',period:config.utilityPeriod,issueDate:'2026-11-02',total:50,lines:[],testMode:true,createdBy:'Kevin'}};
 const actions:unknown[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,options?:RequestInit)=>{
  if(url.startsWith('/api/finance'))return financeResponse();
  if(rentalStatusUrl(url))return rentalResponse();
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
 await screen.findByText(/Submitted · Pending Fikri or Kevin Verification/);
 expect(actions).toEqual([expect.objectContaining({action:'save',revision:4}),{action:'submit',kind:'utility',period:config.utilityPeriod}]);
 expect(await screen.findByRole('link',{name:'Open review status'})).toHaveAttribute('href','/admin/document-review/billing/new-pack');
 expect(screen.getByText(/Invoice date:.*Pending Fikri or Kevin Verification/)).toBeInTheDocument();
});
it.each([
 [[], 'Pending Fikri or Kevin Verification'],
 [[documentReviewers[0].id], 'Pending James Approval'],
 [[documentReviewers[1].id], 'Pending James Approval'],
 [[documentReviewers[1].id, documentReviewers[0].id], 'Pending James Approval'],
] as const)('loads the review status for signatures %j',async(verifiedBy,label)=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const run={id:'pack',kind:'utility',period:config.utilityPeriod,issue_date:'2026-11-02',total:0,verifiedCount:verifiedBy.length,verifiedBy,approved:false,mail:null};
 const fetcher=vi.fn(async(url:string)=>url.startsWith('/api/finance')?financeResponse():rentalStatusUrl(url)?rentalResponse():new Response(JSON.stringify({runs:[run]})));
 vi.stubGlobal("fetch",fetcher);
 render(<BillingPanel initialData={{config,revision:1,pendingPackCount:0,clock:{date:'2026-11-02',time:'17:00'}}}/>);
 expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/billing-preview?view=rental-status&period=2026-11',expect.anything());
 fireEvent.click(screen.getByRole('button',{name:'Invoice history'}));
 expect(await screen.findByText(new RegExp('Invoice date:.*'+label))).toBeInTheDocument();
 expect(fetcher).toHaveBeenCalledWith('/api/billing-preview?view=history',expect.anything());
});
it('reads a complete saved invoice only when opening the pack',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const run={id:'pack',kind:'rental',period:'2026-11',issue_date:'2026-11-03',total:55,verifiedCount:2,approved:true,mail:null};
 const snapshot={kind:'rental',period:'2026-11',issueDate:'2026-11-03',total:55,testMode:true,createdBy:'Kevin',
  lines:[{name:'Saved rental tenant',billNo:'KLG-11',amount:55,description:'Saved rental',addr:[]}]};
 const fetcher=vi.fn(async(url:string)=>url.startsWith('/api/finance')?financeResponse():rentalStatusUrl(url)?rentalResponse():new Response(JSON.stringify(url.endsWith('view=history')?{runs:[run]}:{pack:{...run,snapshot}})));
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={{config,revision:1,pendingPackCount:0,photosLoaded:false,clock:{date:'2026-11-02',time:'17:00'}}}/>);
 expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/billing-preview?view=rental-status&period=2026-11',expect.anything());
 fireEvent.click(screen.getByRole('button',{name:'Invoice history'}));
 const view=await screen.findByRole('button',{name:'View pack'});
 expect(fetcher.mock.calls.filter(([url])=>url.startsWith('/api/billing-preview?view=')).map(([url])=>url)).toEqual(['/api/billing-preview?view=rental-status&period=2026-11','/api/billing-preview?view=history']);
 fireEvent.click(view);
 expect(await screen.findByText('Saved rental tenant')).toBeInTheDocument();
 expect(screen.getByText('Issue date: 2026-11-03 · Approved by James')).toBeInTheDocument();
 expect(fetcher).toHaveBeenCalledWith('/api/billing-preview?view=pack&id=pack',expect.anything());
});


const rentalConfig=configSchema.parse({...defaultBillingConfig,...fixture});
const rentalState={config:rentalConfig,photosLoaded:false,revision:194,pendingPackCount:0,clock:{date:'2027-01-01',time:'14:30'}};
const rentalRun={id:'january-pack',kind:'rental',period:'2027-01',issue_date:'2027-01-01',total:6200,verifiedCount:0,verifiedBy:[],approved:false,mail:null,automatic:true};

it.each([
 [rentalRun,'Auto-generated · Pending Fikri or Kevin Verification'],
 [{...rentalRun,verifiedCount:1,verifiedBy:[documentReviewers[0].id]},'Auto-generated · Pending James Approval'],
 [{...rentalRun,verifiedCount:1,verifiedBy:[documentReviewers[1].id]},'Auto-generated · Pending James Approval'],
 [{...rentalRun,approved:true,mail:{status:'sent'}},'Auto-generated · Approved by James · Sent to Joey'],
 [{...rentalRun,approved:true,mail:{status:'failed'}},'Auto-generated · Approved by James · Email needs attention'],
 [{...rentalRun,automatic:false},'Generated · Pending Fikri or Kevin Verification'],
 [null,'Automatic generation · Not generated yet'],
] as const)('reads the actual rental status without submitting (%s)',async(run,label)=>{
 const fetcher=vi.fn(async()=>rentalResponse(run));
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={rentalState}/>);
 expect(screen.getByLabelText('Billing month')).toHaveValue('2027-01');
 expect(screen.getByText(/Rental invoices are generated automatically/)).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Submit for Verification'})).not.toBeInTheDocument();
 expect(await screen.findByText(label)).toBeInTheDocument();
 expect(screen.getByRole('status',{name:'Rental generation status'})).toHaveTextContent(label);
 expect(screen.getByRole('button',{name:'Preview invoices'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Save tenancy changes'})).toBeEnabled();
 expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/billing-preview?view=rental-status&period=2027-01',expect.objectContaining({cache:'no-store'}));
});

it('does not reuse the previous month status if its response arrives after the month changes',async()=>{
 let finish!:(response:Response)=>void;
 const fetcher=vi.fn((url:string)=>url.includes('period=2027-01')?new Promise<Response>(resolve=>{finish=resolve}):Promise.resolve(rentalResponse()));
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={rentalState}/>);
 expect(screen.getByText('Checking automatic generation…')).toBeInTheDocument();
 fireEvent.change(screen.getByLabelText('Billing month'),{target:{value:'2027-02'}});
 expect(await screen.findByText('Automatic generation · Not generated yet')).toBeInTheDocument();
 await act(async()=>{finish(rentalResponse({...rentalRun,approved:true,mail:{status:'sent'}}));});
 expect(screen.getByRole('status',{name:'Rental generation status'})).toHaveTextContent('Not generated yet');
 expect(screen.queryByText(/Sent to Joey/)).not.toBeInTheDocument();
 expect(fetcher).toHaveBeenCalledTimes(2);
});

it('reports a failed status read instead of claiming an invoice is missing, then refreshes on focus',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({error:'Service unavailable'}),{status:503})).mockImplementation(async()=>rentalResponse(rentalRun));
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={rentalState}/>);
 expect(await screen.findByText('Unable to check rental status')).toBeInTheDocument();
 fireEvent(window,new Event('focus'));
 expect(await screen.findByText('Auto-generated · Pending Fikri or Kevin Verification')).toBeInTheDocument();
 expect(fetcher).toHaveBeenCalledTimes(2);
});

it('saves only tenancies independently of the automatic monthly status, retaining the current revision',async()=>{
 const actions:unknown[]=[];
 const fetcher=vi.fn(async(url:string,options?:RequestInit)=>{
  if(rentalStatusUrl(url))return rentalResponse({...rentalRun,approved:true,mail:{status:'sent'}});
  const body=JSON.parse(String(options?.body));actions.push(body);
  return new Response(JSON.stringify({revision:194+actions.length}));
 });
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={rentalState}/>);
 expect(await screen.findByText(/Auto-generated · Approved by James · Sent to Joey/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Save tenancy changes'}));
 await screen.findByText('Tenancy changes saved to the system.');
 fireEvent.click(screen.getByRole('button',{name:'Save tenancy changes'}));
 await screen.findByText('Tenancy changes saved to the system.');
 expect(actions).toEqual([
  {action:'save_rental',tenants:rentalConfig.tenants,revision:194},
  {action:'save_rental',tenants:rentalConfig.tenants,revision:195},
 ]);
 expect(screen.getByRole('status',{name:'Rental generation status'})).toHaveTextContent('Sent to Joey');
});

it('releases disabled utility controls after a timed-out save and requires history checking before a repeat submission',async()=>{
 vi.useFakeTimers();
 const fetcher=vi.fn((url:string,options?:RequestInit)=>rentalStatusUrl(url)?Promise.resolve(rentalResponse()):new Promise<Response>((_resolve,reject)=>{
  options?.signal?.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')));
 }));
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={{...rentalState,photosLoaded:true}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
 fireEvent.click(screen.getByRole('button',{name:'Submit for Verification'}));
 expect(screen.getByRole('button',{name:'Submit for Verification'})).toBeDisabled();
 expect(screen.getByText('Saving billing changes…')).toBeInTheDocument();
 await act(async()=>{await vi.advanceTimersByTimeAsync(30000)});
 expect(screen.getByText(/Open Invoice history to check whether it was saved before submitting again/)).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Submit for Verification'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Invoice history'})).toBeEnabled();
 const writes=fetcher.mock.calls.filter(([,options])=>options?.method==='POST');
 expect(writes).toHaveLength(1);
 expect(writes[0][1]?.signal?.aborted).toBe(true);
});

it('retains the saved revision when utility submission fails, so the next readings save uses the current revision',async()=>{
 const actions:{action:string;revision?:number}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,options?:RequestInit)=>{
  if(rentalStatusUrl(url))return rentalResponse();
  const body=JSON.parse(String(options?.body));actions.push(body);
  return body.action==='submit'
   ?new Response(JSON.stringify({error:'Unable to create the invoice pack'}),{status:503})
   :new Response(JSON.stringify({revision:actions.length===1?195:196}));
 }));
 render(<BillingPanel initialData={{...rentalState,photosLoaded:true}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
 fireEvent.click(screen.getByRole('button',{name:'Submit for Verification'}));
 expect(await screen.findByText('Unable to create the invoice pack')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Submit for Verification'})).toBeEnabled();
 fireEvent.click(screen.getByRole('button',{name:'Save readings'}));
 await screen.findByText('Billing settings saved to the system.');
 expect(actions[2]).toMatchObject({action:'save',revision:195});
});

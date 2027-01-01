import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {BillingPanel} from './billing-panel';
import {configSchema,defaultBillingConfig} from '@/lib/billing-preview';
import {documentReviewers} from '@/lib/document-review-status';
import fixture from '@/lib/billing-preview-fixture.json';
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers()});
const financeResponse=()=>new Response(JSON.stringify({accounts:[],message:'Connected'}));
const rentalStatusUrl=(url:string)=>url.includes('view=rental-status');
const utilityStatusUrl=(url:string)=>url.includes('view=utility-status');
const rentalResponse=(run:unknown=null)=>new Response(JSON.stringify({run}));
it('confirms meters instantly without writes, generates all invoices once, and stays on Utility readings',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 config.utilityAccounts[0].meters[0].confirmed=false;
 config.utilityAccounts[1].meters[0].confirmed=false;
 const state={config,photosLoaded:true,revision:4,pendingPackCount:0,clock:{date:'2026-11-02',time:'17:00'}};
 const actions:Record<string,unknown>[]=[];
 const fetcher=vi.fn(async(url:string,options?:RequestInit)=>{
  if(rentalStatusUrl(url)||utilityStatusUrl(url))return rentalResponse();
  if(!options?.body)throw Error('Unexpected navigation/read '+url);
  const body=JSON.parse(String(options.body));actions.push(body);
  return new Response(JSON.stringify(body.action==='save'?{revision:5}:{ok:true,id:'new-pack'}));
 });
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={state}/>);
 fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
 await waitFor(()=>expect(screen.queryByText('Checking invoice status…')).not.toBeInTheDocument());
 expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeDisabled();
 expect(screen.queryByRole('button',{name:'Save readings'})).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Save & confirm reading'})).not.toBeInTheDocument();
 const first=screen.getAllByRole('article')[0];
 const confirm=within(first).getByRole('button',{name:'Confirm reading'});
 fireEvent.click(confirm);
 expect(confirm).toHaveAttribute('aria-pressed','true');
 expect(confirm).toHaveTextContent('Confirmed');
 expect(confirm.closest('.billing-meter')).toHaveClass('billing-meter-confirmed');
 expect(actions).toHaveLength(0);
 expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeDisabled();
 const second=screen.getAllByRole('article')[1];
 fireEvent.click(within(second).getByRole('button',{name:'Open readings'}));
 const next=within(second).getByRole('button',{name:'Confirm reading'});
 fireEvent.click(next);
 expect(next).toHaveAttribute('aria-pressed','true');
 expect(actions).toHaveLength(0);
 expect(screen.getByRole('status',{name:'Meter confirmation progress'})).toHaveTextContent('24 / 24');
 const generate=screen.getByRole('button',{name:'Generate Invoices'});
 expect(generate).toBeEnabled();
 fireEvent.click(generate);
 await screen.findByText('Invoices generated · Pending Fikri or Kevin Verification.');
 expect(actions).toEqual([expect.objectContaining({action:'save',revision:4,preservePhotos:true}),{action:'submit',kind:'utility',period:config.utilityPeriod,revision:5}]);
 const saved=configSchema.parse(actions[0].config);
 expect(saved.utilityAccounts.every(a=>a.meters.every(m=>m.confirmed))).toBe(true);
 expect(screen.getByRole('button',{name:'Utility readings'})).toHaveClass('selected');
 expect(screen.getByRole('status',{name:'Utilities invoice status'})).toHaveTextContent('Pending Fikri or Kevin Verification');
 expect(screen.getByRole('link',{name:'Open verification & approval'})).toHaveAttribute('href','/admin/document-review/billing/new-pack');
 expect(screen.queryByRole('button',{name:'Generate Invoices'})).not.toBeInTheDocument();
 expect(fetcher.mock.calls.some(([url])=>url.includes('view=history'))).toBe(false);
});
it('shows the existing monthly Utilities pack without generating or saving anything',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const run={id:'existing-pack',kind:'utility',period:config.utilityPeriod,total:50,verifiedCount:1,verifiedBy:[documentReviewers[0].id],approved:false,mail:null};
 const fetcher=vi.fn(async(url:string)=>rentalResponse(utilityStatusUrl(url)?run:null));
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={{config,photosLoaded:true,revision:4,pendingPackCount:0,clock:{date:'2026-11-02',time:'17:00'}}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
 expect(await screen.findByRole('status',{name:'Utilities invoice status'})).toHaveTextContent('Generated · Pending James Approval');
 expect(screen.queryByRole('button',{name:'Generate Invoices'})).not.toBeInTheDocument();
 expect(screen.getByRole('link',{name:'Open verification & approval'})).toHaveAttribute('href','/admin/document-review/billing/existing-pack');
 expect(fetcher.mock.calls).toHaveLength(2);
});
it('requires status checking before a repeat generation attempt when the status read fails',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 let attempts=0;
 const fetcher=vi.fn(async(url:string)=>utilityStatusUrl(url)&&++attempts===1?new Response(JSON.stringify({error:'Unavailable'}),{status:503}):rentalResponse());
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={{config,photosLoaded:true,revision:4,pendingPackCount:0,clock:{date:'2026-11-02',time:'17:00'}}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
 await screen.findByText(/Unable to check whether this month's invoices already exist/);
 expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Retry invoice status'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeEnabled());
 expect(fetcher.mock.calls).toHaveLength(3);
});
it('does not offer generation again when a failed submit actually created the monthly pack',async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 const run={id:'recovered-pack',kind:'utility',period:config.utilityPeriod,total:50,verifiedCount:0,approved:false,mail:null};
 let submitted=false;const posts:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,options?:RequestInit)=>{
  if(rentalStatusUrl(url))return rentalResponse();
  if(utilityStatusUrl(url))return rentalResponse(submitted?run:null);
  const body=JSON.parse(String(options?.body));posts.push(body.action);
  if(body.action==='save')return Response.json({revision:5});
  submitted=true;return Response.json({error:'Response lost'},{status:503});
 }));
 render(<BillingPanel initialData={{config,revision:4,photosLoaded:true,pendingPackCount:0,clock:{date:'2026-11-02',time:'17:00'}}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'Generate Invoices'}));
 expect(await screen.findByRole('status',{name:'Utilities invoice status'})).toHaveTextContent('Generated · Pending Fikri or Kevin Verification');
 expect(screen.queryByRole('button',{name:'Generate Invoices'})).not.toBeInTheDocument();
 expect(screen.getByRole('link',{name:'Open verification & approval'})).toHaveAttribute('href','/admin/document-review/billing/recovered-pack');
 expect(posts).toEqual(['save','submit']);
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

it('releases disabled utility controls after a timed-out save and checks status in place',async()=>{
 vi.useFakeTimers();
 const fetcher=vi.fn((url:string,options?:RequestInit)=>rentalStatusUrl(url)||utilityStatusUrl(url)?Promise.resolve(rentalResponse()):new Promise<Response>((_resolve,reject)=>{
  options?.signal?.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')));
 }));
 vi.stubGlobal('fetch',fetcher);
 render(<BillingPanel initialData={{...rentalState,photosLoaded:true}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
 await act(async()=>{});
 fireEvent.click(screen.getByRole('button',{name:'Generate Invoices'}));
 expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeDisabled();
 expect(screen.getByText('Saving confirmed readings…')).toBeInTheDocument();
 await act(async()=>{await vi.advanceTimersByTimeAsync(30000)});
 expect(screen.getByText(/Checking invoice status here before retrying/)).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Utility readings'})).toHaveClass('selected');
 const writes=fetcher.mock.calls.filter(([,options])=>options?.method==='POST');
 expect(writes).toHaveLength(1);
 expect(writes[0][1]?.signal?.aborted).toBe(true);
 expect(fetcher.mock.calls.filter(([url])=>utilityStatusUrl(url))).toHaveLength(2);
});
it('retains the saved revision after submission fails and safely checks the monthly run before retry',async()=>{
 const actions:{action:string;revision?:number}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,options?:RequestInit)=>{
  if(rentalStatusUrl(url)||utilityStatusUrl(url))return rentalResponse();
  const body=JSON.parse(String(options?.body));actions.push(body);
  return body.action==='submit'
   ?new Response(JSON.stringify({error:'Unable to create the invoice pack'}),{status:503})
   :new Response(JSON.stringify({revision:actions.length===1?195:196}));
 }));
 render(<BillingPanel initialData={{...rentalState,photosLoaded:true}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'Generate Invoices'}));
 expect(await screen.findByText('Unable to create the invoice pack')).toBeInTheDocument();
 await waitFor(()=>expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'Generate Invoices'}));
 await waitFor(()=>expect(actions).toHaveLength(4));
 expect(actions[1]).toMatchObject({action:'submit',revision:195});
 expect(actions[2]).toMatchObject({action:'save',revision:195});
 expect(actions[3]).toMatchObject({action:'submit',revision:196});
});

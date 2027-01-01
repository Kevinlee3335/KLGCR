import { afterEach,beforeEach,describe,it,expect,vi } from "vitest";
import { render,screen,fireEvent,waitFor,cleanup,within } from "@testing-library/react";
import { BillingPanel } from "./billing-panel";
import { configSchema,defaultBillingConfig } from "@/lib/billing-preview";
import { stripBillingMeterPhotos } from "@/lib/billing-meter-photo";
import fixture from "@/lib/billing-preview-fixture.json";

describe('camera upload and automatic meter reading',()=>{
 const requests:{url:string;body:Record<string,unknown>}[]=[];
 let failOcr=false;
 beforeEach(()=>{
   requests.length=0;failOcr=false;
   vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:600,height:400,close:vi.fn()})));
   vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage:vi.fn()} as unknown as CanvasRenderingContext2D);
   vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/jpeg;base64,YWJj');
   vi.stubGlobal('fetch',vi.fn(async(url:string,options?:RequestInit)=>{
     if(!options?.body){
      const view=new URL(url,"https://example.test").searchParams.get("view");
      if(view==="pack")return new Response(JSON.stringify({pack:null}));
      if(view==="rental-status"||view==="utility-status")return new Response(JSON.stringify({run:null}));
      return new Response(JSON.stringify({config:configSchema.parse({...defaultBillingConfig,...fixture}),revision:0,pendingPackCount:0,clock:{date:'2026-10-13',time:'09:00'}}));
     }
     const body=JSON.parse(options.body as string);requests.push({url,body});
     if(url.endsWith('/ocr'))return new Response(JSON.stringify(failOcr?{error:'AI unavailable; enter manually.'}:{reading:71000,confidence:'high',note:'Clear digits'}),{status:failOcr?503:200});
     return new Response(JSON.stringify(body.action==='submit'?{ok:true,id:'sample-pack'}:{ok:true,revision:Number(body.revision)+1}));
   }));
 });
 afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()});
 async function open(){render(<BillingPanel/>);await screen.findByRole('button',{name:'Utility readings'});fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));return screen.getAllByLabelText('Camera photo for Meter 1')[0] as HTMLInputElement}
 it('shows server-provided billing data without a second initial request',()=>{render(<BillingPanel initialData={{config:configSchema.parse({...defaultBillingConfig,...fixture}),photosLoaded:false,revision:0,pendingPackCount:0,clock:{date:'2026-10-13',time:'09:00'}}}/>);expect(screen.getByRole('button',{name:'Utility readings'})).toBeInTheDocument();expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/billing-preview?view=rental-status&period=2026-10',expect.anything())});
 it('loads the meter photos only for the account that is open',async()=>{
   const config=configSchema.parse({...defaultBillingConfig,...fixture});
   const [first,second]=config.utilityAccounts;
   first.meters[0].photo='data:image/jpeg;base64,YQ==';
   second.meters[0].previousPhoto='data:image/jpeg;base64,Yg==';
   const fetcher=vi.fn(async(url:string)=>{
     const params=new URL(url,"https://example.test").searchParams;
     if(params.get("view")==="rental-status"||params.get("view")==="utility-status")return new Response(JSON.stringify({run:null}));
     const accountId=params.get("account");
     return new Response(JSON.stringify({
       accounts:config.utilityAccounts.filter(account=>account.id===accountId),
       period:config.utilityPeriod,revision:4,
     }));
   });
   vi.stubGlobal("fetch",fetcher);
   render(<BillingPanel initialData={{config:stripBillingMeterPhotos(config),photosLoaded:false,revision:4,pendingPackCount:0,clock:{date:'2026-11-02',time:'09:00'}}}/>);
   expect(fetcher).toHaveBeenCalledExactlyOnceWith("/api/billing-preview?view=rental-status&period=2026-11",expect.anything());
   fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
   await screen.findByRole('button',{name:'Open current photo for Meter 1'});
   expect(fetcher).toHaveBeenCalledTimes(3);
   expect(fetcher).toHaveBeenCalledWith('/api/billing-preview?'+new URLSearchParams({view:'photos',account:first.id}),expect.anything());
   fireEvent.click(within(screen.getAllByRole('article')[1]).getByRole('button',{name:'Open readings'}));
   await screen.findByRole('button',{name:'Open previous photo for Meter 1'});
   expect(fetcher).toHaveBeenCalledTimes(4);
   expect(fetcher).toHaveBeenLastCalledWith('/api/billing-preview?'+new URLSearchParams({view:'photos',account:second.id}),expect.anything());
 });
 it('offers rear camera separately from gallery and saves photo before OCR, then saves unconfirmed reading',async()=>{
   const camera=await open();expect(camera.getAttribute('capture')).toBe('environment');expect(screen.getAllByLabelText('Photo file for Meter 1')[0]).not.toHaveAttribute('capture');
   fireEvent.change(camera,{target:{files:[new File(['image'],'meter.jpg',{type:'image/jpeg'})]}});
   await screen.findByText(/suggested reading 71000 saved/);
   expect(requests.map(r=>r.url)).toEqual(['/api/billing-preview','/api/billing-preview/ocr','/api/billing-preview']);
   const saved=configSchema.parse(requests[0].body.config).utilityAccounts[0].meters[0];expect(saved.photo).toBe('data:image/jpeg;base64,YWJj');expect(saved.curr).toBeNull();expect(saved.confirmed).toBe(false);
   const result=configSchema.parse(requests[2].body.config).utilityAccounts[0].meters[0];expect(result.curr).toBe(71000);expect(result.confirmed).toBe(false);
 });
 it('sends just the selected photo and saves the OCR reading without uploading photos again',async()=>{
   const config=configSchema.parse({...defaultBillingConfig,...fixture});
   config.utilityAccounts[0].meters[0].previousPhoto='data:image/jpeg;base64,YQ==';
   config.utilityAccounts[1].meters[0].photo='data:image/jpeg;base64,Yg==';
   render(<BillingPanel initialData={{config,revision:0,pendingPackCount:0,clock:{date:'2026-11-02',time:'09:00'}}}/>);
   fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
   fireEvent.change(screen.getAllByLabelText('Camera photo for Meter 1')[0],{target:{files:[new File(['image'],'meter.jpg',{type:'image/jpeg'})]}});
   await screen.findByText(/suggested reading 71000 saved/);
   expect(requests[0].body).toMatchObject({action:'save_meter_photo',target:{accountId:config.utilityAccounts[0].id,meterId:config.utilityAccounts[0].meters[0].id,side:'photo'}});
   const photos = JSON.stringify(requests[0].body.config).match(/data:image\/jpeg;base64,/g);
   expect(photos).toHaveLength(1);
   expect(requests[2].body).toMatchObject({action:'save',preservePhotos:true});
   expect(JSON.stringify(requests[2].body.config)).not.toContain('data:image/jpeg;base64,');
 });
 it('confirms a manually shortened reading locally, invalidates on edit and saves the corrected integer in the final batch',async()=>{
   await open();
   const input=screen.getAllByLabelText('Current (whole digits only)')[0];
   fireEvent.change(input,{target:{value:'710009'}});fireEvent.change(input,{target:{value:'71000'}});
   expect(input).toHaveValue('71000');
   const button=screen.getByRole('button',{name:'Confirm reading'});
   fireEvent.click(button);expect(button).toHaveTextContent('Confirmed');expect(button).toHaveAttribute('aria-pressed','true');
   expect(requests).toHaveLength(0);
   fireEvent.change(input,{target:{value:'71001'}});
   expect(button).toHaveAttribute('aria-pressed','false');
   expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeDisabled();
   fireEvent.change(input,{target:{value:'71000.5'}});
   expect(button).toBeDisabled();
   fireEvent.change(input,{target:{value:'71000'}});
   fireEvent.click(button);
   await waitFor(()=>expect(screen.getByRole('button',{name:'Generate Invoices'})).toBeEnabled());
   fireEvent.click(screen.getByRole('button',{name:'Generate Invoices'}));
   await screen.findByText(/Invoices generated/);
   const meter=configSchema.parse(requests[0].body.config).utilityAccounts[0].meters[0];
   expect(meter.curr).toBe(71000);expect(meter.confirmed).toBe(true);expect(requests).toHaveLength(2);
 });
 it('previews one account while another account has unconfirmed readings',async()=>{
   await open();expect(screen.getAllByLabelText('Current (whole digits only)')).toHaveLength(2);fireEvent.click(screen.getAllByRole('button',{name:'Open readings'})[0]);const input=screen.getAllByLabelText('Current (whole digits only)')[0];fireEvent.change(input,{target:{value:''}});fireEvent.click(screen.getAllByRole('button',{name:'Open readings'})[0]);fireEvent.click(screen.getAllByRole('button',{name:'Open readings'})[0]);expect(screen.getAllByLabelText('Current (whole digits only)')[0]).toHaveValue('');fireEvent.click(screen.getAllByRole('button',{name:/^Preview invoice$/})[0]);await screen.findByTitle('Invoice document preview');expect(screen.getByTitle('Invoice document preview').getAttribute('srcDoc')).toContain('Sample account 1');expect(screen.getByTitle('Invoice document preview').getAttribute('srcDoc')).not.toContain('Sample account 2');expect(requests).toHaveLength(0);expect(screen.getByRole('dialog',{name:'Invoice preview'})).toHaveAttribute('aria-modal','true');fireEvent.keyDown(window,{key:'Escape'});expect(screen.queryByTitle('Invoice document preview')).toBeNull();
 });
 it('replaces the current photo without rolling the previous reading forward',async()=>{await open();const input=screen.getAllByLabelText('Replace current photo for Meter 1')[0];fireEvent.change(input,{target:{files:[new File(['replacement'],'wrong-photo-fixed.jpg',{type:'image/jpeg'})]}});await screen.findByText(/suggested reading 71000 saved/);const meter=configSchema.parse(requests[0].body.config).utilityAccounts[0].meters[0];expect(meter.prev).toBe(fixture.utilityAccounts[0].meters[0].prev);expect(meter.curr).toBeNull();expect(meter.confirmed).toBe(false)});
 it('replaces the previous photo and reads into Previous while preserving Current',async()=>{await open();const input=screen.getAllByLabelText('Replace previous photo for Meter 1')[0];fireEvent.change(input,{target:{files:[new File(['replacement'],'previous.jpg',{type:'image/jpeg'})]}});await screen.findByText(/suggested reading 71000 saved/);const meter=configSchema.parse(requests[2].body.config).utilityAccounts[0].meters[0];expect(meter.prev).toBe(71000);expect(meter.curr).toBe(fixture.utilityAccounts[0].meters[0].curr);expect(meter.confirmed).toBe(false)});
 it('keeps duplicate meter IDs scoped to the selected account for edits and OCR',async()=>{
   const config=configSchema.parse({...defaultBillingConfig,...fixture});
   config.utilityAccounts[0].meters[0].id='shared';config.utilityAccounts[1].meters[0].id='shared';
   const before=structuredClone(config.utilityAccounts[0].meters[0]);
   config.utilityAccounts[1].meters[0].serial='SECOND-ACCOUNT';
   render(<BillingPanel initialData={{config,revision:0,pendingPackCount:0,clock:{date:'2026-11-02',time:'09:00'}}}/>);
   fireEvent.click(screen.getByRole('button',{name:'Utility readings'}));
   const account=screen.getAllByRole('article')[1];fireEvent.click(within(account).getByRole('button',{name:'Open readings'}));
   const input=within(account).getAllByLabelText('Current (whole digits only)')[0];fireEvent.change(input,{target:{value:String((config.utilityAccounts[1].meters[0].prev??0)+1)}});fireEvent.click(within(account).getByRole('button',{name:'Confirm reading'}));
   expect(within(account).getByRole('button',{name:'Confirmed'})).toHaveAttribute('aria-pressed','true');expect(requests).toHaveLength(0);
   requests.length=0;
   fireEvent.change(within(account).getAllByLabelText('Camera photo for Meter 1')[0],{target:{files:[new File(['image'],'meter.jpg',{type:'image/jpeg'})]}});
   await screen.findByText(/suggested reading 71000 saved/);
   expect(requests[1].body.serial).toBe('SECOND-ACCOUNT');expect(configSchema.parse(requests[2].body.config).utilityAccounts[0].meters[0]).toEqual(before);
 });
 it('retains the saved photo when OCR fails, without retaining an old reading',async()=>{
   failOcr=true;const camera=await open();fireEvent.change(camera,{target:{files:[new File(['image'],'meter.jpg',{type:'image/jpeg'})]}});
   await screen.findByText(/Photo is saved.*AI unavailable/);
   expect(requests).toHaveLength(2);expect(configSchema.parse(requests[0].body.config).utilityAccounts[0].meters[0].curr).toBeNull();
   await waitFor(()=>expect(screen.getAllByRole('button',{name:/Take photo for/})[0]).toBeEnabled());
 });
});

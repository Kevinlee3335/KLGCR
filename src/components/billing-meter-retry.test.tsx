import {afterEach,expect,it,vi} from "vitest";
import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {BillingPanel} from "./billing-panel";
import {configSchema,defaultBillingConfig,type BillingConfig} from "@/lib/billing-preview";
import {stripBillingMeterPhotos} from "@/lib/billing-meter-photo";
import fixture from "@/lib/billing-preview-fixture.json";

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()});

it("offers saved-photo recovery only to Admin, saves current edits first, and refreshes recovered numbers without losing existing values",async()=>{
 const config=configSchema.parse({...defaultBillingConfig,...fixture});
 config.utilityPeriod="2026-12";config.utilityAccounts=config.utilityAccounts.slice(0,1);
 const original=config.utilityAccounts[0].meters[0];
 const photo="data:image/jpeg;base64,YQ==",previousPhoto="data:image/jpeg;base64,Yg==";
 config.utilityAccounts[0].meters=[
  {...original,id:"missing",label:"Missing meter",prev:10,curr:null,confirmed:false,photo,previousPhoto,currentDate:"2026-12-01"},
  {...original,id:"entered",label:"Entered meter",prev:20,curr:50,confirmed:true},
  {...original,id:"zero",label:"Zero meter",prev:0,curr:0,confirmed:false},
  {...original,id:"confirmed",label:"Confirmed meter",prev:20,curr:77,confirmed:true},
 ];
 let server=structuredClone(config),revision=7;
 const requests:{url:string;body?:Record<string,unknown>}[]=[];
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
  const body=init?.body?JSON.parse(String(init.body)) as Record<string,unknown>:undefined;
  requests.push({url,body});
  if(body?.action==="save"){
   expect(body).toMatchObject({revision:7,preservePhotos:true});
   expect(JSON.stringify(body.config)).not.toContain("data:image");
   const edited=body.config as BillingConfig;
   expect(edited.utilityAccounts[0].meters[1]).toMatchObject({curr:51,confirmed:false});
   server=structuredClone(edited);
   Object.assign(server.utilityAccounts[0].meters[0],{photo,previousPhoto});
   return Response.json({ok:true,revision:++revision});
  }
  if(url==="/api/utility-photos/retry"){
   expect(body).toMatchObject({period:"2026-12",accountId:config.utilityAccounts[0].id,meterId:"missing",requestId:expect.any(String)});
   expect(body).not.toHaveProperty("photo");
   expect(server.utilityAccounts[0].meters[1].curr).toBe(51);
   server.utilityAccounts[0].meters[0].curr=333;
   return Response.json({status:"read",reading:333,revision:++revision});
  }
  const view=new URL(url,"https://example.test").searchParams.get("view");
  if(view==="overview")return Response.json({config:stripBillingMeterPhotos(server),photosLoaded:false,revision,pendingPackCount:0,clock:{date:"2026-12-01",time:"09:00"}});
  if(view==="photos")return Response.json({accounts:server.utilityAccounts,period:server.utilityPeriod,revision});
  throw Error("Unexpected UI request: "+url);
 });
 vi.stubGlobal("fetch",fetcher);
 const initialData={config,photosLoaded:true,revision:7,pendingPackCount:0,clock:{date:"2026-12-01",time:"09:00"}};
 const {rerender}=render(<BillingPanel initialData={initialData} canManageMail={false}/>);
 fireEvent.click(screen.getByRole("button",{name:"Utility readings"}));
 expect(screen.queryByRole("button",{name:"Read missing readings"})).not.toBeInTheDocument();
 expect(fetcher).not.toHaveBeenCalled();
 rerender(<BillingPanel initialData={initialData} canManageMail/>);
 const recovery=screen.getByRole("button",{name:"Read missing readings"});
 fireEvent.change(screen.getAllByLabelText("Current (whole digits only)")[1],{target:{value:"51"}});
 fireEvent.click(recovery);
 await screen.findByText(/1 suggested readings saved/);
 await waitFor(()=>expect(screen.getAllByLabelText("Current (whole digits only)").map(input=>(input as HTMLInputElement).value)).toEqual(["333","51","0","77"]));
 expect(screen.getAllByLabelText("Reading checked against photo").map(input=>(input as HTMLInputElement).checked)).toEqual([false,false,false,true]);
 expect(requests.filter(r=>r.url==="/api/utility-photos/retry")).toHaveLength(1);
 expect(requests.slice(0,3).map(r=>r.url)).toEqual(["/api/billing-preview","/api/utility-photos/retry","/api/billing-preview?view=overview"]);
 await screen.findByRole("button",{name:"Open current photo for Missing meter"});
 expect(server.utilityAccounts[0].meters[0]).toMatchObject({photo,previousPhoto,curr:333,confirmed:false});
 expect(server.utilityAccounts[0].meters[2]).toMatchObject({curr:0,confirmed:false});
 expect(server.utilityAccounts[0].meters[3]).toMatchObject({curr:77,confirmed:true});
 expect(recovery).toBeEnabled();
});

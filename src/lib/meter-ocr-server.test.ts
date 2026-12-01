import { afterEach, expect, it, vi } from "vitest";
import { MeterOcrError, readMeterPhoto } from "./meter-ocr-server";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("./supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const photo={photo:"data:image/jpeg;base64,YQ==",unit:"kWh" as const,serial:"E1"};
function reserve(){
 vi.stubEnv("GEMINI_API_KEY","fixture-secret");
 mocks.rpc.mockImplementation(async(name:string)=>({data:name==="klgcr_meter_ocr_reserve"?{id:"request"}:{settled:true},error:null}));
}
function response(text:string,usageMetadata:unknown={promptTokenCount:1000,candidatesTokenCount:40,thoughtsTokenCount:10,totalTokenCount:1050}){
 return Response.json({usageMetadata,candidates:[{content:{parts:[{thought:true,text:"hidden thoughts"},{text}]}}]});
}
const result=JSON.stringify({integerDigits:"1234",decimalDigits:"8",confidence:"high",note:""});

it("settles measured input and output including thinking while excluding thinking text from the reading",async()=>{
 reserve();vi.stubGlobal("fetch",vi.fn(async()=>response(result)));
 expect(await readMeterPhoto(photo,"user")).toMatchObject({reading:1234,confidence:"high"});
 expect(mocks.rpc).toHaveBeenLastCalledWith("klgcr_meter_ocr_finish",{
  p_id:"request",p_prompt:1000,p_output:50,p_total:1050,p_usage_known:true,p_state:"completed",p_error_code:null,
 });
});

it.each([
 ["RM20 budget reached","budget","internal_budget",429],
 ["Daily limit reached","rate_limit","internal_daily_limit",429],
 ["Please wait 10 seconds","rate_limit","internal_spacing",429],
 ["connection unavailable","accounting","accounting_unavailable",503],
])("distinguishes reservation failure %s without calling Google",async(message,code,detailCode,status)=>{
 reserve();mocks.rpc.mockResolvedValue({data:null,error:{message}});const provider=vi.fn();vi.stubGlobal("fetch",provider);
 await expect(readMeterPhoto(photo,"user",{reservationRetries:0})).rejects.toMatchObject({code,detailCode,status});
 expect(provider).not.toHaveBeenCalled();expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it("keeps configuration errors separate before reserving an attempt",async()=>{
 vi.stubEnv("GEMINI_API_KEY","");
 await expect(readMeterPhoto(photo,"user")).rejects.toMatchObject({code:"configuration",detailCode:"missing_api_key"});
 expect(mocks.rpc).not.toHaveBeenCalled();
});

it("records only allowlisted provider status/reasons and never provider messages or keys",async()=>{
 reserve();vi.stubGlobal("fetch",vi.fn(async()=>Response.json({error:{status:"PERMISSION_DENIED",message:"fixture-secret",details:[{reason:"API_KEY_INVALID"}]}},{status:403})));
 let error:unknown;try{await readMeterPhoto(photo,"user")}catch(e){error=e}
 expect(error).toBeInstanceOf(MeterOcrError);expect(error).toMatchObject({code:"provider",detailCode:"provider_403_PERMISSION_DENIED_API_KEY_INVALID"});
 expect(JSON.stringify(error)).not.toContain("fixture-secret");
 expect(mocks.rpc).toHaveBeenLastCalledWith("klgcr_meter_ocr_finish",expect.objectContaining({p_state:"provider_error",p_error_code:"provider_403_PERMISSION_DENIED_API_KEY_INVALID",p_usage_known:false}));
});

it("does not copy unrecognized provider fields into its ledger",async()=>{
 reserve();vi.stubGlobal("fetch",vi.fn(async()=>Response.json({error:{status:"PRIVATE_SECRET",details:[{reason:"PRIVATE_SECRET"}]}},{status:400})));
 await expect(readMeterPhoto(photo,"user")).rejects.toMatchObject({detailCode:"provider_400_UNKNOWN"});
 expect(JSON.stringify(mocks.rpc.mock.calls)).not.toContain("PRIVATE_SECRET");
});

it("retains an unknown usage hold after a timeout",async()=>{
 reserve();vi.stubGlobal("fetch",vi.fn(async()=>{throw new DOMException("connection details","TimeoutError")}));
 await expect(readMeterPhoto(photo,"user")).rejects.toMatchObject({code:"timeout",detailCode:"provider_timeout"});
 expect(mocks.rpc).toHaveBeenLastCalledWith("klgcr_meter_ocr_finish",expect.objectContaining({p_state:"timeout",p_usage_known:false}));
});

it("keeps a non-timeout connection failure distinct",async()=>{
 reserve();vi.stubGlobal("fetch",vi.fn(async()=>{throw Error("secret network context")}));
 await expect(readMeterPhoto(photo,"user")).rejects.toMatchObject({code:"provider",detailCode:"provider_connection_failed"});
 expect(mocks.rpc).toHaveBeenLastCalledWith("klgcr_meter_ocr_finish",expect.objectContaining({p_state:"failed",p_usage_known:false}));
});

it.each(["not JSON",JSON.stringify({integerDigits:"not digits"}),""])("settles valid measured tokens even when generated reading is invalid: %s",async(text)=>{
 reserve();vi.stubGlobal("fetch",vi.fn(async()=>response(text)));
 await expect(readMeterPhoto(photo,"user")).rejects.toMatchObject({code:"invalid_response"});
 expect(mocks.rpc).toHaveBeenLastCalledWith("klgcr_meter_ocr_finish",expect.objectContaining({p_state:"invalid_response",p_usage_known:true,p_prompt:1000,p_output:50}));
});

it("does not settle missing or inconsistent usage metadata as free",async()=>{
 reserve();vi.stubGlobal("fetch",vi.fn(async()=>response(result,{promptTokenCount:1000,candidatesTokenCount:50,totalTokenCount:999})));
 expect(await readMeterPhoto(photo,"user")).toMatchObject({reading:1234});
 expect(mocks.rpc).toHaveBeenLastCalledWith("klgcr_meter_ocr_finish",expect.objectContaining({p_usage_known:false}));
});

it("keeps genuinely unclear digits separate from provider failure",async()=>{
 reserve();vi.stubGlobal("fetch",vi.fn(async()=>response(JSON.stringify({integerDigits:null,decimalDigits:null,confidence:"low",note:"Glare"}))));
 expect(await readMeterPhoto(photo,"user")).toMatchObject({reading:null,confidence:"low"});
 expect(mocks.rpc).toHaveBeenLastCalledWith("klgcr_meter_ocr_finish",expect.objectContaining({p_state:"manual",p_error_code:"unclear_digits",p_usage_known:true}));
});

it("preserves a valid reading if accounting settlement fails and retains the hold",async()=>{
 reserve();mocks.rpc.mockImplementation(async(name:string)=>name==="klgcr_meter_ocr_reserve"?{data:{id:"request"},error:null}:{data:null,error:{message:"database unavailable"}});
 vi.stubGlobal("fetch",vi.fn(async()=>response(result)));const log=vi.spyOn(console,"error").mockImplementation(()=>{});
 try{expect(await readMeterPhoto(photo,"user")).toMatchObject({reading:1234});expect(log).toHaveBeenCalledWith("Meter OCR usage settlement failed; conservative reservation retained")}finally{log.mockRestore()}
});

it("waits for two OCR reservation windows without calling the provider twice", async () => {
  vi.useFakeTimers();
  vi.stubEnv("GEMINI_API_KEY", "fixture-key");
  const throttled = { data: null, error: { message: "Please wait 10 seconds" } };
  mocks.rpc
    .mockResolvedValueOnce(throttled)
    .mockResolvedValueOnce(throttled)
    .mockResolvedValueOnce({ data: { id: "reservation" }, error: null })
    .mockResolvedValueOnce({ data: null, error: null });
  const provider = vi.fn(async () => Response.json({
    candidates: [{ content: { parts: [{ text: JSON.stringify({ integerDigits: "150", decimalDigits: null, confidence: "high", note: "" }) }] } }],
  }));
  vi.stubGlobal("fetch", provider);

  const reading = readMeterPhoto({ photo: "data:image/jpeg;base64,YQ==", unit: "kWh", serial: "E1" }, "user", {
    reservationRetries: 2,
  });
  await vi.advanceTimersByTimeAsync(19_999);
  expect(provider).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);
  expect(await reading).toMatchObject({ reading: 150, confidence: "high" });
  expect(provider).toHaveBeenCalledOnce();
  expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
    "klgcr_meter_ocr_reserve", "klgcr_meter_ocr_reserve", "klgcr_meter_ocr_reserve", "klgcr_meter_ocr_finish",
  ]);
});

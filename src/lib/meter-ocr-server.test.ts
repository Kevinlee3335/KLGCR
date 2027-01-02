import { afterEach, expect, it, vi } from "vitest";
import { readMeterPhoto } from "./meter-ocr-server";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("./supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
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
    "klgcr_ai_reserve_meter", "klgcr_ai_reserve_meter", "klgcr_ai_reserve_meter", "klgcr_ai_finish",
  ]);
});

it("falls back only when the new RPC is not installed, without a duplicate model call", async () => {
  vi.stubEnv("GEMINI_API_KEY", "fixture-key");
  mocks.rpc.mockResolvedValueOnce({data:null,error:{code:"PGRST202"}})
    .mockResolvedValueOnce({data:{id:"old-res"},error:null}).mockResolvedValueOnce({data:null,error:null});
  const provider = vi.fn(async () => Response.json({candidates:[{content:{parts:[{text:'{"integerDigits":"150","decimalDigits":null,"confidence":"high","note":""}'}]}}]}));
  vi.stubGlobal("fetch",provider);
  expect(await readMeterPhoto({photo:"data:image/jpeg;base64,YQ==",unit:"kWh",serial:"E1"},"user")).toMatchObject({reading:150});
  expect(provider).toHaveBeenCalledOnce();
  expect(mocks.rpc.mock.calls.map(([name])=>name)).toEqual(["klgcr_ai_reserve_meter","klgcr_ai_reserve","klgcr_ai_finish"]);
});
it("does not fall back after uncertain accounting or switch to paid models on provider quota", async () => {
  vi.stubEnv("GEMINI_API_KEY", "fixture-key");
  const provider=vi.fn(async()=>new Response(null,{status:429}));vi.stubGlobal("fetch",provider);
  mocks.rpc.mockResolvedValueOnce({data:null,error:{code:"57014"}});
  const input={photo:"data:image/jpeg;base64,YQ==",unit:"kWh" as const,serial:"E1"};
  await expect(readMeterPhoto(input,"user")).rejects.toThrow("accounting unavailable");
  expect(mocks.rpc).toHaveBeenCalledTimes(1);expect(provider).not.toHaveBeenCalled();
  mocks.rpc.mockResolvedValueOnce({data:{id:"free-res"},error:null}).mockResolvedValueOnce({data:null,error:null});
  await expect(readMeterPhoto(input,"user")).rejects.toMatchObject({status:429});
  expect(provider).toHaveBeenCalledOnce();
  expect(mocks.rpc).toHaveBeenLastCalledWith("klgcr_ai_finish",expect.objectContaining({p_id:"free-res",p_state:"failed"}));
});

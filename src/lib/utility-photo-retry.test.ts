// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({rpc:vi.fn(),ocr:vi.fn()}));
vi.mock("./supabase/admin",()=>({createAdminClient:()=>({rpc:mocks.rpc})}));
vi.mock("./meter-ocr-server",()=>({readMeterPhoto:mocks.ocr}));
import {retryUtilityMeterPhoto} from "./utility-photo-retry";
const input={period:"2026-12",accountId:"a",meterId:"e",requestId:"00000000-0000-0000-0000-000000000001"};
const meter={id:"e",photo:"data:image/jpeg;base64,YQ==",previousPhoto:"private",serial:"SERIAL",unit:"kWh",readingDigits:5};
beforeEach(()=>{
 mocks.rpc.mockReset().mockResolvedValueOnce({data:{status:"claimed",requestId:input.requestId,meter},error:null}).mockResolvedValue({data:{status:"read",reading:55555,revision:3,meter},error:null});
 mocks.ocr.mockReset().mockResolvedValue({reading:55555,confidence:"high",note:""});
});
it("reads the claimed private photo and returns only safe result fields",async()=>{
 const result=await retryUtilityMeterPhoto(input,"actor");
 expect(mocks.rpc.mock.calls[0]).toEqual(["start_utility_meter_photo_retry",{p_period:input.period,p_account_id:"a",p_meter_id:"e",p_request_id:input.requestId,p_user_id:"actor",p_automatic:false}]);
 expect(mocks.ocr).toHaveBeenCalledWith({photo:meter.photo,unit:"kWh",serial:"SERIAL",meterId:"e",readingDigits:5},"actor");
 expect(mocks.rpc.mock.calls[1]).toEqual(["finish_utility_meter_photo_retry",{p_request_id:input.requestId,p_user_id:"actor",p_status:"read",p_reading:55555,p_error_code:null}]);
 expect(result).toEqual({status:"read",requestId:undefined,runId:undefined,reading:55555,revision:3,errorCode:undefined});expect(JSON.stringify(result)).not.toContain("private");
});
it.each(["pending","read","kept","superseded","retry_limit","photo_missing","month_changed"])("does not call AI for an unclaimed %s result",async status=>{
 mocks.rpc.mockReset().mockResolvedValue({data:{status,meter,requestId:input.requestId},error:null});
 const result=await retryUtilityMeterPhoto(input,"actor");expect(result.status).toBe(status);expect(result).not.toHaveProperty("meter");expect(mocks.ocr).not.toHaveBeenCalled();expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
it.each([{reading:null,confidence:"low"},{reading:55555,confidence:"low"}])("does not accept an unreliable suggestion %j",async suggestion=>{
 mocks.ocr.mockResolvedValue(suggestion);await retryUtilityMeterPhoto(input,"actor");expect(mocks.rpc.mock.calls[1][1]).toMatchObject({p_status:"manual"});
});
it("retains only allowlisted AI failure codes",async()=>{
 mocks.ocr.mockRejectedValue({code:"budget",message:"private provider content"});await retryUtilityMeterPhoto(input,"actor");expect(mocks.rpc.mock.calls[1][1]).toMatchObject({p_status:"unavailable",p_reading:null,p_error_code:"budget"});
});
it("maps unknown exceptions to a safe generic reason",async()=>{
 mocks.ocr.mockRejectedValue({code:"private secret",message:"private provider content"});await retryUtilityMeterPhoto(input,"actor");expect(mocks.rpc.mock.calls[1][1]).toMatchObject({p_status:"unavailable",p_error_code:"reading_failed"});
});
it("surfaces storage failures instead of pretending a suggestion was saved",async()=>{
 mocks.rpc.mockReset().mockResolvedValueOnce({data:{status:"claimed",meter},error:null}).mockResolvedValue({data:null,error:{message:"store unavailable"}});
 await expect(retryUtilityMeterPhoto(input,"actor")).rejects.toThrow("Unable to save meter reading retry result");
});

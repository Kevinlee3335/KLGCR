// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({reset:vi.fn(),role:vi.fn(),audit:vi.fn(),revalidate:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.role}));
vi.mock("next/cache",()=>({revalidatePath:mocks.revalidate}));
vi.mock("@supabase/supabase-js",()=>({createClient:()=>({
 auth:{resetPasswordForEmail:mocks.reset},
 from:(table:string)=>table==="user_access_audit"?{insert:mocks.audit}:{select:()=>({eq:()=>({single:async()=>({data:{id:"member-id",is_super_admin:false},error:null})})})},
})}));
import {sendReset} from "./actions";
import {PRODUCTION_APP_ORIGIN} from "@/lib/app-origin";
beforeEach(()=>{
 vi.clearAllMocks();
 vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://database.example.test");
 vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","mock-key");
 vi.stubEnv("VERCEL_ENV","production");
 mocks.role.mockResolvedValue({id:"admin-id",is_super_admin:true});
 mocks.reset.mockResolvedValue({error:null});
 mocks.audit.mockResolvedValue({error:null});
});
afterEach(()=>vi.unstubAllEnvs());
it.each(["http://localhost:3000","http://127.0.0.1:3000",undefined])("keeps password reset public with an old or missing URL (%s)",async(url)=>{
 vi.stubEnv("NEXT_PUBLIC_APP_URL",url);
 const form=new FormData();form.set("email","member@example.test");
 await sendReset(form);
 expect(mocks.role).toHaveBeenCalledWith(["admin"]);
 expect(mocks.reset).toHaveBeenCalledWith("member@example.test",{redirectTo:PRODUCTION_APP_ORIGIN+"/login"});
 expect(mocks.audit).toHaveBeenCalledOnce();
});

// @vitest-environment node
import {afterEach,expect,it,vi} from "vitest";
import {PRODUCTION_APP_ORIGIN,publicAppOrigin} from "./app-origin";
import {appOrigin,memberLink} from "./membership";

afterEach(()=>vi.unstubAllEnvs());
function configuration(value:string|undefined,environment="production") {
 vi.stubEnv("NEXT_PUBLIC_APP_URL",value);
 vi.stubEnv("VERCEL_ENV",environment);
 vi.stubEnv("VERCEL_URL","ignored-build.vercel.app");
}

it.each([undefined,"","http://localhost:3000","https://localhost:3000","http://127.0.0.1:3000","https://127.0.0.2","http://0.0.0.0:3000","http://[::1]:3000","http://[::]:3000","http://gym.localhost:3000"])("makes shared links public when the old setting is %s",value=>{
 configuration(value);
 expect(publicAppOrigin()).toBe(PRODUCTION_APP_ORIGIN);
 expect(appOrigin()).toBe(PRODUCTION_APP_ORIGIN);
 expect(memberLink("test-token")).toBe(PRODUCTION_APP_ORIGIN+"/membership/manage/test-token");
});

it("normalizes public configuration to its origin",()=>{
 configuration(" https://klgcr-maintenance-system.vercel.app/old/path?x=1 ");
 expect(publicAppOrigin()).toBe(PRODUCTION_APP_ORIGIN);
});

it("preserves an explicitly selected hosted preview",()=>{
 configuration(PRODUCTION_APP_ORIGIN,"preview");
 vi.stubEnv("VERCEL_URL","klgcr-preview.vercel.app");
 expect(publicAppOrigin()).toBe("https://klgcr-preview.vercel.app");
 vi.stubEnv("VERCEL_URL","localhost:3000");
 expect(publicAppOrigin()).toBe(PRODUCTION_APP_ORIGIN);
});

it("does not emit insecure or credential-bearing remote links",()=>{
 for(const value of ["http://example.test","https://user:password@example.test","not a URL"]) {
  configuration(value);
  expect(()=>publicAppOrigin()).toThrow();
 }
});

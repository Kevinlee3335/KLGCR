import {render,screen} from "@testing-library/react";
import {describe,expect,it,vi} from "vitest";
const {router,state,requireRole}=vi.hoisted(()=>({router:{refresh:vi.fn()},state:{path:"/utmspace"},requireRole:vi.fn()}));
vi.mock("next/navigation",()=>({useRouter:()=>router,usePathname:()=>state.path}));
vi.mock("@/lib/auth",()=>({requireRole}));
vi.mock("next/image",()=>({default:({alt}:{alt:string})=><span>{alt}</span>}));
import Layout from "./layout";

describe("UTMSPACE shared portal layout",()=>{
 it.each(["/utmspace","/utmspace/activity","/utmspace/jobs","/utmspace/checkouts","/utmspace/summary"])("keeps %s free from refresh UI",async(path)=>{
  state.path=path;
  requireRole.mockResolvedValue({username:"UTMSPACE01"});
  const {container}=render(await Layout({children:<section>Page content</section>}));
  const content=container.querySelector(".utm-content");
  expect(requireRole).toHaveBeenCalledWith(["utmspace_viewer"]);
  expect(content?.children).toHaveLength(1);
  expect(content?.textContent).toBe("Page content");
  expect(screen.queryByRole("button",{name:/refresh/i})).toBeNull();
  expect(screen.queryByText(/Updates every minute/i)).toBeNull();
  expect(screen.getByText("Block A & B only")).toBeInTheDocument();
 });
});

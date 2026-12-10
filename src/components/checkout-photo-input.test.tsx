import {act,render,screen,fireEvent,waitFor,cleanup} from "@testing-library/react";
import {afterEach,beforeEach,it,expect,vi} from "vitest";
const state=vi.hoisted(()=>({prepare:vi.fn(),adminPrepare:vi.fn(),upload:vi.fn(),preparePhotos:vi.fn()}));
vi.mock("@/app/(dashboard)/staff/checkouts/actions",()=>({prepareCheckoutEvidence:state.prepare}));
vi.mock("@/app/(dashboard)/admin/checkouts/actions",()=>({prepareAdminInspectionEvidence:state.adminPrepare}));
vi.mock("@/lib/supabase/client",()=>({createClient:()=>({storage:{from:()=>({uploadToSignedUrl:state.upload})}})}));
vi.mock("@/lib/operational-evidence-compression",()=>({prepareOperationalEvidencePhotos:state.preparePhotos}));
import {CheckoutCompletionForm} from "./checkout-photo-input";
beforeEach(()=>{
 URL.createObjectURL=vi.fn(()=>"blob:photo");URL.revokeObjectURL=vi.fn();
 const uploads=Array.from({length:7},(_,i)=>({path:"room/completion/photo"+i,token:"token"+i}));
 state.prepare.mockReset().mockResolvedValue({uploads});state.adminPrepare.mockReset().mockResolvedValue({uploads});state.upload.mockReset().mockResolvedValue({error:null});
 state.preparePhotos.mockReset().mockImplementation(async(files:File[])=>files);
});
afterEach(cleanup);
function seven(){fireEvent.change(screen.getByLabelText("Upload Photos"),{target:{files:Array.from({length:7},(_,i)=>new File(["photo"],"photo"+i+".jpg",{type:"image/jpeg"}))}})}
it("starts the next maintenance photo when a slot opens and submits paths in selection order", async () => {
  let finishFirst!: (result: { error: null }) => void;
  const first = new Promise<{ error: null }>(resolve => { finishFirst = resolve; });
  state.upload.mockImplementation((path: string) => path.endsWith("0") ? first : Promise.resolve({ error: null }));
  const action = vi.fn<(data: FormData) => Promise<void>>(async () => {});
  render(<CheckoutCompletionForm roomId="room" kind="completion" action={action} buttonLabel="Update this defect"><input name="rectifiedDefects" defaultValue="fan"/></CheckoutCompletionForm>);
  seven();
  fireEvent.submit(screen.getByRole("button", { name: "Update this defect" }).closest("form")!);
  await screen.findByText("Uploaded 6 of 7 photos…");
  expect(state.upload).toHaveBeenCalledTimes(7);
  expect(action).not.toHaveBeenCalled();
  await act(async () => { finishFirst({ error: null }); });
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  expect(state.upload).toHaveBeenCalledTimes(7);
  expect(action.mock.calls[0][0].getAll("photoPaths")).toEqual(Array.from({ length: 7 }, (_, i) => `room/completion/photo${i}`));
  expect(action.mock.calls[0][0].get("rectifiedDefects")).toBe("fan");
});
it("waits for in-flight photos before enabling a retry and starts no more after a failure", async () => {
  let finishFirst!: (result: { error: null }) => void;
  const first = new Promise<{ error: null }>(resolve => { finishFirst = resolve; });
  state.upload.mockImplementation((path: string) => {
    if (path.endsWith("0")) return first;
    return Promise.resolve({ error: path.endsWith("1") ? { message: "Network offline" } : null });
  });
  const action = vi.fn<(data: FormData) => Promise<void>>(async () => {});
  render(<CheckoutCompletionForm roomId="room" kind="completion" action={action} buttonLabel="Update this defect"><label>Notes <textarea name="notes"/></label></CheckoutCompletionForm>);
  const notes = screen.getByRole("textbox", { name: "Notes" });
  fireEvent.change(notes, { target: { value: "Fan replaced" } });
  seven();
  fireEvent.submit(screen.getByRole("button", { name: "Update this defect" }).closest("form")!);
  await screen.findByText("Uploaded 1 of 7 photos…");
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  await act(async () => { finishFirst({ error: null }); });
  expect(await screen.findByRole("alert")).toHaveTextContent("Photo 2 could not upload");
  expect(screen.getByRole("button", { name: "Update this defect" })).toBeEnabled();
  expect(notes).toHaveValue("Fan replaced");
  expect(state.upload).toHaveBeenCalledTimes(3);
  expect(action).not.toHaveBeenCalled();
});
it("never marks the defect completed when the seventh upload fails, and keeps all selected photos",async()=>{
 state.upload.mockImplementation(async(path:string)=>({error:path.endsWith("6")?{message:"Network offline"}:null}));
 const action=vi.fn<(data:FormData)=>Promise<void>>(async()=>{});
 render(<CheckoutCompletionForm roomId="room" kind="completion" action={action} buttonLabel="Update this defect"><input name="rectifiedDefects" defaultValue="fan"/></CheckoutCompletionForm>);
 seven();fireEvent.submit(screen.getByRole("button",{name:"Update this defect"}).closest("form")!);
 await waitFor(()=>expect(screen.getByRole("alert")).toHaveTextContent("Photo 7 could not upload"));
 expect(action).not.toHaveBeenCalled();expect(screen.getByRole("status")).toHaveTextContent("7 / 20");
});
it("allows an optional empty Admin inspection gallery and uses the Admin authorization path",async()=>{
 const action=vi.fn<(data:FormData)=>Promise<void>>(async()=>{});state.adminPrepare.mockResolvedValue({uploads:[]});
 render(<CheckoutCompletionForm roomId="room" kind="inspection" action={action} buttonLabel="Complete inspection"><input name="assignee" defaultValue="tech"/></CheckoutCompletionForm>);
 fireEvent.submit(screen.getByRole("button",{name:"Complete inspection"}).closest("form")!);
 await waitFor(()=>expect(action).toHaveBeenCalledTimes(1));expect(state.adminPrepare).toHaveBeenCalledWith("room",[]);expect(state.prepare).not.toHaveBeenCalled();
});

it("uses the prepared image size for signing and transfers the prepared file",async()=>{
 const original=new File(["camera photo"],"repair.jpg",{type:"image/jpeg"});
 const prepared=new File(["small"],"repair.jpg",{type:"image/jpeg"});
 state.preparePhotos.mockResolvedValueOnce([prepared]);
 const action=vi.fn<(data:FormData)=>Promise<void>>(async()=>{});
 render(<CheckoutCompletionForm roomId="room" kind="completion" action={action} buttonLabel="Update this defect"><input name="rectifiedDefects" defaultValue="fan"/></CheckoutCompletionForm>);
 fireEvent.change(screen.getByLabelText("Upload Photos"),{target:{files:[original]}});
 fireEvent.submit(screen.getByRole("button",{name:"Update this defect"}).closest("form")!);
 await waitFor(()=>expect(action).toHaveBeenCalledTimes(1));
 expect(state.preparePhotos).toHaveBeenCalledWith([original]);
 expect(state.prepare).toHaveBeenCalledWith("room","completion",[{type:"image/jpeg",size:5}]);
 expect(state.upload.mock.calls[0][2]).toBe(prepared);
 expect(action.mock.calls[0][0].getAll("photoPaths")).toEqual(["room/completion/photo0"]);
});

it("retries only the failed photo and saves a single complete ordered batch", async () => {
  const originals = Array.from({ length: 20 }, (_, i) => new File([String(i)], `image-${i}.jpg`, { type: "image/jpeg" }));
  state.prepare.mockImplementation(async (_room, _kind, files: unknown[]) => ({
    uploads: files.map((_, i) => ({ path: files.length === 1 ? "retry/19" : `first/${i}`, token: "token" })),
  }));
  state.upload.mockImplementation(async path => ({ error: path === "first/19" ? { message: "Network offline" } : null }));
  const action = vi.fn<(data: FormData) => Promise<void>>(async () => {});
  render(<CheckoutCompletionForm roomId="room" kind="cleaning" action={action} buttonLabel="Complete"><input name="note" defaultValue="cleaned"/></CheckoutCompletionForm>);
  fireEvent.change(screen.getByLabelText("Upload Photos"), { target: { files: originals } });
  const form = screen.getByRole("button", {name: "Complete"}).closest("form")!;
  fireEvent.submit(form);
  expect(await screen.findByRole("alert")).toHaveTextContent("Photo 20 could not upload");
  expect(action).not.toHaveBeenCalled();
  fireEvent.submit(form);
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  expect(state.upload).toHaveBeenCalledTimes(21);
  expect(state.preparePhotos.mock.calls[1][0]).toEqual([originals[19]]);
  expect(action.mock.calls[0][0].getAll("photoPaths")).toEqual([...originals.slice(0, 19).map((_, i) => `first/${i}`), "retry/19"]);
});

it("drops removed photos from a retry, including when their replacements have identical metadata", async () => {
  const original = new File(["old"], "camera.jpg", { type: "image/jpeg", lastModified: 10 });
  const replacement = new File(["new"], "camera.jpg", { type: "image/jpeg", lastModified: 10 });
  const other = new File(["x"], "other.jpg", { type: "image/jpeg" });
  const action = vi.fn<(data: FormData) => Promise<void>>(async () => {});
  state.prepare.mockResolvedValueOnce({ uploads: [{ path: "old", token: "t" }, { path: "fail", token: "t" }] })
    .mockResolvedValueOnce({ uploads: [{ path: "other", token: "t" }, { path: "new", token: "t" }] });
  state.upload.mockImplementation(async path => ({ error: path === "fail" ? { message: "Network offline" } : null }));
  const props = { kind: "completion" as const, action, buttonLabel: "Complete", children: null };
  const {rerender} = render(<CheckoutCompletionForm roomId="one" {...props}/>);
  const input = screen.getByLabelText("Upload Photos");
  fireEvent.change(input, { target: { files: [original, other] } });
  fireEvent.submit(screen.getByRole("button", { name: "Complete" }).closest("form")!);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
  fireEvent.change(input, { target: { files: [replacement] } });
  fireEvent.submit(screen.getByRole("button", { name: "Complete" }).closest("form")!);
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  expect(state.preparePhotos.mock.calls[1][0][1]).toBe(replacement);
  expect(action.mock.calls[0][0].getAll("photoPaths")).toEqual(["other", "new"]);
  rerender(<CheckoutCompletionForm roomId="two" {...props}/>);
  expect(screen.getByRole("status")).toHaveTextContent("0 / 20 photos selected");
});

it("can save only the already uploaded evidence after removing the failed selection", async () => {
  state.upload.mockImplementation(async path => ({error: path.endsWith("6") ? {message: "Offline"} : null}));
  const action = vi.fn<(data: FormData) => Promise<void>>(async () => {});
  render(<CheckoutCompletionForm roomId="one" kind="completion" action={action} buttonLabel="Complete">Notes</CheckoutCompletionForm>);
  seven();
  const form = screen.getByRole("button", { name: "Complete" }).closest("form")!;
  fireEvent.submit(form);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Remove photo 7" }));
  fireEvent.submit(form);
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  expect(state.prepare).toHaveBeenCalledTimes(1);
  expect(state.upload).toHaveBeenCalledTimes(7);
  expect(action.mock.calls[0][0].getAll("photoPaths")).toEqual(Array.from({length: 6}, (_, i) => `room/completion/photo${i}`));
});

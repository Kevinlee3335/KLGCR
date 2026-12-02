import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {beforeAll,beforeEach,expect,it,vi} from "vitest";
const actions=vi.hoisted(()=>({registerMember:vi.fn(),submitMemberRequest:vi.fn(),submitPublicMemberRequest:vi.fn()}));
vi.mock("@/app/membership/actions",()=>actions);
import {MembershipForm} from "./membership-form";
import {MembershipServiceForm} from "./membership-service-form";

beforeAll(()=>{
 HTMLDialogElement.prototype.showModal=vi.fn(function(this:HTMLDialogElement){this.open=true;});
 HTMLDialogElement.prototype.close=vi.fn(function(this:HTMLDialogElement){this.open=false;});
});
beforeEach(()=>{vi.clearAllMocks();actions.submitMemberRequest.mockResolvedValue({error:"Saved for test"});});

it("requires the member's own phone separately from the emergency number for both registration types",()=>{
 render(<MembershipForm/>);
 expect(screen.getByLabelText(/Phone number \*/)).toBeRequired();
 expect(screen.getByLabelText("Emergency contact number")).toBeRequired();
 expect(screen.queryByLabelText("Student card photo",{selector:"input"})).not.toBeInTheDocument();
 fireEvent.change(screen.getByLabelText("Member type"),{target:{value:"outsider"}});
 expect(screen.getByLabelText(/Phone number \*/)).toBeRequired();
 expect(screen.getByLabelText("Student card photo",{selector:"input"})).toBeRequired();
 expect(screen.queryByLabelText("Access Card photo",{selector:"input"})).not.toBeInTheDocument();
 const sample=screen.getByAltText(/UTM student card sample for Alex Tan/);
 expect(sample).toHaveAttribute("src","/images/utm-student-card-sample.webp");
 expect(sample.closest("a")).toHaveAttribute("target","_blank");
});

it("opens only the missing private renewal fields and submits the completed phone with the original token",async()=>{
 const {container}=render(<MembershipForm token={"a".repeat(64)} period="2026-12-01" needsPhone receiptOptional/>);
 const form=container.querySelector("form")!;
 fireEvent.submit(form);
 const modal=screen.getByRole("dialog",{name:"Add your phone number"});
 expect(actions.submitMemberRequest).not.toHaveBeenCalled();
 expect(within(modal).queryByLabelText("Student card photo",{selector:"input"})).not.toBeInTheDocument();
 fireEvent.change(within(modal).getByLabelText(/Phone number \*/),{target:{value:"+60 12 345 6789"}});
 fireEvent.submit(form);
 await waitFor(()=>expect(actions.submitMemberRequest).toHaveBeenCalledTimes(1));
 const values=actions.submitMemberRequest.mock.calls[0][1] as FormData;
 expect(values.get("phone_number")).toBe("+60 12 345 6789");
 expect(values.get("token")).toBe("a".repeat(64));
});

it("asks an existing Non-residence member for the missing student card at renewal",()=>{
 const {container}=render(<MembershipForm token={"b".repeat(64)} period="2026-12-01" needsStudentCard receiptOptional/>);
 fireEvent.submit(container.querySelector("form")!);
 const modal=screen.getByRole("dialog",{name:"Add your student card"});
 expect(within(modal).getByLabelText("Student card photo",{selector:"input"})).toBeRequired();
 expect(within(modal).queryByLabelText(/Phone number \*/)).not.toBeInTheDocument();
 expect(within(modal).getByRole("button",{name:"Save & continue renewal"})).toBeInTheDocument();
});

it("lets a member whose phone and student card are already on file continue without a completion popup",async()=>{
 const {container}=render(<MembershipForm token={"c".repeat(64)} period="2026-12-01" receiptOptional/>);
 fireEvent.submit(container.querySelector("form")!);
 await waitFor(()=>expect(actions.submitMemberRequest).toHaveBeenCalledTimes(1));
 expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("preserves public renewal identity values and the selected receipt while the server requests missing details",async()=>{
 actions.submitPublicMemberRequest.mockResolvedValueOnce({error:"Please complete the required membership details to continue your renewal.",success:"",needsPhone:true,needsStudentCard:true});
 const {container}=render(<MembershipServiceForm intent="renew" receiptOptional={false}/>);
 const form=container.querySelector("form")!;
 fireEvent.change(screen.getByLabelText("Full name"),{target:{value:"Alex Test"}});
 fireEvent.change(screen.getByLabelText("IC / Passport number"),{target:{value:"TEST1234"}});
 fireEvent.change(screen.getByLabelText("Email address"),{target:{value:"alex@example.test"}});
 const receipt=screen.getByLabelText(/Payment receipt/) as HTMLInputElement;
 const file=new File(["test receipt"],"renewal.pdf",{type:"application/pdf"});
 fireEvent.change(receipt,{target:{files:[file]}});
 fireEvent.click(screen.getByRole("checkbox"));
 fireEvent.submit(form);
 const modal=await screen.findByRole("dialog",{name:"Complete your membership details"});
 expect(within(modal).getByLabelText(/Phone number \*/)).toBeRequired();
 expect(within(modal).getByLabelText("Student card photo",{selector:"input"})).toBeRequired();
 expect(screen.getByLabelText("Full name")).toHaveValue("Alex Test");
 expect(screen.getByLabelText("IC / Passport number")).toHaveValue("TEST1234");
 expect(screen.getByLabelText("Email address")).toHaveValue("alex@example.test");
 expect(receipt.files?.[0]).toBe(file);
 expect(screen.getByRole("checkbox")).toBeChecked();
 fireEvent.click(within(modal).getByRole("button",{name:"Back to renewal"}));
 expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
 expect(receipt.files?.[0]).toBe(file);
 expect(screen.getByLabelText("Full name")).toHaveValue("Alex Test");
});

it("submits the requested public phone without resetting entered fields and closes the popup after success",async()=>{
 actions.submitPublicMemberRequest.mockResolvedValueOnce({error:"Complete your phone number",success:"",needsPhone:true,needsStudentCard:false}).mockResolvedValueOnce({error:"",success:"Submitted for review"});
 const {container}=render(<MembershipServiceForm intent="renew" receiptOptional/>);
 const form=container.querySelector("form")!;
 fireEvent.change(screen.getByLabelText("Full name"),{target:{value:"Alex Test"}});
 fireEvent.submit(form);
 const modal=await screen.findByRole("dialog",{name:"Add your phone number"});
 fireEvent.change(within(modal).getByLabelText(/Phone number \*/),{target:{value:"+65 8123 4567"}});
 fireEvent.submit(form);
 await screen.findByRole("status");
 await waitFor(()=>expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
 expect(actions.submitPublicMemberRequest).toHaveBeenCalledTimes(2);
 const values=actions.submitPublicMemberRequest.mock.calls[1][1] as FormData;
 expect(values.get("phone_number")).toBe("+65 8123 4567");
 expect(values.get("full_name")).toBe("Alex Test");
});

it("does not ask cancellation requests for renewal completion details",async()=>{
 actions.submitPublicMemberRequest.mockResolvedValue({error:"",success:"Cancellation submitted"});
 const {container}=render(<MembershipServiceForm intent="cancel" receiptOptional/>);
 fireEvent.submit(container.querySelector("form")!);
 await screen.findByRole("status");
 await waitFor(()=>expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
 expect(screen.queryByLabelText(/Phone number \*/)).not.toBeInTheDocument();
 expect(screen.queryByLabelText("Student card photo",{selector:"input"})).not.toBeInTheDocument();
});

it("offers a rear-camera student-card photo and rejects an oversized image before decoding",async()=>{
 render(<MembershipForm/>);
 fireEvent.change(screen.getByLabelText("Member type"),{target:{value:"outsider"}});
 const region=screen.getByRole("region",{name:"Student card photo"});
 const input=within(region).getByLabelText("Student card photo",{selector:"input"}) as HTMLInputElement;
 expect(input).toHaveAttribute("name","student_card");
 fireEvent.click(within(region).getByRole("button",{name:"Take photo"}));
 expect(input).toHaveAttribute("capture","environment");
 fireEvent.click(within(region).getByRole("button",{name:"Upload photo"}));
 expect(input).not.toHaveAttribute("capture");
 fireEvent.change(input,{target:{files:[new File([new Uint8Array(20*1024*1024+1)],"too-large.jpg",{type:"image/jpeg"})]}});
 expect(await within(region).findByRole("alert")).toHaveTextContent("up to 20 MB");
 expect(input.value).toBe("");
});

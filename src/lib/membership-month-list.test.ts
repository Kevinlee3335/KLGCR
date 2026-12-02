import {expect,it} from "vitest";
import {selectedMemberMonth,memberMonthLabel,memberMonthUrl} from "./membership-month-list";
it("defaults to the Malaysia day and validates month/year without losing the chosen month",()=>{
 expect(selectedMemberMonth(undefined,undefined,"2026-12-02")).toBe("2026-12");
 expect(selectedMemberMonth("2026-11",undefined,"2026-12-02")).toBe("2026-11");
 expect(selectedMemberMonth("2026-13",undefined,"2026-12-02")).toBe("2026-12");
 expect(selectedMemberMonth("2026-11","2027","2026-12-02")).toBe("2027-11");
 expect(selectedMemberMonth("2026-11","oops","2026-12-02")).toBe("2026-11");
 expect(memberMonthLabel("2026-12")).toBe("December 2026");
 expect(memberMonthLabel("2026-11",true)).toBe("Nov");
});
it("encodes names and keeps navigation state without leaking unrelated parameters",()=>{
 const url=new URL(memberMonthUrl("2026-11",{q:"Amir & family",status:"active",page:2,id:"member",paymentPage:3}),"https://example.test");
 expect(Object.fromEntries(url.searchParams)).toEqual({month:"2026-11",q:"Amir & family",status:"active",page:"2",id:"member",paymentPage:"3"});
 expect(memberMonthUrl("2026-11",{page:1})).toBe("/admin/members?month=2026-11");
});

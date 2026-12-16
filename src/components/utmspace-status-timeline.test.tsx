import { render,screen,within } from "@testing-library/react";
import {describe,expect,it} from "vitest";
import {UtmspaceStatusTimeline} from "./utmspace-status-timeline";

describe("UTMSPACE Status Timeline",()=>{
  it("shows current status as authoritative, preserves repeat transitions and orders actual dates in Malaysia time",()=>{
    render(<UtmspaceStatusTimeline currentStatus="Pending Material" events={[
      {label:"In Progress",at:"2026-12-15T03:00:00+00:00"},
      {label:"Job Assigned",at:"2026-12-15T01:05:00+00:00"},
      {label:"Pending Material",at:"2026-12-15T04:30:00+00:00"},
      {label:"In Progress",at:"2026-12-15T05:30:00+00:00"},
    ]}/>);
    expect(screen.getByRole("heading",{name:"Timeline Status"})).toBeVisible();
    expect(screen.getByText("Current status")).toBeVisible();
    expect(screen.getAllByText("Pending Material")[0]).toBeVisible();
    const list=screen.getByRole("list",{name:"Recorded status history"});
    const rows=within(list).getAllByRole("listitem");
    expect(rows.map(row=>row.querySelector("strong")?.textContent)).toEqual(["Job Assigned","In Progress","Pending Material","In Progress"]);
    expect(rows.map(row=>row.querySelector("time")?.dateTime)).toEqual(["2026-12-15T01:05:00+00:00","2026-12-15T03:00:00+00:00","2026-12-15T04:30:00+00:00","2026-12-15T05:30:00+00:00"]);
    expect(rows[3]).toHaveTextContent(/15 Dec 2026.*1:30 pm/i);
  });
  it("shows each actual historical actor and assignment in its own event without inventing missing attribution",()=>{
    render(<UtmspaceStatusTimeline currentStatus="Completed" events={[
      {label:"Complaint Submitted",at:"2026-12-15T01:00:00+00:00",actor_name:null},
      {label:"Job Assigned",at:"2026-12-15T01:05:00+00:00",actor_name:"Fikri",assigned_to_name:"Faiz"},
      {label:"Job Transferred",at:"2026-12-15T01:15:00+00:00",actor_name:"Kevin Lee",previous_assignee_name:"Faiz",assigned_to_name:"Abdullah"},
      {label:"Completed",at:"2026-12-15T02:00:00+00:00",actor_name:"Abdullah"},
      {label:"Painting completed",at:"2026-12-15T02:30:00+00:00",actor_name:"Fikri",performed_by_name:"General Worker"},
      {label:"Ready for Occupancy",at:null,actor_name:"private@contact.example",assigned_to_name:"0123456789"},
    ]}/>);
    const rows=within(screen.getByRole("list",{name:"Recorded status history"})).getAllByRole("listitem");
    expect(rows[0].querySelector("dl")).toBeNull();
    expect(rows[1]).toHaveTextContent("ByFikriAssigned toFaiz");
    expect(rows[2]).toHaveTextContent("ByKevin LeePreviously assigned toFaizAssigned toAbdullah");
    expect(rows[3]).toHaveTextContent("ByAbdullah");
    expect(rows[4]).toHaveTextContent("Completed byGeneral WorkerRecorded byFikri");
    expect(rows[5].querySelector("dl")).toBeNull();
    expect(screen.queryByText("private@contact.example")).not.toBeInTheDocument();
  });
  it("never invents a date for an undated event",()=>{
    render(<UtmspaceStatusTimeline currentStatus="KIV" events={[{label:"KIV",at:null}]}/>);
    expect(screen.getByText("Date not recorded")).toBeVisible();
    expect(screen.getByRole("listitem").querySelector("time")).toBeNull();
  });
  it("distinguishes a genuine empty history from unavailable history",()=>{
    const {rerender}=render(<UtmspaceStatusTimeline currentStatus="New" events={[]}/>);
    expect(screen.getByText("No recorded timeline events.")).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<UtmspaceStatusTimeline currentStatus="New" events={[]} unavailable/>);
    expect(screen.getByRole("status")).toHaveTextContent("Timeline history is currently unavailable");
    expect(screen.queryByText("No recorded timeline events.")).toBeNull();
  });
});

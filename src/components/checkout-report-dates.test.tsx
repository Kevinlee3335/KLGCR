import {render, screen, within} from "@testing-library/react";
import {describe, expect, it} from "vitest";
import {CheckoutReportDates} from "./checkout-report-dates";

const createdAt = "2026-12-02T16:00:00Z";
const previousReadyAt = "2026-12-11T17:15:00Z";
const reportAt = "2026-12-15T18:00:00Z";

describe("checkout Created display", () => {
  it("retains the original date without additional labels for unresolved single reports", () => {
    const {container, rerender} = render(<CheckoutReportDates createdAt={createdAt}/>);
    expect(container.textContent).toBe("03/12/2026");
    expect(container.querySelector("time")).toHaveAttribute("datetime", createdAt);
    rerender(<CheckoutReportDates createdAt={createdAt} reports={[]}/>);
    expect(container.textContent).toBe("03/12/2026");
  });

  it("shows a genuine single-report completion date and no unnecessary round number", () => {
    const {container, rerender} = render(<CheckoutReportDates createdAt={createdAt} reports={[]} currentRoundCompletedAt={previousReadyAt}/>);
    expect(screen.getByText("Completed:")).toHaveTextContent("Completed: 12/12/2026");
    expect(screen.queryByText("1st Completed:")).not.toBeInTheDocument();
    expect(Array.from(container.querySelectorAll("time"), node => node.textContent)).toEqual(["03/12/2026", "12/12/2026"]);
    rerender(<CheckoutReportDates createdAt={createdAt} reports={[]} currentRoundCompletedAt="2026-12-01T12:00:00Z"/>);
    expect(screen.queryByText("Completed:")).not.toBeInTheDocument();
  });

  it("shows the second completion after the second report", () => {
    const {container} = render(<CheckoutReportDates createdAt={createdAt} reports={[
      {report_at: reportAt, previous_ready_at: previousReadyAt},
    ]} currentRoundCompletedAt="2026-12-18T02:30:00Z"/>);
    expect(Array.from(container.querySelectorAll("time"), node => node.textContent)).toEqual(["03/12/2026", "12/12/2026", "16/12/2026", "18/12/2026"]);
    expect(screen.getByText("2nd Completed:")).toHaveTextContent("18/12/2026");
  });

  it("shows each actual prior completion and subsequent report in chronological MYT dates", () => {
    const {container} = render(<CheckoutReportDates createdAt={createdAt} reports={[
      {report_at: reportAt, previous_ready_at: previousReadyAt},
      {report_at: "2026-12-17T17:00:00Z", previous_ready_at: "2026-12-16T19:00:00Z"},
    ]} currentRoundCompletedAt="2026-12-18T19:00:00Z"/>);
    expect(Array.from(container.querySelectorAll("time"), node => node.textContent)).toEqual([
      "03/12/2026", "12/12/2026", "16/12/2026", "17/12/2026", "18/12/2026", "19/12/2026",
    ]);
    expect(screen.getByText("1st Completed:")).toHaveTextContent("1st Completed: 12/12/2026");
    expect(screen.getByText("2nd Report:")).toHaveTextContent("2nd Report: 16/12/2026");
    expect(screen.getByText("2nd Completed:")).toHaveTextContent("2nd Completed: 17/12/2026");
    expect(screen.getByText("3rd Report:")).toHaveTextContent("3rd Report: 18/12/2026");
    expect(screen.getByText("3rd Completed:")).toHaveTextContent("3rd Completed: 19/12/2026");
    expect(within(screen.getByText("2nd Report:")).getByText("16/12/2026")).toHaveAttribute("datetime", reportAt);
  });

  it("never claims completion when genuine prior Ready is absent", () => {
    render(<CheckoutReportDates createdAt={createdAt} reports={[{report_at: reportAt, previous_ready_at: null}]}/>);
    expect(screen.queryByText("1st Completed:")).not.toBeInTheDocument();
    expect(screen.getByText("2nd Report:")).toHaveTextContent("16/12/2026");
    expect(screen.queryByText("2nd Completed:")).not.toBeInTheDocument();
  });

  it("omits stale completions without shifting the chronological report numbers", () => {
    render(<CheckoutReportDates createdAt={createdAt} reports={[
      {report_at: reportAt, previous_ready_at: "2026-12-16T12:00:00Z"},
      {report_at: "2026-12-17T18:00:00Z", previous_ready_at: previousReadyAt},
    ]} currentRoundCompletedAt="2026-12-17T17:59:00Z"/>);
    expect(screen.queryByText("1st Completed:")).not.toBeInTheDocument();
    expect(screen.queryByText("2nd Completed:")).not.toBeInTheDocument();
    expect(screen.queryByText("3rd Completed:")).not.toBeInTheDocument();
    expect(screen.getByText("2nd Report:")).toHaveTextContent("16/12/2026");
    expect(screen.getByText("3rd Report:")).toHaveTextContent("18/12/2026");
  });

  it("does not renumber a malformed or reversed history", () => {
    const {container, rerender} = render(<CheckoutReportDates createdAt={createdAt} reports={[
      {report_at: reportAt, previous_ready_at: previousReadyAt},
      {report_at: "2026-12-14T18:00:00Z", previous_ready_at: null},
    ]}/>);
    expect(container.textContent).toBe("03/12/2026");
    rerender(<CheckoutReportDates createdAt={createdAt} reports={[{report_at: "wrong"}]}/>);
    expect(container.textContent).toBe("03/12/2026");
  });
});

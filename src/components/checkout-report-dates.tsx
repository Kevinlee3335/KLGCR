import {Fragment} from "react";
import {checkedCheckoutCurrentRoundCompletedAt, checkedCheckoutReinspectionReports, checkoutReportOrdinal} from "@/lib/checkout-report-dates";
import styles from "./checkout-progress-controls.module.css";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kuala_Lumpur", day: "2-digit", month: "2-digit", year: "numeric",
});

function DateValue({value}: {value: string}) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

function CompletedDate({value, round}: {value: string; round?: number}) {
  return <span className={styles.completedDate}>{round ? `${checkoutReportOrdinal(round)} Completed:` : "Completed:"} <DateValue value={value}/></span>;
}

/** Preserve Created, followed by actual historical report and completion dates in order. */
export function CheckoutReportDates({createdAt, reports, currentRoundCompletedAt}: {createdAt: string; reports?: unknown; currentRoundCompletedAt?: unknown}) {
  const history = checkedCheckoutReinspectionReports(reports, createdAt);
  const completedAt = checkedCheckoutCurrentRoundCompletedAt(currentRoundCompletedAt, createdAt, history);
  if (!history?.length && !completedAt) return <DateValue value={createdAt}/>;
  return <div className={styles.reportDates}>
    <DateValue value={createdAt}/>
    {history?.map((report, index) => <Fragment key={`${report.report_at}-${index}`}>
      {report.previous_ready_at && <CompletedDate value={report.previous_ready_at} round={index + 1}/>}
      <span className={styles.reportDate}>{checkoutReportOrdinal(index + 2)} Report: <DateValue value={report.report_at}/></span>
    </Fragment>)}
    {completedAt && <CompletedDate value={completedAt} round={history?.length ? history.length + 1 : undefined}/>}
  </div>;
}

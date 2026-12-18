import {checkedCheckoutReinspectionReports, checkoutReportOrdinal} from "@/lib/checkout-report-dates";
import styles from "./checkout-progress-controls.module.css";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kuala_Lumpur", day: "2-digit", month: "2-digit", year: "numeric",
});

function DateValue({value}: {value: string}) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

/** Keep the original Created value first, with additional dates only for genuine later reports. */
export function CheckoutReportDates({createdAt, reports}: {createdAt: string; reports?: unknown}) {
  const history = checkedCheckoutReinspectionReports(reports);
  if (!history?.length) return <DateValue value={createdAt}/>;
  const firstCompleted = history[0].previous_ready_at;
  return <div className={styles.reportDates}>
    <DateValue value={createdAt}/>
    {firstCompleted && <span className={styles.completedDate}>1st Completed: <DateValue value={firstCompleted}/></span>}
    {history.map((report, index) => <span key={`${report.report_at}-${index}`} className={styles.reportDate}>
      {checkoutReportOrdinal(index + 2)} Report: <DateValue value={report.report_at}/>
    </span>)}
  </div>;
}

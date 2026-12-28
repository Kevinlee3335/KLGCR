export const complaintStatuses = ["new","under_review","kiv","assigned","rejected","closed"] as const;
export const priorities = ["low","normal","high","urgent"] as const;
export const sources = ["google_form","manual","cleaning","flex","other"] as const;
export const jobStatuses = ["assigned","in_progress","pending_material","waiting_checkout","under_monitoring","kiv","completed","cancelled"] as const;
export const titleCase = (value: string) => value === "kiv" ? "KIV" : value === "waiting_checkout" ? "Waiting for Check-out" : value.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
// Display only: the persisted complaint workflow still uses "closed".
export const complaintStatusLabel = (value: string) => value === "closed" ? "Completed" : titleCase(value);
const dateFormatter = new Intl.DateTimeFormat("en-MY", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kuala_Lumpur" });
export const formatDate = (value: string) => dateFormatter.format(new Date(value));

export type ComplaintRow = {
  id:string; complaint_no:string; source:string; source_reference?:string|null; room_no:string; complainant_name:string|null; complainant_contact:string|null;
  availability_date:string|null;availability_time:string|null;room_access_permission:string|null;
  category:string; description:string; priority:string; status:string; submitted_at:string; assigned_at:string|null;
  block:{id:number;code:string}|null; assignee:{id:string;full_name:string}|null;
  jobs?:{status:string}[];
};
export type JobRow = {
  id:string;job_no:string;room_no:string;category:string;description:string;priority:string;status:string;assigned_to:string;assigned_at:string;updated_at:string;
  started_at:string|null;completed_at:string|null;action_taken:string|null;monitoring_note:string|null;monitoring_started_at:string|null;monitoring_review_at:string|null;pending_material_note:string|null;block:{id:number;code:string}|null;assignee?:{id:string;full_name:string}|null;complaint?:{id?:string;complaint_no:string;source?:string|null;source_reference?:string|null;photo_url?:string|null;complainant_name?:string|null;complainant_contact?:string|null;reporter_name?:string|null;reporter_phone?:string|null;reporter_email?:string|null;availability_date?:string|null;availability_time?:string|null;room_access_permission?:string|null;submitted_at?:string|null;reviewed_at?:string|null;reviewer?:{full_name:string}|null}|null;
  checkout_date?:string|null;checkout_note?:string|null;
  kiv_note?:string|null;kiv_started_at?:string|null;kiv_previous_status?:string|null;
  appointments?:{appointment_date:string;appointment_time:string;status:string}[];
};

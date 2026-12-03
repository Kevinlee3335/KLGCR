export type AppRole = "admin" | "maintenance_staff" | "cleaner" | "management_viewer" | "gym_patrol" | "checkout_viewer";
export type Profile = { id:string; username:string; full_name:string; role:AppRole; is_active:boolean; is_super_admin?:boolean; blocks?:{code:string;name:string}[] };
export const roleHome = (role: AppRole) => role === "checkout_viewer" ? "/checkout-summary" : role === "gym_patrol" ? "/gym" : role === "admin" ? "/admin" : role === "cleaner" ? "/staff" : role === "maintenance_staff" ? "/staff" : "/admin";
export const roleLabel: Record<AppRole,string> = {checkout_viewer:"UTMSPACE Summary (Read only)",gym_patrol:"Gym Patrol (Read only)",admin:"Administrator",maintenance_staff:"Maintenance Staff",cleaner:"Cleaner / Housekeeping",management_viewer:"Management Viewer"};

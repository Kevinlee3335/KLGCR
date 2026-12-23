// Explicit department IDs. Business reports never contain IT findings or usage data.
export const managementRoles = ['manager','it','maintenance','housekeeping','finance','inventory','purchasing','safety','contractor'] as const;
export type ManagementRole = typeof managementRoles[number];
export const businessRoles = managementRoles.filter(role=>role!=='it');
export const roleLabels:Record<ManagementRole,string> = {
 manager:'AI General Manager',it:'AI IT Engineer',maintenance:'AI Maintenance',housekeeping:'AI Housekeeping',
 finance:'AI Finance',inventory:'AI Inventory',purchasing:'AI Purchasing',safety:'AI Safety',contractor:'AI Contractor',
};
export const roleDescriptions:Record<ManagementRole,string> = {
 manager:'Cross-department management and trend analysis',it:'System execution and technical reliability',
 maintenance:'Complaints, repair workload and monitoring',housekeeping:'Cleaning and check-out room readiness',
 finance:'Rental, utilities, Gym collections and review',inventory:'Stock, material issues and reorder levels',
 purchasing:'Purchase orders, material requests and quotation approval',
 safety:'Fire inspections, certificates and safety follow-up',contractor:'Scheduled servicing and contractor follow-up',
};
export function canReadManagementPrivate(profile:{role?:string;is_super_admin?:boolean;username?:string}|null):boolean {
 return profile?.role==='admin' && profile.is_super_admin===true && profile.username==='kevinlee3335';
}

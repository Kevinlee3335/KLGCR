import { z } from "zod";

/** Own contact number, separate from the existing emergency contact. */
export const membershipPhoneSchema = z.string().trim().min(1, "Enter your own phone number.").max(40)
  .regex(/^\+?[0-9() .-]+$/, "Enter a valid phone number.")
  .transform(value => value.replace(/[() .-]/g, ""))
  .refine(value => /^\+?[0-9]{7,15}$/.test(value), "Enter a valid phone number with 7 to 15 digits.");

export type MembershipProfile = { member_type: string; phone_number?: string | null; student_card_path?: string | null };
export function missingMembershipDetails(member: MembershipProfile | null) {
  return {
    needsPhone: !member?.phone_number?.trim(),
    // Unmatched public requests get a generic completion prompt, never member details.
    needsStudentCard: !member || (member.member_type === "outsider" && !member.student_card_path?.trim()),
  };
}

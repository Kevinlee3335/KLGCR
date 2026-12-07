/** Build a click-to-chat destination without changing the saved contact value. */
export function whatsappPhoneHref(value: string | null | undefined): string | null {
  const phone = value?.trim();
  // Reject emails, extensions, fax labels and compound contacts. In particular,
  // never concatenate two numbers into a different person's destination.
  if (!phone || !/^\+?[\d\s().-]+$/.test(phone) || /[\r\n]/.test(phone)) return null;
  let digits = phone.replace(/[\s().-]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) {
    // This residence's unprefixed national contacts are Malaysian.
    if (!/^0[1-9]\d{7,9}$/.test(digits)) return null;
    digits = `60${digits.slice(1)}`;
  } else if (!digits.startsWith("60")) {
    // Other countries must be explicit (+ or 00), avoiding country guesses.
    return null;
  }
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  if (digits.startsWith("60") && !/^60[1-9]\d{7,9}$/.test(digits)) return null;
  return `https://wa.me/${digits}`;
}

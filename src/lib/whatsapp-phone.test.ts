import { describe, expect, it } from "vitest";
import { whatsappPhoneHref } from "./whatsapp-phone";

describe("WhatsApp contact destinations", () => {
  it.each([
    ["0184015512", "60184015512"], ["011-2345 6789", "601123456789"],
    ["+60 (12) 345-6789", "60123456789"], ["60123456789", "60123456789"],
    ["0060 12 345 6789", "60123456789"], ["+65 8123 4567", "6581234567"],
    ["0062 812 3456 7890", "6281234567890"], ["+44 20 7946 0958", "442079460958"],
    ["03-1234 5678", "60312345678"],
  ])("normalizes %s only for the outgoing link", (phone, digits) => {
    expect(whatsappPhoneHref(phone)).toBe(`https://wa.me/${digits}`);
  });
  it.each([null, undefined, "", "   ", "—", "Not provided", "0123", "0000000000", "+600123456789",
    "person@example.com", "0123456789 / 0198765432", "0123456789, 0198765432",
    "0123456789\n0198765432", "0123456789 ext 12", "Fax: 0312345678", "++60123456789",
    "javascript:alert(1)", "https://example.com", "+1234567890123456", "81234567",
  ])("does not invent a destination for %s", phone => {
    expect(whatsappPhoneHref(phone)).toBeNull();
  });
});

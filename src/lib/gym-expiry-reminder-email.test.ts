// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildEmailContent } from "./email-layout";
import { buildGymExpiryReminderEmail, gymRenewalQrUrl, type GymExpiryReminderEmailInput } from "./gym-expiry-reminder-email";

const token = "0123456789abcdef".repeat(4);
const origin = "https://klgcr-maintenance-system.vercel.app";
const fixture: GymExpiryReminderEmailInput = { stage: "first", fullName: "Test Member", expiresOn: "2026-11-30", periodStart: "2026-12-01", renewalToken: token };

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
});
afterEach(() => vi.unstubAllEnvs());

describe("Gym expiry reminder emails", () => {
  it("links the first reminder and its QR to the same recipient's renewal page", () => {
    const message = buildGymExpiryReminderEmail(fixture);
    const link = `${origin}/membership/manage/${token}`;
    expect(message.subject).toBe("Gym Membership Expired – Renewal or Cancellation");
    expect(message.text).toContain("expired on 30 November 2026");
    expect(message.text).toContain("for December 2026");
    expect(message.text).toContain(`Renew membership: ${link}`);
    expect(message.text).toContain("return your gym access card and collect your deposit refund");
    expect(message.html).toContain(`href="${link}"`);
    expect(message.html).toContain(`src="${origin}/api/membership/renewal-qr/${token}"`);
    expect(message.html).not.toMatch(/membership\/(?:register|card)|api\.qrserver|chart\.googleapis/);
    expect(message.text).not.toContain("your deposit will be forfeited");
  });

  it.each([
    ["2026-12-01", "2026-11-30", "31 December 2026"],
    ["2027-04-01", "2027-03-31", "30 April 2027"],
    ["2027-02-01", "2027-01-31", "28 February 2027"],
    ["2028-02-01", "2028-01-31", "29 February 2028"],
    ["2027-01-01", "2026-12-31", "31 January 2027"],
  ])("uses the actual month-end deadline for %s", (periodStart, expiresOn, deadline) => {
    const message = buildGymExpiryReminderEmail({ ...fixture, stage: "final", periodStart, expiresOn, renewalToken: "" });
    expect(message.subject).toContain(deadline);
    expect(message.text).toContain(`by ${deadline}`);
    expect(message.text).toContain("If your access card has not been returned by this deadline and your deposit remains uncollected, your deposit will be forfeited.");
    expect(message.html).toContain("<strong>If your access card has not been returned");
    expect(message.html).not.toContain("<img");
    expect(message.text).not.toContain("/membership/manage/");
  });

  it.each(["first", "final"] as const)("keeps the disregard instruction and Admin identity in the %s email", stage => {
    const message = buildGymExpiryReminderEmail({ ...fixture, stage });
    expect(message.text).toContain("If you have already renewed your membership or returned your access card, please disregard this email.");
    expect(message.html).toContain("If you have already renewed your membership or returned your access card, please disregard this email.");
    expect(message.text.match(/KLGCR Administration/g)).toHaveLength(1);
    expect(message.text.match(/Management Office Contact/g)).toHaveLength(1);
    expect(message.text).toContain("klgresidenceenquiry@gmail.com");
    expect(message.text).not.toContain("KLGCR Maintenance");
    const wrapped = buildEmailContent(message);
    expect(wrapped.html).toContain("border-top:4px solid #b99a57");
    expect(wrapped.html).toContain("Sent from klgcr.noreply@gmail.com");
    expect(wrapped.html.includes("QR code for your personal gym membership renewal page")).toBe(stage === "first");
  });

  it("escapes names, falls back for a blank name and replaces a configured localhost origin", () => {
    const escaped = buildGymExpiryReminderEmail({ ...fixture, fullName: "<script>& Member" });
    expect(escaped.html).toContain("Dear &lt;script&gt;&amp; Member,");
    expect(escaped.html).not.toContain("<script>");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    const blank = buildGymExpiryReminderEmail({ ...fixture, fullName: " " });
    expect(blank.text).toContain("Dear Member,");
    expect(blank.html).toContain(`${origin}/membership/manage/${token}`);
    expect(blank.html).not.toContain("localhost");
  });

  it.each([
    { periodStart: "2026-12-15" }, { expiresOn: "2026-12-31" }, { expiresOn: "2026-02-30" },
    { periodStart: "2026-13-01" }, { renewalToken: "short" },
  ])("blocks inconsistent source values rather than sending a false notice: %j", change => {
    expect(() => buildGymExpiryReminderEmail({ ...fixture, ...change })).toThrow();
  });
  it("does not treat an unknown reminder stage as a final forfeiture notice", () => {
    expect(() => buildGymExpiryReminderEmail({ ...fixture, stage: "unexpected" as "final" })).toThrow("Invalid membership reminder stage");
    expect(() => gymRenewalQrUrl("not-a-token")).toThrow("Invalid membership renewal token");
  });
});

import { COMMON_EMAIL_FOOTER } from "./email";
import { appOrigin, escapeHtml, memberLink, validToken } from "./membership";

export type GymExpiryReminderStage = "first" | "final";

export type GymExpiryReminderEmailInput = {
  stage: GymExpiryReminderStage;
  fullName: string;
  expiresOn: string;
  periodStart: string;
  renewalToken: string;
};

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", day: "numeric", month: "long", year: "numeric",
});
const monthFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", month: "long", year: "numeric",
});

function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Invalid membership reminder date.");
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error("Invalid membership reminder date.");
  }
  return date;
}

/** The QR contains the same private renewal URL as the recipient's email link. */
export function gymRenewalQrUrl(token: string) {
  if (!validToken(token)) throw new Error("Invalid membership renewal token.");
  return `${appOrigin()}/api/membership/renewal-qr/${token}`;
}

/** Deterministic content: retries use the saved cycle, not the worker's current date. */
export function buildGymExpiryReminderEmail(input: GymExpiryReminderEmailInput) {
  if (input.stage !== "first" && input.stage !== "final") throw new Error("Invalid membership reminder stage.");
  const expiry = calendarDate(input.expiresOn);
  const period = calendarDate(input.periodStart);
  if (period.getUTCDate() !== 1 || input.expiresOn >= input.periodStart) {
    throw new Error("The membership must have expired before the reminder month.");
  }
  const name = input.fullName.trim() || "Member";
  const month = monthFormatter.format(period);
  const deadline = dateFormatter.format(new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() + 1, 0, 12)));
  const disregard = "If you have already renewed your membership or returned your access card, please disregard this email.";
  const signoff = "Thank you for your cooperation.";
  const signature = "KLGCR Administration";
  // The signature supplies the organisation name; retain the approved plain-text
  // contact details/hours once. The shared HTML renderer supplies its own footer.
  const contactFooter = COMMON_EMAIL_FOOTER.split("\n\n").slice(1).join("\n\n");
  const paragraph = (value: string) => `<p>${escapeHtml(value)}</p>`;

  if (input.stage === "first") {
    if (!validToken(input.renewalToken)) throw new Error("Invalid membership renewal token.");
    const renewalLink = memberLink(input.renewalToken);
    const qrUrl = gymRenewalQrUrl(input.renewalToken);
    const opening = `Your Non Residence gym membership expired on ${dateFormatter.format(expiry)} and has not been renewed for ${month}.`;
    const renewal = "If you wish to continue using the gym, kindly renew your membership using the link below or scan the QR code to open your personal renewal page.";
    const cancellation = "If you do not wish to renew, please visit the Management Office to return your gym access card and collect your deposit refund.";
    return {
      subject: "Gym Membership Expired – Renewal or Cancellation",
      text: [`Dear ${name},`, opening, renewal, `Renew membership: ${renewalLink}\nRenewal QR code: ${qrUrl}`, cancellation, disregard, signoff, signature, contactFooter].join("\n\n"),
      html: [paragraph(`Dear ${name},`), paragraph(opening), paragraph(renewal),
        `<p><a href="${escapeHtml(renewalLink)}" style="color:#75621e;font-weight:bold">Renew membership</a></p>`,
        `<p><a href="${escapeHtml(renewalLink)}"><img src="${escapeHtml(qrUrl)}" width="240" height="240" alt="QR code for your personal gym membership renewal page" referrerpolicy="no-referrer" /></a></p>`,
        paragraph(cancellation), paragraph(disregard), paragraph(signoff), paragraph(signature)].join(""),
    };
  }

  const opening = `Our records show that your Non Residence gym membership has not been renewed for ${month}.`;
  const instruction = `Kindly visit the Management Office by ${deadline} to return your gym access card and collect your deposit refund.`;
  const consequence = "If your access card has not been returned by this deadline and your deposit remains uncollected, your deposit will be forfeited.";
  return {
    subject: `Final Reminder – Access Card Return and Deposit Collection by ${deadline}`,
    text: [`Dear ${name},`, opening, instruction, consequence, disregard, signoff, signature, contactFooter].join("\n\n"),
    html: [paragraph(`Dear ${name},`), paragraph(opening), paragraph(instruction),
      `<p><strong>${escapeHtml(consequence)}</strong></p>`, paragraph(disregard), paragraph(signoff), paragraph(signature)].join(""),
  };
}

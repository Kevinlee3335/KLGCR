import { createHash, randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { loadFlexGroups } from "@/lib/flex-inspection-catalog";
import { signatureSchema } from "@/lib/purchase-orders/signature";
import { gmailGateway } from "@/lib/billing-mail";
import { BILLING_MAIL_FROM } from "@/lib/billing-mail-settings";
import { malaysiaDate } from "@/lib/checkout-occupancy-report";
import { isFlexPeriod } from "@/lib/flex-inspection";
import { flexInspectionSendDate, latestDueFlexInspectionPeriod } from "@/lib/flex-inspection-mail-schedule";
import { flexInspectionMailRecipients, type FlexInspectionMailRecipients } from "@/lib/flex-inspection-mail-settings";
import { loadFlexInspectionForReport } from "@/lib/flex-inspection-store";
import { generateFlexInspectionReportPack } from "@/lib/flex-reports/generate";
import { createAdminClient } from "@/lib/supabase/admin";

const deliveryTable = "flex_inspection_reviews";
const maximumPdfBytes = 12_000_000;
const contract = 2;
const manuallySentPeriod = "2026-12";
const archiveBucket = "fire-safety-inspection-archive";
const externalReports = new Set(["fire-extinguisher", "exit-sign", "emergency-light"]);
const uncertainDelivery = "Gmail did not confirm delivery. Checking again uses the same delivery key.";
const gatewayNotReady = "The company Gmail gateway has not enabled Flex emails with CC.";

type FlexMailClaim = {
  period: string;
  recipient: string;
  kevin_verified_at: string | null;
  fikri_verified_at: string | null;
};

type FlexMailOutcome = {
  status: "pending" | "sent" | "failed" | "uncertain";
  sent_at: string | null;
  error: string | null;
};

function matchesFlexRecipients(result: { to?: unknown; cc?: unknown }, { to, cc }: FlexInspectionMailRecipients) {
  return result.to === to && Array.isArray(result.cc)
    && result.cc.length === cc.length && result.cc.every((email, index) => email === cc[index]);
}

function deliveryError(message: string): FlexMailOutcome {
  return { status: "failed", sent_at: null, error: message };
}

function deliveryUncertain(): FlexMailOutcome {
  return { status: "uncertain", sent_at: null, error: uncertainDelivery };
}

async function validatePdf(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maximumPdfBytes || Buffer.from(bytes.subarray(0, 5)).toString() !== "%PDF-") {
    throw new Error("The inspection PDF is invalid or exceeds the 12 MB email limit.");
  }
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  if (pdf.getPageCount() !== 3 || pdf.getPages().some(page => !page.node.Contents())) {
    throw new Error("The Flex email must contain all three readable inspection reports.");
  }
  return createHash("sha256").update(bytes).digest("hex");
}

function outboundArchive(period: string) {
  // This is NOT the original four-report Documents archive. Freeze the exact
  // external pack for this delivery key before any gateway send is attempted.
  const folder = `cd/${period}`;
  const name = "flex-delivery.pdf";
  const path = `${folder}/${name}`;
  const storage = createAdminClient().storage.from(archiveBucket);
  const read = async () => {
    const result = await storage.list(folder, { search: name, limit: 10 });
    if (result.error) throw Error("Unable to check the private Flex delivery archive.");
    if (!result.data.some(object => object.name === name)) return null;
    const file = await storage.download(path);
    if (file.error) throw Error("Unable to read the archived Flex delivery PDF.");
    const bytes = new Uint8Array(await file.data.arrayBuffer());
    await validatePdf(bytes);
    return bytes;
  };
  const freeze = async (bytes: Uint8Array) => {
    const hash = await validatePdf(bytes);
    const upload = await storage.upload(path, Buffer.from(bytes), {
      contentType: "application/pdf", cacheControl: "0", upsert: false,
    });
    const saved = await read();
    if (!saved || (upload.error === null && await validatePdf(saved) !== hash)) {
      throw Error("Unable to verify the private Flex delivery archive.");
    }
    return saved;
  };
  return { read, freeze };
}

async function validatedInspection(period: string) {
  const { inspection, inspectorId, inspectorSignature } = await loadFlexInspectionForReport(period);
  if (!inspection.completedAt || inspection.period !== period || inspection.inspectionDate?.slice(0, 7) !== period) {
    throw Error("A completed inspection for this month is required before sending.");
  }
  if (!inspectorId || !inspection.inspectedByName?.trim() || !signatureSchema.safeParse(inspectorSignature).success) {
    throw Error("The inspector's genuine captured signature is required before sending.");
  }
  const groups = await loadFlexGroups();
  const units = new Map(groups.flatMap(group => group.units.map(unit => [unit.id, group.report] as const)));
  if (Object.keys(inspection.exceptions).some(unit => !units.has(unit))) {
    throw Error("The inspection contains faults missing from the report equipment list. Review the report before sending.");
  }
  const { data, error } = await createAdminClient().from("fire_safety_inspection_defects")
    .select("unit_id,report").eq("scope", "cd").eq("period", period);
  if (error) throw Error("Unable to check linked Flex defect forms.");
  if (data.some(defect => !units.has(defect.unit_id) || units.get(defect.unit_id) !== defect.report
    || (externalReports.has(defect.report) && !Object.hasOwn(inspection.exceptions, defect.unit_id)))) {
    throw Error("A linked fault is missing from the original signed report. A verified revision is required before sending.");
  }
  return { inspection, inspectorSignature };
}

function matchesReceipt(result: Record<string, unknown>, key: string, recipients: FlexInspectionMailRecipients) {
  return result.key === key && result.sender === BILLING_MAIL_FROM && matchesFlexRecipients(result, recipients);
}

async function flexInspectionGatewayReady() {
  try {
    const gateway = await gmailGateway({ action: "flex-inspection-capabilities", contract }, 10_000);
    return gateway.ok === true && gateway.sender === BILLING_MAIL_FROM && gateway.contract === contract
      && Array.isArray(gateway.capabilities)
      && ["combinedPdf", "cc", "idempotency", "sha256", "status"].every(capability => gateway.capabilities.includes(capability));
  } catch {
    return false;
  }
}

// Read-only production readiness check. Never call claim or send here.
export async function flexInspectionMailConnection() {
  if (process.env.VERCEL_ENV !== "production") return { ready: false, code: "production_only" };
  try {
    const recipients = await flexInspectionMailRecipients();
    if (!recipients) return { ready: false, code: "invalid_recipients" };
    if (!(await flexInspectionGatewayReady())) return { ready: false, code: "gateway_not_ready" };
    const storage = await createAdminClient().storage.from(archiveBucket).list("cd", { limit: 1 });
    if (storage.error) return { ready: false, code: "archive_unavailable" };
    // Inspect the next calendar month's existing key without creating a record,
    // claiming a delivery, generating a PDF or invoking MailApp.
    const next = new Date(`${malaysiaDate().slice(0, 7)}-01T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const key = `flex-inspection_${next.toISOString().slice(0, 7)}`;
    const result = await gmailGateway({ action: "flex-inspection-status", contract, key, from: BILLING_MAIL_FROM, ...recipients }, 10_000);
    if (result.ok !== true || result.status !== "missing" || !matchesReceipt(result, key, recipients)) {
      return { ready: false, code: "status_check_needs_review" };
    }
    return { ready: true, code: "connected", contract, ccCount: recipients.cc.length, privateArchiveRead: true, deliveryStatusCheck: true };
  } catch {
    return { ready: false, code: "connection_unavailable" };
  }
}

async function sendInspectionReport(period: string, recipients: FlexInspectionMailRecipients, verifiedBy: string): Promise<FlexMailOutcome> {
  if (!(await flexInspectionGatewayReady())) return deliveryError(gatewayNotReady);

  const key = `flex-inspection_${period}`;
  const identity = { contract, key, from: BILLING_MAIL_FROM, ...recipients };
  const archive = outboundArchive(period);
  let preparedPdf: Uint8Array;
  let hash: string;

  // A retry must first check the existing gateway delivery key. A lost response
  // is not permission to send again, even if the source was revised meanwhile.
  try {
    const status = await gmailGateway({ action: "flex-inspection-status", ...identity }, 10_000);
    if (!matchesReceipt(status, key, recipients)) return deliveryUncertain();
    if (status.ok === true && status.status === "sent") {
      const saved = await archive.read();
      if (saved && status.sha256 === await validatePdf(saved)
        && typeof status.sentAt === "string" && Number.isFinite(Date.parse(status.sentAt))) {
        return { status: "sent", sent_at: status.sentAt, error: null };
      }
      return deliveryUncertain();
    }
    if (status.ok !== true || status.status !== "missing") return deliveryUncertain();
  } catch {
    return deliveryUncertain();
  }

  try {
    const { inspection, inspectorSignature } = await validatedInspection(period);
    preparedPdf = await archive.read() ?? await archive.freeze(await generateFlexInspectionReportPack(inspection, inspectorSignature));
    hash = await validatePdf(preparedPdf);
    // A supplemental fault arriving while the report was being generated must
    // not be silently omitted from the external signed report.
    await validatedInspection(period);
  } catch (error) {
    return deliveryError(error instanceof Error ? error.message : "Unable to prepare the Flex inspection PDF.");
  }

  try {
    const result = await gmailGateway({
      action: "flex-inspection-send",
      ...identity,
      sha256: hash,
      subject: `Flex monthly fire safety inspection - ${period}`,
      text: [
        "Dear Flex team,",
        `Attached are the fire extinguisher, exit sign and emergency light inspection reports for Blocks C and D for ${period}.`,
        `The inspection has been verified by ${verifiedBy}.`,
        "KLG Campus Residence Management",
      ].join("\n\n"),
      fileName: `Flex-Fire-Safety-Inspection-${period}.pdf`,
      pdfBase64: Buffer.from(preparedPdf).toString("base64"),
    }, 25_000);
    if (result.ok === true && result.status === "sent" && matchesReceipt(result, key, recipients)
      && result.sha256 === hash && typeof result.sentAt === "string" && Number.isFinite(Date.parse(result.sentAt))) {
      return { status: "sent", sent_at: result.sentAt, error: null };
    }
    if (result.status === "busy") {
      return { status: "pending", sent_at: null, error: "The company Gmail gateway is busy. The email remains queued." };
    }
    if (result.status === "rejected" && result.noSend === true) {
      return deliveryError("The company Gmail gateway did not accept this email.");
    }
  } catch {
    // The gateway may have accepted the request before the response was lost.
  }
  return deliveryUncertain();
}

export async function dispatchFlexInspectionMail(period: string, now = new Date()) {
  if (process.env.VERCEL_ENV !== "production" || !isFlexPeriod(period) || period === manuallySentPeriod) return;
  if (malaysiaDate(now) < flexInspectionSendDate(period)) return;
  const recipients = await flexInspectionMailRecipients();
  if (!recipients) return;

  return dispatchFlexInspectionMailTo(period, recipients);
}

async function dispatchFlexInspectionMailTo(period: string, recipients: FlexInspectionMailRecipients) {
  if (period === manuallySentPeriod) return; // Actual Gmail Sent confirmed 31 Dec 2026. Never resend.
  const db = createAdminClient();
  const token = randomUUID();
  const { data: claim, error } = await db.rpc("claim_flex_inspection_mail", {
    p_period: period,
    p_claim_token: token,
    p_recipient: recipients.to,
  }).maybeSingle<FlexMailClaim>();
  if (error) throw Error("Unable to claim the Flex inspection email.");
  if (!claim || claim.period !== period || claim.recipient !== recipients.to || (!claim.kevin_verified_at && !claim.fikri_verified_at)) return;

  const outcome = await sendInspectionReport(period, recipients, [claim.kevin_verified_at ? 'Kevin' : '', claim.fikri_verified_at ? 'Fikri' : ''].filter(Boolean).join(' and '));
  const saved = await db.from(deliveryTable).update({ ...outcome, claim_token: null, locked_until: null })
    .eq("period", period).eq("status", "sending").eq("claim_token", token).select("period").maybeSingle();
  if (saved.error || !saved.data) throw Error("Unable to save the Flex inspection email status.");
}

export async function retryQueuedFlexInspectionMail(now = new Date()) {
  if (process.env.VERCEL_ENV !== "production") return;
  const recipients = await flexInspectionMailRecipients();
  if (!recipients) return;

  const result = await createAdminClient().from(deliveryTable).select("period")
    .lte("period", latestDueFlexInspectionPeriod(malaysiaDate(now)))
    .neq("period", manuallySentPeriod)
    .or("kevin_verified_at.not.is.null,fikri_verified_at.not.is.null")
    .or(`status.in.(pending,failed,uncertain),and(status.eq.sending,locked_until.lte.${now.toISOString()})`)
    .order("attempted_at", { nullsFirst: true }).order("period").limit(4);
  if (result.error) throw Error("Unable to read the Flex inspection email queue.");

  for (const { period } of result.data) {
    try {
      await dispatchFlexInspectionMailTo(period, recipients);
    } catch {
      console.error("Queued Flex inspection email needs review", { period });
    }
  }
}

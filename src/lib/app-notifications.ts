import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushNotifications } from "@/lib/push";

export type AppNotificationType =
  | "complaint_created"
  | "job_assigned"
  | "tenant_not_available"
  | "job_completed"
  | "appointment_updated"
  | "checkout_assigned"
  | "checkout_completed"
  | "daily_task_assigned"
  | "daily_task_completed"
  | "calendar_event"
  | "material_request"
  | "po_approval_requested"
  | "po_approved";

type NotificationInput = {
  recipientIds: string[];
  type: AppNotificationType;
  title: string;
  body: string;
  href: string;
  entityId?: string | null;
  expiresAt?: string;
  deferPush?: boolean;
};

export async function createAppNotifications(input: NotificationInput) {
  let recipientIds = [...new Set(input.recipientIds.filter(Boolean))];
  if (!recipientIds.length) return;

  const db = createAdminClient();
  // External viewers must not receive internal staff meeting/task details by push.
  const {data: externalAccounts,error: scopeError}=await db.from("profiles").select("id").in("id",recipientIds).in("role",["gym_patrol","utmspace_viewer"]);
  if(scopeError) throw new Error(`Unable to verify notification scope: ${scopeError.message}`);
  const externalIds=new Set((externalAccounts||[]).map(profile=>profile.id));
  recipientIds=recipientIds.filter(id=>!externalIds.has(id));
  if(!recipientIds.length) return;
  const { error } = await db.from("app_notifications").insert(
    recipientIds.map((recipient_id) => ({
      recipient_id,
      type: input.type,
      title: input.title,
      body: input.body,
      href: input.href,
      entity_id: input.entityId || null,
    })),
  );
  if (error) throw new Error(`Unable to create notification: ${error.message}`);
  await pushAppNotification({ ...input, recipientIds });
}

export async function pushAppNotification(input: Pick<NotificationInput, "recipientIds" | "title" | "body" | "href" | "expiresAt" | "deferPush">) {
  const send = () => sendPushNotifications({ recipientIds: input.recipientIds, title: input.title, body: input.body, href: input.href, expiresAt: input.expiresAt });
  if (input.deferPush) {
    try {
      after(async () => {
        try { await send(); }
        catch (error) { console.error("Unable to deliver app notification push", error); }
      });
      return;
    } catch {
      // Keep delivery working if this call has no request context for after().
    }
  }
  await send();
}

export async function notifyActiveAdmins(input: Omit<NotificationInput, "recipientIds">) {
  const db = createAdminClient();
  const { data, error } = await db
    .from("profiles")
    .select("id")
    .eq("role", "admin")
    .eq("is_active", true)
    .is("deleted_at", null);
  if (error) throw new Error(`Unable to find administrators: ${error.message}`);
  await createAppNotifications({ ...input, recipientIds: (data || []).map((profile) => profile.id) });
}

export async function notifyMaterialRequestRecipients(input: NotificationInput) {
  const recipientIds = [...new Set(input.recipientIds.filter(Boolean))];
  if (!recipientIds.length) return;
  const db = createAdminClient();
  const { data: recipients, error } = await db
    .from("profiles")
    .select("id")
    .in("id", recipientIds)
    .eq("is_active", true)
    .is("deleted_at", null);
  if (error) throw new Error(`Unable to find material request recipients: ${error.message}`);

  await createAppNotifications({ ...input, recipientIds: (recipients || []).map((recipient) => recipient.id) });
}

export async function notifyActiveMaterialApprovers(input: Omit<NotificationInput, "recipientIds">) {
  const db = createAdminClient();
  const { data, error } = await db
    .from("profiles")
    .select("id")
    .in("role", ["admin", "management_viewer"])
    .eq("is_active", true)
    .is("deleted_at", null);
  if (error) throw new Error(`Unable to find material approvers: ${error.message}`);
  await notifyMaterialRequestRecipients({ ...input, recipientIds: (data || []).map((profile) => profile.id) });
}

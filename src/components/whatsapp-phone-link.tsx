import { MessageCircle } from "lucide-react";
import { whatsappPhoneHref } from "@/lib/whatsapp-phone";
import styles from "./whatsapp-phone-link.module.css";

export function WhatsAppPhoneLink({ phone, fallback = "Not provided", className, label }: {
  phone?: string | null;
  fallback?: string;
  className?: string;
  label?: string;
}) {
  const href = whatsappPhoneHref(phone);
  const display = phone?.trim() ? phone : fallback;
  if (!href) return <>{display}</>;
  return <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
    className={[styles.link, className].filter(Boolean).join(" ")}
    aria-label={label || `WhatsApp ${phone}`} title="Open WhatsApp chat">
    <span className={styles.number}>{display}</span><MessageCircle size={15} aria-hidden="true" />
  </a>;
}

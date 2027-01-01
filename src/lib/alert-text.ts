import type { TFunction } from "i18next";
import { showSiteTime } from "@/lib/downtime-stops";
import { formatDate } from "@/lib/locale-format";

/** Alerte dont la base fournit les valeurs : le texte se compose dans la langue du lecteur. Les autres gardent leur texte. */
export interface AlertContent {
  alert_type: string;
  title: string;
  message: string;
  link?: string | null;
  params?: Record<string, string> | null;
}

const TRANSLATED = ["downtime_stop_open", "downtime_shift_to_approve", "downtime_shift_not_received", "crm_customer_to_validate",
  "maintenance_breakdown_notice", "maintenance_notice", "stock_critical_part", "stock_critical_no_threshold", "stock_low",
  "purchase_order_late", "purchase_shipment_late", "purchase_shipment_delayed", "purchase_document_missing", "purchase_contract_ending", "purchase_contract_used", "ap_invoice_due", "ap_invoice_overdue",
  "purchase_portal_confirmation", "purchase_portal_shipment", "purchase_portal_invoice",
  "security_login_locked", "security_refresh_reuse", "security_mfa_admin_reset", "security_member_suspended", "security_policy_relaxed", "security_directory_missing", "security_directory_last_admin", "security_member_associated"];

export function alertText(alert: AlertContent, t: TFunction): { title: string; message: string } {
  if (!alert.params || !TRANSLATED.includes(alert.alert_type)) return { title: alert.title, message: alert.message };
  const { since, day, ...rest } = alert.params;
  const values = { ...rest, since: since && showSiteTime(since), day: day && formatDate(day) };
  return { title: t(`notifications.alerts.${alert.alert_type}.title`, values), message: t(`notifications.alerts.${alert.alert_type}.message`, values) };
}

/** Seule une page de l'application s'ouvre depuis une alerte. */
export const alertLink = (alert: AlertContent) => (alert.link && /^\/[a-z]/.test(alert.link) ? alert.link : null);

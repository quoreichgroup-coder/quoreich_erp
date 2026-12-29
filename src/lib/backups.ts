import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
/** Sauvegardes d'une société (V413) : ce que renvoie backup_overview() et ses libellés. */
export type BackupStatus = "pending_approval" | "queued" | "running" | "done" | "failed" | "rejected" | "cancelled";

export interface BackupArchive {
  id: string; file_name: string; sha256: string; schema_version: string; row_count: number;
  file_count: number; missing_files: number; size_bytes: number; created_at: string;
}
export interface BackupRequest {
  id: string; kind: "dump" | "load"; archive_id: string | null; status: BackupStatus; reason: string; mine: boolean;
  requested_by_name: string; requested_at: string; decided_by_name: string | null; decided_at: string | null;
  decision_comment: string | null; finished_at: string | null; message: string | null;
}
export interface BackupOverview {
  service_available: boolean; last_full_backup: string | null; full_backup_failing: boolean;
  archives: BackupArchive[]; requests: BackupRequest[];
}

export const STATUS_LABELS: Record<BackupStatus, string> = lazyValue(() => ({
  pending_approval: tr("platform:backups.status.pending_approval"), queued: tr("platform:backups.status.queued"), running: tr("platform:backups.status.running"), done: tr("platform:backups.status.done"),
  failed: tr("platform:backups.status.failed"), rejected: tr("platform:backups.status.rejected"), cancelled: tr("platform:backups.status.cancelled"),
}));
export const KIND_LABELS: Record<BackupRequest["kind"], string> = lazyValue(() => ({ dump: tr("platform:backups.kind.dump"), load: tr("platform:backups.kind.load") }));

/** Demande en cours : la base n'en accepte qu'une par société. */
export const activeRequest = (o?: BackupOverview) => o?.requests.find((r) => ["pending_approval", "queued", "running"].includes(r.status));

export function formatSize(bytes: number): string {
  const [v, u] = bytes < 1024 ** 2 ? [bytes / 1024, tr("platform:backups.unit.kilobytes")] : bytes < 1024 ** 3 ? [bytes / 1024 ** 2, tr("platform:backups.unit.megabytes")] : [bytes / 1024 ** 3, tr("platform:backups.unit.gigabytes")];
  return `${formatNumber(v, { maximumFractionDigits: 1 })} ${u}`;
}

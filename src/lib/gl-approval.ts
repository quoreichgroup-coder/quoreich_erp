import type { JournalEntry } from "@/hooks/use-journal-data";

export type ApprovalFilter = "submitted" | "rejected";

/** File d'approbation : écritures manuelles encore en brouillon, la plus ancienne d'abord. */
export function approvalQueue(entries: JournalEntry[], filter: ApprovalFilter): JournalEntry[] {
  return entries
    .filter((e) => e.source === "manual" && e.status === "draft" && e.approval_status === filter)
    .sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.entry_number.localeCompare(b.entry_number));
}

/** Même règle que la base (decide_journal_entry) : droit requis, jamais l'auteur ni la personne qui a soumis. */
export function canDecide(e: JournalEntry, userId: string | undefined, permissions: readonly string[]): boolean {
  return e.approval_status === "submitted" && Boolean(userId) && permissions.includes("accounting.approve_entry")
    && e.created_by !== userId && e.submitted_by !== userId;
}

export const totalDebit = (e: JournalEntry) => e.lines.reduce((t, l) => t + Number(l.debit), 0);

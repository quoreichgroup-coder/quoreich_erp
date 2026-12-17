import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { PayrollLine, PayrollRun } from "@/hooks/use-hr-data";
import { canDo, maskAmount, type HrPerms } from "@/lib/hr-roles";
import { pdfSafe } from "@/lib/pdf-export";
import { dateFr } from "@/lib/document-pdf";
import { buildJournalPreview, type PayrollComputation, type PayrollPostingAccounts } from "@/lib/payroll-engine";

import { tr } from "@/i18n";
const STATUS_LABEL: Record<string, string> = {
  get draft() { return tr("hr:payroll_recap_pdf.brouillon"); }, get approved() { return tr("hr:payroll_recap_pdf.approuve"); }, get posted() { return tr("hr:payroll_recap_pdf.comptabilise"); },
};

/**
 * Builds a recap PDF for a payroll run: KPI summary, draft→approved→posted
 * timeline, lines detail and the SYSCOHADA JE preview (with imbalance warning).
 * Strictly enforces has_hr_perm: requires `export`; masks amounts unless
 * the user has `view_sensitive`.
 */
const safe = (value: string) => pdfSafe(value);
const safeRows = (rows: string[][]) => rows.map((row) => row.map(safe));

export function exportPayrollRunRecapPDF(
  run: PayrollRun,
  lines: PayrollLine[],
  perms: HrPerms,
  accounts?: PayrollPostingAccounts,
) {
  if (!canDo(perms, "export")) {
    throw new Error(tr("hr:payroll_recap_pdf.export_verrouille_role_hr_approver_payro"));
  }

  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const margin = 32;
  let y = margin;

  // Title
  doc.setFontSize(14);
  doc.text(safe(tr("hr:payroll_recap_pdf.recapitulatif_paie_period", { period: run.period })), margin, y);
  y += 16;
  doc.setFontSize(9);
  doc.setTextColor(110);
  doc.text(safe(tr("hr:payroll_recap_pdf.genere_le_v", { v: new Date().toLocaleString("fr-FR") })), margin, y);
  y += 18;

  // Timeline
  doc.setTextColor(0);
  doc.setFontSize(10);
  // Police standard : ni puces ni flèches Unicode (voir pdfSafe), l'étape atteinte est écrite en clair.
  const steps: ("draft" | "approved" | "posted")[] = ["draft", "approved", "posted"];
  const current = run.status === "posted" ? 3 : run.status === "approved" ? 2 : 1;
  const timeline = tr("hr:payroll_recap_pdf.v_etape_atteinte_v2", { v: steps.map((s) => STATUS_LABEL[s]).join(" > "), v2: STATUS_LABEL[steps[current - 1]] });
  doc.text(safe(timeline), margin, y);
  y += 18;

  // KPI table
  autoTable(doc, {
    startY: y,
    head: [[tr("hr:payroll_recap_pdf.indicateur"), tr("hr:payroll_recap_pdf.valeur")]],
    body: safeRows([
      [tr("hr:payroll_recap_pdf.periode"), run.period],
      [tr("hr:payroll_recap_pdf.date_de_paie"), dateFr(run.pay_date)],
      [tr("hr:payroll_recap_pdf.statut"), STATUS_LABEL[run.status] ?? run.status],
      [tr("hr:payroll_recap_pdf.devise"), run.payroll_currency_code ?? tr("hr:payroll_recap_pdf.non_enregistree")],
      [tr("hr:payroll_recap_pdf.effectif"), String(run.employee_count)],
      [tr("hr:payroll_recap_pdf.brut_total"), `${maskAmount(perms, +run.gross_total)} ${run.payroll_currency_code ?? "—"}`],
      [tr("hr:payroll_recap_pdf.net_total"), `${maskAmount(perms, +run.net_total)} ${run.payroll_currency_code ?? "—"}`],
      [tr("hr:payroll_recap_pdf.approuve_le"), run.approved_at?.slice(0, 16).replace("T", " ") ?? "—"],
      [tr("hr:payroll_recap_pdf.comptabilise_le"), run.executed_at?.slice(0, 16).replace("T", " ") ?? "—"],
    ]),
    styles: { fontSize: 9, cellPadding: 4 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    margin: { left: margin, right: margin },
    showHead: "everyPage",
    rowPageBreak: "avoid",
  });
  // @ts-expect-error autoTable mutates doc with lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y) + 18;

  // Lines detail
  doc.setFontSize(11);
  doc.text(safe(tr("hr:payroll_recap_pdf.lignes_de_paie_length", { length: lines.length })), margin, y);
  y += 8;
  autoTable(doc, {
    startY: y,
    head: [[tr("hr:payroll_recap_pdf.employe"), tr("hr:payroll_recap_pdf.brut"), tr("hr:payroll_recap_pdf.cotisations_salariales"), tr("hr:payroll_recap_pdf.impot"), tr("hr:payroll_recap_pdf.net"), tr("hr:payroll_recap_pdf.charges_patronales")]],
    body: safeRows(lines.map((l) => [
      l.employee ? `${l.employee.first_name} ${l.employee.last_name} (${l.employee.matricule})` : l.employee_id.slice(0, 8),
      maskAmount(perms, +l.gross),
      maskAmount(perms, +l.deductions),
      maskAmount(perms, +l.taxes),
      maskAmount(perms, +l.net),
      maskAmount(perms, +l.employer_charges),
    ])),
    styles: { fontSize: 8, cellPadding: 3 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    // Colonnes de montants assez larges pour « 999 999 999 » : un montant ne se coupe jamais sur deux lignes.
    columnStyles: Object.fromEntries([1, 2, 3, 4, 5].map((i) => [i, { halign: "right", cellWidth: 72 }])),
    alternateRowStyles: { fillColor: [245, 247, 250] },
    margin: { left: margin, right: margin },
    showHead: "everyPage",
    rowPageBreak: "avoid",
  });
  // @ts-expect-error autoTable mutates doc with lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y) + 18;

  // JE preview
  const comps: PayrollComputation[] = lines.map((l) => ({
    gross: +l.gross, deductions: +l.deductions, taxes: +l.taxes, net: +l.net,
    employerCharges: +l.employer_charges,
  }));
  const je = buildJournalPreview(comps, { accounts });

  doc.setFontSize(11);
  doc.text(safe(tr("hr:payroll_recap_pdf.ecriture_syscohada_apercu")), margin, y);
  y += 8;
  if (!je.balanced) {
    doc.setTextColor(180, 30, 30);
    doc.setFontSize(9);
    // `balanced` est faux aussi quand un rôle n'a pas de compte : ce cas n'est pas un déséquilibre.
    const warning = je.missingRoles.length
      ? tr("hr:payroll_recap_pdf.comptes_de_paie_non_parametres_v", { v: je.missingRoles.join(", ") })
      : tr("hr:payroll_recap_pdf.attention_ecriture_desequilibree_debit_p", { perms: maskAmount(perms, je.totalDebit), perms2: maskAmount(perms, je.totalCredit) });
    doc.text(safe(warning), margin, y);
    doc.setTextColor(0);
    y += 12;
  }
  autoTable(doc, {
    startY: y,
    head: [[tr("hr:payroll_recap_pdf.compte"), tr("hr:payroll_recap_pdf.libelle"), tr("hr:payroll_recap_pdf.debit"), tr("hr:payroll_recap_pdf.credit")]],
    body: safeRows([
      ...je.lines.map((l) => [
        l.account, l.label,
        l.debit ? maskAmount(perms, l.debit) : "",
        l.credit ? maskAmount(perms, l.credit) : "",
      ]),
      ["", tr("hr:payroll_recap_pdf.totaux"), maskAmount(perms, je.totalDebit), maskAmount(perms, je.totalCredit)],
    ]),
    styles: { fontSize: 8, cellPadding: 3 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    margin: { left: margin, right: margin },
    showHead: "everyPage",
    rowPageBreak: "avoid",
  });

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.setTextColor(110);
    doc.text(`${page} / ${pageCount}`, doc.internal.pageSize.getWidth() - margin, doc.internal.pageSize.getHeight() - margin / 2, { align: "right" });
  }

  doc.save(`payroll-recap-${run.period}.pdf`);
}

/**
 * Pièces imprimées de la trésorerie : bordereau des mouvements et ordre de virement entre comptes.
 *
 * - chaque montant porte la devise de son compte ; les totaux sont faits **par devise** (jamais XOF + EUR) ;
 * - l'ordre de virement (sélection faite uniquement de virements) indique, pour chaque jambe, la banque et le
 *   numéro de compte, et arrête le montant à virer en lettres lorsqu'une seule devise est en jeu : c'est la pièce
 *   remise à la banque (pratique SYSCOHADA / OHADA : ordre signé par l'ordonnateur et le signataire autorisé).
 */
import { localIsoDate } from "@/lib/locale-format";
import { money } from "@/lib/ar-invoice-print";
import { tr } from "@/i18n";

export interface PrintableMovement {
  transaction_date: string;
  bank_account_id: string;
  amount: number;
  description?: string | null;
  reference?: string | null;
  source: string;
  journal_entry?: { piece_number?: string | null } | null;
}

export interface PrintableTreasuryAccount {
  name: string;
  currency?: string | null;
  bank_name?: string | null;
  account_number?: string | null;
}

export interface TreasuryDoc {
  title: string;
  fileName: string;
  header: [string, string][];
  columns: { label: string; align?: "left" | "right" }[];
  rows: string[][];
  footer: [string, string, boolean?][];
  currency: string;
  amountInWords: boolean;
  signatures: string[];
}

const frDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);

export function treasurySlip(chosen: PrintableMovement[], accounts: Map<string, PrintableTreasuryAccount>, sourceLabel: Record<string, string>,
  base = "XOF", today = localIsoDate()): TreasuryDoc {
  const cur = (m: PrintableMovement) => accounts.get(m.bank_account_id)?.currency || base;
  const currencies = [...new Set(chosen.map(cur))].sort();
  const single = currencies.length === 1 ? currencies[0] : null;
  const order = chosen.length > 0 && chosen.every((m) => m.source === "transfer");
  const dates = chosen.map((m) => m.transaction_date).sort();
  const accountLine = (id: string) => {
    const a = accounts.get(id);
    return a ? [a.name, a.bank_name, a.account_number].filter(Boolean).join(" · ") : "—";
  };

  const header: [string, string][] = order
    ? [[tr("treasury:print.debited"), [...new Set(chosen.filter((m) => m.amount < 0).map((m) => accountLine(m.bank_account_id)))].join(" ; ") || "—"],
       [tr("treasury:print.execution_date"), frDate(dates[0] ?? today)],
       [tr("treasury:print.credited"), [...new Set(chosen.filter((m) => m.amount > 0).map((m) => accountLine(m.bank_account_id)))].join(" ; ") || "—"],
       [tr("treasury:print.references"), [...new Set(chosen.map((m) => m.reference).filter(Boolean))].join(", ") || "—"]]
    : [[tr("treasury:print.movements"), String(chosen.length)], [tr("treasury:print.from"), frDate(dates[0] ?? "—")],
       [tr("treasury:print.accounts"), [...new Set(chosen.map((m) => accounts.get(m.bank_account_id)?.name ?? "—"))].join(", ")], [tr("treasury:print.to"), frDate(dates.at(-1) ?? "—")]];

  const columns: TreasuryDoc["columns"] = order
    ? [{ label: tr("treasury:print.date") }, { label: tr("treasury:print.account") }, { label: tr("treasury:print.bank_number") }, { label: tr("treasury:print.side") }, { label: tr("treasury:print.label") }, { label: tr("treasury:print.amount"), align: "right" }, { label: tr("treasury:print.currency") }]
    : [{ label: tr("treasury:print.date") }, { label: tr("treasury:print.account") }, { label: tr("treasury:print.origin") }, { label: tr("treasury:print.label") }, { label: tr("treasury:print.reference") }, { label: tr("treasury:print.piece") },
       { label: tr("treasury:print.inflow"), align: "right" }, { label: tr("treasury:print.outflow"), align: "right" }, { label: tr("treasury:print.currency") }];

  const rows = chosen.map((m) => {
    const a = accounts.get(m.bank_account_id);
    const c = cur(m);
    return order
      ? [frDate(m.transaction_date), a?.name ?? "—", [a?.bank_name, a?.account_number].filter(Boolean).join(" · ") || "—",
         m.amount < 0 ? tr("treasury:print.debit") : tr("treasury:print.credit"), m.description ?? "", money(Math.abs(m.amount), c), c]
      : [frDate(m.transaction_date), a?.name ?? "—", sourceLabel[m.source] ?? m.source, m.description ?? "", m.reference ?? "",
         m.journal_entry?.piece_number ?? "", m.amount > 0 ? money(m.amount, c) : "", m.amount < 0 ? money(-m.amount, c) : "", c];
  });

  const footer: [string, string, boolean?][] = [];
  for (const c of currencies) {
    const legs = chosen.filter((m) => cur(m) === c);
    const ins = legs.reduce((t, m) => t + Math.max(0, m.amount), 0);
    const outs = legs.reduce((t, m) => t + Math.max(0, -m.amount), 0);
    const suffix = single ? "" : ` (${c})`;
    if (order) footer.push([tr("treasury:print.to_transfer", { suffix }), `${money(outs, c)} ${c}`, true]);
    else footer.push([tr("treasury:print.total_in", { suffix }), `${money(ins, c)} ${c}`], [tr("treasury:print.total_out", { suffix }), `${money(outs, c)} ${c}`],
      [tr("treasury:print.balance", { suffix }), `${money(ins - outs, c)} ${c}`, true]);
  }

  return {
    title: order ? tr("treasury:print.order_title") : tr("treasury:print.slip_title"),
    fileName: `${order ? "ordre-de-virement" : "bordereau-tresorerie"}-${today}`,
    header, columns, rows, footer,
    currency: single ?? base,
    // En lettres seulement pour un ordre de virement dans une seule devise (la somme a un sens unique).
    amountInWords: order && single !== null,
    signatures: order ? [tr("treasury:print.sign_authoriser"), tr("treasury:print.sign_bank")] : [tr("treasury:print.sign_treasurer"), tr("treasury:print.sign_controller")],
  };
}

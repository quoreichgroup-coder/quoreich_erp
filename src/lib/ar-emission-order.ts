/**
 * Ordre d'émission d'une sélection de factures : date de facture, puis ordre de saisie. Le numéro légal est
 * attribué à l'émission ; suivre l'ordre de la liste (la plus récente d'abord) numérotait à l'envers des dates.
 */
export function emissionOrder(invoices: readonly { id: string; invoice_date: string; created_at?: string | null }[]): string[] {
  const saisie = (value?: string | null) => (value ? Date.parse(value) : 0);
  return [...invoices]
    .sort((a, b) => a.invoice_date.localeCompare(b.invoice_date) || saisie(a.created_at) - saisie(b.created_at))
    .map((i) => i.id);
}

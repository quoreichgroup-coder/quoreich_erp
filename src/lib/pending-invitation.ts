/** Code d'invitation saisi à l'inscription, reproposé à l'étape « Rejoindre une société » (même onglet). */
const KEY = "qerp-invitation";
export function pendingInvitation(): string {
  try { return sessionStorage.getItem(KEY) ?? ""; } catch { return ""; }
}
export function setPendingInvitation(code: string): void {
  try { if (code) sessionStorage.setItem(KEY, code); else sessionStorage.removeItem(KEY); } catch { /* stockage refusé */ }
}

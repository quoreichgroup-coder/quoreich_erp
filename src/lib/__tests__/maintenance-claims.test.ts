import { describe, expect, it } from "vitest";
import {
  canReadClaims, claimActions, claimDocument, claimLinesIssue, claimLinesPayload, daysBetween, deadlineText, emptyLine, filterClaims,
  formTotal, grantedIssue, grantedTotal, lineToForm, type ClaimLine, type WarrantyClaim,
} from "@/lib/maintenance-claims";

const line = (over: Partial<ClaimLine> = {}): ClaimLine => ({
  id: "l1", position: 1, kind: "parts", item_id: "i1", item_code: "FILTRE", description: "FILTRE Filtre", quantity: 2, source_amount: 200,
  claimed_amount: 200, granted_amount: null, return_required: false, return_due: null, returned_on: null, return_ref: null, ...over,
});
const claim = (over: Partial<WarrantyClaim> = {}): WarrantyClaim => ({
  id: "c1", version: 3, number: "RG-2026-0001", status: "draft", work_order_id: "o1", order_number: "OTM-2026-0007", order_title: "Fuite",
  order_status: "released", equipment_id: "e1", equipment_code: "CMP-01", equipment_name: "Compresseur", warranty_id: "w1",
  warranty_kind: "supplier", warranty_ends_on: "2027-12-31", warranty_contract_ref: "CT-1", guarantor_name: "Atlas Garant", coverage: "both",
  failure_date: "2026-12-10", claim_deadline: null, supplier_ref: null, note: null, created_by: "u1", created_by_name: "Awa",
  created_at: "2026-12-11T08:00:00Z", sent_on: null, sent_by: null, decided_on: null, decision_reason: null, settlement_mode: null,
  settlement_ref: null, settled_on: null, cancel_reason: null, claimed_total: 350, granted_total: null, returns_pending: 0,
  lines: [line(), line({ id: "l2", kind: "labour", item_id: null, item_code: null, description: "Main-d'œuvre", quantity: 3, source_amount: 150, claimed_amount: 150 })],
  ...over,
});

describe("réclamations de garantie", () => {
  it("lecture : celui qui réclame ou celui qui voit les rapports ; personne d'autre", () => {
    expect(canReadClaims({ permissions: { "maintenance.warranty_claim": true } })).toBe(true);
    expect(canReadClaims({ permissions: { "maintenance.reports": true } })).toBe(true);
    expect(canReadClaims({ permissions: { "maintenance.execute": true } })).toBe(false);
  });

  it("filtres : en cours, à solder, clos", () => {
    const rows = ["draft", "sent", "accepted", "partial", "refused", "settled", "cancelled"].map((status, i) =>
      claim({ id: `c${i}`, status: status as WarrantyClaim["status"] }));
    expect(filterClaims(rows, "open").map((c) => c.status)).toEqual(["draft", "sent", "accepted", "partial"]);
    expect(filterClaims(rows, "decided").map((c) => c.status)).toEqual(["accepted", "partial"]);
    expect(filterClaims(rows, "closed").map((c) => c.status)).toEqual(["refused", "cancelled"]);
    expect(filterClaims(rows, "settled")).toHaveLength(1);
    expect(filterClaims(rows, "all")).toHaveLength(7);
  });

  it("actions selon l'état, et deuxième personne pour la décision", () => {
    expect(claimActions(claim(), true, "u1", false)).toMatchObject({ edit: true, send: true, decide: false, settle: false, cancel: true, returns: false });
    expect(claimActions(claim(), false, "u1", false)).toMatchObject({ edit: false, send: false, cancel: false });
    const sent = claim({ status: "sent", sent_by: "u2" });
    expect(claimActions(sent, true, "u3", true)).toMatchObject({ decide: true, decideBlocked: false, edit: false });
    // L'auteur et l'expéditeur sont écartés quand la société exige une deuxième personne, pas sinon.
    expect(claimActions(sent, true, "u1", true)).toMatchObject({ decide: false, decideBlocked: true });
    expect(claimActions(sent, true, "u2", true)).toMatchObject({ decide: false, decideBlocked: true });
    expect(claimActions(sent, true, "u1", false)).toMatchObject({ decide: true, decideBlocked: false });
    expect(claimActions(claim({ status: "partial" }), true, "u1", false)).toMatchObject({ settle: true, cancel: true });
    expect(claimActions(claim({ status: "settled" }), true, "u1", false)).toMatchObject({ settle: false, cancel: false });
    // Le retour d'une pièce se saisit dès l'envoi, et encore après le solde.
    const withReturn = [line({ return_required: true })];
    expect(claimActions(claim({ status: "draft", lines: withReturn }), true, "u1", false).returns).toBe(false);
    expect(claimActions(claim({ status: "settled", lines: withReturn }), true, "u1", false).returns).toBe(true);
  });

  it("délai : jours restants, délai dépassé, rien sans délai fixé", () => {
    expect(daysBetween("2026-12-23", "2027-01-09")).toBe(17);
    expect(deadlineText("2027-01-09", 17)).toContain("09/01/2027");
    expect(deadlineText("2027-01-09", 17)).toContain("17");
    expect(deadlineText("2026-12-20", -3)).toContain("dépassé");
    expect(deadlineText(null, null)).toBeNull();
  });

  it("lignes du brouillon : contrôles de saisie et requête (montants à la française)", () => {
    const forms = claim().lines.map(lineToForm);
    expect(claimLinesIssue(forms)).toBeNull();
    expect(formTotal(forms)).toBe(350);
    expect(claimLinesIssue([{ ...forms[0], description: " " }])).toContain("Ligne 1");
    expect(claimLinesIssue([{ ...forms[0], claimed: "abc" }])).toContain("montant");
    expect(claimLinesIssue([forms[0], { ...forms[1], returnRequired: true }])).toContain("Ligne 2");
    const free = { ...emptyLine(), description: " Déplacement ", claimed: "1 250,5" };
    expect(claimLinesPayload([{ ...forms[0], returnRequired: true, returnDue: "2027-01-05" }, free])).toEqual([
      { id: "l1", description: "FILTRE Filtre", quantity: 2, claimed_amount: 200, return_required: true, return_due: "2027-01-05" },
      { kind: "other", description: "Déplacement", quantity: null, claimed_amount: 1250.5, return_required: false, return_due: null },
    ]);
  });

  it("montants accordés : au plus le montant demandé, et pas tous nuls", () => {
    const lines = claim().lines;
    expect(grantedIssue(lines, { l1: "200", l2: "60" })).toBeNull();
    expect(grantedTotal(lines, { l1: "200", l2: "60" })).toBe(260);
    expect(grantedIssue(lines, { l1: "201", l2: "0" })).toContain("Ligne 1");
    expect(grantedIssue(lines, { l1: "", l2: "0" })).toContain("Ligne 1");
    expect(grantedIssue(lines, { l1: "0", l2: "0" })).toContain("Refusée");
  });

  it("pièce imprimable : en-tête, lignes, pied ; la colonne « Accordé » n'apparaît qu'après la décision", () => {
    const draft = claimDocument(claim());
    expect(draft.title).toBe("Réclamation de garantie");
    expect(draft.fileName).toBe("reclamation-garantie-RG-2026-0001");
    expect(draft.draft).toBe(true);
    expect(draft.columns.map((c) => c.label)).toEqual(["Nature", "Désignation", "Quantité", "Demandé", "Retour de la pièce"]);
    expect(draft.footer).toHaveLength(1);
    expect(draft.amountInWords).toBe(false);
    const decided = claimDocument(claim({ status: "partial", granted_total: 260, decision_reason: "Main-d'œuvre plafonnée",
      lines: [line({ granted_amount: 200, return_required: true, returned_on: "2026-12-20" }), line({ id: "l2", kind: "labour", granted_amount: 60 })] }));
    expect(decided.columns.map((c) => c.label)).toContain("Accordé");
    expect(decided.rows[0]).toHaveLength(6);
    expect(decided.rows[0][5]).toContain("20/12/2026");
    expect(decided.footer.map((f) => f[0])).toEqual(["Total demandé", "Total accordé"]);
    expect(decided.notes).toContain("Main-d'œuvre plafonnée");
    expect(decided.header.find((h) => h[0] === "N°")?.[1]).toBe("RG-2026-0001");
  });
});

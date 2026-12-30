import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { addDraft, crmListHelpers, draftError, fromDraft, inState, moveDraft, OPPORTUNITY_STATES, toDraft, type CrmLists } from "@/lib/crm-lists";
import { crmLists } from "@/test/crm-lists";

const company = (): CrmLists => {
  const lists = crmLists();
  lists.stage.rows[1] = { ...lists.stage.rows[1], label: "Besoin confirmé", standard: false, is_active: false };
  lists.source.rows.push({ code: "foire_de_bobo", label: "Foire de Bobo", standard: false, is_active: true, probability: null });
  return lists;
};
afterEach(async () => { await i18n.changeLanguage("fr"); });

describe("listes du CRM", () => {
  it("nomme les valeurs : libellé de la société, sinon libellé de départ, sinon le texte ancien", () => {
    const { label } = crmListHelpers(company());
    expect([label("stage", "lead"), label("stage", "qualified"), label("source", "Ancien texte"), label("activity_type", "stage_change"), label("source", null)])
      .toEqual(["Prospect", "Besoin confirmé", "Ancien texte", "Étape", ""]);
    expect(crmListHelpers(undefined).label("stage", "won")).toBe("Gagné");
  });

  it("propose les valeurs actives, et garde visible la valeur en place", () => {
    const { options, openStages } = crmListHelpers(company());
    expect(openStages().map((o) => o.value)).toEqual(["lead", "proposal", "negotiation"]);
    expect(options("stage", "qualified").map((o) => o.value)).toContain("qualified");
    expect(options("source", "Ancien texte").at(-1)).toEqual({ value: "Ancien texte", label: "Ancien texte" });
  });

  it("garde la colonne d'une étape désactivée tant qu'une affaire s'y trouve", () => {
    const { stageColumns } = crmListHelpers(company());
    expect(stageColumns([])).toEqual(["lead", "proposal", "negotiation", "won", "lost"]);
    expect(stageColumns(["qualified", "orpheline", "orpheline"])).toEqual(["lead", "qualified", "proposal", "negotiation", "won", "lost", "orpheline"]);
  });

  it("reconnaît une source par son code ou son libellé, dans la langue affichée", async () => {
    const { resolve } = crmListHelpers(company());
    expect([resolve("source", " foire de BOBO "), resolve("source", "website"), resolve("source", "Inventée"), resolve("stage", "Besoin confirmé")])
      .toEqual(["foire_de_bobo", "website", null, null]);
    await i18n.changeLanguage("en");
    expect(resolve("source", "Referral")).toBe("referral");
  });

  it("envoie vide un libellé de départ non modifié, pour qu'il reste traduit", () => {
    const draft = toDraft("stage", crmLists().stage.rows);
    draft[0].label = "Piste";
    const sent = fromDraft("stage", addDraft("stage", draft, "n").map((r) => (r.key === "n" ? { ...r, label: " Visite " } : r)));
    expect(sent[0]).toEqual({ code: "lead", label: "Piste", is_active: true, probability: 10 });
    expect(sent[1].label).toBe("");
    expect(sent[4]).toEqual({ label: "Visite", is_active: true, probability: 50 });
    expect(sent.slice(-2).map((r) => r.code)).toEqual(["won", "lost"]);
  });

  it("déplace sans jamais dépasser « Gagné » et « Perdu »", () => {
    const draft = toDraft("stage", crmLists().stage.rows);
    expect(moveDraft("stage", draft, 1, -1).map((r) => r.code).slice(0, 2)).toEqual(["qualified", "lead"]);
    for (const [index, step] of [[0, -1], [3, 1], [4, -1], [5, -1]] as const) expect(moveDraft("stage", draft, index, step)).toEqual(draft);
  });

  it("prévient avant l'envoi", () => {
    const draft = toDraft("stage", crmLists().stage.rows);
    const change = (patch: object) => draft.map((r, i) => (i === 0 ? { ...r, ...patch } : r));
    expect([draftError("stage", draft), draftError("stage", change({ label: " " })), draftError("stage", change({ label: "GAGNÉ" })),
      draftError("stage", change({ probability: "101" })), draftError("stage", change({ probability: "" })),
      draftError("stage", draft.map((r, i) => ({ ...r, is_active: i > 3 })))]).toEqual([null, "label", "duplicate", "probability", "probability", "active"]);
  });
});

describe("état d'une affaire", () => {
  it("une affaire archivée n'est ni en cours ni close, quelle que soit son étape", () => {
    const states = (o: { stage: string; status: string }) => OPPORTUNITY_STATES.filter((x) => inState(o, x));
    expect(states({ stage: "proposal", status: "paused" })).toEqual(["all", "open"]);
    expect(states({ stage: "won", status: "closed" })).toEqual(["all", "closed"]);
    expect(states({ stage: "won", status: "archived" })).toEqual(["all", "archived"]);
  });
});

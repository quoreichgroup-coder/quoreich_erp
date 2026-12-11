import { describe, expect, it } from "vitest";
import {
  markUnknownHrReferences, missingHrReferences, payrollCurrencyOf,
  markDuplicateHrEmployeeIdentifiers,
  markDuplicateHrEmployeeUpdates, normalizeHrEmployeeUpdateRow,
  normalizeHrEmployeeRow,
  summarizeHrEmployeeRows, simulationKey, simulationVerdicts,
} from "@/lib/hr-employee-import";

describe("employee CSV import", () => {
  it("maps a dated salary proposal using configured movement references", () => {
    const row = normalizeHrEmployeeUpdateRow({ matricule: "EMP-1", phone: "71000000", base_salary: "300000",
      movement_type: "Revalorisation", effective_date: "01/01/2099", reason_code: "Promotion", reason: "Revalorisation annuelle" }, 2,
      [{ matricule: "EMP-1" }], [{ kind: "movement_type", code: "salary_change", label: "Revalorisation", active: true },
        { kind: "reason_code", code: "promotion", label: "Promotion", active: true }]);
    expect(row.errors).toEqual([]);
    expect(row.movement).toEqual({ movement_type: "salary_change", effective_date: "2099-01-01",
      reason_code: "promotion", reason: "Revalorisation annuelle", after_values: { base_salary: 300000 } });
    expect(row.fields).toEqual({ phone: "71000000" });
  });
  it("maps partial identity updates by matricule and rejects salary columns", () => {
    const existing = [{ matricule: "EMP-1" }];
    const partial = normalizeHrEmployeeUpdateRow({ matricule: "emp-1", Courriel: "AWA@example.test" }, 2, existing);
    expect(partial.errors).toEqual([]);
    expect(partial).toMatchObject({ matricule: "emp-1", fields: { email: "awa@example.test" } });
    expect("first_name" in partial.fields).toBe(false);
    const protectedField = normalizeHrEmployeeUpdateRow({ matricule: "EMP-1", salaire: "900000" }, 3, existing);
    expect(protectedField.errors).toContain("Colonne non prise en charge : salaire");
    expect(markDuplicateHrEmployeeUpdates([partial, { ...partial, line: 4 }])[1].errors)
      .toContain("Matricule présent plusieurs fois dans le fichier");
  });
  it("normalizes French and English headers while leaving matricule optional", () => {
    const parsed = normalizeHrEmployeeRow({
      "Prénom": " Awa ", Nom: " Traoré ", Contrat: " CDI ", Courriel: "AWA@example.com",
      Poste: "Comptable", Département: "Finance", "Date d'embauche": "2026-02-03",
    }, 2);

    expect(parsed.errors).toEqual([]);
    expect(parsed.row).toMatchObject({
      matricule: "", first_name: "Awa", last_name: "Traoré", contract_type: "CDI",
      email: "awa@example.com", job_title: "Comptable", department: "Finance", hire_date: "2026-02-03",
    });
  });

  it("reports required fields, malformed email, and impossible calendar dates", () => {
    const parsed = normalizeHrEmployeeRow({
      first_name: "Awa", last_name: "Traoré", contract_type: "CDI", email: "wrong-address", hire_date: "2026-02-30",
    }, 7);

    expect(parsed.errors).toContain("Email invalide");
    expect(parsed.errors).toContain("Date d'embauche invalide");
    expect(parsed.row.matricule).toBe("");
  });

  it("marks duplicate supplied matricules and emails without rejecting blank matricules", () => {
    const rows = markDuplicateHrEmployeeIdentifiers([
      normalizeHrEmployeeRow({ matricule: "Q-01", first_name: "A", last_name: "One", contract_type: "CDI", email: "a@qerp.test" }, 2),
      normalizeHrEmployeeRow({ matricule: "q-01", first_name: "B", last_name: "Two", contract_type: "CDD", email: "A@qerp.test" }, 3),
      normalizeHrEmployeeRow({ first_name: "C", last_name: "Three", contract_type: "CDD" }, 4),
    ]);

    expect(rows[0].errors).toContain("Matricule présent plusieurs fois dans le fichier");
    expect(rows[0].errors).toContain("Courriel présent plusieurs fois dans le fichier");
    expect(rows[1].errors).toContain("Matricule présent plusieurs fois dans le fichier");
    expect(rows[2].errors).toEqual([]);
  });

  it("warns when a supplied matricule or email already belongs to an employee", () => {
    const row = normalizeHrEmployeeRow({
      matricule: "HR-1", first_name: "Awa", last_name: "One", contract_type: "CDI", email: "awa@example.test",
    }, 2);
    const [checked] = markDuplicateHrEmployeeIdentifiers([row], [
      { matricule: "hr-1", email: "AWA@example.test" },
    ]);

    expect(checked.errors).toContain("Matricule déjà utilisé dans cette société");
    expect(checked.errors).toContain("Courriel déjà utilisé dans cette société");
  });

  it("summarizes valid and invalid rows before import", () => {
    const summary = summarizeHrEmployeeRows([
      normalizeHrEmployeeRow({ first_name: "Awa", last_name: "One", contract_type: "CDI" }, 2),
      normalizeHrEmployeeRow({ first_name: "", last_name: "Two", contract_type: "CDI" }, 3),
    ]);

    expect(summary).toMatchObject({ total: 2, validCount: 1, invalidCount: 1, canImport: true });
  });
});

describe("référentiels RH de l'import", () => {
  const refs = [
    { kind: "contract_type", code: "cdi", label: "CDI", active: true },
    { kind: "contract_type", code: "cdd", label: "Contrat à durée déterminée", active: false },
    { kind: "department", code: "fin", label: "Finance", active: true },
    { kind: "job_title", code: "compta", label: "Comptable", active: true },
  ];
  const row = (contract: string, department = "", job = "") =>
    normalizeHrEmployeeRow({ prenom: "Awa", nom: "Diallo", contrat: contract, service: department, poste: job }, 2);

  it("accepte un code ou un libellé actif, sans tenir compte de la casse ni des espaces", () => {
    const [checked] = markUnknownHrReferences([row(" cdi ", "FINANCE", "Comptable")], refs);
    expect(checked.errors).toEqual([]);
  });

  it("refuse une valeur absente ou inactive en nommant le champ et la valeur", () => {
    const [checked] = markUnknownHrReferences([row("CDD", "Achats", "Caissier")], refs);
    expect(checked.errors).toEqual([
      "Contrat « CDD » absent du référentiel de la société (Paramètres RH → Référentiels)",
      "Service « Achats » absent du référentiel de la société (Paramètres RH → Référentiels)",
      "Poste « Caissier » absent du référentiel de la société (Paramètres RH → Référentiels)",
    ]);
  });

  it("laisse vides le service et le poste facultatifs", () => {
    const [checked] = markUnknownHrReferences([row("CDI")], refs);
    expect(checked.errors).toEqual([]);
  });
});

describe("devise de paie de l'import", () => {
  it("prend la dernière version validée, sinon l'ancien paramétrage", () => {
    const versions = [
      { status: "validated", currency_code: "XOF", effective_from: "2026-10-01" },
      { status: "validated", currency_code: "xaf", effective_from: "2027-01-01" },
      { status: "draft", currency_code: "EUR", effective_from: "2028-01-01" },
    ];
    expect(payrollCurrencyOf(versions, null)).toBe("XAF");
    expect(payrollCurrencyOf([{ status: "draft", currency_code: "EUR", effective_from: "2028-01-01" }], "xof")).toBe("XOF");
    expect(payrollCurrencyOf([], null)).toBeNull();
  });
});

describe("références manquantes de l'import", () => {
  it("liste chaque valeur absente une seule fois, avec un code libre accepté par la base", () => {
    const refs = [
      { kind: "contract_type", code: "cdi", label: "CDI", active: true },
      { kind: "department", code: "direction-generale", label: "Direction générale", active: true },
      { kind: "job_title", code: "comptable", label: "Ancien libellé", active: false },
    ];
    const rows = [
      normalizeHrEmployeeRow({ prenom: "A", nom: "B", contrat: "CDI", service: "Direction générale", poste: "Comptable" }, 2),
      normalizeHrEmployeeRow({ prenom: "C", nom: "D", contrat: "cdd", service: "Finance et comptabilité", poste: "comptable" }, 3),
      normalizeHrEmployeeRow({ prenom: "E", nom: "F", contrat: "CDD", service: "Direction generale", poste: "Opératrice de production" }, 4),
    ];
    expect(missingHrReferences(rows, refs)).toEqual([
      { kind: "contract_type", code: "cdd", label: "cdd" },
      { kind: "department", code: "finance-et-comptabilite", label: "Finance et comptabilité" },
      { kind: "department", code: "direction-generale-2", label: "Direction generale" },
      { kind: "job_title", code: "comptable-2", label: "Comptable" },
      { kind: "job_title", code: "operatrice-de-production", label: "Opératrice de production" },
    ]);
  });
});

describe("V178 : verdicts de la simulation", () => {
  const sent = [normalizeHrEmployeeRow({ prenom: "Awa", nom: "Diallo", contrat: "CDI" }, 2), normalizeHrEmployeeRow({ prenom: "Issa", nom: "Kaboré", contrat: "CDI" }, 5)];
  it("rattache chaque rang du compte rendu à sa ligne du fichier", () => {
    const verdicts = simulationVerdicts(sent, [{ line: 1, status: "ok" }, { line: 2, status: "error", message: "Refus" }]);
    expect(verdicts.get(2)).toEqual({ ok: true, message: "Accepté par la base" });
    expect(verdicts.get(5)).toEqual({ ok: false, message: "Refus" });
  });
  it("change de clé dès qu'une ligne simulée change", () => {
    const edited = [sent[0], { ...sent[1], row: { ...sent[1].row, last_name: "Autre" } }];
    expect(simulationKey(sent)).not.toEqual(simulationKey(edited));
    expect(simulationKey(sent)).toEqual(simulationKey([...sent]));
  });
});

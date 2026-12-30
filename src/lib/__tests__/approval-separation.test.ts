import { describe, expect, it } from "vitest";
import { decisionAuthority } from "@/lib/approval-separation";

/** Même règle que qerp_module_internal.approval_authority (V617). */
describe("au nom de qui décider", () => {
  const base = { userId: "moi", permissions: [] as string[], delegated: [{ delegator_id: "absent", doc_types: ["AP" as const], permissions: ["ap.approve_l1"] }],
    kind: "AP" as const, level: 1, rule: "author_and_editors", author: "auteur", editors: [] as string[], steps: [] as { status: string; decided_by?: string; on_behalf_of?: string }[] };

  it("son propre droit passe avant la délégation", () => {
    expect(decisionAuthority({ ...base, permissions: ["ap.approve_l1"] })).toBe("moi");
    expect(decisionAuthority(base)).toBe("absent");
  });
  it("la délégation ne couvre ni un autre type de pièce, ni un niveau que le délégant n'a pas", () => {
    expect(decisionAuthority({ ...base, kind: "PO" })).toBeNull();
    expect(decisionAuthority({ ...base, level: 2 })).toBeNull();
  });
  it("ni l'auteur, ni le remplaçant de l'auteur, ne décide", () => {
    expect(decisionAuthority({ ...base, author: "moi", permissions: ["ap.approve_l1"] })).toBeNull();
    expect(decisionAuthority({ ...base, editors: ["absent"] })).toBeNull();
  });
  it("une même autorité n'approuve pas deux niveaux", () => {
    expect(decisionAuthority({ ...base, steps: [{ status: "approved", decided_by: "absent" }] })).toBeNull();
    expect(decisionAuthority({ ...base, userId: "absent", permissions: ["ap.approve_l1"], steps: [{ status: "approved", decided_by: "autre", on_behalf_of: "absent" }] })).toBeNull();
  });
});

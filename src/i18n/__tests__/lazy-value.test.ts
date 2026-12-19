import { describe, expect, it } from "vitest";
import { lazyValue, monthNames } from "@/i18n/lazy-value";

describe("lazyValue", () => {
  it("réévalue la table à chaque lecture (libellés dans la langue courante)", () => {
    let label = "Brouillon";
    const status = lazyValue(() => ({ draft: [label, "outline"] as const }));
    const tabs = lazyValue(() => [["requests", label]]);
    expect(status.draft[0]).toBe("Brouillon");
    expect(tabs.map(([, l]) => l)).toEqual(["Brouillon"]);
    label = "Draft";
    expect(status.draft[0]).toBe("Draft");
    expect(Object.entries(status)).toEqual([["draft", ["Draft", "outline"]]]);
    expect(tabs.length).toBe(1);
    expect([...tabs][0][1]).toBe("Draft");
  });

  it("donne les mois dans la langue demandée", () => {
    expect(monthNames("fr")[1]).toBe("février");
    expect(monthNames("en")[11]).toBe("December");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n, tr } from "@/i18n";
import { catalogError, withCatalog } from "@/lib/catalog-message";
import { ACCOUNT_TYPES } from "@/lib/gl-account";
import { checkAllocations } from "@/lib/settlement";
import { FISCAL_YEAR_STATUS_LABELS, periodLabel } from "@/lib/fiscal-calendar";

afterEach(async () => { vi.restoreAllMocks(); await i18n.changeLanguage("fr"); });

describe("messages d'un hook dont le catalogue n'est pas chargé", () => {
  it("affiche aussitôt quand le catalogue est chargé", () => {
    const show = vi.fn();
    withCatalog("gl", show);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("charge le catalogue avant d'afficher ou de lever l'erreur", async () => {
    vi.spyOn(i18n, "hasLoadedNamespace").mockReturnValue(false);
    const load = vi.spyOn(i18n, "loadNamespaces").mockResolvedValue(undefined);
    const show = vi.fn();
    withCatalog("sales", show);
    expect(show).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    const error = await catalogError("sales", () => tr("sales:messages.quote_created"));
    expect(error.message).toBe("Devis créé");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("suit la langue de l'utilisateur", async () => {
    expect([periodLabel("2026-02"), FISCAL_YEAR_STATUS_LABELS.closed, ACCOUNT_TYPES[0][1]]).toEqual(["févr. 2026", "Clôturé", "Actif"]);
    await i18n.changeLanguage("en");
    expect([periodLabel("2026-02"), FISCAL_YEAR_STATUS_LABELS.closed, ACCOUNT_TYPES.map(([, label]) => label)[0]]).toEqual(["Feb 2026", "Closed", "Asset"]);
    expect(checkAllocations([], {} as never, 0).error).toBe("Allocate the settlement to at least one invoice.");
  });
});

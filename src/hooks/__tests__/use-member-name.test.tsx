import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useMemberName } from "@/hooks/use-member-name";
import { campaignName } from "@/lib/inventory-campaign";

const sansNom = "e627f34f-844a-4c47-ac9c-9aeada634a41";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/hooks/use-rbac-data", () => ({ useTenantProfiles: () => ({ data: [{ id: "u-awa", full_name: "Awa Traoré" }, { id: sansNom, full_name: null }] }) }));

describe("aucun identifiant technique à l'écran", () => {
  it("nom du membre, texte clair sans nom connu, tiret sans personne", () => {
    const { result } = renderHook(() => useMemberName());
    expect(result.current("u-awa")).toBe("Awa Traoré");
    expect(result.current(sansNom)).toBe("Membre de la société");
    expect(result.current(null)).toBe("—");
  });

  it("campagne : son numéro, sinon sa date d'ouverture", () => {
    expect(campaignName("INV-0007", "2026-12-29T15:36:00Z")).toBe("INV-0007");
    expect(campaignName(null, "2026-12-29T15:36:00Z")).toMatch(/^Campagne du 29\/12\/2026/);
    expect(campaignName(null)).toBe("Campagne sans numéro");
  });
});

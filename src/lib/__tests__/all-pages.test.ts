import { describe, expect, it, vi } from "vitest";
import { allPages } from "@/lib/all-pages";

describe("allPages", () => {
  const source = Array.from({ length: 2300 }, (_, i) => i);

  it("lit au-delà de la limite de 1 000 lignes, sans trou ni doublon", async () => {
    const page = vi.fn(async (from: number, to: number) => ({ data: source.slice(from, to + 1), error: null }));
    expect(await allPages<number>(page)).toEqual(source);
    expect(page.mock.calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("s'arrête sur une page pleine suivie d'une page vide", async () => {
    const page = vi.fn(async (from: number, to: number) => ({ data: source.slice(0, 1000).slice(from, to + 1), error: null }));
    expect(await allPages<number>(page)).toHaveLength(1000);
    expect(page).toHaveBeenCalledTimes(2);
  });

  it("propage l'erreur d'une page au lieu de rendre une liste tronquée", async () => {
    const page = async (from: number) => (from === 0 ? { data: source.slice(0, 1000), error: null } : { data: null, error: new Error("coupure") });
    await expect(allPages<number>(page)).rejects.toThrow("coupure");
  });
});

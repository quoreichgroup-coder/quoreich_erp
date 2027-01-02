import { describe, expect, it, vi } from "vitest";
import { allPages, readAll } from "@/lib/all-pages";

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

describe("readAll", () => {
  const source = Array.from({ length: 1500 }, (_, i) => ({ id: i }));
  const builder = (fail = false) => {
    const orders: string[] = [];
    let window: [number, number] = [0, 0];
    const q = {
      orders,
      order: (k: string) => { orders.push(k); return q; },
      range: (a: number, b: number) => { window = [a, b]; return q; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve(fail ? { data: null, error: new Error("refus") } : { data: source.slice(window[0], window[1] + 1), error: null }).then(ok),
    };
    return q;
  };

  it("lit toutes les pages et finit l'ordre par une clé unique", async () => {
    const q = builder();
    expect((await readAll(q.order("code"))).data).toHaveLength(1500);
    expect(q.orders).toEqual(["code", "id"]);
    const view = builder();
    await readAll(view, "batch_id", "warehouse_id");
    expect(view.orders).toEqual(["batch_id", "warehouse_id"]);
  });

  it("rend l'erreur sans liste partielle", async () => {
    const { data, error } = await readAll(builder(true));
    expect(data).toEqual([]);
    expect((error as Error).message).toBe("refus");
  });
});

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rpc: vi.fn(), session: "u1", toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: m.rpc, auth: { getSession: async () => ({ data: { session: { user: { id: m.session } } } }) } } }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({}) }));
vi.mock("sonner", () => ({ toast: { error: m.toast, success: vi.fn() } }));
import { AUTOSAVE_MS, useNoteEditor } from "@/hooks/use-note-editor";

const note = { id: "n1", version: 3, title: "T", body: "B", checklist: [], pinned: false, created_at: "", updated_at: "" };
const ok = (version: number, id = "n1") => ({ data: { ...note, id, version }, error: null });
const open = (n: typeof note | null = note) => renderHook(() => useNoteEditor(n, "GL", "u1", vi.fn()));
const wait = (ms = AUTOSAVE_MS) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const sent = (i: number) => m.rpc.mock.calls[i][1]._note;

describe("éditeur de note : sauvegarde automatique", () => {
  beforeEach(() => { vi.useFakeTimers(); m.rpc.mockReset(); m.toast.mockReset(); m.session = "u1"; });
  afterEach(() => { vi.useRealTimers(); });

  it("regroupe la frappe, puis n'annonce « enregistré » qu'après la réponse", async () => {
    let answer: (v: unknown) => void = () => {};
    m.rpc.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    const { result } = open();
    act(() => { result.current.change({ body: "B1" }, true); result.current.change({ body: "B12" }, true); });
    expect(result.current.state).toBe("dirty");
    await wait();
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(sent(0)).toMatchObject({ id: "n1", expected_version: 3, body: "B12" });
    expect(result.current.state).toBe("saving");
    await act(async () => { answer(ok(4)); });
    expect(result.current.state).toBe("saved");
  });

  it("une frappe pendant l'envoi repart ensuite, sur la version confirmée", async () => {
    let answer: (v: unknown) => void = () => {};
    m.rpc.mockReturnValueOnce(new Promise((r) => { answer = r; })).mockResolvedValueOnce(ok(5));
    const { result } = open();
    act(() => result.current.change({ body: "B1" }, true));
    await wait();
    act(() => result.current.change({ body: "B2" }, true));
    await wait();
    expect(m.rpc).toHaveBeenCalledTimes(1);
    await act(async () => { answer(ok(4)); });
    expect(sent(1)).toMatchObject({ expected_version: 4, body: "B2" });
    expect(result.current.state).toBe("saved");
  });

  it("note neuve : rien n'est créé tant qu'elle est vide, puis une seule création", async () => {
    m.rpc.mockResolvedValueOnce(ok(1, "neuve")).mockResolvedValueOnce(ok(2, "neuve"));
    const { result } = open(null);
    act(() => result.current.change({ pinned: true }));
    await wait();
    expect(m.rpc).not.toHaveBeenCalled();
    act(() => result.current.change({ title: "Appel" }, true));
    await wait();
    expect(sent(0)).not.toHaveProperty("expected_version");
    act(() => result.current.change({ title: "Appel Awa" }, true));
    await wait();
    expect(sent(1)).toMatchObject({ id: "neuve", expected_version: 1 });
  });

  it("conflit : n'écrase rien, garde le texte et peut l'enregistrer dans une nouvelle note", async () => {
    m.rpc.mockResolvedValueOnce({ data: null, error: { code: "40001", message: "modifiée ailleurs" } }).mockResolvedValueOnce(ok(1, "copie"));
    const { result } = open();
    act(() => result.current.change({ body: "le mien" }, true));
    await wait();
    expect(result.current.state).toBe("conflict");
    act(() => result.current.change({ body: "le mien, suite" }, true));
    await wait(AUTOSAVE_MS * 5);
    expect(m.rpc).toHaveBeenCalledTimes(1);
    await act(async () => { result.current.saveAsNew(); });
    expect(sent(1)).toMatchObject({ body: "le mien, suite" });
    expect(sent(1)).not.toHaveProperty("expected_version");
    expect(sent(1).id).not.toBe("n1");
    expect(result.current.state).toBe("saved");
  });

  it("note supprimée ailleurs : le texte peut devenir une nouvelle note", async () => {
    m.rpc.mockResolvedValueOnce({ data: null, error: { code: "QG091", message: "Note introuvable" } }).mockResolvedValueOnce(ok(1, "copie"));
    const { result } = open();
    act(() => result.current.change({ body: "à garder" }, true));
    await wait();
    expect(result.current.state).toBe("conflict");
    await act(async () => { result.current.saveAsNew(); });
    expect(sent(1)).toMatchObject({ body: "à garder" });
    expect(sent(1)).not.toHaveProperty("expected_version");
    expect(result.current.state).toBe("saved");
  });

  it("création dont la réponse se perd : le renvoi porte le même identifiant et un rang supérieur", async () => {
    m.rpc.mockResolvedValueOnce({ data: null, error: { message: "réseau" } }).mockResolvedValueOnce(ok(2));
    const { result } = open(null);
    act(() => result.current.change({ body: "a" }, true));
    await wait();
    expect(result.current.unsaved()).toBe(true);
    act(() => result.current.change({ body: "ab" }, true));
    await wait();
    expect(sent(1)).toMatchObject({ id: sent(0).id, editor: sent(0).editor, editor_seq: 2, body: "ab" });
    expect(sent(0).editor_seq).toBe(1);
    expect(result.current.unsaved()).toBe(false);
  });

  const lost = { data: null, error: { message: "réseau", code: "" } };
  it("supprimer une note neuve dont la réponse s'est perdue : elle est retrouvée puis supprimée", async () => {
    m.rpc.mockResolvedValueOnce(lost).mockResolvedValueOnce(ok(2, "neuve")).mockResolvedValueOnce({ data: null, error: null });
    const { result, unmount } = open(null);
    act(() => result.current.change({ body: "a" }, true));
    await wait();
    await act(async () => { await result.current.remove(); });
    expect(sent(1).id).toBe(sent(0).id);
    expect(m.rpc.mock.calls[2]).toEqual(["smart_note_delete", { _module: "GL", _note_id: "neuve", _expected_version: 2 }]);
    await act(async () => { unmount(); });
    expect(m.rpc).toHaveBeenCalledTimes(3);
  });

  it("supprimer sans réseau : refusé, jamais annoncé comme fait", async () => {
    m.rpc.mockResolvedValue(lost);
    const { result } = open(null);
    act(() => result.current.change({ body: "a" }, true));
    await wait();
    await act(async () => { await expect(result.current.remove()).rejects.toMatchObject({ message: "réseau" }); });
    expect(result.current.unsaved()).toBe(true);
  });

  it("supprimer une note existante dont la réponse s'est perdue : sur la version retrouvée ; déjà supprimée ailleurs, c'est fait", async () => {
    m.rpc.mockResolvedValueOnce(lost).mockResolvedValueOnce(ok(5)).mockResolvedValueOnce({ data: null, error: null });
    const a = open();
    act(() => a.result.current.change({ body: "x" }, true));
    await wait();
    await act(async () => { await a.result.current.remove(); });
    expect(m.rpc.mock.calls[2][1]).toMatchObject({ _expected_version: 5 });
    m.rpc.mockReset();
    m.rpc.mockResolvedValueOnce(lost).mockResolvedValueOnce({ data: null, error: { code: "QG091", message: "Note introuvable" } });
    const b = open();
    act(() => b.result.current.change({ body: "x" }, true));
    await wait();
    await act(async () => { await b.result.current.remove(); });
    expect(m.rpc).toHaveBeenCalledTimes(2);
    expect(b.result.current.unsaved()).toBe(false);
  });

  it("vider une note neuve dont la réponse s'est perdue : l'ancien texte ne reste pas sur le serveur", async () => {
    m.rpc.mockResolvedValueOnce(lost).mockResolvedValueOnce(ok(2));
    const { result } = open(null);
    act(() => result.current.change({ body: "a" }, true));
    await wait();
    act(() => result.current.change({ body: "" }, true));
    await wait();
    expect(sent(1)).toMatchObject({ id: sent(0).id, body: "" });
  });

  it("échec : le texte reste, « Réessayer » l'envoie", async () => {
    m.rpc.mockResolvedValueOnce({ data: null, error: { message: "réseau" } }).mockResolvedValueOnce(ok(4));
    const { result } = open();
    act(() => result.current.change({ body: "X" }, true));
    await wait();
    expect(result.current.state).toBe("error");
    expect(result.current.draft.body).toBe("X");
    await act(async () => { await result.current.flush(); });
    expect(result.current.state).toBe("saved");
  });

  it("fermeture : ce qui reste part aussitôt, mais jamais avec la session d'une autre personne", async () => {
    m.rpc.mockResolvedValue(ok(4));
    const a = open();
    act(() => a.result.current.change({ body: "vite" }, true));
    await act(async () => { a.unmount(); });
    expect(sent(0)).toMatchObject({ body: "vite" });
    const b = open();
    act(() => b.result.current.change({ body: "secret" }, true));
    m.session = "u2";
    await act(async () => { b.unmount(); });
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(m.toast).toHaveBeenCalledTimes(1);
  });

  it("annuler et rétablir ; la frappe continue forme une seule étape", () => {
    const { result } = open();
    act(() => { result.current.change({ body: "B1" }, true); result.current.change({ body: "B12" }, true); });
    act(() => result.current.change({ pinned: true }));
    act(() => result.current.undo());
    expect(result.current.draft).toMatchObject({ body: "B12", pinned: false });
    act(() => result.current.undo());
    expect(result.current.draft.body).toBe("B");
    expect(result.current.canUndo).toBe(false);
    act(() => result.current.redo());
    expect(result.current.draft.body).toBe("B12");
  });

  it("supprime sur la dernière version confirmée et n'enregistre plus rien ensuite", async () => {
    m.rpc.mockResolvedValue({ data: null, error: null });
    const { result, unmount } = open();
    act(() => result.current.change({ body: "X" }, true));
    await act(async () => { await result.current.remove(); });
    await act(async () => { unmount(); });
    expect(m.rpc.mock.calls).toEqual([["smart_note_delete", { _module: "GL", _note_id: "n1", _expected_version: 3 }]]);
  });
});

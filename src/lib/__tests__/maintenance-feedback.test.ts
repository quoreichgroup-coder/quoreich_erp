import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearDialogError, dialogErrorStore, keepDialogError, notifyDone, notifyRefused, replyReference } from "@/lib/maintenance-feedback";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

beforeEach(() => { toast.success.mockReset(); toast.error.mockReset(); clearDialogError(); });

describe("pièce nommée dans le message", () => {
  it("lit le numéro d'un ordre ou d'un avis, sinon le code", () => {
    expect(replyReference({ order: { id: "o1", number: "OT-2026-0007", code: "X" } })).toBe("OT-2026-0007");
    expect(replyReference({ notification: { number: "AVM-2026-0003" } })).toBe("AVM-2026-0003");
    expect(replyReference({ location: { code: "USINE-BROYAGE" } })).toBe("USINE-BROYAGE");
  });

  it("ne nomme rien quand la réponse est vide, ambiguë ou sans pièce", () => {
    expect(replyReference(null)).toBeUndefined();
    expect(replyReference({})).toBeUndefined();
    expect(replyReference({ settings: { version: 4 } })).toBeUndefined();
    expect(replyReference({ order: { number: "OT-1" }, notification: { number: "AVM-1" } })).toBeUndefined();
    expect(replyReference({ calls: 3, failures: [] })).toBeUndefined();
  });

  it("garde le libellé de succès et met la pièce en seconde ligne", () => {
    notifyDone("Ordre libéré", { order: { number: "OT-2026-0007" } });
    expect(toast.success).toHaveBeenCalledWith("Ordre libéré", { description: "OT-2026-0007" });
    notifyDone("Paramètres enregistrés", { settings: { version: 4 } });
    expect(toast.success).toHaveBeenLastCalledWith("Paramètres enregistrés", undefined);
    notifyDone(undefined, { order: { number: "OT-1" } });
    expect(toast.success).toHaveBeenCalledTimes(2);
  });
});

describe("refus gardé pour la fenêtre ouverte", () => {
  it("affiche le toast et retient le message jusqu'à la tentative suivante", () => {
    const seen = vi.fn();
    const stop = dialogErrorStore.subscribe(seen);
    notifyRefused("Période fermée");
    expect(toast.error).toHaveBeenCalledWith("Période fermée");
    expect(dialogErrorStore.get()).toBe("Période fermée");
    expect(seen).toHaveBeenCalledTimes(1);
    notifyDone("Enregistré");
    expect(dialogErrorStore.get()).toBeNull();
    expect(seen).toHaveBeenCalledTimes(2);
    stop();
  });

  it("retient un refus groupé sans second toast", () => {
    keepDialogError("Ordre déjà clôturé");
    expect(dialogErrorStore.get()).toBe("Ordre déjà clôturé");
    expect(toast.error).not.toHaveBeenCalled();
  });
});

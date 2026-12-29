import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { leaveNote, setLeaveGuard } from "@/lib/smart-notes-leaving";
import { clampFrame, moveFrame, PANEL_PREFS_KEY, resizeFrame, setNotesOpen, setPanelPrefs, toggleNotes, usePanelState } from "@/lib/smart-notes-panel";

const screen = { width: 1000, height: 800 };
const frame = { x: 600, y: 100, w: 380, h: 600 };

describe("place du panneau", () => {
  it("reste entier dans l'écran, même après un changement de moniteur", () => {
    expect(moveFrame(frame, 500, 500, screen)).toEqual({ x: 612, y: 192, w: 380, h: 600 });
    expect(moveFrame(frame, -900, -900, screen)).toMatchObject({ x: 8, y: 8 });
    expect(clampFrame({ x: 3000, y: 2000, w: 1800, h: 1500 }, screen)).toEqual({ x: 8, y: 8, w: 984, h: 784 });
    const small = clampFrame(frame, { width: 640, height: 300 });
    expect(small.h).toBe(284);
  });
  it("redimensionne par le coin bas gauche : bord droit fixe, taille minimale, jamais hors écran", () => {
    expect(resizeFrame(frame, -100, 50, screen)).toEqual({ x: 500, y: 100, w: 480, h: 650 });
    expect(resizeFrame(frame, 900, -900, screen)).toEqual({ x: 660, y: 100, w: 320, h: 320 });
    expect(resizeFrame(frame, -900, 900, screen)).toEqual({ x: 8, y: 100, w: 972, h: 692 });
  });
  it("ne garde que la place et la touche", () => {
    setPanelPrefs({ frame });
    expect(JSON.parse(localStorage.getItem(PANEL_PREFS_KEY)!)).toEqual({ frame, shortcut: "n" });
    setPanelPrefs({ frame: null });
  });
  it("réduit : descend jusqu'en bas sans perdre la hauteur qu'il reprendra", () => {
    const low = moveFrame(frame, 0, 900, screen, true);
    expect(low).toMatchObject({ y: 728, h: 600 });
    expect(clampFrame(low, screen)).toMatchObject({ y: 192, h: 600 });
  });
  it("sur Mac, aucun raccourci par défaut ; un choix explicite est gardé", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const shortcut = async () => {
      vi.resetModules();
      const fresh = await import("@/lib/smart-notes-panel");
      return renderHook(() => fresh.usePanelState()).result.current.shortcut;
    };
    localStorage.clear();
    expect(await shortcut()).toBe("off");
    localStorage.setItem(PANEL_PREFS_KEY, JSON.stringify({ shortcut: "j" }));
    expect(await shortcut()).toBe("j");
    localStorage.clear();
    vi.restoreAllMocks();
  });
  it("le bouton et le raccourci passent par l'accord de la note ouverte", () => {
    const isOpen = () => renderHook(() => usePanelState()).result.current.open;
    setNotesOpen(true);
    const release = setLeaveGuard(() => {}, { unsaved: () => true, flush: async () => {} });
    toggleNotes();
    expect(isOpen()).toBe(true);
    release();
    toggleNotes();
    expect(isOpen()).toBe(false);
    const then = vi.fn();
    leaveNote(then);
    expect(then).toHaveBeenCalledTimes(1);
  });
});

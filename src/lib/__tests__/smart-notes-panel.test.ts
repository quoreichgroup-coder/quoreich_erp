import { describe, expect, it } from "vitest";
import { clampFrame, moveFrame, PANEL_PREFS_KEY, resizeFrame, setPanelPrefs } from "@/lib/smart-notes-panel";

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
});

import { describe, expect, it } from "vitest";
import { LOGO_MAX_BYTES, LogoFileError, readLogoFile } from "@/lib/company-logo";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
const SVG = new Uint8Array(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));

const file = (bytes: Uint8Array<ArrayBuffer>, name: string, type: string) => new File([bytes], name, { type });
const reason = (p: Promise<string>) => p.then(() => "ok", (e: unknown) => (e instanceof LogoFileError ? e.reason : "other"));

describe("readLogoFile", () => {
  it("accepte un vrai PNG et un vrai JPEG", async () => {
    expect(await readLogoFile(file(PNG, "logo.png", "image/png"))).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    expect(await readLogoFile(file(JPEG, "logo.jpg", "image/jpeg"))).toMatch(/^data:image\/jpeg;base64,\/9j\//);
  });

  it("refuse un fichier renommé dont le contenu n'est pas une image PNG ou JPEG", async () => {
    expect(await reason(readLogoFile(file(SVG, "logo.png", "image/png")))).toBe("format");
  });

  it("type le logo selon son contenu, pas selon son extension", async () => {
    expect(await readLogoFile(file(JPEG, "logo.png", "image/png"))).toMatch(/^data:image\/jpeg;base64,\/9j\//);
  });

  it("refuse les autres types et les fichiers trop lourds", async () => {
    expect(await reason(readLogoFile(file(SVG, "logo.svg", "image/svg+xml")))).toBe("format");
    expect(await reason(readLogoFile(file(new Uint8Array(LOGO_MAX_BYTES + 1), "logo.png", "image/png")))).toBe("size");
  });
});

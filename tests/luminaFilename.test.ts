import { describe, expect, it } from "vitest";
import {
  exportFileName,
  projectFileName,
  sanitizeFileName,
  stripKnownExtension
} from "../src/core/filename";
import { deserializeProjectJson, serializeProjectJson } from "../src/core/serializer";
import { createStarterDocument } from "../src/core/presets";

describe("sanitizeFileName", () => {
  it("strips invalid Windows filename characters", () => {
    expect(sanitizeFileName('my\\logo/v2:final*?"<>|')).toBe("mylogov2final");
    expect(sanitizeFileName("a\u0000b\u001fc")).toBe("abc");
  });

  it("collapses whitespace and trims", () => {
    expect(sanitizeFileName("  my   cool\tlogo  ")).toBe("my cool logo");
  });

  it("removes trailing dots and spaces (invalid on Windows)", () => {
    expect(sanitizeFileName("logo... ")).toBe("logo");
  });

  it("falls back for empty or fully-invalid names", () => {
    expect(sanitizeFileName("")).toBe("untitled-artwork");
    expect(sanitizeFileName("   ")).toBe("untitled-artwork");
    expect(sanitizeFileName('\\/:*?"<>|')).toBe("untitled-artwork");
    expect(sanitizeFileName("", "artwork")).toBe("artwork");
  });

  it("preserves clean names, case, spaces and unicode", () => {
    expect(sanitizeFileName("My Cool Logo")).toBe("My Cool Logo");
    expect(sanitizeFileName("LUMINA_logo-v2")).toBe("LUMINA_logo-v2");
    expect(sanitizeFileName("Café Logo")).toBe("Café Logo");
  });
});

describe("save / export filename formatting", () => {
  it("formats project saves as <name>.lumina.json", () => {
    expect(projectFileName("my-cool-logo")).toBe("my-cool-logo.lumina.json");
    expect(projectFileName("")).toBe("untitled-artwork.lumina.json");
  });

  it("does not double extensions when the user typed one", () => {
    expect(projectFileName("logo.lumina.json")).toBe("logo.lumina.json");
    expect(projectFileName("logo.draftline.json")).toBe("logo.lumina.json");
    expect(exportFileName("logo.svg", "svg")).toBe("logo.svg");
    expect(stripKnownExtension("logo.json")).toBe("logo");
  });

  it("formats exports as <name>.<ext> for svg/png/pdf/dxf", () => {
    expect(exportFileName("my-cool-logo", "svg")).toBe("my-cool-logo.svg");
    expect(exportFileName("my:cool", "png")).toBe("mycool.png");
    expect(exportFileName("Shirt Front", "pdf")).toBe("Shirt Front.pdf");
    expect(exportFileName("cut", "dxf")).toBe("cut.dxf");
  });

  it("round-trips a renamed document and still opens older .draftline.json content", () => {
    const doc = { ...createStarterDocument("logo-square"), name: "Legacy Logo" };
    const reopened = deserializeProjectJson(serializeProjectJson(doc));
    expect(reopened.name).toBe("Legacy Logo");
  });
});

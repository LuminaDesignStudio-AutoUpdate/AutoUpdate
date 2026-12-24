import type { Artboard, ArtboardPreset, DisplayUnit, DraftlineDocument } from "../types/document";
import { formatUnit, PX_PER_INCH } from "./units";
import { createLuminaLogoStarterPaths } from "./luminaLogoPaths";

export const ARTBOARD_PRESETS: ArtboardPreset[] = [
  {
    id: "logo-square",
    label: "Logo 10 × 10 in",
    description: "Square logo canvas (10 × 10 in)",
    width: 10 * PX_PER_INCH,
    height: 10 * PX_PER_INCH,
    dpi: 300,
    unit: "in",
    background: "#ffffff"
  },
  {
    id: "tshirt-standard",
    label: "T-Shirt 12 × 16 in",
    description: "Standard front print (12 × 16 in @ 300 DPI)",
    width: 12 * PX_PER_INCH,
    height: 16 * PX_PER_INCH,
    dpi: 300,
    unit: "in",
    background: "#ffffff"
  },
  {
    id: "tshirt-chest",
    label: "Left Chest 4 × 4 in",
    description: "Pocket / left chest print (4 × 4 in)",
    width: 4 * PX_PER_INCH,
    height: 4 * PX_PER_INCH,
    dpi: 300,
    unit: "in",
    background: "#ffffff"
  },
  {
    id: "sticker-square",
    label: "Sticker 3 × 3 in",
    description: "Die-cut sticker canvas (3 × 3 in)",
    width: 3 * PX_PER_INCH,
    height: 3 * PX_PER_INCH,
    dpi: 300,
    unit: "in",
    background: "#ffffff"
  },
  {
    id: "wide-badge",
    label: "Wide Banner 24 × 8 in",
    description: "Wide lockup & banner (24 × 8 in)",
    width: 24 * PX_PER_INCH,
    height: 8 * PX_PER_INCH,
    dpi: 150,
    unit: "in",
    background: "#ffffff"
  }
];

/** Format a preset's label in the currently active display unit ("in" or "mm"). */
export function formatPresetLabel(preset: ArtboardPreset, unit: DisplayUnit): string {
  const baseName = preset.label.replace(/\s+[\d.]+\s*×\s*[\d.]+\s*(?:in|mm|px).*$/i, "");
  const wStr = formatUnit(preset.width, unit, unit === "mm" ? 0 : 0).replace(/\s+(in|mm)$/, "");
  const hStr = formatUnit(preset.height, unit, unit === "mm" ? 0 : 0);
  return `${baseName} ${wStr} × ${hStr}`;
}

/** Curated print & logo starter swatches (bold ink-friendly palette). */
export const STARTER_SWATCHES: { name: string; hex: string }[] = [
  { name: "Rich Black", hex: "#0f172a" },
  { name: "Charcoal", hex: "#334155" },
  { name: "Slate", hex: "#64748b" },
  { name: "Pure White", hex: "#ffffff" },
  { name: "Crimson Ink", hex: "#dc2626" },
  { name: "Flame Orange", hex: "#ea580c" },
  { name: "Gold Ochre", hex: "#d97706" },
  { name: "Sun Yellow", hex: "#eab308" },
  { name: "Forest Ink", hex: "#16a34a" },
  { name: "Teal", hex: "#0d9488" },
  { name: "Cobalt", hex: "#2563eb" },
  { name: "Royal Indigo", hex: "#4f46e5" },
  { name: "Plum", hex: "#9333ea" },
  { name: "Magenta", hex: "#db2777" },
  { name: "Cream", hex: "#fef3c7" },
  { name: "Sky", hex: "#38bdf8" }
];

/**
 * Blank artwork for a preset: the artboard plus Kory's grouped LUMINA logo centered on it
 * (replaces the old starter circle + square).
 */
export function createStarterDocument(presetId = "logo-square"): DraftlineDocument {
  const preset = ARTBOARD_PRESETS.find((p) => p.id === presetId) ?? ARTBOARD_PRESETS[0];
  return createStarterDocumentForArtboard({
    id: "artboard-1",
    name: preset.label,
    presetId: preset.id,
    width: preset.width,
    height: preset.height,
    dpi: preset.dpi,
    unit: preset.unit,
    background: preset.background
  });
}

/** Blank artwork for any (preset or custom-sized) artboard, with the centered LUMINA logo. */
export function createStarterDocumentForArtboard(artboard: Artboard): DraftlineDocument {
  return {
    version: 1,
    name: "Untitled Artwork",
    artboard: { ...artboard },
    paths: createLuminaLogoStarterPaths(artboard.width, artboard.height)
  };
}

export function createEmptyDocument(presetId = "logo-square"): DraftlineDocument {
  const preset = ARTBOARD_PRESETS.find((p) => p.id === presetId) ?? ARTBOARD_PRESETS[0];
  return {
    version: 1,
    name: "Untitled Artwork",
    artboard: {
      id: "artboard-1",
      name: preset.label,
      presetId: preset.id,
      width: preset.width,
      height: preset.height,
      dpi: preset.dpi,
      unit: preset.unit,
      background: preset.background
    },
    paths: []
  };
}

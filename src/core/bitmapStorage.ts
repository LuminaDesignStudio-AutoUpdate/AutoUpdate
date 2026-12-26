import type { Rect } from "../types/document";

export type BitmapLayerStorageFormat = "flat" | "tiled-512";

/**
 * Forward-compatible storage interface for Bitmap Layer pixel data.
 * Today backed by a single flat HTMLCanvasElement (FlatCanvasLayerStore);
 * designed so a sparse 512x512 tiled store can drop in later with zero document migration.
 */
export interface BitmapLayerStore {
  readonly format: BitmapLayerStorageFormat;
  getPixelDimensions(): { width: number; height: number };
  readRegion(region: Rect): ImageData | null;
  writeRegion(region: Rect, imageData: ImageData): void;
  toDataUrl(type?: string, quality?: number): string;
  fromDataUrl(dataUrl: string): Promise<void>;
  dispose(): void;
}

/**
 * Flat single-canvas implementation of BitmapLayerStore.
 */
export class FlatCanvasLayerStore implements BitmapLayerStore {
  readonly format: BitmapLayerStorageFormat = "flat";
  private canvas: HTMLCanvasElement | null;
  private width: number;
  private height: number;

  constructor(width: number, height: number, existingCanvas?: HTMLCanvasElement) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    if (existingCanvas) {
      this.canvas = existingCanvas;
      this.width = Math.max(1, existingCanvas.width || this.width);
      this.height = Math.max(1, existingCanvas.height || this.height);
    } else if (typeof document !== "undefined") {
      const c = document.createElement("canvas");
      c.width = this.width;
      c.height = this.height;
      this.canvas = c;
    } else {
      this.canvas = null;
    }
  }

  getPixelDimensions(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.canvas;
  }

  readRegion(region: Rect): ImageData | null {
    if (!this.canvas) return null;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return null;
    const x = Math.max(0, Math.min(this.width - 1, Math.floor(region.x)));
    const y = Math.max(0, Math.min(this.height - 1, Math.floor(region.y)));
    const w = Math.max(1, Math.min(this.width - x, Math.ceil(region.width)));
    const h = Math.max(1, Math.min(this.height - y, Math.ceil(region.height)));
    return ctx.getImageData(x, y, w, h);
  }

  writeRegion(region: Rect, imageData: ImageData): void {
    if (!this.canvas) return;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    const x = Math.max(0, Math.min(this.width - 1, Math.floor(region.x)));
    const y = Math.max(0, Math.min(this.height - 1, Math.floor(region.y)));
    ctx.putImageData(imageData, x, y);
  }

  toDataUrl(type = "image/png", quality?: number): string {
    if (!this.canvas) return "";
    try {
      return this.canvas.toDataURL(type, quality);
    } catch {
      return "";
    }
  }

  async fromDataUrl(dataUrl: string): Promise<void> {
    if (!this.canvas) return;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, this.width, this.height);
    if (!dataUrl || typeof Image === "undefined") return;
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, this.width, this.height);
        ctx.drawImage(img, 0, 0, this.width, this.height);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = dataUrl;
    });
  }

  dispose(): void {
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas = null;
    }
  }
}

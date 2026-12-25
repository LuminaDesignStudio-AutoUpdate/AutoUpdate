import React, { useState } from "react";
import type { Artboard } from "../types/document";
import { computePngExportSpec } from "../core/pngExport";

export const FLATTEN_DPI_CHOICES = [72, 100, 150, 300] as const;

interface FlattenVectorsDialogProps {
  artboard: Artboard;
  vectorCount: number;
  onCancel: () => void;
  onFlatten: (options: { dpi: number; keepOriginals: boolean }) => void;
}

/** Modal for File ▸ Flatten Vectors to Bitmap… */
export const FlattenVectorsDialog: React.FC<FlattenVectorsDialogProps> = ({
  artboard,
  vectorCount,
  onCancel,
  onFlatten
}) => {
  const [dpi, setDpi] = useState<number>(100);
  const [keepOriginals, setKeepOriginals] = useState(true);
  const spec = computePngExportSpec(artboard, dpi);

  return (
    <div
      className="file-dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="file-dialog flatten-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Flatten Vectors to Bitmap"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          } else if (e.key === "Enter") {
            e.preventDefault();
            onFlatten({ dpi, keepOriginals });
          }
        }}
      >
        <div className="file-dialog-title">Flatten Vectors to Bitmap</div>
        <p className="flatten-dialog-text">
          Combines {vectorCount} visible vector object{vectorCount === 1 ? "" : "s"} into a new Bitmap
          Notebook covering the artboard. Existing Bitmap Notebooks are not changed.
        </p>

        <div className="file-dialog-format-group">
          <span className="file-dialog-label">Resolution</span>
          <div className="file-dialog-formats" role="radiogroup" aria-label="Flatten resolution">
            {FLATTEN_DPI_CHOICES.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={dpi === d}
                className={`file-format-pill ${dpi === d ? "active" : ""}`}
                onClick={() => setDpi(d)}
              >
                {d} DPI
              </button>
            ))}
          </div>
        </div>
        <div className="file-dialog-png-info" data-testid="flatten-output-size">
          Output: {spec.widthPx} × {spec.heightPx} px ({spec.effectiveDpi} DPI
          {spec.capped ? " — reduced to fit the 8192 px / 48 MP canvas limit" : ""})
        </div>

        <div className="file-dialog-format-group">
          <span className="file-dialog-label">Original vectors</span>
          <div className="flatten-radio-col" role="radiogroup" aria-label="Original vectors">
            <label className="flatten-radio">
              <input
                type="radio"
                name="flatten-originals"
                checked={keepOriginals}
                onChange={() => setKeepOriginals(true)}
              />
              <span>Hide &amp; Keep Originals</span>
            </label>
            <label className="flatten-radio">
              <input
                type="radio"
                name="flatten-originals"
                checked={!keepOriginals}
                onChange={() => setKeepOriginals(false)}
              />
              <span>Remove Originals</span>
            </label>
          </div>
        </div>

        <div className="file-dialog-actions">
          <button type="button" className="top-btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="top-btn accent"
            disabled={vectorCount === 0}
            onClick={() => onFlatten({ dpi, keepOriginals })}
          >
            Flatten
          </button>
        </div>
      </div>
    </div>
  );
};

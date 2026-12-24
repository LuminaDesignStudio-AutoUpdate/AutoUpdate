import React, { useEffect, useRef, useState } from "react";
import type { Artboard } from "../types/document";
import {
  exportFileName,
  saveFileName,
  stripKnownExtension,
  type ExportFormat,
  type SaveFormat
} from "../core/filename";
import { computePngExportSpec } from "../core/pngExport";

export type FileDialogMode = "save" | "export";

interface FileNameDialogProps {
  mode: FileDialogMode;
  initialName: string;
  artboard?: Artboard;
  onCancel: () => void;
  /** Called with the chosen (raw) file name and selected format. */
  onConfirm: (name: string, format: SaveFormat | ExportFormat) => void;
}

const EXPORT_OPTIONS: { id: ExportFormat; label: string; hint: string }[] = [
  { id: "pdf", label: "PDF (.pdf)", hint: "Print-ready vector PDF with embedded LUMINA project" },
  { id: "eps", label: "EPS (.eps)", hint: "PostScript vector for print shops & sign cutters" },
  { id: "svg", label: "SVG (.svg)", hint: "Scalable web & vector interchange format" },
  { id: "png", label: "PNG 300 DPI (.png)", hint: "High-res transparent raster for T-shirts & mockups" },
  { id: "dxf", label: "DXF (.dxf)", hint: "CAD / vinyl & laser cutter R12 vector paths" }
];

/** Compact Save Project / Export Artwork dialog with format selector and editable File Name. */
export const FileNameDialog: React.FC<FileNameDialogProps> = ({
  mode,
  initialName,
  artboard,
  onCancel,
  onConfirm
}) => {
  const [name, setName] = useState(() => stripKnownExtension(initialName) || initialName);
  const [saveFormat, setSaveFormat] = useState<SaveFormat>("pdf");
  const [exportFormat, setExportFormat] = useState<ExportFormat>("pdf");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, []);

  const activeFormat: SaveFormat | ExportFormat = mode === "save" ? saveFormat : exportFormat;
  const extLabel = mode === "save" ? (saveFormat === "pdf" ? ".pdf" : ".lumina.json") : `.${exportFormat}`;
  const preview =
    mode === "save" ? saveFileName(name, saveFormat) : exportFileName(name, exportFormat);
  const title = mode === "save" ? "Save Project" : "Export Artwork";
  const action =
    mode === "save"
      ? saveFormat === "pdf"
        ? "Save PDF"
        : "Save JSON"
      : `Export ${exportFormat.toUpperCase()}`;

  const pngSpec =
    mode === "export" && exportFormat === "png" && artboard
      ? computePngExportSpec(artboard, 300)
      : null;

  const submit = () => onConfirm(name, activeFormat);

  return (
    <div
      className="file-dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="file-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          } else if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
      >
        <div className="file-dialog-title">{title}</div>
        <label className="file-dialog-label" htmlFor="file-dialog-name">
          File Name
        </label>
        <div className="file-dialog-row">
          <input
            ref={inputRef}
            id="file-dialog-name"
            type="text"
            className="file-dialog-input"
            value={name}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
          />
          <span className="file-dialog-ext">{extLabel}</span>
        </div>

        <div className="file-dialog-format-group">
          <span className="file-dialog-label">Format</span>
          {mode === "save" ? (
            <div className="file-dialog-formats" role="radiogroup" aria-label="Save format">
              <button
                type="button"
                role="radio"
                aria-checked={saveFormat === "pdf"}
                data-format="pdf"
                className={`file-format-pill ${saveFormat === "pdf" ? "active" : ""}`}
                onClick={() => setSaveFormat("pdf")}
              >
                PDF (.pdf)
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={saveFormat === "lumina.json"}
                data-format="lumina.json"
                className={`file-format-pill ${saveFormat === "lumina.json" ? "active" : ""}`}
                onClick={() => setSaveFormat("lumina.json")}
              >
                LUMINA JSON (.lumina.json)
              </button>
            </div>
          ) : (
            <div className="file-dialog-formats export-grid" role="radiogroup" aria-label="Export format">
              {EXPORT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={exportFormat === opt.id}
                  data-format={opt.id}
                  title={opt.hint}
                  className={`file-format-pill ${exportFormat === opt.id ? "active" : ""}`}
                  onClick={() => setExportFormat(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {pngSpec && (
          <div className="file-dialog-png-info" data-testid="png-export-spec">
            Transparent background • {pngSpec.widthPx} × {pngSpec.heightPx} px ({pngSpec.effectiveDpi} DPI
            {pngSpec.capped ? " — safely capped for browser canvas limit" : ""})
          </div>
        )}

        <div className="file-dialog-preview" title={preview}>
          Will download as <strong>{preview}</strong>
        </div>
        <div className="file-dialog-actions">
          <button type="button" className="top-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="top-btn accent" onClick={submit}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
};

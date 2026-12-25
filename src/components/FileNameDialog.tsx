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
import type { EpsExportAnalysis } from "../core/eps";
import { FLATTEN_DPI_CHOICES } from "./FlattenVectorsDialog";

export interface ExportDialogOptions {
  /** EPS only: export a flattened raster EPS. */
  flattenEps?: boolean;
  /** EPS only: DPI used when flattening. */
  epsDpi?: number;
}

export type FileDialogMode = "save" | "export";

interface FileNameDialogProps {
  mode: FileDialogMode;
  initialName: string;
  artboard?: Artboard;
  onCancel: () => void;
  /** Called with the chosen (raw) file name and selected format. */
  onConfirm: (name: string, format: SaveFormat | ExportFormat, options?: ExportDialogOptions) => void;
  /** EPS pre-export analysis of the current document (drives the flatten warning). */
  epsAnalysis?: EpsExportAnalysis;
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
  onConfirm,
  epsAnalysis
}) => {
  const [name, setName] = useState(() => stripKnownExtension(initialName) || initialName);
  const [saveFormat, setSaveFormat] = useState<SaveFormat>("pdf");
  const [exportFormat, setExportFormat] = useState<ExportFormat>("pdf");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [flattenEps, setFlattenEps] = useState(false);
  const [epsDpi, setEpsDpi] = useState<number>(150);
  const [epsWarningOpen, setEpsWarningOpen] = useState(false);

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
      ? computePngExportSpec(artboard, artboard.dpi || 300)
      : null;
  const isEpsExport = mode === "export" && exportFormat === "eps";
  const epsSpec = isEpsExport && artboard ? computePngExportSpec(artboard, epsDpi) : null;

  const submit = () => {
    if (isEpsExport) {
      if (!flattenEps && epsAnalysis?.shouldPromptFlatten) {
        setEpsWarningOpen(true);
        return;
      }
      onConfirm(name, "eps", { flattenEps, epsDpi });
      return;
    }
    onConfirm(name, activeFormat);
  };

  if (epsWarningOpen) {
    return (
      <div
        className="file-dialog-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onCancel();
        }}
      >
        <div
          className="file-dialog flatten-dialog"
          role="alertdialog"
          aria-modal="true"
          aria-label="Flatten EPS export?"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") {
              e.preventDefault();
              onCancel();
            }
          }}
        >
          <div className="file-dialog-title">Flatten this EPS export?</div>
          <p className="flatten-dialog-text">
            A vector-only EPS may not carry everything in this document. Flattening writes one
            high-quality JPEG image of the whole artboard, which print shops and cutters open reliably.
          </p>
          {epsAnalysis && epsAnalysis.reasons.length > 0 && (
            <ul className="eps-warning-reasons">
              {epsAnalysis.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <div className="file-dialog-format-group">
            <span className="file-dialog-label">Flatten resolution</span>
            <div className="file-dialog-formats" role="radiogroup" aria-label="EPS flatten resolution">
              {FLATTEN_DPI_CHOICES.map((dpiChoice) => (
                <button
                  key={dpiChoice}
                  type="button"
                  role="radio"
                  aria-checked={epsDpi === dpiChoice}
                  className={`file-format-pill ${epsDpi === dpiChoice ? "active" : ""}`}
                  onClick={() => setEpsDpi(dpiChoice)}
                >
                  {dpiChoice} DPI
                </button>
              ))}
            </div>
          </div>
          {epsSpec && (
            <div className="file-dialog-png-info">
              Output: {epsSpec.widthPx} × {epsSpec.heightPx} px ({epsSpec.effectiveDpi} DPI
              {epsSpec.capped ? " — reduced to fit the 8192 px / 48 MP canvas limit" : ""})
            </div>
          )}
          <div className="file-dialog-actions">
            <button type="button" className="top-btn" onClick={onCancel}>
              Cancel
            </button>
            <button
              type="button"
              className="top-btn accent"
              onClick={() => onConfirm(name, "eps", { flattenEps: true, epsDpi })}
            >
              Flatten &amp; Export
            </button>
          </div>
        </div>
      </div>
    );
  }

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

        {isEpsExport && (
          <div className="eps-flatten-options" data-testid="eps-flatten-options">
            <label className="flatten-radio">
              <input
                type="checkbox"
                checked={flattenEps}
                onChange={(e) => setFlattenEps(e.target.checked)}
              />
              <span>Flatten to Raster (JPEG image inside EPS)</span>
            </label>
            {flattenEps && (
              <>
                <div className="file-dialog-formats" role="radiogroup" aria-label="EPS flatten DPI">
                  {FLATTEN_DPI_CHOICES.map((dpiChoice) => (
                    <button
                      key={dpiChoice}
                      type="button"
                      role="radio"
                      aria-checked={epsDpi === dpiChoice}
                      className={`file-format-pill ${epsDpi === dpiChoice ? "active" : ""}`}
                      onClick={() => setEpsDpi(dpiChoice)}
                    >
                      {dpiChoice} DPI
                    </button>
                  ))}
                </div>
                {epsSpec && (
                  <div className="file-dialog-png-info">
                    Output: {epsSpec.widthPx} × {epsSpec.heightPx} px ({epsSpec.effectiveDpi} DPI
                    {epsSpec.capped ? " — reduced to fit the 8192 px / 48 MP canvas limit" : ""})
                  </div>
                )}
              </>
            )}
          </div>
        )}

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

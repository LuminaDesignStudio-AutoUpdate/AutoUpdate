import React, { useEffect, useRef, useState } from "react";
import pkg from "../../package.json";
import {
  canSelfUpdate,
  checkForUpdates,
  DEFAULT_UPDATE_REPO,
  fetchExpectedSha256,
  fetchReleaseHistory,
  type ReleaseHistoryEntry,
  formatDownloadProgress,
  isCustomUpdateRepo,
  loadSavedUpdateRepo,
  needsUnsavedConfirmation,
  resetSavedUpdateRepo,
  saveUpdateRepo,
  type UpdateCheckResult
} from "../core/updates";
import {
  applyStagedUpdateAndRestart,
  cancelStagedUpdate,
  downloadAndStageUpdate,
  fetchUpdateChecksumText,
  onUpdateDownloadProgress,
  selfUpdateSupported
} from "../bridge/updater";

export const LUMINA_VERSION: string = pkg.version;

interface UpdatesModalProps {
  onClose: () => void;
  /** True when the canvas has unsaved changes. */
  isDirty?: boolean;
  /** Save the document (same as Ctrl+S). Resolves true when it was saved. */
  onSaveBeforeUpdate?: () => Promise<boolean>;
}

type SelfUpdatePhase = "idle" | "confirm-unsaved" | "downloading" | "applying";

/** Opt-in update check. No network request happens until "Check Now" is clicked. */
export const UpdatesModal: React.FC<UpdatesModalProps> = ({ onClose, isDirty, onSaveBeforeUpdate }) => {
  const [repo, setRepo] = useState(() => loadSavedUpdateRepo());
  const [advancedOpen, setAdvancedOpen] = useState(() => isCustomUpdateRepo(loadSavedUpdateRepo()));
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [historyReleases, setHistoryReleases] = useState<ReleaseHistoryEntry[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [expandedVersion, setExpandedVersion] = useState<string | null>(null);
  const [phase, setPhase] = useState<SelfUpdatePhase>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  const [selfError, setSelfError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const cancelledRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const busy = phase === "downloading" || phase === "applying";
  const effectiveRepo = repo.trim() || DEFAULT_UPDATE_REPO;
  const customized = isCustomUpdateRepo(effectiveRepo);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, busy]);

  const runCheck = async () => {
    const targetRepo = repo.trim() || DEFAULT_UPDATE_REPO;
    saveUpdateRepo(targetRepo);
    if (!repo.trim()) setRepo(DEFAULT_UPDATE_REPO);
    setChecking(true);
    setResult(null);
    setSelfError(null);
    setPhase("idle");
    setHistoryReleases([]);
    setHistoryError(null);
    const [res, hist] = await Promise.all([
      checkForUpdates(LUMINA_VERSION, targetRepo),
      fetchReleaseHistory(targetRepo)
    ]);
    setResult(res);
    if (hist.ok) {
      setHistoryReleases(hist.releases);
      setExpandedVersion(hist.releases[0]?.version ?? null);
    } else {
      setHistoryError(hist.message);
    }
    setChecking(false);
  };

  const handleResetRepo = () => {
    const def = resetSavedUpdateRepo();
    setRepo(def);
    setResult(null);
    setSelfError(null);
  };

  const showSelfUpdate = canSelfUpdate(result, selfUpdateSupported());

  const startSelfUpdate = async () => {
    if (!result || result.status !== "update-available" || !result.release.downloadUrl) return;
    const release = result.release;
    cancelledRef.current = false;
    setSelfError(null);
    setProgress(null);
    setPhase("downloading");

    let unlisten: (() => void) | null = null;
    try {
      unlisten = await onUpdateDownloadProgress((p) => {
        if (mountedRef.current) setProgress(p.percent);
      });
      // Checksum lookup happens only now, after the user clicked Update & Restart.
      const checksum = await fetchExpectedSha256(
        release.checksumUrl,
        release.downloadName ?? "LUMINA.exe",
        fetch,
        selfUpdateSupported() ? fetchUpdateChecksumText : undefined
      );
      if (!checksum.ok) throw new Error(checksum.message);
      if (cancelledRef.current) throw new Error("Update download cancelled.");
      await downloadAndStageUpdate(release.downloadUrl!, checksum.sha256, release.version);
      if (cancelledRef.current) throw new Error("Update download cancelled.");
      if (mountedRef.current) setPhase("applying");
      await applyStagedUpdateAndRestart(LUMINA_VERSION, release.version);
      // On success the app exits and relaunches; nothing more to do here.
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (mountedRef.current) {
        setPhase("idle");
        setSelfError(cancelledRef.current || /cancelled/i.test(message) ? "Update cancelled. LUMINA was not changed." : message);
      }
    } finally {
      unlisten?.();
    }
  };

  const onUpdateRestartClick = () => {
    if (needsUnsavedConfirmation(isDirty)) {
      setSelfError(null);
      setPhase("confirm-unsaved");
      return;
    }
    void startSelfUpdate();
  };

  const saveAndUpdate = async () => {
    if (!onSaveBeforeUpdate) {
      void startSelfUpdate();
      return;
    }
    setSaving(true);
    let saved = false;
    try {
      saved = await onSaveBeforeUpdate();
    } catch {
      saved = false;
    }
    setSaving(false);
    if (!mountedRef.current) return;
    if (saved) {
      void startSelfUpdate();
    } else {
      setPhase("confirm-unsaved");
      setSelfError("The document was not saved. You can try again, update without saving, or cancel.");
    }
  };

  const cancelDownload = () => {
    cancelledRef.current = true;
    void cancelStagedUpdate();
  };

  const targetVersion = result && result.status === "update-available" ? result.release.version : "";

  return (
    <div
      className="file-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Check for Updates"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="file-dialog updates-dialog">
        <div className="file-dialog-title">Check for Updates</div>
        <div className="updates-current" data-testid="updates-current-version">
          Current version: <strong>v{LUMINA_VERSION}</strong>
        </div>
        {(historyReleases.length > 0 || historyError) && (
          <div className="updates-history" data-testid="updates-version-history">
            <div className="updates-history-title">Version History</div>
            {historyError && historyReleases.length === 0 ? (
              <div className="updates-history-empty">{historyError}</div>
            ) : (
              <div className="updates-history-list">
                {historyReleases.map((rel, idx) => {
                  const isCurrent = rel.version === LUMINA_VERSION;
                  const isLatest = idx === 0;
                  const isOpen = expandedVersion === rel.version;
                  return (
                    <div key={rel.version} className="updates-history-item">
                      <button
                        type="button"
                        className="updates-history-row"
                        aria-expanded={isOpen}
                        onClick={() => setExpandedVersion(isOpen ? null : rel.version)}
                      >
                        <span className="updates-history-caret">{isOpen ? "▾" : "▸"}</span>
                        <span className="updates-history-ver">v{rel.version}</span>
                        {isCurrent && <span className="updates-badge current">Current</span>}
                        {isLatest && <span className="updates-badge latest">Latest</span>}
                      </button>
                      {isOpen && (
                        <div className="updates-history-notes">
                          {rel.notes ? rel.notes : "No release notes provided."}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="file-dialog-note updates-note">
          LUMINA stays fully offline. It only contacts GitHub when you click <strong>Check Now</strong>.
        </div>

        <div className="updates-advanced">
          <button
            type="button"
            className="updates-advanced-toggle"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((v) => !v)}
            disabled={busy}
          >
            {advancedOpen ? "▾" : "▸"} Advanced: Change update source
            {customized && <span className="updates-custom-badge">Custom</span>}
          </button>
          {advancedOpen && (
            <div className="updates-advanced-body">
              <label className="file-dialog-label" htmlFor="updates-repo">
                GitHub Releases repository (owner/repo)
              </label>
              <div className="file-dialog-row updates-repo-row">
                <input
                  id="updates-repo"
                  className="file-dialog-input"
                  type="text"
                  placeholder={DEFAULT_UPDATE_REPO}
                  value={repo}
                  spellCheck={false}
                  disabled={busy}
                  onChange={(e) => setRepo(e.target.value)}
                  onBlur={() => saveUpdateRepo(repo.trim())}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void runCheck();
                  }}
                />
                <button
                  type="button"
                  className="top-btn"
                  onClick={handleResetRepo}
                  disabled={busy || !customized}
                  title={"Reset to " + DEFAULT_UPDATE_REPO}
                >
                  Reset to default
                </button>
              </div>
            </div>
          )}
        </div>

        {result && (
          <div className={"updates-result updates-" + result.status} data-testid="updates-result" role="status">
            {result.status === "up-to-date" && <div>You're up to date! (latest is v{result.release.version})</div>}
            {result.status === "update-available" && (
              <div>
                <div>
                  Update available: <strong>v{result.release.version}</strong>
                </div>
                {showSelfUpdate && phase === "idle" && (
                  <div className="updates-self-actions">
                    <button
                      type="button"
                      className="top-btn accent"
                      data-testid="updates-update-restart"
                      onClick={onUpdateRestartClick}
                    >
                      Update &amp; Restart
                    </button>
                  </div>
                )}
                <div className="updates-links">
                  {result.release.downloadUrl && (
                    <a href={result.release.downloadUrl} target="_blank" rel="noopener noreferrer">
                      Download {result.release.downloadName ?? "update"}
                    </a>
                  )}
                  {result.release.releaseUrl && (
                    <a href={result.release.releaseUrl} target="_blank" rel="noopener noreferrer">
                      View release page
                    </a>
                  )}
                </div>
              </div>
            )}
            {result.status === "error" && <div>{result.message}</div>}
          </div>
        )}

        {phase === "confirm-unsaved" && (
          <div className="updates-confirm" role="alertdialog" aria-label="Unsaved changes" data-testid="updates-unsaved-confirm">
            <div>You have unsaved changes. Save before updating, continue without saving, or cancel?</div>
            <div className="updates-confirm-actions">
              <button type="button" className="top-btn accent" onClick={() => void saveAndUpdate()} disabled={saving}>
                {saving ? "Saving…" : "Save & Update"}
              </button>
              <button type="button" className="top-btn" onClick={() => void startSelfUpdate()} disabled={saving}>
                Update Without Saving
              </button>
              <button
                type="button"
                className="top-btn"
                onClick={() => {
                  setPhase("idle");
                  setSelfError(null);
                }}
                disabled={saving}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {phase === "downloading" && (
          <div className="updates-progress" data-testid="updates-progress" role="status">
            <div>{formatDownloadProgress(targetVersion, progress)}</div>
            <div className="updates-progress-track" aria-hidden="true">
              <div
                className={"updates-progress-fill" + (progress === null ? " indeterminate" : "")}
                style={{ width: (progress === null ? 100 : Math.max(0, Math.min(100, progress))) + "%" }}
              />
            </div>
            <div className="updates-progress-status">Verifying the download before anything is replaced…</div>
            <button type="button" className="top-btn" onClick={cancelDownload}>
              Cancel
            </button>
          </div>
        )}

        {phase === "applying" && (
          <div className="updates-progress" data-testid="updates-applying" role="status">
            Applying update and restarting LUMINA…
          </div>
        )}

        {selfError && (
          <div className="updates-result updates-error" role="alert" data-testid="updates-self-error">
            {selfError}
          </div>
        )}

        <div className="file-dialog-note updates-note">
          {showSelfUpdate ? (
            <>
              <strong>Update &amp; Restart</strong> downloads the new LUMINA.exe, checks it, swaps it in and restarts
              LUMINA automatically. If the new version fails to start, LUMINA restores the previous version.
            </>
          ) : (
            <>
              To update, close LUMINA and replace <strong>LUMINA.exe</strong> with the new one.
            </>
          )}{" "}
          Your <strong>LUMINA-Data</strong> folder (swatches, workspace presets, dock layout) stays intact.
        </div>

        <div className="file-dialog-actions">
          <button type="button" className="top-btn" onClick={onClose} disabled={busy}>
            Close
          </button>
          <button type="button" className="top-btn accent" onClick={() => void runCheck()} disabled={checking || busy}>
            {checking ? "Checking…" : "Check Now"}
          </button>
        </div>
      </div>
    </div>
  );
};

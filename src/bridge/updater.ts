import { isTauriRuntime } from "./fileSession";
import type { StartupUpdateStatus } from "../core/updates";

/**
 * Desktop (Tauri) bridge for the portable self-updater.
 * Every function is a no-op / safe default in the browser standalone build, and none of
 * them touches the network except downloadAndStageUpdate, which only runs after the user
 * clicks "Update & Restart".
 */

export interface StagedUpdate {
  stagedPath: string;
  bytes: number;
  sha256: string;
}

export interface UpdateDownloadProgress {
  downloaded: number;
  total: number | null;
  percent: number | null;
}

export const UPDATE_PROGRESS_EVENT = "update-download-progress";

export function selfUpdateSupported(): boolean {
  return isTauriRuntime();
}

export async function downloadAndStageUpdate(
  downloadUrl: string,
  expectedSha256: string | null,
  targetVersion: string
): Promise<StagedUpdate> {
  if (!isTauriRuntime()) throw new Error("Self-update is only available in the Windows desktop app.");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<StagedUpdate>("download_and_stage_update", {
    downloadUrl,
    expectedSha256: expectedSha256 ?? null,
    targetVersion
  });
}

export async function fetchUpdateChecksumText(checksumUrl: string): Promise<string> {
  if (!isTauriRuntime()) throw new Error("Self-update is only available in the Windows desktop app.");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("fetch_update_checksum_text", { checksumUrl });
}

export async function cancelStagedUpdate(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke<void>("cancel_staged_update");
}

export async function applyStagedUpdateAndRestart(fromVersion: string, toVersion: string): Promise<void> {
  if (!isTauriRuntime()) throw new Error("Self-update is only available in the Windows desktop app.");
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke<void>("apply_staged_update_and_restart", { fromVersion, toVersion });
}

export async function onUpdateDownloadProgress(
  listener: (progress: UpdateDownloadProgress) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  const { listen } = await import("@tauri-apps/api/event");
  return listen<UpdateDownloadProgress>(UPDATE_PROGRESS_EVENT, (event) => listener(event.payload));
}

// Cache the startup check so React StrictMode's double mount cannot consume the marker twice.
let startupCheckPromise: Promise<StartupUpdateStatus> | null = null;

export function completeStartupUpdateCheck(): Promise<StartupUpdateStatus> {
  if (!isTauriRuntime()) return Promise.resolve({ status: "none" });
  if (!startupCheckPromise) {
    startupCheckPromise = import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke<StartupUpdateStatus>("complete_startup_update_check"))
      .catch(() => ({ status: "none" }) as StartupUpdateStatus);
  }
  return startupCheckPromise;
}

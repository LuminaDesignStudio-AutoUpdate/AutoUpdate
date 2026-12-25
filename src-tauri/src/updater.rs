//! Portable self-updater for the Windows desktop build.
//!
//! Flow (only ever triggered by the user clicking "Update & Restart"):
//! 1. download_and_stage_update streams the new LUMINA.exe into
//!    <exe_dir>/LUMINA-Data/.update-staging/LUMINA.new.exe.part, verifies it
//!    (non-zero size, PE "MZ" header, optional SHA-256) and renames it to LUMINA.new.exe.
//! 2. apply_staged_update_and_restart writes pending.json + apply-update.ps1, starts the
//!    hidden post-exit PowerShell script and exits so Windows releases the lock on LUMINA.exe.
//! 3. The script swaps the exe, relaunches it and rolls back to LUMINA.old.exe if the new
//!    version does not report a healthy startup (by removing pending.json) within 10 s.
//! 4. complete_startup_update_check (called once when the UI mounts) clears pending.json /
//!    rollback.json and tells the UI whether an update or a rollback happened.
//!
//! Nothing here touches the network on its own, and no user settings in LUMINA-Data are
//! modified: the updater only uses its own .update-staging subfolder.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};

pub const STAGING_DIR_NAME: &str = ".update-staging";
pub const DATA_DIR_NAME: &str = "LUMINA-Data";
pub const NEW_EXE_NAME: &str = "LUMINA.new.exe";
pub const PART_EXE_NAME: &str = "LUMINA.new.exe.part";
pub const OLD_EXE_NAME: &str = "LUMINA.old.exe";
pub const PENDING_FILE: &str = "pending.json";
pub const ROLLBACK_FILE: &str = "rollback.json";
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub const SCRIPT_FILE: &str = "apply-update.ps1";
pub const PROGRESS_EVENT: &str = "update-download-progress";

/// Shared cancellation flag for an in-flight staged download.
#[derive(Default)]
pub struct UpdateCancelFlag(pub Arc<AtomicBool>);

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/// A Windows executable starts with the DOS header magic "MZ" and is at least 64 bytes.
pub fn is_valid_windows_pe(bytes: &[u8]) -> bool {
    bytes.len() >= 64 && &bytes[0..2] == b"MZ"
}

pub fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("Failed to open {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Failed to read {}: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

/// Normalize an expected SHA-256: accepts bare hex or "sha256:<hex>", any case.
pub fn normalize_sha256(expected: &str) -> Option<String> {
    let s = expected.trim();
    let s = s
        .strip_prefix("sha256:")
        .or_else(|| s.strip_prefix("SHA256:"))
        .unwrap_or(s)
        .trim()
        .to_ascii_lowercase();
    if s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(s)
    } else {
        None
    }
}

pub fn verify_sha256_file(path: &Path, expected_hex: &str) -> Result<(), String> {
    let expected = normalize_sha256(expected_hex)
        .ok_or_else(|| "The expected SHA-256 checksum is not a valid 64-character hex value.".to_string())?;
    let actual = sha256_file_hex(path)?;
    if actual == expected {
        Ok(())
    } else {
        Err(format!(
            "Checksum mismatch: the downloaded file's SHA-256 ({actual}) does not match the published checksum ({expected})."
        ))
    }
}

pub fn resolve_staging_dir(exe_dir: &Path) -> PathBuf {
    exe_dir.join(DATA_DIR_NAME).join(STAGING_DIR_NAME)
}

/// Create and delete a tiny probe file to catch read-only folders / USB write-protect switches.
pub fn check_dir_writable(dir: &Path) -> Result<(), String> {
    let probe = dir.join(".lumina-update-write-test");
    fs::write(&probe, b"ok").map_err(|e| {
        format!(
            "The folder containing LUMINA.exe ({}) is not writable: {e}. Move LUMINA to a writable folder or USB drive (check the write-protect switch) and try again.",
            dir.display()
        )
    })?;
    let _ = fs::remove_file(&probe);
    Ok(())
}

/// Only https:// downloads are accepted; plain http is allowed solely for loopback test servers.
pub fn is_allowed_download_url(url: &str) -> bool {
    let u = url.trim();
    if u.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let lower = u.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("https://") {
        return !rest.is_empty() && !rest.starts_with('/');
    }
    for prefix in ["http://127.0.0.1", "http://localhost", "http://[::1]"] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            return rest.is_empty() || rest.starts_with('/') || rest.starts_with(':');
        }
    }
    false
}

/// Keep version strings safe for file names and script literals.
#[cfg_attr(not(any(test, target_os = "windows")), allow(dead_code))]
pub fn sanitize_version(v: &str) -> String {
    let trimmed = v.trim();
    // Strip only ONE leading "v"/"V" (so "vv1.0" stays "vv1.0" rather than becoming "1.0").
    let unprefixed = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let cleaned: String = unprefixed
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '+')
        .take(40)
        .collect();
    if cleaned.is_empty() {
        "unknown".to_string()
    } else {
        cleaned
    }
}

/// PowerShell single-quoted literal: ' is escaped by doubling it.
#[cfg_attr(not(any(test, target_os = "windows")), allow(dead_code))]
pub fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

fn path_str(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

#[cfg_attr(not(any(test, target_os = "windows")), allow(dead_code))]
pub struct ScriptPaths<'a> {
    pub exe_path: &'a Path,
    pub old_exe_path: &'a Path,
    pub new_exe_path: &'a Path,
    pub staging_dir: &'a Path,
    pub failed_exe_path: &'a Path,
}

/// Generate the self-cleaning post-exit updater script.
#[cfg_attr(not(any(test, target_os = "windows")), allow(dead_code))]
pub fn generate_apply_update_ps1(
    old_pid: u32,
    paths: &ScriptPaths<'_>,
    from_version: &str,
    to_version: &str,
) -> String {
    let pending = paths.staging_dir.join(PENDING_FILE);
    let rollback = paths.staging_dir.join(ROLLBACK_FILE);
    let script = paths.staging_dir.join(SCRIPT_FILE);
    let from = sanitize_version(from_version);
    let to = sanitize_version(to_version);
    format!(
        r#"# LUMINA portable self-update script (temporary; deletes itself when done).
$ErrorActionPreference = 'Stop'
$OldPid      = {old_pid}
$ExePath     = {exe}
$OldExePath  = {old}
$NewExePath  = {new}
$StagingDir  = {staging}
$PendingPath = {pending}
$RollbackPath = {rollback}
$FailedPath  = {failed}
$ScriptPath  = {script}
$FromVersion = {from}
$ToVersion   = {to}

function Remove-IfExists([string]$p) {{
  if (Test-Path -LiteralPath $p) {{ Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue }}
}}

function Write-JsonFile([string]$p, [string]$json) {{
  [System.IO.File]::WriteAllText($p, $json, (New-Object System.Text.UTF8Encoding($false)))
}}

function Test-PidAlive([int]$processId) {{
  $p = Get-Process -Id $processId -ErrorAction SilentlyContinue
  return ($null -ne $p)
}}

function Get-LockRetryDelayMs([int]$attempt) {{
  # Backoff for lingering file locks (antivirus scans, WebView2 child processes, handle teardown).
  $steps = @(250, 500, 1000, 1500, 2000, 3000)
  if ($attempt -ge 0 -and $attempt -lt $steps.Length) {{ return $steps[$attempt] }}
  return 3000
}}

function Restore-OriginalExe() {{
  # Make sure LUMINA.exe exists again, preferring the backup, then the failed copy. Retries for locks.
  $until = (Get-Date).AddSeconds(30)
  $attempt = 0
  while (-not (Test-Path -LiteralPath $ExePath) -and ((Get-Date) -lt $until)) {{
    try {{
      if (Test-Path -LiteralPath $OldExePath) {{
        Move-Item -LiteralPath $OldExePath -Destination $ExePath -Force
      }} elseif (Test-Path -LiteralPath $FailedPath) {{
        Move-Item -LiteralPath $FailedPath -Destination $ExePath -Force
      }} else {{
        break
      }}
    }} catch {{ }}
    if (-not (Test-Path -LiteralPath $ExePath)) {{
      Start-Sleep -Milliseconds (Get-LockRetryDelayMs $attempt)
      $attempt++
    }}
  }}
  return (Test-Path -LiteralPath $ExePath)
}}

# 1. Wait up to 15 s for the old LUMINA to exit so Windows releases the lock on LUMINA.exe.
$deadline = (Get-Date).AddSeconds(15)
while ((Test-PidAlive $OldPid) -and ((Get-Date) -lt $deadline)) {{ Start-Sleep -Milliseconds 200 }}
if (Test-PidAlive $OldPid) {{
  # LUMINA is still running: do not touch LUMINA.exe.
  Remove-IfExists $PendingPath
  Remove-IfExists $NewExePath
  Remove-IfExists $ScriptPath
  exit 1
}}

# 2 + 3. Back up the current exe and move the staged exe into place (retry up to ~30 s for locks).
$swapped = $false
$attempt = 0
$swapUntil = (Get-Date).AddSeconds(30)
while (-not $swapped -and ((Get-Date) -lt $swapUntil)) {{
  try {{
    if (Test-Path -LiteralPath $ExePath) {{
      # A stale backup may only be removed while LUMINA.exe itself is present.
      Remove-IfExists $OldExePath
      Move-Item -LiteralPath $ExePath -Destination $OldExePath -Force
    }} elseif (-not (Test-Path -LiteralPath $OldExePath)) {{
      throw 'Neither LUMINA.exe nor LUMINA.old.exe is present.'
    }}
    # Otherwise LUMINA.exe is missing and the backup already exists: skip the backup step.
    if (-not (Test-Path -LiteralPath $ExePath)) {{
      try {{
        Move-Item -LiteralPath $NewExePath -Destination $ExePath -Force
      }} catch {{
        # Put the original back if possible; never delete the backup while LUMINA.exe is missing.
        if ((Test-Path -LiteralPath $OldExePath) -and -not (Test-Path -LiteralPath $ExePath)) {{
          try {{ Move-Item -LiteralPath $OldExePath -Destination $ExePath -Force }} catch {{ }}
        }}
        throw
      }}
    }}
    if (Test-Path -LiteralPath $ExePath) {{ $swapped = $true }}
  }} catch {{
    Start-Sleep -Milliseconds (Get-LockRetryDelayMs $attempt)
    $attempt++
  }}
}}
if (-not $swapped) {{
  [void](Restore-OriginalExe)
  Remove-IfExists $PendingPath
  if (Test-Path -LiteralPath $ExePath) {{ Start-Process -FilePath $ExePath -WorkingDirectory (Split-Path -Parent $ExePath) }}
  Remove-IfExists $ScriptPath
  exit 1
}}

# 4. Start the new version.
$proc = $null
try {{
  $proc = Start-Process -FilePath $ExePath -WorkingDirectory (Split-Path -Parent $ExePath) -PassThru
}} catch {{
  $proc = $null
}}

# 5. Watch up to 10 s for the new LUMINA to remove pending.json (healthy startup).
$healthy = $false
$reason = 'new version did not finish starting within 10 seconds'
$watchUntil = (Get-Date).AddSeconds(10)
while ((Get-Date) -lt $watchUntil) {{
  if (-not (Test-Path -LiteralPath $PendingPath)) {{ $healthy = $true; break }}
  if ($null -eq $proc) {{ $reason = 'new version could not be started'; break }}
  if ($proc.HasExited) {{ $reason = 'new version exited before finishing startup'; break }}
  Start-Sleep -Milliseconds 250
}}
if (-not $healthy -and -not (Test-Path -LiteralPath $PendingPath)) {{ $healthy = $true }}

if ($healthy) {{
  # 6. Success: drop the backup and clean up.
  Remove-IfExists $OldExePath
  Remove-IfExists $ScriptPath
  exit 0
}}

# Rollback.
try {{
  if (($null -ne $proc) -and (-not $proc.HasExited)) {{
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 800
  }}
  # Move the failed new exe aside (retry up to ~30 s for locks).
  $asideUntil = (Get-Date).AddSeconds(30)
  $attempt = 0
  while ((Test-Path -LiteralPath $ExePath) -and (Test-Path -LiteralPath $OldExePath) -and ((Get-Date) -lt $asideUntil)) {{
    try {{
      Remove-IfExists $FailedPath
      Move-Item -LiteralPath $ExePath -Destination $FailedPath -Force
    }} catch {{
      Start-Sleep -Milliseconds (Get-LockRetryDelayMs $attempt)
      $attempt++
    }}
  }}
  if (-not (Test-Path -LiteralPath $ExePath)) {{
    # Restore the backup, retrying for locks; fall back to the failed copy if no backup exists.
    [void](Restore-OriginalExe)
  }} elseif (Test-Path -LiteralPath $OldExePath) {{
    # The new exe could not be moved aside: replace it with the backup directly (retry).
    $replaceUntil = (Get-Date).AddSeconds(30)
    $attempt = 0
    $restored = $false
    while (-not $restored -and ((Get-Date) -lt $replaceUntil)) {{
      try {{
        Copy-Item -LiteralPath $OldExePath -Destination $ExePath -Force
        $restored = $true
      }} catch {{
        Start-Sleep -Milliseconds (Get-LockRetryDelayMs $attempt)
        $attempt++
      }}
    }}
    if ($restored) {{ Remove-IfExists $OldExePath }}
  }}
  # Last resort: never leave the folder without a LUMINA.exe.
  if (-not (Test-Path -LiteralPath $ExePath)) {{ [void](Restore-OriginalExe) }}
  $rb = @{{ fromVersion = $FromVersion; toVersion = $ToVersion; reason = $reason }} | ConvertTo-Json -Compress
  Write-JsonFile $RollbackPath $rb
  Remove-IfExists $PendingPath
  if (Test-Path -LiteralPath $ExePath) {{ Start-Process -FilePath $ExePath -WorkingDirectory (Split-Path -Parent $ExePath) }}
}} catch {{ }}
if (-not (Test-Path -LiteralPath $ExePath)) {{ [void](Restore-OriginalExe) }}
Remove-IfExists $ScriptPath
exit 2
"#,
        old_pid = old_pid,
        exe = ps_quote(&path_str(paths.exe_path)),
        old = ps_quote(&path_str(paths.old_exe_path)),
        new = ps_quote(&path_str(paths.new_exe_path)),
        staging = ps_quote(&path_str(paths.staging_dir)),
        pending = ps_quote(&path_str(&pending)),
        rollback = ps_quote(&path_str(&rollback)),
        failed = ps_quote(&path_str(paths.failed_exe_path)),
        script = ps_quote(&path_str(&script)),
        from = ps_quote(&from),
        to = ps_quote(&to),
    )
}

// ---------------------------------------------------------------------------
// Staging
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedUpdate {
    pub staged_path: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    downloaded: u64,
    total: Option<u64>,
    percent: Option<f64>,
}

fn remove_if_exists(path: &Path) {
    if path.exists() {
        let _ = fs::remove_file(path);
    }
}

/// Verify a downloaded .part file and promote it to LUMINA.new.exe.
pub fn finalize_staged_file(
    part_path: &Path,
    new_path: &Path,
    expected_sha256: Option<&str>,
) -> Result<StagedUpdate, String> {
    let result = (|| {
        let meta = fs::metadata(part_path).map_err(|e| format!("Downloaded update is missing: {e}"))?;
        if meta.len() == 0 {
            return Err("The downloaded update is empty.".to_string());
        }
        let mut header = [0u8; 64];
        {
            let mut f = File::open(part_path).map_err(|e| format!("Failed to read the downloaded update: {e}"))?;
            let mut filled = 0;
            while filled < header.len() {
                let n = f
                    .read(&mut header[filled..])
                    .map_err(|e| format!("Failed to read the downloaded update: {e}"))?;
                if n == 0 {
                    break;
                }
                filled += n;
            }
            if !is_valid_windows_pe(&header[..filled]) {
                return Err(
                    "The downloaded file is not a valid Windows program (missing MZ header). LUMINA.exe was not changed."
                        .to_string(),
                );
            }
        }
        if let Some(expected) = expected_sha256.map(str::trim).filter(|s| !s.is_empty()) {
            verify_sha256_file(part_path, expected)?;
        }
        let sha256 = sha256_file_hex(part_path)?;
        remove_if_exists(new_path);
        fs::rename(part_path, new_path).map_err(|e| format!("Failed to stage the update: {e}"))?;
        Ok(StagedUpdate {
            staged_path: path_str(new_path),
            bytes: meta.len(),
            sha256,
        })
    })();
    if result.is_err() {
        remove_if_exists(part_path);
    }
    result
}

/// Build an HTTP agent with an explicit TLS connector.
///
/// `ureq` is built with `default-features = false, features = ["native-tls"]`, and in
/// ureq 2.x the native-tls connector is NOT installed by default on `AgentBuilder::new()`.
/// Without `.tls_connector(...)` every https:// request fails immediately with a transport
/// error, so both the checksum fetch and the exe download must go through this helper.
/// On Windows, native-tls uses the system Schannel certificate store.
fn build_http_agent(read_timeout: Duration) -> Result<ureq::Agent, String> {
    let tls = ureq::native_tls::TlsConnector::new()
        .map_err(|e| format!("Could not initialize secure HTTPS (TLS): {e}"))?;
    Ok(ureq::AgentBuilder::new()
        .tls_connector(Arc::new(tls))
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(read_timeout)
        .user_agent("LUMINA-Updater")
        .build())
}

fn download_to_part(
    url: &str,
    part_path: &Path,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(u64, Option<u64>),
) -> Result<(), String> {
    let agent = build_http_agent(Duration::from_secs(60))?;
    let response = match agent.get(url).call() {
        Ok(r) => r,
        Err(ureq::Error::Status(code, resp)) => {
            if let Some(msg) = github_rate_limit_message(code, &resp) {
                return Err(msg);
            }
            return Err(format!("Could not download the update (HTTP {code})."));
        }
        Err(e) => return Err(format!("Could not download the update: {e}")),
    };
    let total = response
        .header("Content-Length")
        .and_then(|v| v.parse::<u64>().ok());
    let mut reader = response.into_reader();
    let mut file = File::create(part_path).map_err(|e| format!("Could not create {}: {e}", part_path.display()))?;
    let mut buf = vec![0u8; 64 * 1024];
    let mut downloaded: u64 = 0;
    let mut last_emit = 0u64;
    on_progress(0, total);
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".to_string());
        }
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("Download interrupted: {e}"))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n])
            .map_err(|e| format!("Could not write the update to disk: {e}"))?;
        downloaded += n as u64;
        if downloaded - last_emit >= 128 * 1024 {
            last_emit = downloaded;
            on_progress(downloaded, total);
        }
    }
    file.flush().map_err(|e| format!("Could not write the update to disk: {e}"))?;
    if let Some(t) = total {
        if downloaded != t {
            return Err(format!("The download was incomplete ({downloaded} of {t} bytes)."));
        }
    }
    on_progress(downloaded, total.or(Some(downloaded)));
    Ok(())
}

/// Locate the running executable and its folder.
fn current_exe_location() -> Result<(PathBuf, PathBuf), String> {
    let exe = std::env::current_exe().map_err(|e| format!("Could not locate LUMINA.exe: {e}"))?;
    let dir = exe
        .parent()
        .map(|p| p.to_path_buf())
        .ok_or_else(|| "Could not locate the LUMINA.exe folder.".to_string())?;
    Ok((exe, dir))
}

// ---------------------------------------------------------------------------
// Startup state
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct PendingInfo {
    from_version: String,
    to_version: String,
    staged_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct RollbackInfo {
    from_version: String,
    to_version: String,
    reason: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "status")]
pub enum StartupUpdateStatus {
    #[serde(rename_all = "camelCase")]
    Updated { from_version: String, to_version: String },
    #[serde(rename = "rolled-back", rename_all = "camelCase")]
    RolledBack {
        from_version: String,
        to_version: String,
        reason: String,
    },
    None,
}

fn read_json_lenient<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<T>(s.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_default()
}

/// Remove `failed-v*.exe` files left in the staging folder by earlier rollbacks.
fn cleanup_failed_exes(staging: &Path) {
    let Ok(entries) = fs::read_dir(staging) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if name.starts_with("failed-v") && name.ends_with(".exe") && entry.path().is_file() {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Inspect the staging folder at startup. Removing pending.json signals a healthy start.
pub fn startup_update_check(exe_dir: &Path) -> StartupUpdateStatus {
    let staging = resolve_staging_dir(exe_dir);
    let pending = staging.join(PENDING_FILE);
    let rollback = staging.join(ROLLBACK_FILE);
    // Drop leftover failed-v*.exe copies from earlier rollbacks, but only while LUMINA.exe
    // itself is present, so a failed copy is never removed if it were the last resort.
    if exe_dir.join("LUMINA.exe").exists() {
        cleanup_failed_exes(&staging);
    }
    if pending.exists() {
        let info: PendingInfo = read_json_lenient(&pending);
        // Signal healthy startup to the updater script first.
        let _ = fs::remove_file(&pending);
        remove_if_exists(&exe_dir.join(OLD_EXE_NAME));
        remove_if_exists(&staging.join(PART_EXE_NAME));
        remove_if_exists(&staging.join(NEW_EXE_NAME));
        return StartupUpdateStatus::Updated {
            from_version: info.from_version,
            to_version: info.to_version,
        };
    }
    if rollback.exists() {
        let info: RollbackInfo = read_json_lenient(&rollback);
        let _ = fs::remove_file(&rollback);
        return StartupUpdateStatus::RolledBack {
            from_version: info.from_version,
            to_version: info.to_version,
            reason: info.reason,
        };
    }
    StartupUpdateStatus::None
}

/// Seconds to wait before GitHub accepts requests again, from `Retry-After` (delta seconds or
/// HTTP date) or else `X-RateLimit-Reset` (Unix seconds). None when neither header is usable.
fn rate_limit_wait_seconds(
    retry_after: Option<&str>,
    reset: Option<&str>,
    now_unix: u64,
) -> Option<u64> {
    if let Some(ra) = retry_after.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(secs) = ra.parse::<u64>() {
            return Some(secs);
        }
        if let Some(at) = parse_http_date_unix(ra) {
            return Some(at.saturating_sub(now_unix));
        }
    }
    if let Some(reset) = reset.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(at) = reset.parse::<u64>() {
            return Some(at.saturating_sub(now_unix));
        }
    }
    None
}

/// Parse an IMF-fixdate such as "Wed, 21 Oct 2015 07:28:00 GMT" into Unix seconds.
fn parse_http_date_unix(s: &str) -> Option<u64> {
    let rest = s.split_once(',').map(|(_, r)| r).unwrap_or(s).trim();
    let parts: Vec<&str> = rest.split_whitespace().collect();
    if parts.len() < 4 {
        return None;
    }
    let day: i64 = parts[0].parse().ok()?;
    let month = match parts[1].to_ascii_lowercase().as_str() {
        "jan" => 1,
        "feb" => 2,
        "mar" => 3,
        "apr" => 4,
        "may" => 5,
        "jun" => 6,
        "jul" => 7,
        "aug" => 8,
        "sep" => 9,
        "oct" => 10,
        "nov" => 11,
        "dec" => 12,
        _ => return None,
    };
    let year: i64 = parts[2].parse().ok()?;
    let t: Vec<&str> = parts[3].split(':').collect();
    if t.len() != 3 {
        return None;
    }
    let (h, m, sec): (i64, i64, i64) = (t[0].parse().ok()?, t[1].parse().ok()?, t[2].parse().ok()?);
    if !(1..=31).contains(&day) || year < 1970 {
        return None;
    }
    // Days from civil date (Howard Hinnant's algorithm).
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + h * 3_600 + m * 60 + sec;
    u64::try_from(secs).ok()
}

fn format_wait(seconds: u64) -> String {
    if seconds == 0 {
        "a moment".to_string()
    } else if seconds < 60 {
        format!("{seconds} second{}", if seconds == 1 { "" } else { "s" })
    } else {
        let minutes = seconds.div_ceil(60);
        format!("{minutes} minute{}", if minutes == 1 { "" } else { "s" })
    }
}

/// Detect a GitHub rate-limit response: HTTP 403/429 with `X-RateLimit-Remaining: 0` or a
/// `Retry-After` header. Returns a clear, actionable message, or None if not a rate limit.
fn github_rate_limit_message(code: u16, response: &ureq::Response) -> Option<String> {
    if code != 403 && code != 429 {
        return None;
    }
    let remaining = response.header("x-ratelimit-remaining").map(str::trim);
    let retry_after = response.header("retry-after").map(str::trim).filter(|s| !s.is_empty());
    if remaining != Some("0") && retry_after.is_none() {
        return None;
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    match rate_limit_wait_seconds(retry_after, response.header("x-ratelimit-reset"), now) {
        Some(secs) => Some(format!("GitHub rate limit reached; try again in {}.", format_wait(secs))),
        None => Some("GitHub rate limit reached; please try again later.".to_string()),
    }
}

/// Largest checksum file accepted (64 KiB). Real .sha256 files are well under 1 KiB.
pub const MAX_CHECKSUM_BYTES: usize = 64 * 1024;

/// Download the published checksum file (e.g. LUMINA.exe.sha256) in the Rust backend.
/// Runs outside WebView2, so GitHub's redirect to release-assets.githubusercontent.com
/// is not subject to CORS. Returns the raw UTF-8 text of the checksum file.
pub fn fetch_checksum_text(url: &str) -> Result<String, String> {
    if !is_allowed_download_url(url) {
        return Err("Update checksum URL must use https://.".to_string());
    }
    let agent = build_http_agent(Duration::from_secs(30))?;
    let response = match agent.get(url).call() {
        Ok(r) => r,
        Err(ureq::Error::Status(code, response)) => {
            if let Some(msg) = github_rate_limit_message(code, &response) {
                return Err(msg);
            }
            return Err(format!("Could not download the published checksum (HTTP {code})."));
        }
        Err(ureq::Error::Transport(err)) => {
            return Err(format!("Could not download the published checksum: {err}"));
        }
    };
    let mut buf: Vec<u8> = Vec::new();
    response
        .into_reader()
        .take((MAX_CHECKSUM_BYTES + 1) as u64)
        .read_to_end(&mut buf)
        .map_err(|_| "Could not read the published checksum file.".to_string())?;
    if buf.len() > MAX_CHECKSUM_BYTES {
        return Err("Could not read the published checksum file.".to_string());
    }
    String::from_utf8(buf).map_err(|_| "Could not read the published checksum file.".to_string())
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn fetch_update_checksum_text(checksum_url: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || fetch_checksum_text(&checksum_url))
        .await
        .map_err(|_| "Could not download the published checksum.".to_string())?
}

#[tauri::command]
pub async fn download_and_stage_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateCancelFlag>,
    download_url: String,
    expected_sha256: Option<String>,
    target_version: String,
) -> Result<StagedUpdate, String> {
    use tauri::Emitter;
    if !is_allowed_download_url(&download_url) {
        return Err("Refusing to download the update: only secure https:// downloads are allowed.".to_string());
    }
    if let Some(exp) = expected_sha256.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if normalize_sha256(exp).is_none() {
            return Err("The published SHA-256 checksum is not valid. LUMINA.exe was not changed.".to_string());
        }
    }
    let (_exe, exe_dir) = current_exe_location()?;
    check_dir_writable(&exe_dir)?;
    let staging = resolve_staging_dir(&exe_dir);
    fs::create_dir_all(&staging).map_err(|e| format!("Could not create {}: {e}", staging.display()))?;
    let part = staging.join(PART_EXE_NAME);
    let new = staging.join(NEW_EXE_NAME);
    remove_if_exists(&part);
    remove_if_exists(&new);

    let cancel = state.0.clone();
    cancel.store(false, Ordering::SeqCst);
    let _ = target_version; // recorded later in pending.json by apply_staged_update_and_restart

    let emit_app = app.clone();
    let part_clone = part.clone();
    let url = download_url.trim().to_string();
    let cancel_clone = cancel.clone();
    let download_result = tauri::async_runtime::spawn_blocking(move || {
        download_to_part(&url, &part_clone, &cancel_clone, |downloaded, total| {
            let percent = total.filter(|t| *t > 0).map(|t| (downloaded as f64 * 100.0 / t as f64).min(100.0));
            let _ = emit_app.emit(
                PROGRESS_EVENT,
                DownloadProgress {
                    downloaded,
                    total,
                    percent,
                },
            );
        })
    })
    .await
    .map_err(|e| format!("Download task failed: {e}"))?;

    if let Err(e) = download_result {
        remove_if_exists(&part);
        if e == "cancelled" || cancel.load(Ordering::SeqCst) {
            return Err("Update download cancelled.".to_string());
        }
        return Err(e);
    }
    if cancel.load(Ordering::SeqCst) {
        remove_if_exists(&part);
        return Err("Update download cancelled.".to_string());
    }
    finalize_staged_file(&part, &new, expected_sha256.as_deref())
}

#[tauri::command]
pub fn cancel_staged_update(state: tauri::State<'_, UpdateCancelFlag>) -> Result<(), String> {
    state.0.store(true, Ordering::SeqCst);
    if let Ok((_exe, exe_dir)) = current_exe_location() {
        let staging = resolve_staging_dir(&exe_dir);
        remove_if_exists(&staging.join(PART_EXE_NAME));
        remove_if_exists(&staging.join(NEW_EXE_NAME));
    }
    Ok(())
}

#[tauri::command]
pub fn apply_staged_update_and_restart(
    app: tauri::AppHandle,
    from_version: String,
    to_version: String,
) -> Result<(), String> {
    let (exe, exe_dir) = current_exe_location()?;
    let staging = resolve_staging_dir(&exe_dir);
    let new = staging.join(NEW_EXE_NAME);
    let bytes = fs::read(&new).map_err(|_| "No staged update was found. Please download the update again.".to_string())?;
    if !is_valid_windows_pe(&bytes) {
        remove_if_exists(&new);
        return Err("The staged update is not a valid Windows program. LUMINA.exe was not changed.".to_string());
    }
    check_dir_writable(&exe_dir)?;

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, from_version, to_version, exe);
        Err("Applying an update and restarting is only supported in the Windows desktop build.".to_string())
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let staged_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let pending = serde_json::json!({
            "fromVersion": sanitize_version(&from_version),
            "toVersion": sanitize_version(&to_version),
            "stagedAt": staged_at,
        });
        remove_if_exists(&staging.join(ROLLBACK_FILE));
        fs::write(staging.join(PENDING_FILE), pending.to_string())
            .map_err(|e| format!("Could not write the update marker: {e}"))?;

        let failed = staging.join(format!("failed-v{}.exe", sanitize_version(&to_version)));
        let old = exe_dir.join(OLD_EXE_NAME);
        let script = generate_apply_update_ps1(
            std::process::id(),
            &ScriptPaths {
                exe_path: &exe,
                old_exe_path: &old,
                new_exe_path: &new,
                staging_dir: &staging,
                failed_exe_path: &failed,
            },
            &from_version,
            &to_version,
        );
        let script_path = staging.join(SCRIPT_FILE);
        // UTF-8 BOM so Windows PowerShell 5.1 reads non-ASCII path characters correctly.
        let mut bytes = vec![0xEF, 0xBB, 0xBF];
        bytes.extend_from_slice(script.as_bytes());
        fs::write(&script_path, bytes).map_err(|e| format!("Could not write the updater script: {e}"))?;

        let spawned = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File"])
            .arg(&script_path)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
        if let Err(e) = spawned {
            remove_if_exists(&staging.join(PENDING_FILE));
            return Err(format!("Could not start the updater script: {e}"));
        }
        app.exit(0);
        Ok(())
    }
}

#[tauri::command]
pub fn complete_startup_update_check() -> Result<StartupUpdateStatus, String> {
    let (_exe, exe_dir) = current_exe_location()?;
    Ok(startup_update_check(&exe_dir))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("lumina-updater-{name}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn fake_pe(extra: usize) -> Vec<u8> {
        let mut v = b"MZ".to_vec();
        v.extend(std::iter::repeat(0x42u8).take(62 + extra));
        v
    }

    #[test]
    fn pe_header_validation() {
        assert!(is_valid_windows_pe(&fake_pe(0)));
        assert!(is_valid_windows_pe(&fake_pe(1000)));
        assert!(!is_valid_windows_pe(&fake_pe(0)[..63]), "truncated");
        assert!(!is_valid_windows_pe(b""), "empty");
        assert!(!is_valid_windows_pe(b"MZ"));
        let mut html = b"<!DOCTYPE html><html>Not Found</html>".to_vec();
        html.resize(200, b' ');
        assert!(!is_valid_windows_pe(&html), "garbage");
        let mut elf = fake_pe(10);
        elf[0] = 0x7f;
        elf[1] = b'E';
        assert!(!is_valid_windows_pe(&elf));
    }

    #[test]
    fn sha256_verification_match_and_mismatch() {
        let dir = temp_dir("sha");
        let file = dir.join("a.bin");
        fs::write(&file, b"abc").unwrap();
        let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert_eq!(sha256_file_hex(&file).unwrap(), abc);
        assert!(verify_sha256_file(&file, abc).is_ok());
        assert!(verify_sha256_file(&file, &abc.to_ascii_uppercase()).is_ok());
        assert!(verify_sha256_file(&file, &format!("sha256:{abc}")).is_ok());
        let err = verify_sha256_file(&file, &"0".repeat(64)).unwrap_err();
        assert!(err.contains("Checksum mismatch"));
        assert!(verify_sha256_file(&file, "not-a-hash").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn staging_path_resolution() {
        let exe_dir = Path::new("E:\\Apps\\LUMINA");
        assert_eq!(
            resolve_staging_dir(exe_dir),
            exe_dir.join("LUMINA-Data").join(".update-staging")
        );
        let dir = temp_dir("writable");
        assert!(check_dir_writable(&dir).is_ok());
        assert!(!dir.join(".lumina-update-write-test").exists());
        assert!(check_dir_writable(&dir.join("missing")).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn download_url_rules() {
        assert!(is_allowed_download_url("https://github.com/kory/lumina/releases/download/v0.2.0/LUMINA.exe"));
        assert!(is_allowed_download_url("http://127.0.0.1:8080/LUMINA.exe"));
        assert!(is_allowed_download_url("http://localhost/LUMINA.exe"));
        assert!(!is_allowed_download_url("http://example.com/LUMINA.exe"));
        assert!(!is_allowed_download_url("http://127.0.0.1.evil.com/x"));
        assert!(!is_allowed_download_url("file:///C:/LUMINA.exe"));
        assert!(!is_allowed_download_url("https://"));
        assert!(!is_allowed_download_url("https://exa mple.com/x"));
    }

    #[test]
    fn finalize_rejects_bad_downloads_and_accepts_good_ones() {
        let dir = temp_dir("finalize");
        let part = dir.join(PART_EXE_NAME);
        let new = dir.join(NEW_EXE_NAME);

        fs::write(&part, b"").unwrap();
        assert!(finalize_staged_file(&part, &new, None).unwrap_err().contains("empty"));
        assert!(!part.exists() && !new.exists());

        let mut junk = b"<html>oops</html>".to_vec();
        junk.resize(500, b'.');
        fs::write(&part, &junk).unwrap();
        assert!(finalize_staged_file(&part, &new, None).unwrap_err().contains("MZ"));
        assert!(!part.exists() && !new.exists());

        fs::write(&part, fake_pe(500)).unwrap();
        assert!(finalize_staged_file(&part, &new, Some(&"f".repeat(64))).is_err());
        assert!(!part.exists() && !new.exists());

        let pe = fake_pe(500);
        fs::write(&part, &pe).unwrap();
        let good = {
            let mut h = Sha256::new();
            h.update(&pe);
            hex::encode(h.finalize())
        };
        let staged = finalize_staged_file(&part, &new, Some(&good)).unwrap();
        assert_eq!(staged.bytes, pe.len() as u64);
        assert_eq!(staged.sha256, good);
        assert!(new.exists() && !part.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn startup_check_state_transitions() {
        // pending.json -> updated + cleanup
        let dir = temp_dir("pending");
        let staging = resolve_staging_dir(&dir);
        fs::create_dir_all(&staging).unwrap();
        fs::write(
            staging.join(PENDING_FILE),
            r#"{"fromVersion":"0.1.0","toVersion":"0.2.0","stagedAt":1}"#,
        )
        .unwrap();
        fs::write(dir.join(OLD_EXE_NAME), b"old").unwrap();
        assert_eq!(
            startup_update_check(&dir),
            StartupUpdateStatus::Updated {
                from_version: "0.1.0".into(),
                to_version: "0.2.0".into()
            }
        );
        assert!(!staging.join(PENDING_FILE).exists());
        assert!(!dir.join(OLD_EXE_NAME).exists());
        assert_eq!(startup_update_check(&dir), StartupUpdateStatus::None);
        let _ = fs::remove_dir_all(&dir);

        // rollback.json -> rolled-back + cleanup
        let dir = temp_dir("rollback");
        let staging = resolve_staging_dir(&dir);
        fs::create_dir_all(&staging).unwrap();
        fs::write(
            staging.join(ROLLBACK_FILE),
            "\u{feff}{\"fromVersion\":\"0.1.0\",\"toVersion\":\"0.2.0\",\"reason\":\"new version exited before finishing startup\"}",
        )
        .unwrap();
        assert_eq!(
            startup_update_check(&dir),
            StartupUpdateStatus::RolledBack {
                from_version: "0.1.0".into(),
                to_version: "0.2.0".into(),
                reason: "new version exited before finishing startup".into()
            }
        );
        assert!(!staging.join(ROLLBACK_FILE).exists());
        let _ = fs::remove_dir_all(&dir);

        // neither -> none
        let dir = temp_dir("none");
        assert_eq!(startup_update_check(&dir), StartupUpdateStatus::None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn startup_status_serializes_with_camel_case_tag() {
        let v = serde_json::to_value(StartupUpdateStatus::RolledBack {
            from_version: "0.1.0".into(),
            to_version: "0.2.0".into(),
            reason: "x".into(),
        })
        .unwrap();
        assert_eq!(v["status"], "rolled-back");
        assert_eq!(v["fromVersion"], "0.1.0");
        assert_eq!(serde_json::to_value(StartupUpdateStatus::None).unwrap()["status"], "none");
    }

    #[test]
    fn powershell_script_contents_and_quoting() {
        let exe_dir = Path::new("E:\\Kory's Apps\\LUMINA Studio");
        let staging = resolve_staging_dir(exe_dir);
        let exe = exe_dir.join("LUMINA.exe");
        let old = exe_dir.join(OLD_EXE_NAME);
        let new = staging.join(NEW_EXE_NAME);
        let failed = staging.join("failed-v0.2.0.exe");
        let script = generate_apply_update_ps1(
            4242,
            &ScriptPaths {
                exe_path: &exe,
                old_exe_path: &old,
                new_exe_path: &new,
                staging_dir: &staging,
                failed_exe_path: &failed,
            },
            "0.1.0",
            "v0.2.0",
        );
        assert!(script.contains("$OldPid      = 4242"));
        assert!(script.contains("AddSeconds(15)"));
        assert!(script.contains(&format!("$ExePath     = {}", ps_quote(&path_str(&exe)))));
        assert!(script.contains(&format!("$OldExePath  = {}", ps_quote(&path_str(&old)))));
        assert!(script.contains("Kory''s Apps"));
        assert!(script.contains("LUMINA.new.exe'"));
        assert!(script.contains("Move-Item -LiteralPath $ExePath -Destination $OldExePath -Force"));
        assert!(script.contains("Move-Item -LiteralPath $NewExePath -Destination $ExePath -Force"));
        assert!(script.contains("Start-Process -FilePath $ExePath"));
        assert!(script.contains("-PassThru"));
        assert!(script.contains("AddSeconds(10)"));
        assert!(script.contains("Start-Sleep -Milliseconds 250"));
        assert!(script.contains("pending.json"));
        assert!(script.contains("Move-Item -LiteralPath $OldExePath -Destination $ExePath -Force"));
        assert!(script.contains("failed-v0.2.0.exe"));
        assert!(script.contains("rollback.json"));
        assert!(script.contains("$ToVersion   = '0.2.0'"));
        assert!(script.contains("Stop-Process -Id $proc.Id -Force"));
        assert_eq!(ps_quote("a'b"), "'a''b'");
        assert_eq!(sanitize_version("v1.2.3-beta.1"), "1.2.3-beta.1");
        assert_eq!(sanitize_version("../x y"), "..xy");
    }

    // ---- DS-30: checksum download in Rust (loopback servers) ----

    use std::net::TcpListener;

    /// Serve one HTTP response per accepted connection. Returns the base URL.
    fn serve(responses: Vec<Vec<u8>>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for resp in responses {
                if let Ok((mut stream, _)) = listener.accept() {
                    let mut req = [0u8; 4096];
                    let _ = stream.read(&mut req);
                    let _ = stream.write_all(&resp);
                    let _ = stream.flush();
                }
            }
        });
        format!("http://127.0.0.1:{port}")
    }

    fn http_ok(body: &[u8]) -> Vec<u8> {
        let mut r = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        )
        .into_bytes();
        r.extend_from_slice(body);
        r
    }

    #[test]
    fn checksum_fetch_direct_200_returns_exact_text() {
        let text = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  LUMINA.exe\n";
        let base = serve(vec![http_ok(text.as_bytes())]);
        assert_eq!(fetch_checksum_text(&format!("{base}/LUMINA.exe.sha256")).unwrap(), text);
    }

    #[test]
    fn checksum_fetch_follows_302_redirect() {
        let text = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210\n";
        let b = serve(vec![http_ok(text.as_bytes())]);
        let redirect = format!(
            "HTTP/1.1 302 Found\r\nLocation: {b}/asset/LUMINA.exe.sha256\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )
        .into_bytes();
        let a = serve(vec![redirect]);
        assert_eq!(fetch_checksum_text(&format!("{a}/releases/download/v0.2.0/LUMINA.exe.sha256")).unwrap(), text);
    }

    #[test]
    fn checksum_fetch_reports_http_404() {
        let resp = b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec();
        let base = serve(vec![resp]);
        assert_eq!(
            fetch_checksum_text(&format!("{base}/LUMINA.exe.sha256")).unwrap_err(),
            "Could not download the published checksum (HTTP 404)."
        );
    }

    #[test]
    fn checksum_fetch_rejects_oversized_body() {
        let big = vec![b'a'; MAX_CHECKSUM_BYTES + 1];
        let base = serve(vec![http_ok(&big)]);
        assert_eq!(
            fetch_checksum_text(&format!("{base}/LUMINA.exe.sha256")).unwrap_err(),
            "Could not read the published checksum file."
        );
        // Exactly at the limit is still accepted.
        let exact = vec![b'b'; MAX_CHECKSUM_BYTES];
        let base2 = serve(vec![http_ok(&exact)]);
        assert_eq!(fetch_checksum_text(&format!("{base2}/LUMINA.exe.sha256")).unwrap().len(), MAX_CHECKSUM_BYTES);
    }

    #[test]
    fn checksum_fetch_rejects_non_https_url() {
        assert_eq!(
            fetch_checksum_text("http://example.com/LUMINA.exe.sha256").unwrap_err(),
            "Update checksum URL must use https://."
        );
        assert_eq!(
            fetch_checksum_text("file:///C:/LUMINA.exe.sha256").unwrap_err(),
            "Update checksum URL must use https://."
        );
    }

    #[test]
    fn checksum_fetch_then_download_and_verify_end_to_end() {
        let dir = temp_dir("checksum-e2e");
        let pe = fake_pe(500);
        let digest = {
            let mut h = Sha256::new();
            h.update(&pe);
            hex::encode(h.finalize())
        };
        let checksum_text = format!("{digest}  LUMINA.exe\n");
        let cancel = AtomicBool::new(false);

        // Matching checksum: staged successfully.
        let cbase = serve(vec![http_ok(checksum_text.as_bytes())]);
        let fetched = fetch_checksum_text(&format!("{cbase}/LUMINA.exe.sha256")).unwrap();
        let expected = fetched.split_whitespace().next().unwrap().to_string();
        assert_eq!(expected, digest);
        let ebase = serve(vec![http_ok(&pe)]);
        let part = dir.join(PART_EXE_NAME);
        let new = dir.join(NEW_EXE_NAME);
        download_to_part(&format!("{ebase}/LUMINA.exe"), &part, &cancel, |_, _| {}).unwrap();
        let staged = finalize_staged_file(&part, &new, Some(&expected)).unwrap();
        assert_eq!(staged.sha256, digest);
        assert!(new.exists());
        assert!(!part.exists());

        // Tampered checksum: verification fails and the .part file is deleted.
        let mut tampered = digest.clone();
        let first = if tampered.starts_with('0') { '1' } else { '0' };
        tampered.replace_range(0..1, &first.to_string());
        let tbase = serve(vec![http_ok(format!("{tampered}  LUMINA.exe\n").as_bytes())]);
        let bad = fetch_checksum_text(&format!("{tbase}/LUMINA.exe.sha256")).unwrap();
        let bad = bad.split_whitespace().next().unwrap().to_string();
        let ebase2 = serve(vec![http_ok(&pe)]);
        let part2 = dir.join("tampered.part");
        let new2 = dir.join("tampered.new");
        download_to_part(&format!("{ebase2}/LUMINA.exe"), &part2, &cancel, |_, _| {}).unwrap();
        let err = finalize_staged_file(&part2, &new2, Some(&bad)).unwrap_err();
        assert!(err.starts_with("Checksum mismatch:"), "{err}");
        assert!(!part2.exists());
        assert!(!new2.exists());
        let _ = fs::remove_dir_all(&dir);
    }
    #[test]
    fn http_agent_builds_with_native_tls_connector() {
        let agent = build_http_agent(Duration::from_secs(30)).expect("TLS agent should build");
        // Plain http still works through the TLS-configured agent (local test servers).
        let base = serve(vec![http_ok(b"ok\n")]);
        let body = agent.get(&format!("{base}/ping")).call().unwrap().into_string().unwrap();
        assert_eq!(body, "ok\n");
        assert!(build_http_agent(Duration::from_secs(60)).is_ok());
    }

    /// Live network test: run with `cargo test --locked -- --ignored live_https`.
    #[test]
    #[ignore]
    fn live_https_checksum_fetch_follows_github_redirect() {
        let text = fetch_checksum_text(
            "https://github.com/LuminaDesignStudio-AutoUpdate/AutoUpdate/releases/download/v0.2.2/LUMINA.exe.sha256",
        )
        .expect("live HTTPS checksum fetch should succeed");
        println!("live checksum text: {}", text.trim());
        let hex = text.split_whitespace().next().unwrap_or("");
        assert!(normalize_sha256(hex).is_some(), "not a SHA-256: {text:?}");
    }
    // ---- v0.2.3 hardening ----

    fn http_status(code: u16, reason: &str, headers: &[(&str, &str)]) -> Vec<u8> {
        let mut r = format!("HTTP/1.1 {code} {reason}\r\nContent-Length: 0\r\nConnection: close\r\n");
        for (k, v) in headers {
            r.push_str(&format!("{k}: {v}\r\n"));
        }
        r.push_str("\r\n");
        r.into_bytes()
    }

    fn script_for_test() -> String {
        let exe_dir = Path::new("C:\\LUMINA");
        let staging = resolve_staging_dir(exe_dir);
        let exe = exe_dir.join("LUMINA.exe");
        let old = exe_dir.join(OLD_EXE_NAME);
        let new = staging.join(NEW_EXE_NAME);
        let failed = staging.join("failed-v0.2.3.exe");
        generate_apply_update_ps1(
            1,
            &ScriptPaths {
                exe_path: &exe,
                old_exe_path: &old,
                new_exe_path: &new,
                staging_dir: &staging,
                failed_exe_path: &failed,
            },
            "0.2.2",
            "0.2.3",
        )
    }

    #[test]
    fn sanitize_version_strips_only_one_leading_v() {
        assert_eq!(sanitize_version("v1.2.3"), "1.2.3");
        assert_eq!(sanitize_version(" V1.2.3 "), "1.2.3");
        assert_eq!(sanitize_version("vv1.2.3"), "v1.2.3");
        assert_eq!(sanitize_version("VV1.2.3"), "V1.2.3");
        assert_eq!(sanitize_version("v0.2.3-beta.1+b"), "0.2.3-beta.1+b");
        assert_eq!(sanitize_version("../x y"), "..xy");
        assert_eq!(sanitize_version(""), "unknown");
    }

    #[test]
    fn rate_limit_wait_and_http_date_parsing() {
        assert_eq!(parse_http_date_unix("Wed, 21 Oct 2015 07:28:00 GMT"), Some(1_445_412_480));
        assert_eq!(parse_http_date_unix("Thu, 01 Jan 1970 00:00:00 GMT"), Some(0));
        assert_eq!(parse_http_date_unix("not a date"), None);
        assert_eq!(rate_limit_wait_seconds(Some("45"), Some("9999999999"), 1000), Some(45));
        assert_eq!(rate_limit_wait_seconds(None, Some("1120"), 1000), Some(120));
        assert_eq!(rate_limit_wait_seconds(None, Some("5"), 1000), Some(0));
        assert_eq!(
            rate_limit_wait_seconds(Some("Wed, 21 Oct 2015 07:28:00 GMT"), None, 1_445_412_420),
            Some(60)
        );
        assert_eq!(rate_limit_wait_seconds(None, None, 0), None);
        assert_eq!(format_wait(0), "a moment");
        assert_eq!(format_wait(1), "1 second");
        assert_eq!(format_wait(45), "45 seconds");
        assert_eq!(format_wait(60), "1 minute");
        assert_eq!(format_wait(61), "2 minutes");
    }

    #[test]
    fn checksum_fetch_reports_rate_limit_with_retry_after() {
        let base = serve(vec![http_status(429, "Too Many Requests", &[("Retry-After", "90")])]);
        let err = fetch_checksum_text(&format!("{base}/LUMINA.exe.sha256")).unwrap_err();
        assert_eq!(err, "GitHub rate limit reached; try again in 2 minutes.");
    }

    #[test]
    fn checksum_fetch_reports_rate_limit_from_remaining_zero_and_reset() {
        let reset = (SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() + 150).to_string();
        let base = serve(vec![http_status(
            403,
            "Forbidden",
            &[("X-RateLimit-Remaining", "0"), ("X-RateLimit-Reset", &reset)],
        )]);
        let err = fetch_checksum_text(&format!("{base}/LUMINA.exe.sha256")).unwrap_err();
        assert!(err.starts_with("GitHub rate limit reached; try again in "), "{err}");
        assert!(err.contains("minute"), "{err}");
    }

    #[test]
    fn checksum_fetch_plain_403_keeps_http_message() {
        let base = serve(vec![http_status(403, "Forbidden", &[("X-RateLimit-Remaining", "42")])]);
        let err = fetch_checksum_text(&format!("{base}/LUMINA.exe.sha256")).unwrap_err();
        assert_eq!(err, "Could not download the published checksum (HTTP 403).");
    }

    #[test]
    fn download_reports_rate_limit_with_retry_after() {
        let dir = temp_dir("dl-ratelimit");
        let base = serve(vec![http_status(403, "Forbidden", &[("Retry-After", "30")])]);
        let cancel = AtomicBool::new(false);
        let err = download_to_part(&format!("{base}/LUMINA.exe"), &dir.join("x.part"), &cancel, |_, _| {}).unwrap_err();
        assert_eq!(err, "GitHub rate limit reached; try again in 30 seconds.");
        let base2 = serve(vec![http_status(404, "Not Found", &[])]);
        let err2 = download_to_part(&format!("{base2}/LUMINA.exe"), &dir.join("y.part"), &cancel, |_, _| {}).unwrap_err();
        assert_eq!(err2, "Could not download the update (HTTP 404).");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn swap_script_never_deletes_backup_while_exe_missing() {
        let script = script_for_test();
        // The old unconditional "Remove-IfExists $OldExePath" at the top of each swap attempt is gone.
        assert!(!script.contains("    Remove-IfExists $OldExePath\n    Move-Item -LiteralPath $ExePath -Destination $OldExePath -Force"));
        let guard = script.find("if (Test-Path -LiteralPath $ExePath) {\n      # A stale backup").expect("guarded backup removal");
        let remove = script.find("Remove-IfExists $OldExePath\n      Move-Item -LiteralPath $ExePath").expect("backup removal");
        assert!(guard < remove);
        assert!(script.contains("skip the backup step"));
        assert!(script.contains("} elseif (-not (Test-Path -LiteralPath $OldExePath)) {"));
    }

    #[test]
    fn swap_script_uses_backoff_and_longer_retries() {
        let script = script_for_test();
        assert!(script.contains("function Get-LockRetryDelayMs([int]$attempt)"));
        assert!(script.contains("$steps = @(250, 500, 1000, 1500, 2000, 3000)"));
        assert!(script.contains("$swapUntil = (Get-Date).AddSeconds(30)"));
        assert!(script.contains("$asideUntil = (Get-Date).AddSeconds(30)"));
        assert!(!script.contains("for ($attempt = 0; $attempt -lt 10"));
        assert!(script.contains("AddSeconds(15)"));
        assert!(script.contains("AddSeconds(10)"));
    }

    #[test]
    fn swap_script_retries_rollback_restore_and_has_last_resort() {
        let script = script_for_test();
        assert!(script.contains("function Restore-OriginalExe()"));
        assert!(script.contains("Move-Item -LiteralPath $FailedPath -Destination $ExePath -Force"));
        assert!(script.contains("Copy-Item -LiteralPath $OldExePath -Destination $ExePath -Force"));
        assert!(script.matches("[void](Restore-OriginalExe)").count() >= 3);
        assert!(script.contains("if (-not (Test-Path -LiteralPath $ExePath)) { [void](Restore-OriginalExe) }"));
        // Rollback failures are no longer silently ignored without a final restore attempt.
        let rollback = script.find("# Rollback.").unwrap();
        let last = script.rfind("Restore-OriginalExe").unwrap();
        assert!(last > rollback);
    }

    #[test]
    fn startup_check_cleans_failed_exe_copies_only_when_exe_present() {
        let dir = temp_dir("failed-clean");
        let staging = resolve_staging_dir(&dir);
        fs::create_dir_all(&staging).unwrap();
        fs::write(staging.join("failed-v0.2.2.exe"), b"MZ").unwrap();
        fs::write(staging.join("failed-v0.2.1.exe"), b"MZ").unwrap();
        fs::write(staging.join("keep.txt"), b"x").unwrap();
        // LUMINA.exe missing: keep the failed copies.
        assert_eq!(startup_update_check(&dir), StartupUpdateStatus::None);
        assert!(staging.join("failed-v0.2.2.exe").exists());
        // LUMINA.exe present: clean them up, leave other files.
        fs::write(dir.join("LUMINA.exe"), b"MZ").unwrap();
        assert_eq!(startup_update_check(&dir), StartupUpdateStatus::None);
        assert!(!staging.join("failed-v0.2.2.exe").exists());
        assert!(!staging.join("failed-v0.2.1.exe").exists());
        assert!(staging.join("keep.txt").exists());

        // Also cleaned on the rollback path.
        fs::write(staging.join("failed-v0.2.3.exe"), b"MZ").unwrap();
        fs::write(staging.join(ROLLBACK_FILE), r#"{"fromVersion":"0.2.2","toVersion":"0.2.3","reason":"x"}"#).unwrap();
        assert!(matches!(startup_update_check(&dir), StartupUpdateStatus::RolledBack { .. }));
        assert!(!staging.join("failed-v0.2.3.exe").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}

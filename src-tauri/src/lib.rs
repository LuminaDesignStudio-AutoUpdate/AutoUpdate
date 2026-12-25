mod updater;
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager};

struct FontsWatcherState(#[allow(dead_code)] Mutex<Option<RecommendedWatcher>>);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFileEntry {
    pub name: String,
    pub file_name: String,
    pub path: String,
}

fn is_font_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "ttf" | "otf"))
        .unwrap_or(false)
}

fn resolve_default_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(docs) = app.path().document_dir() {
        let dir = docs.join("Draftline");
        let _ = fs::create_dir_all(&dir);
        return Ok(dir);
    }
    let fallback = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve output directory: {e}"))?;
    let _ = fs::create_dir_all(&fallback);
    Ok(fallback)
}

/// Default fonts folder: Documents/Draftline/Fonts (created if missing).
fn resolve_default_fonts_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = resolve_default_dir(app)?.join("Fonts");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create Fonts directory: {e}"))?;
    Ok(dir)
}

const FONTS_FOLDER_FILE: &str = "fonts-folder.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FontsFolderConfig {
    path: String,
}

/// Read the user's saved custom fonts folder from <portable_dir>/fonts-folder.json.
/// Returns None when the file is missing, unreadable, malformed, or the saved path
/// is not an existing directory (caller then falls back to the default folder).
fn read_saved_fonts_folder(portable_dir: &Path) -> Option<PathBuf> {
    let file = portable_dir.join(FONTS_FOLDER_FILE);
    let text = fs::read_to_string(&file).ok()?;
    let cfg: FontsFolderConfig = serde_json::from_str(&text).ok()?;
    let trimmed = cfg.path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let dir = PathBuf::from(trimmed);
    if dir.is_dir() {
        Some(dir)
    } else {
        None
    }
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
/// Persist the chosen custom fonts folder to <portable_dir>/fonts-folder.json atomically.
fn save_fonts_folder(portable_dir: &Path, folder: &Path) -> Result<(), String> {
    let cfg = FontsFolderConfig {
        path: folder.to_string_lossy().into_owned(),
    };
    let json = serde_json::to_string_pretty(&cfg)
        .map_err(|e| format!("Failed to encode fonts folder setting: {e}"))?;
    atomic_write(&portable_dir.join(FONTS_FOLDER_FILE), json.as_bytes())
}

/// Pick the active fonts folder: the saved custom folder if valid, else the default.
fn choose_fonts_dir(saved: Option<PathBuf>, default_dir: PathBuf) -> PathBuf {
    saved.unwrap_or(default_dir)
}

/// Active fonts folder: persisted custom folder (LUMINA-Data/fonts-folder.json) when it is
/// still a valid directory, otherwise Documents/Draftline/Fonts.
fn resolve_fonts_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let saved = resolve_portable_dir(app)
        .ok()
        .and_then(|portable| read_saved_fonts_folder(&portable));
    // Only touch (and create) the default folder when no valid custom folder is saved.
    let default_dir = if saved.is_some() {
        PathBuf::new()
    } else {
        resolve_default_fonts_dir(app)?
    };
    Ok(choose_fonts_dir(saved, default_dir))
}

/// True when `file` resolves to a location inside `folder` (blocks `..` and symlink escapes).
fn font_path_is_inside(file: &Path, folder: &Path) -> bool {
    let (Ok(file), Ok(folder)) = (file.canonicalize(), folder.canonicalize()) else {
        return false;
    };
    file != folder && file.starts_with(&folder)
}

#[tauri::command]
fn get_fonts_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = resolve_fonts_dir(&app)?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
fn list_folder_fonts(app: tauri::AppHandle) -> Result<Vec<FontFileEntry>, String> {
    let dir = resolve_fonts_dir(&app)?;
    let mut entries: Vec<FontFileEntry> = Vec::new();
    let rd = fs::read_dir(&dir)
        .map_err(|e| format!("Failed to scan Fonts directory: {e}"))?;

    for item in rd.flatten() {
        let path = item.path();
        if !path.is_file() || !is_font_path(&path) {
            continue;
        }
        let file_name = match path.file_name().and_then(|n| n.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&file_name)
            .replace(['_', '-'], " ");
        entries.push(FontFileEntry {
            name: stem,
            file_name,
            path: path.to_string_lossy().into_owned(),
        });
    }

    entries.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
    Ok(entries)
}

#[tauri::command]
fn read_font_file(app: tauri::AppHandle, path: String) -> Result<Vec<u8>, String> {
    let p = PathBuf::from(&path);
    if !is_font_path(&p) {
        return Err("Only .ttf and .otf font files are supported".to_string());
    }
    let fonts_dir = resolve_fonts_dir(&app)?;
    if !font_path_is_inside(&p, &fonts_dir) {
        return Err(format!(
            "Refusing to read font outside the linked Fonts folder: {path}"
        ));
    }
    fs::read(&p).map_err(|e| format!("Failed to read font file {path}: {e}"))
}

/// Build a watcher on `fonts_dir` that emits "fonts-folder-changed" when .ttf/.otf files change.
fn build_fonts_watcher(handle: &tauri::AppHandle, fonts_dir: &Path) -> Option<RecommendedWatcher> {
    let emit_handle = handle.clone();
    let mut watcher = RecommendedWatcher::new(
        move |res: Result<Event, notify::Error>| {
            if let Ok(event) = res {
                let touches_font = event.paths.iter().any(|p| is_font_path(p));
                if touches_font {
                    let _ = emit_handle.emit("fonts-folder-changed", ());
                }
            }
        },
        Config::default(),
    )
    .ok()?;
    let _ = watcher.watch(fonts_dir, RecursiveMode::NonRecursive);
    Some(watcher)
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
/// Replace the active fonts watcher with one watching `fonts_dir`.
fn repoint_fonts_watcher(
    handle: &tauri::AppHandle,
    state: &FontsWatcherState,
    fonts_dir: &Path,
) {
    let new_watcher = build_fonts_watcher(handle, fonts_dir);
    if let Ok(mut guard) = state.0.lock() {
        // Dropping the previous watcher stops watching the old folder.
        *guard = new_watcher;
    }
}

/// Opens the native folder picker so the user can link a custom Fonts folder.
/// Returns the chosen path, or None if cancelled (saved folder and watcher unchanged).
#[cfg(target_os = "windows")]
#[tauri::command]
async fn pick_fonts_folder(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    watcher_state: tauri::State<'_, FontsWatcherState>,
) -> Result<Option<String>, String> {
    let mut dialog = dialog_with_parent(&window).set_title("Choose Fonts Folder");
    if let Ok(current) = resolve_fonts_dir(&app) {
        dialog = dialog.set_directory(&current);
    }
    // Async command: runs off the main thread, same as pick_open_path / pick_save_path.
    let Some(picked) = dialog.pick_folder() else {
        return Ok(None);
    };
    if !picked.is_dir() {
        return Err("The selected item is not a folder".to_string());
    }
    let portable = resolve_portable_dir(&app)?;
    save_fonts_folder(&portable, &picked)?;
    repoint_fonts_watcher(&app, &watcher_state, &picked);
    let _ = app.emit("fonts-folder-changed", ());
    Ok(Some(picked.to_string_lossy().into_owned()))
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
async fn pick_fonts_folder(
    app: tauri::AppHandle,
    watcher_state: tauri::State<'_, FontsWatcherState>,
) -> Result<Option<String>, String> {
    let _ = (app, watcher_state);
    unsupported_dialog()
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("Failed to read {path}: {e}"))
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<String, String> {
    let target = PathBuf::from(&path);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create parent directory: {e}"))?;
        }
    }
    fs::write(&target, contents).map_err(|e| format!("Failed to write {path}: {e}"))?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
fn save_project_file(
    app: tauri::AppHandle,
    default_name: String,
    contents: String,
) -> Result<String, String> {
    let dir = resolve_default_dir(&app)?;
    let safe_name = PathBuf::from(&default_name)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "artwork.lumina.json".to_string());
    let dest = dir.join(safe_name);
    fs::write(&dest, contents).map_err(|e| format!("Failed to save project: {e}"))?;
    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command]
fn export_svg_file(
    app: tauri::AppHandle,
    default_name: String,
    contents: String,
) -> Result<String, String> {
    let dir = resolve_default_dir(&app)?;
    let safe_name = PathBuf::from(&default_name)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "artwork.svg".to_string());
    let dest = dir.join(safe_name);
    fs::write(&dest, contents).map_err(|e| format!("Failed to export SVG: {e}"))?;
    Ok(dest.to_string_lossy().into_owned())
}

// ---------------------------------------------------------------------------
// Native file dialogs + in-place save (portable desktop build)
// ---------------------------------------------------------------------------

fn safe_default_name(default_name: &str, fallback: &str) -> String {
    PathBuf::from(default_name)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

fn is_json_format(format: &str) -> bool {
    let f = format.trim().to_ascii_lowercase();
    f == "lumina.json" || f == "json"
}

/// Make sure the chosen save path carries the extension of the selected format.
fn ensure_save_extension(path: PathBuf, json: bool) -> PathBuf {
    let lower = path
        .file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    // The dialog offers both formats, so an explicit extension the user/dialog chose wins.
    if lower.ends_with(".pdf") || lower.ends_with(".lumina.json") || lower.ends_with(".json") {
        return path;
    }
    if json {
        let mut s = path.into_os_string();
        s.push(".lumina.json");
        PathBuf::from(s)
    } else {
        if lower.ends_with(".pdf") {
            return path;
        }
        let mut s = path.into_os_string();
        s.push(".pdf");
        PathBuf::from(s)
    }
}

#[cfg(target_os = "windows")]
fn dialog_with_parent(window: &tauri::WebviewWindow) -> rfd::FileDialog {
    let dialog = rfd::FileDialog::new();
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        dialog.set_parent(window)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = window;
        dialog
    }
}

#[cfg(not(target_os = "windows"))]
fn unsupported_dialog() -> Result<Option<String>, String> {
    Err("Native file dialogs are available in the Windows desktop build".to_string())
}

/// Opens the native Save dialog. Returns the chosen path, or None if cancelled.
#[cfg(not(target_os = "windows"))]
#[tauri::command]
async fn pick_save_path(
    window: tauri::WebviewWindow,
    default_name: String,
    format: String,
) -> Result<Option<String>, String> {
    let _ = (window, default_name, format);
    unsupported_dialog()
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
async fn pick_open_path(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let _ = window;
    unsupported_dialog()
}

/// Opens the native Save dialog. Returns the chosen path, or None if cancelled.
#[cfg(target_os = "windows")]
#[tauri::command]
async fn pick_save_path(
    window: tauri::WebviewWindow,
    default_name: String,
    format: String,
) -> Result<Option<String>, String> {
    let json = is_json_format(&format);
    let name = safe_default_name(
        &default_name,
        if json { "artwork.lumina.json" } else { "artwork.pdf" },
    );
    // Offer both LUMINA save formats; the default format's filter is listed first.
    let mut dialog = dialog_with_parent(&window)
        .set_title("Save LUMINA Project")
        .set_file_name(&name);
    dialog = if json {
        dialog
            .add_filter("LUMINA Project", &["lumina.json", "json"])
            .add_filter("LUMINA Vector PDF", &["pdf"])
    } else {
        dialog
            .add_filter("LUMINA Vector PDF", &["pdf"])
            .add_filter("LUMINA Project", &["lumina.json", "json"])
    };
    let picked = dialog.save_file();
    Ok(picked.map(|p| ensure_save_extension(p, json).to_string_lossy().into_owned()))
}

/// Opens the native Open dialog for LUMINA-readable artwork files.
#[cfg(target_os = "windows")]
#[tauri::command]
async fn pick_open_path(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let picked = dialog_with_parent(&window)
        .set_title("Open LUMINA Project or Artwork")
        .add_filter(
            "LUMINA & vector files",
            &["pdf", "lumina.json", "draftline.json", "json", "svg", "eps", "ai"],
        )
        .add_filter("LUMINA Vector PDF", &["pdf"])
        .add_filter("LUMINA Project", &["lumina.json", "json"])
        .add_filter("SVG", &["svg"])
        .add_filter("EPS", &["eps"])
        .add_filter("All files", &["*"])
        .pick_file();
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

/// Write bytes so the destination is never left half-written:
/// 1. write a temp file in the same folder, then rename over the target;
/// 2. if replacing fails (e.g. Windows destination locked by rename rules), move the
///    original aside to a backup, move the temp in, and restore the backup on failure;
/// 3. last resort: direct write.
fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = match target.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
        _ => PathBuf::from("."),
    };
    if !parent.exists() {
        fs::create_dir_all(&parent)
            .map_err(|e| format!("Failed to create folder {}: {e}", parent.display()))?;
    }
    let file_name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| format!("Invalid file path: {}", target.display()))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = parent.join(format!(".{file_name}.lumina-tmp-{stamp}"));

    if fs::write(&tmp, bytes).is_err() {
        // Folder may not allow temp files; fall back to a direct write.
        let _ = fs::remove_file(&tmp);
        return fs::write(target, bytes)
            .map_err(|e| format!("Failed to write {}: {e}", target.display()));
    }

    if fs::rename(&tmp, target).is_ok() {
        return Ok(());
    }

    if target.exists() {
        let backup = parent.join(format!(".{file_name}.lumina-bak-{stamp}"));
        if fs::rename(target, &backup).is_ok() {
            match fs::rename(&tmp, target) {
                Ok(()) => {
                    let _ = fs::remove_file(&backup);
                    return Ok(());
                }
                Err(_) => {
                    let _ = fs::rename(&backup, target);
                }
            }
        }
    }

    let direct = fs::write(target, bytes)
        .map_err(|e| format!("Failed to write {}: {e}", target.display()));
    let _ = fs::remove_file(&tmp);
    direct
}

/// Overwrites (or creates) a file with raw bytes, atomically.
#[tauri::command]
fn write_binary_file(path: String, bytes: Vec<u8>) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("No file path given".to_string());
    }
    atomic_write(Path::new(&path), &bytes)
}

/// Reads raw bytes from disk.
#[tauri::command]
fn read_binary_file(path: String) -> Result<Vec<u8>, String> {
    fs::read(&path).map_err(|e| format!("Failed to read {path}: {e}"))
}

// ---------------------------------------------------------------------------
// Portable LUMINA-Data folder beside the executable
// ---------------------------------------------------------------------------

const PORTABLE_DIR_NAME: &str = "LUMINA-Data";

fn dir_is_writable(dir: &Path) -> bool {
    let probe = dir.join(".lumina-write-test");
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn resolve_portable_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let dir = parent.join(PORTABLE_DIR_NAME);
            if fs::create_dir_all(&dir).is_ok() && dir_is_writable(&dir) {
                return Ok(dir);
            }
        }
    }
    // Executable folder is read-only (e.g. Program Files): fall back to app data.
    let fallback = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {e}"))?
        .join(PORTABLE_DIR_NAME);
    fs::create_dir_all(&fallback)
        .map_err(|e| format!("Failed to create {}: {e}", fallback.display()))?;
    Ok(fallback)
}

/// Keep only safe filename characters so a key can never escape LUMINA-Data.
fn sanitize_kv_key(key: &str) -> Result<String, String> {
    let cleaned: String = key
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches('.').to_string();
    if cleaned.is_empty() || cleaned.len() > 120 {
        return Err(format!("Invalid storage key: {key}"));
    }
    Ok(cleaned)
}

#[tauri::command]
fn get_portable_data_dir(app: tauri::AppHandle) -> Result<String, String> {
    Ok(resolve_portable_dir(&app)?.to_string_lossy().into_owned())
}

#[tauri::command]
fn read_portable_kv(app: tauri::AppHandle, key: String) -> Result<Option<String>, String> {
    let file = resolve_portable_dir(&app)?.join(format!("{}.json", sanitize_kv_key(&key)?));
    if !file.exists() {
        return Ok(None);
    }
    fs::read_to_string(&file)
        .map(Some)
        .map_err(|e| format!("Failed to read {}: {e}", file.display()))
}

#[tauri::command]
fn write_portable_kv(app: tauri::AppHandle, key: String, value: String) -> Result<(), String> {
    let file = resolve_portable_dir(&app)?.join(format!("{}.json", sanitize_kv_key(&key)?));
    atomic_write(&file, value.as_bytes())
}

#[tauri::command]
fn remove_portable_kv(app: tauri::AppHandle, key: String) -> Result<(), String> {
    let file = resolve_portable_dir(&app)?.join(format!("{}.json", sanitize_kv_key(&key)?));
    if file.exists() {
        fs::remove_file(&file).map_err(|e| format!("Failed to remove {}: {e}", file.display()))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let watcher_opt = resolve_fonts_dir(&handle)
                .ok()
                .and_then(|fonts_dir| build_fonts_watcher(&handle, &fonts_dir));
            app.manage(FontsWatcherState(Mutex::new(watcher_opt)));
            app.manage(updater::UpdateCancelFlag::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_fonts_dir,
            list_folder_fonts,
            read_font_file,
            pick_fonts_folder,
            read_text_file,
            write_text_file,
            save_project_file,
            export_svg_file,
            pick_save_path,
            pick_open_path,
            write_binary_file,
            read_binary_file,
            get_portable_data_dir,
            read_portable_kv,
            write_portable_kv,
            remove_portable_kv,
            updater::download_and_stage_update,
            updater::cancel_staged_update,
            updater::apply_staged_update_and_restart,
            updater::complete_startup_update_check,
            updater::fetch_update_checksum_text
        ])
        .run(tauri::generate_context!())
        .expect("error while running LUMINA");
}

#[cfg(test)]
mod fonts_folder_tests {
    use super::*;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let dir = std::env::temp_dir().join(format!(
                "lumina-fonts-test-{tag}-{}-{stamp}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn missing_settings_file_falls_back_to_default() {
        let data = TempDir::new("missing");
        let default_dir = data.0.join("Draftline").join("Fonts");
        assert!(read_saved_fonts_folder(&data.0).is_none());
        assert_eq!(
            choose_fonts_dir(read_saved_fonts_folder(&data.0), default_dir.clone()),
            default_dir
        );
    }

    #[test]
    fn malformed_settings_file_falls_back_to_default() {
        let data = TempDir::new("malformed");
        fs::write(data.0.join(FONTS_FOLDER_FILE), b"{ not json").unwrap();
        assert!(read_saved_fonts_folder(&data.0).is_none());
        fs::write(data.0.join(FONTS_FOLDER_FILE), br#"{"path":"   "}"#).unwrap();
        assert!(read_saved_fonts_folder(&data.0).is_none());
    }

    #[test]
    fn nonexistent_saved_directory_falls_back_to_default() {
        let data = TempDir::new("gone");
        let gone = data.0.join("does-not-exist");
        save_fonts_folder(&data.0, &gone).unwrap();
        assert!(read_saved_fonts_folder(&data.0).is_none());
        let default_dir = data.0.join("default-fonts");
        assert_eq!(
            choose_fonts_dir(read_saved_fonts_folder(&data.0), default_dir.clone()),
            default_dir
        );
    }

    #[test]
    fn saved_path_that_is_a_file_falls_back_to_default() {
        let data = TempDir::new("file");
        let file = data.0.join("not-a-folder.txt");
        fs::write(&file, b"x").unwrap();
        save_fonts_folder(&data.0, &file).unwrap();
        assert!(read_saved_fonts_folder(&data.0).is_none());
    }

    #[test]
    fn valid_saved_directory_is_used() {
        let data = TempDir::new("valid");
        let custom = data.0.join("My Fonts");
        fs::create_dir_all(&custom).unwrap();
        save_fonts_folder(&data.0, &custom).unwrap();
        assert!(data.0.join(FONTS_FOLDER_FILE).is_file());
        let saved = read_saved_fonts_folder(&data.0);
        assert_eq!(saved.as_deref(), Some(custom.as_path()));
        assert_eq!(
            choose_fonts_dir(saved, data.0.join("default-fonts")),
            custom
        );
    }

    #[test]
    fn saving_again_replaces_previous_folder() {
        let data = TempDir::new("replace");
        let a = data.0.join("a");
        let b = data.0.join("b");
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        save_fonts_folder(&data.0, &a).unwrap();
        save_fonts_folder(&data.0, &b).unwrap();
        assert_eq!(read_saved_fonts_folder(&data.0).as_deref(), Some(b.as_path()));
    }

    #[test]
    fn font_reads_are_confined_to_active_folder() {
        let root = TempDir::new("confine");
        let fonts = root.0.join("fonts");
        let other = root.0.join("other");
        fs::create_dir_all(&fonts).unwrap();
        fs::create_dir_all(&other).unwrap();
        let inside = fonts.join("Inside.ttf");
        let outside = other.join("Outside.otf");
        fs::write(&inside, b"font").unwrap();
        fs::write(&outside, b"font").unwrap();
        assert!(font_path_is_inside(&inside, &fonts));
        assert!(!font_path_is_inside(&outside, &fonts));
        let traversal = fonts.join("..").join("other").join("Outside.otf");
        assert!(!font_path_is_inside(&traversal, &fonts));
        assert!(!font_path_is_inside(&fonts.join("missing.ttf"), &fonts));
    }
}

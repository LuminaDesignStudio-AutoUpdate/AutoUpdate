LUMINA Design Studio - building the portable Windows LUMINA.exe
================================================================

EASIEST: double-click BUILD-LUMINA.bat
  It checks for the prerequisites, installs dependencies, runs the type check,
  unit tests and frontend build, compiles LUMINA.exe, and copies it to:
      release\LUMINA.exe

Or from PowerShell in this folder:
  powershell -ExecutionPolicy Bypass -File .\scripts\build-windows-portable.ps1

Prerequisites (one-time):
  1. Node.js 20 or newer (22 LTS recommended)
       winget install OpenJS.NodeJS.LTS
  2. Rust (stable, MSVC toolchain)
       winget install Rustlang.Rustup
  3. Visual Studio C++ Build Tools ("Desktop development with C++")
       winget install Microsoft.VisualStudio.2022.BuildTools --override "--passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
  4. Microsoft Edge WebView2 Runtime (already included in Windows 11 and current Windows 10)
  After installing, close and reopen the terminal / BUILD-LUMINA.bat window.

The first build downloads Rust crates and can take several minutes. Later builds are faster.

Using the portable app
  - Copy release\LUMINA.exe anywhere, including a USB flash drive, and double-click it.
    No installer and no browser window: it opens in its own LUMINA Design Studio window.
  - LUMINA creates a "LUMINA-Data" folder next to LUMINA.exe. Custom swatch libraries,
    workspace presets, dock layout, tool rail width, auto-recovery draft and the optional
    update-check repository are stored there, so your setup travels with the drive.
    (If the exe folder is read-only, LUMINA falls back to the Windows app data folder.)
  - Ctrl+S saves in place, overwriting the current file with no dialog. The first save
    (or a new document) opens the Windows Save dialog and remembers the file.
  - Ctrl+Shift+S = Save As (always asks for a new name/location).
  - File > Open Project uses the Windows Open dialog (.pdf, .lumina.json, .svg, .eps, .ai).

Updating
  Close LUMINA and replace LUMINA.exe with the new version. Keep the LUMINA-Data folder.

  Or, in the desktop app, use Update & Restart (see below): LUMINA downloads the new
  LUMINA.exe, swaps it in and restarts itself.

Check for Updates (optional, opt-in)
  File > Check for Updates... shows the current version and is preconfigured out of the
  box to check LuminaDesignStudio-AutoUpdate/AutoUpdate on GitHub Releases. Clicking
  Check Now asks GitHub for the latest release with no setup or GitHub account needed
  (you can still override or reset the source under "Advanced: Change update source").
  LUMINA stays 100% offline until you click Check Now.

  Update & Restart (desktop app, when a newer LUMINA.exe is found)
  - The dialog shows an "Update & Restart" button next to the manual download and
    release-page links. Nothing is downloaded until you click it.
  - If your canvas has unsaved changes, LUMINA asks first: Save & Update, Update
    Without Saving, or Cancel.
  - LUMINA downloads the new LUMINA.exe into LUMINA-Data\.update-staging and shows a
    progress bar with a Cancel button. It checks that the download is a real Windows
    program and, when the release publishes a checksum file (LUMINA.exe.sha256,
    SHA256SUMS.txt or checksums.txt), that the SHA-256 matches. A bad download is
    deleted and LUMINA.exe is left unchanged.
  - LUMINA then closes, a hidden helper swaps the exe (keeping the old one as
    LUMINA.old.exe for a moment) and starts the new version. Your LUMINA-Data folder
    (swatches, workspace presets, dock layout, saved update repository) is not touched.
  - If the new version fails to start within about 10 seconds, LUMINA automatically
    restores the previous LUMINA.exe and restarts it. After restarting you see either
    "Updated to vX.Y.Z" or "Update to vX.Y.Z failed to start - rolled back to vA.B.C."
  - The folder containing LUMINA.exe must be writable (for example, a USB drive with its
    write-protect switch off).

Optional automated build
  .github/workflows/build-windows.yml builds LUMINA.exe on a GitHub Windows runner
  (manual run or a pushed v* tag) and uploads LUMINA-Windows-Portable.zip.

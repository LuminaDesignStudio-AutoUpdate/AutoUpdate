# LUMINA portable Windows build script
# Builds a standalone, portable LUMINA.exe (Tauri v2, no installer) into release\LUMINA.exe
#
# Usage (from the project folder):
#   powershell -ExecutionPolicy Bypass -File .\scripts\build-windows-portable.ps1
# or simply double-click BUILD-LUMINA.bat in the project folder.

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

function Write-Step($msg) { Write-Host ""; Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "    OK: $msg" -ForegroundColor Green }
function Write-Missing($what, $cmd, $note) {
    Write-Host ""
    Write-Host "MISSING: $what" -ForegroundColor Red
    Write-Host "  Install it by running this in PowerShell (or Windows Terminal):" -ForegroundColor Yellow
    Write-Host "    $cmd" -ForegroundColor White
    if ($note) { Write-Host "  $note" -ForegroundColor Yellow }
}

Write-Host "LUMINA portable Windows build" -ForegroundColor Magenta
Write-Host "Project folder: $ProjectRoot"

# Make sure freshly installed tools are visible even if this window was opened before installing.
$machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
$userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
$cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
$env:Path = "$machinePath;$userPath;$cargoBin"

Write-Step "Checking prerequisites"

$missing = $false

if (Get-Command node -ErrorAction SilentlyContinue) {
    $nodeVersion = (node --version)
    $nodeMajor = [int]($nodeVersion.TrimStart("v").Split(".")[0])
    if ($nodeMajor -lt 20) {
        Write-Missing "Node.js $nodeVersion is too old (need Node.js 20 or newer)" "winget install OpenJS.NodeJS.LTS" ""
        $missing = $true
    } else {
        Write-Ok "Node.js $nodeVersion"
    }
} else {
    Write-Missing "Node.js (needed to build the LUMINA interface)" "winget install OpenJS.NodeJS.LTS" "After installing, close and reopen this window."
    $missing = $true
}

if (Get-Command cargo -ErrorAction SilentlyContinue) {
    Write-Ok "Rust $(cargo --version)"
} else {
    Write-Missing "Rust / cargo (needed to compile LUMINA.exe)" "winget install Rustlang.Rustup" "Choose the default MSVC toolchain. After installing, close and reopen this window."
    $missing = $true
}

# Visual Studio C++ Build Tools (MSVC linker). vswhere ships with the VS installer.
$vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
$hasMsvc = $false
if (Test-Path $vswhere) {
    $vsInstall = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if ($vsInstall) { $hasMsvc = $true }
}
if (-not $hasMsvc -and (Get-Command link.exe -ErrorAction SilentlyContinue)) { $hasMsvc = $true }
if ($hasMsvc) {
    Write-Ok "Visual Studio C++ Build Tools"
} else {
    Write-Missing "Visual Studio C++ Build Tools (MSVC linker used by Rust on Windows)" 'winget install Microsoft.VisualStudio.2022.BuildTools --override "--passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"' "Tick 'Desktop development with C++' if you use the visual installer."
    $missing = $true
}

if ($missing) {
    Write-Host ""
    Write-Host "Please install the missing prerequisite(s) above, then run this build again." -ForegroundColor Red
    exit 1
}

Write-Step "Installing JavaScript dependencies (npm ci)"
if (Test-Path (Join-Path $ProjectRoot "package-lock.json")) {
    npm ci
} else {
    npm install
}
if ($LASTEXITCODE -ne 0) { throw "npm install failed." }

Write-Step "Type-checking (tsc --noEmit)"
npx tsc --noEmit
if ($LASTEXITCODE -ne 0) { throw "TypeScript check failed." }

Write-Step "Running unit tests (vitest)"
npx vitest run
if ($LASTEXITCODE -ne 0) { throw "Unit tests failed." }

Write-Step "Building the LUMINA interface (npm run build)"
npm run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }

Write-Step "Compiling portable LUMINA.exe (tauri build --no-bundle)"
npx tauri build --no-bundle
if ($LASTEXITCODE -ne 0) { throw "Tauri build failed." }

$releaseDir = Join-Path $ProjectRoot "src-tauri\target\release"
$candidates = @("LUMINA.exe", "lumina.exe") | ForEach-Object { Join-Path $releaseDir $_ }
$built = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $built) {
    $built = Get-ChildItem -Path $releaseDir -Filter *.exe -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -notmatch "setup|installer" } | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $built) { throw "Could not find the compiled exe in $releaseDir" }

$outDir = Join-Path $ProjectRoot "release"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$outExe = Join-Path $outDir "LUMINA.exe"
Copy-Item -Path $built -Destination $outExe -Force

$sizeMb = [math]::Round((Get-Item $outExe).Length / 1MB, 2)
Write-Host ""
Write-Host "SUCCESS: portable LUMINA.exe built." -ForegroundColor Green
Write-Host "  $outExe ($sizeMb MB)" -ForegroundColor Green
Write-Host ""
Write-Host "Copy LUMINA.exe anywhere (including a USB flash drive) and double-click it to run."
Write-Host "LUMINA creates a 'LUMINA-Data' folder next to LUMINA.exe for your swatches, workspace presets and dock layout."
Write-Host "To update later, replace LUMINA.exe and keep the LUMINA-Data folder."
exit 0

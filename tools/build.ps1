# Run only in a clean disposable Windows build environment.
param([switch]$UnsignedPreview)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
if ($UnsignedPreview) {
    if ($env:FOUNDATION_CERT_SHA256 -or $env:SIGNPATH_API_TOKEN) { throw 'Keep signing credentials out of preview builds.' }
} elseif ($env:FOUNDATION_CERT_SHA256 -cnotmatch '^[A-F0-9]{64}$') {
    throw 'Missing reviewed Foundation certificate fingerprint.'
}
foreach ($item in @('node_modules', 'out', '.next', 'build', '.codexforge', 'profile', '.npmrc')) {
    if (Test-Path -LiteralPath $item) { throw 'A fresh checkout is required.' }
}
if (Get-ChildItem -Force -Filter '.env*') { throw 'Unexpected environment file.' }
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:VIVIENNE_DESKTOP_VERSION = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).version
$env:OLLAMA_NO_CLOUD = '1'
$env:CODEX_HOME = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
python -B tools/test_offline.py
if ($LASTEXITCODE) { throw 'Offline checks failed.' }
npm.cmd ci --ignore-scripts --no-audit --no-fund --no-update-notifier --registry=https://registry.npmjs.org/
if ($LASTEXITCODE) { throw 'Locked dependency install failed.' }
node --test tools/LocalModels.test.cjs tools/Privacy.test.cjs tools/Setup.test.cjs
if ($LASTEXITCODE) { throw 'Offline privacy checks failed.' }
node scripts/build-codexforge-creator-native.cjs
if ($LASTEXITCODE) { throw 'Native compilation failed.' }
node node_modules/next/dist/bin/next build --webpack
if ($LASTEXITCODE) { throw 'Application build failed.' }
if ($UnsignedPreview) { python -B tools/pack.py . --unsigned-preview }
else { python -B tools/pack.py . }
if ($LASTEXITCODE) { throw 'Application packaging failed.' }
if ($UnsignedPreview) { python -B tools/preview.py }
else { python -B tools/installer.py }
if ($LASTEXITCODE) { throw 'Installer packaging failed.' }

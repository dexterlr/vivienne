# Verify before allowing the returned executable to run. No install or upload.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$folder = Join-Path (Split-Path -Parent $PSScriptRoot) 'signed'
$items = @(Get-ChildItem -LiteralPath $folder -Force)
if ($items.Count -ne 1 -or $items[0].Name -cne 'VivienneSetup.exe' -or
    $items[0].PSIsContainer -or ($items[0].Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Unexpected signed output.'
}
$exe = $items[0].FullName
python -B (Join-Path $PSScriptRoot 'installer.py') --compare
if ($LASTEXITCODE -ne 0) { throw 'Signed image differs from the original build.' }
if ($env:FOUNDATION_CERT_SHA256 -cnotmatch '^[A-F0-9]{64}$') { throw 'Missing reviewed fingerprint.' }
$signature = Get-AuthenticodeSignature -LiteralPath $exe
if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate -or !$signature.SignerCertificate) {
    throw 'Missing or invalid timestamped signature.'
}
$leaf = $signature.SignerCertificate
$hash = $leaf.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256)
if ($hash -cne $env:FOUNDATION_CERT_SHA256 -or $leaf.Subject -eq $leaf.Issuer) {
    throw 'Unapproved signer.'
}
$info = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
if ($info.ProductName -cne 'Vivienne' -or $info.FileVersion -cne '2026.12.18.4' -or
    $info.ProductVersion -cne '2026.12.18.4') { throw 'Wrong product or version.' }
$sdk = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Windows Kits\10\bin'
$tool = Get-ChildItem -Path (Join-Path $sdk '10.*\x64\signtool.exe') -File |
    Sort-Object -Property FullName -Descending | Select-Object -First 1
if (!$tool) { throw 'Windows SDK SignTool required.' }
& $tool.FullName verify /pa /all /tw $exe
if ($LASTEXITCODE -ne 0) { throw 'SignTool rejected the signature or timestamp.' }
& $exe --verify-only
if ($LASTEXITCODE -ne 0) { throw 'Launcher trust test failed.' }
$digest = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath (Join-Path $folder 'VivienneSetup.exe.sha256') -Value "$digest  VivienneSetup.exe" -Encoding ascii

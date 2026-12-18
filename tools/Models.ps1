#requires -Version 5.1
<#
  Standalone Vivienne model setup. Plan (default) reads local metadata only.
  powershell.exe -NoProfile -File .\Models.ps1 -Mode Plan -Profile All
  powershell.exe -NoProfile -File .\Models.ps1 -Mode Choose
  powershell.exe -NoProfile -File .\Models.ps1 -Mode Install -Profile Starter
  ModelRoot is the folder containing manifests and blobs. Configure the Ollama
  server's OLLAMA_MODELS separately before installing to a nonstandard location.
  Rerun Install to continue after interruption. No model is selected or executed.
  Starter provides GPT-OSS 20B and Nomic Embed Text, not the full 120B runtime.
  Plan v1: one JSON line, byte counts as integers. Installed checks local manifest
  and layer lengths, not model quality, full content hashes, or runtime eligibility.
  Run Choose interactively (no -NonInteractive). It displays both sizes before
  any download, then rechecks the selected plan and asks for DOWNLOAD.
  Exit 0 = completed, 1 = blocked/error, 2 = skipped or confirmation declined.
  A caller can continue app setup on 2; missing Ollama in Choose also skips.
#>
[CmdletBinding()]
param(
    [ValidateSet('Plan','Choose','Install')][string]$Mode = 'Plan',
    [Alias('Profile')][ValidateSet('All','Starter')][string]$ModelProfile = 'All',
    [string]$ModelRoot
)

$ErrorActionPreference = 'Stop'

# Closed registry.ollama.ai/library allowlist, in ascending estimated download size.
# Byte estimates = config + layers in the installed manifests, not RAM requirements.
# Shared layers can reduce transfer; upstream tags can change. Never import paths,
# templates, settings or names from the library into this catalog.
$VivienneModels = [ordered]@{
    'all-minilm:latest' = 45960996L
    'nomic-embed-text:latest' = 274302450L
    'mxbai-embed-large:latest' = 669615493L
    'llama3:latest' = 4661224676L
    'llama3.1:latest' = 4920753328L
    'deepseek-coder-v2:latest' = 8905126121L
    'gpt-oss:20b' = 13793441244L
    'mistral-small3.1:24b' = 15486899972L
    'gemma3:27b' = 17413410940L
    'qwen2.5-coder:32b' = 19851349898L
    'qwen3.5:35b-a3b-q4_K_M' = 22069593464L
    'deepseek-r1:70b' = 42520398731L
    'llama3.3:70b' = 42520414922L
    'qwen3-next:80b-a3b-instruct-q4_K_M' = 50075050129L
    'gpt-oss:120b' = 65369820638L
    'qwen3.5:122b-a10b-q4_K_M' = 81370037070L
}
$VivienneStarter = @('gpt-oss:20b','nomic-embed-text:latest')

function Assert-OfficialTag([string]$Tag) {
    if ($Tag -cnotmatch '\A[a-z0-9][a-z0-9.-]*:[A-Za-z0-9][A-Za-z0-9_.-]*\z' -or
        $Tag -cnotin $VivienneModels.Keys) {
        throw 'Unrecognized model. Only listed Ollama library tags are allowed.'
    }
}

function Resolve-ModelDirectory([string]$Directory) {
    if (!$Directory) { $Directory = $env:OLLAMA_MODELS }
    if (!$Directory) {
        $Directory = [IO.Path]::Combine([Environment]::GetFolderPath('UserProfile'), '.ollama', 'models')
    }
    if ($Directory -match '^[\\/]{2}|::|^[a-z]:(?![\\/])') { throw 'Use a local model directory.' }
    if (![IO.Path]::IsPathRooted($Directory)) {
        $Directory = [IO.Path]::Combine((Get-Location).ProviderPath, $Directory)
    }
    $full = [IO.Path]::GetFullPath($Directory).TrimEnd('\','/')
    if ($full -notmatch '^[a-z]:\\[^:]*$') { throw 'Use a local model directory.' }
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($full))
    if ($drive.DriveType -notin @('Fixed','Removable') -or !$drive.IsReady) { throw 'Use a local drive.' }
    Assert-LocalDirectory $full
    return $full
}

# Do not follow a junction to another drive or probe a remote model store.
function Assert-LocalDirectory([string]$Directory) {
    $at = [IO.Path]::GetPathRoot($Directory)
    foreach ($part in $Directory.Substring($at.Length).Split('\')) {
        $at = [IO.Path]::Combine($at, $part)
        if (!(Test-Path -LiteralPath $at)) { break }
        $item = Get-Item -LiteralPath $at -Force
        if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Expected a regular local directory.'
        }
    }
}

function Get-ModelState([string]$Directory, [string]$Tag) {
    Assert-OfficialTag $Tag
    $parts = $Tag.Split(':')
    $parent = [IO.Path]::Combine($Directory,'manifests','registry.ollama.ai','library',$parts[0])
    $file = [IO.Path]::Combine($parent, $parts[1])
    $blobs = [IO.Path]::Combine($Directory, 'blobs')
    try {
        Assert-LocalDirectory $parent
        if (!(Test-Path -LiteralPath $file)) { return 'missing' }
        $item = Get-Item -LiteralPath $file -Force
        if ($item.PSIsContainer -or $item.Length -gt 262144 -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            return 'conflict'
        }
        $manifest = [IO.File]::ReadAllText($file) | ConvertFrom-Json
        if ($manifest.schemaVersion -ne 2 -or $manifest.layers -isnot [array] -or
            $manifest.layers.Count -gt 128 -or
            'application/vnd.ollama.image.model' -cnotin $manifest.layers.mediaType) {
            return 'conflict'
        }
        foreach ($part in (@($manifest.config) + $manifest.layers)) {
            if ($part.digest -isnot [string] -or $part.digest -cnotmatch '\Asha256:[0-9a-f]{64}\z' -or
                ($part.size -isnot [int] -and $part.size -isnot [long]) -or $part.size -le 0) {
                return 'conflict'
            }
            $path = [IO.Path]::Combine($blobs, $part.digest.Replace(':','-'))
            if (!(Test-Path -LiteralPath $path)) { return 'incomplete' }
            $blob = Get-Item -LiteralPath $path -Force
            if ($blob.PSIsContainer -or ($blob.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return 'conflict' }
            if ($blob.Length -ne $part.size) { return 'incomplete' }
        }
        return 'installed'
    } catch {
        # Unreadable or malformed data must never authorize replacement of a local tag.
        return 'conflict'
    }
}

function Find-Ollama {
    foreach ($folder in @('LocalApplicationData','ProgramFiles')) {
        $base = [Environment]::GetFolderPath($folder)
        if ($folder -eq 'LocalApplicationData') { $base = [IO.Path]::Combine($base, 'Programs') }
        $exe = [IO.Path]::Combine($base,'Ollama','ollama.exe')
        if ([IO.File]::Exists($exe)) { return $exe }
    }
    $application = Get-Command -Name ollama.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($application -and $application.Source -match '^[a-z]:\\') { return $application.Source }
}

function Get-ModelFreeBytes([string]$Directory) {
    return [IO.DriveInfo]::new([IO.Path]::GetPathRoot($Directory)).AvailableFreeSpace
}

function Get-ModelPlan([string]$Directory, [string]$Selection) {
    Assert-LocalDirectory ([IO.Path]::Combine($Directory,'blobs'))
    $starter = $Selection -eq 'Starter'
    $total = 0L
    $missing = 0L
    $models = @(foreach ($tag in $VivienneModels.Keys) {
        if ($starter -and $tag -cnotin $VivienneStarter) { continue }
        $bytes = $VivienneModels[$tag]
        $state = Get-ModelState $Directory $tag
        $total += $bytes
        if ($state -ne 'installed') { $missing += $bytes }
        [pscustomobject][ordered]@{
            name = $tag; sizeBytes = $bytes; installed = ($state -eq 'installed'); status = $state
        }
    })
    $free = Get-ModelFreeBytes $Directory
    $required = if ($missing) { $missing + [long][Math]::Max([double]1GB, [Math]::Ceiling($missing * 0.05)) } else { 0L }
    [pscustomobject][ordered]@{
        schemaVersion = 1
        profile = $(if ($starter) { 'Starter' } else { 'All' })
        totalBytes = $total
        missingBytes = $missing
        requiredBytes = $required
        freeBytes = $free
        enoughSpace = ($free -ge $required)
        ollamaInstalled = [bool](Find-Ollama)
        models = $models
        excludedCustom = @('llama3-gpu:latest','llama3.1-coder-gpu:latest')
    }
}

# Only reached in confirmed Install. The daemon, not this script, handles
# registry transfer, blob verification and reuse of any retained partial data.
function New-OllamaRequest([ValidateSet('tags','pull')][string]$Endpoint) {
    $request = [Net.HttpWebRequest]::Create("http://127.0.0.1:11434/api/$Endpoint")
    $request.Proxy = $null
    $request.AllowAutoRedirect = $false
    $request.Timeout = 15000
    $request.ReadWriteTimeout = 120000
    return $request
}

function Get-ServerModelNames {
    $request = New-OllamaRequest tags
    $response = $request.GetResponse()
    try {
        if ([int]$response.StatusCode -ne 200) { throw 'Ollama unavailable.' }
        $reader = [IO.StreamReader]::new($response.GetResponseStream())
        try { $data = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        if ($data.models -isnot [array]) { throw 'Invalid Ollama response.' }
        foreach ($entry in $data.models) {
            if ($entry.name -isnot [string]) { throw 'Invalid Ollama entry.' }
            $name = $entry.name -replace '^((registry\.ollama\.ai/)?library/)', ''
            if (!$name.Contains(':')) { $name += ':latest' }
            if ($name -in $VivienneModels.Keys) { $name }
        }
    } finally { $response.Dispose() }
}

function Invoke-ModelPull([string]$Tag, [int]$Number, [int]$Count) {
    Assert-OfficialTag $Tag
    $activity = "Model $Number of $Count - $Tag"
    $request = New-OllamaRequest pull
    $request.Method = 'POST'
    $request.ContentType = 'application/json'
    $request.Timeout = 120000
    $json = @{model = "registry.ollama.ai/library/$Tag"; stream = $true} | ConvertTo-Json -Compress
    $body = [Text.Encoding]::UTF8.GetBytes($json)
    $request.ContentLength = $body.Length
    $stream = $request.GetRequestStream()
    try { $stream.Write($body, 0, $body.Length) } finally { $stream.Dispose() }
    $response = $request.GetResponse()
    try {
        if ([int]$response.StatusCode -ne 200) { throw 'Download unavailable.' }
        $reader = [IO.StreamReader]::new($response.GetResponseStream())
        try {
            $last = -1
            $layer = $null
            $lastMilestone = -1
            while ($null -ne ($line = $reader.ReadLine())) {
                if ($line.Length -gt 32768) { throw 'Unexpected progress record.' }
                $record = $line | ConvertFrom-Json
                if ($record.error) { throw 'Ollama rejected download.' }
                if ($record.status -ceq 'success') { return }
                if ($record.status -eq 'verifying sha256 digest' -or $record.status -eq 'writing manifest') {
                    Write-Progress -Activity $activity -Status 'Checking downloaded files...' -PercentComplete -1
                    continue
                }
                # Ollama reports each layer separately. A layer at 100% is not a completed model.
                if ($null -eq $record.completed -or $null -eq $record.total) { continue }
                $total = [long]$record.total
                $done = [long]$record.completed
                if ($total -le 0 -or $done -lt 0 -or $done -gt $total) { continue }
                if ($layer -ne $record.digest) {
                    $layer = $record.digest
                    $last = -1
                    $lastMilestone = -1
                }
                $percent = [int][Math]::Floor(100.0 * $done / $total)
                if ($percent -eq $last) { continue }
                $last = $percent
                $status = 'Current layer: {0}% ({1} of {2})' -f $percent, (Format-ModelSize $done), (Format-ModelSize $total)
                Write-Progress -Activity $activity -Status $status -PercentComplete $percent
                # Text milestones also work in launchers that hide the PowerShell progress bar.
                $milestone = [Math]::Floor($percent / 10)
                if ($total -ge 16MB -and $milestone -gt $lastMilestone) {
                    Write-Host "  $activity | $status"
                    $lastMilestone = $milestone
                }
            }
            throw 'Download interrupted.'
        } finally { $reader.Dispose() }
    } finally {
        $response.Dispose()
        Write-Progress -Activity $activity -Completed
    }
}

function Format-ModelSize([long]$Bytes) {
    if ($Bytes -eq 0) { return '0 GiB' }
    if ($Bytes -lt 1MB) { return ('{0:N0} bytes' -f $Bytes) }
    if ($Bytes -lt 1GB) { return ('{0:N1} MiB' -f ($Bytes / 1MB)) }
    return ('{0:N2} GiB' -f ($Bytes / 1GB))
}

function Select-ModelProfile([string]$Directory) {
    $starter = Get-ModelPlan $Directory Starter
    $all = Get-ModelPlan $Directory All
    $drive = [IO.Path]::GetPathRoot($Directory)
    Write-Host ''
    Write-Host 'Vivienne | Choose offline AI models'
    Write-Host ("Free on {0}  {1}. Already installed models are skipped." -f $drive, (Format-ModelSize $all.freeBytes))
    Write-Host 'Downloads are estimates. Required space includes extra room for setup.'
    $choices = @{}
    $index = 0
    foreach ($option in @($starter, $all)) {
        $index++
        $ready = @($option.models | Where-Object installed).Count
        $description = if ($option.profile -eq 'Starter') {
            'GPT-OSS 20B and Nomic embeddings. Does not include the default 120B model.'
        } else {
            'Full library including GPT-OSS 120B, Qwen, DeepSeek and embeddings.'
        }
        Write-Host ''
        Write-Host ("[{0}] {1} - {2}" -f $index, $option.profile, $description)
        Write-Host ("    {0} of {1} present | Full size: {2}" -f $ready, $option.models.Count, (Format-ModelSize $option.totalBytes))
        Write-Host ("    Download: {0} | Free space needed: {1}" -f (Format-ModelSize $option.missingBytes), (Format-ModelSize $option.requiredBytes))
        if (@($option.models | Where-Object { $_.status -in @('conflict','incomplete') }).Count) {
            Write-Host '    Unavailable: check incomplete or unreadable files in Ollama first.'
        } elseif (!$option.enoughSpace) {
            Write-Host ("    Not enough space. Free another {0}." -f (Format-ModelSize ($option.requiredBytes - $option.freeBytes)))
        } else {
            $choices["$index"] = $option.profile
            $choices[$option.profile] = $option.profile
            if (!$option.missingBytes) { Write-Host '    Already present. No download needed.' }
        }
    }
    Write-Host ''
    Write-Host '[3] Skip for now. You can add models later. Setup never changes your active model.'
    if (!$all.ollamaInstalled) {
        Write-Host 'Ollama was not found. Install and open Ollama for Windows, then run model setup again.'
        return 'Skip'
    }
    if (!$choices.Count) { return 'Skip' }
    while ($true) {
        $choice = [string](Read-Host 'Choose 1 (Starter), 2 (All), or 3 (Skip) [Enter to skip]')
        $choice = $choice.Trim()
        if ($choice -in @('','Skip','3')) { return 'Skip' }
        if ($choices.ContainsKey($choice)) { return $choices[$choice] }
        Write-Host 'Choose an available option above, or press Enter to skip.'
    }
}

function Install-ModelProfile([string]$Directory, [ValidateSet('Starter','All')][string]$Selection) {
    $plan = Get-ModelPlan $Directory $Selection
    if (!$plan.ollamaInstalled) {
        Write-Host 'Ollama was not found. Install Ollama for Windows, open it, then rerun model setup.'
        return 1
    }
    if ($Directory -ne (Resolve-ModelDirectory)) {
        Write-Host 'ModelRoot differs from the Ollama store. Set OLLAMA_MODELS for Ollama and this shell to the same folder, reopen Ollama and retry.'
        return 1
    }
    Write-Host "Vivienne offline models: $($plan.profile)"
    if ($plan.profile -eq 'Starter') {
        Write-Host 'Starter includes 20B and embeddings, not 120B. It does not change your active model.'
    }
    foreach ($row in $plan.models) {
        Write-Host ('  {0}   {1}   {2}' -f $row.name, (Format-ModelSize $row.sizeBytes), $row.status)
    }
    if (@($plan.models | Where-Object { $_.status -notin @('missing','installed') }).Count) {
        Write-Host 'An existing local model is incomplete or unreadable. Check it in Ollama before continuing. Nothing was replaced.'
        return 1
    }
    if (!$plan.missingBytes) {
        Write-Host 'The selected models are already present. No download needed.'
        return 0
    }
    Write-Host ('Estimated download: {0} ({1} bytes). Free: {2}. Required with headroom: {3}.' -f
        (Format-ModelSize $plan.missingBytes), $plan.missingBytes, (Format-ModelSize $plan.freeBytes), (Format-ModelSize $plan.requiredBytes))
    if (!$plan.enoughSpace) {
        Write-Host 'Not enough disk space. Free up space or try -Profile Starter.'
        return 1
    }
    Write-Host 'This downloads missing models from the official Ollama library. Actual sizes may vary. No app settings will change.'
    if ((Read-Host 'Type DOWNLOAD to accept this estimate and continue') -cne 'DOWNLOAD') {
        Write-Host 'Cancelled before download.'
        return 2
    }

    $remaining = $plan.requiredBytes
    $pending = @($plan.models | Where-Object { !$_.installed })
    $number = 0
    foreach ($row in $pending) {
        $number++
        $tag = $row.name
        Assert-OfficialTag $tag
        for ($attempt = 1; $attempt -le 2; $attempt++) {
            Assert-LocalDirectory ([IO.Path]::Combine($Directory, 'blobs'))
            $state = Get-ModelState $Directory $tag
            if ($state -eq 'installed') { break }
            if ($state -ne 'missing' -or (Get-ModelFreeBytes $Directory) -lt $remaining) {
                Write-Host 'The local store or available space changed. Run Plan again before continuing.'
                return 1
            }
            try { $serverNames = @(Get-ServerModelNames) } catch {
                Write-Host 'Open Ollama on this PC at 127.0.0.1:11434, then rerun setup to continue.'
                return 1
            }
            # OLLAMA_MODELS is read by the running daemon, not by the HTTP client.
            # Reconcile selected tags before each pull; never refresh a server-only tag.
            foreach ($candidate in $plan.models) {
                $local = Get-ModelState $Directory $candidate.name
                if ($local -notin @('installed','missing') -or
                    (($local -eq 'installed') -ne ($candidate.name -in $serverNames))) {
                    Write-Host 'The Ollama inventory differs from this store. Check OLLAMA_MODELS and run Plan again.'
                    return 1
                }
            }
            if ($tag -in $serverNames) { break }
            Write-Host ("Model {0} of {1} - downloading {2} (estimate: {3})" -f $number, $pending.Count, $tag, (Format-ModelSize $row.sizeBytes))
            try {
                Invoke-ModelPull $tag $number $pending.Count
            } catch {
                if ($attempt -eq 1 -and (Read-Host "Download interrupted for $tag. Type RETRY to try once more") -ceq 'RETRY') {
                    continue
                }
                Write-Host 'Download stopped. Check the connection and disk, then rerun Install. Completed models will be skipped.'
                return 1
            }
            Assert-LocalDirectory ([IO.Path]::Combine($Directory, 'blobs'))
            if ((Get-ModelState $Directory $tag) -ne 'installed') {
                Write-Host 'Ollama finished but the expected model was not found in this store. Check OLLAMA_MODELS and run Plan.'
                return 1
            }
            break
        }
        $remaining -= $row.sizeBytes
        Write-Host ("Ready: {0} ({1} of {2} downloads complete)." -f $tag, $number, $pending.Count)
    }
    if ((Get-ModelPlan $Directory $Selection).missingBytes) {
        Write-Host 'Model storage changed during setup. Run Plan again to check what remains.'
        return 1
    }
    Write-Host 'Selected models are present. No active model or app settings were changed.'
    return 0
}

function Invoke-ModelChooser([string]$Directory) {
    $choice = Select-ModelProfile $Directory
    if ($choice -eq 'Skip') {
        Write-Host 'Skipped offline model setup.'
        return 2
    }
    return Install-ModelProfile $Directory $choice
}

# Dot-sourcing exposes the same functions to isolated tests, without running setup.
if ($MyInvocation.InvocationName -eq '.') { return }
try {
    $directory = Resolve-ModelDirectory $ModelRoot
    if ($Mode -eq 'Plan') {
        Get-ModelPlan $directory $ModelProfile | ConvertTo-Json -Depth 5 -Compress
        exit 0
    }
    if ($Mode -eq 'Choose') {
        $code = Invoke-ModelChooser $directory
    } else {
        $code = Install-ModelProfile $directory $ModelProfile
    }
    exit $code
} catch {
    if ($Mode -eq 'Plan') {
        Write-Output '{"schemaVersion":1,"error":"model_store_unavailable"}'
    }
    [Console]::Error.WriteLine('Model setup stopped. Check the local store path, drive access and interactive console. No automatic retry.')
    exit 1
}

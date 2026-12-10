[CmdletBinding()]
param([Parameter(Mandatory)][string]$Output, [switch]$AllowDirty, [string]$Tag, [switch]$VerifyReproducible)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if ([IO.Path]::GetExtension($out) -ne '.zip' -or (Test-Path -LiteralPath $out)) { throw 'Output must be a new .zip path.' }
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
$layout = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'package-layout.json') | ConvertFrom-Json
$stage = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) "manager-$($layout.catalogId)-$([guid]::NewGuid())")).FullName
Write-Output "Package $($layout.catalogId) pid=$PID stage=$stage start=$([DateTimeOffset]::Now.ToString('o'))"
function Run([string]$Program,[string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Command failed ($LASTEXITCODE): $Program $Arguments" }
}
function Write-Archive([string]$Source,[string]$Target) {
    [string[]]$paths = @(Get-ChildItem -LiteralPath $Source -Recurse -Force -File | ForEach-Object { [IO.Path]::GetRelativePath($Source,$_.FullName).Replace('\','/') })
    [Array]::Sort($paths, [StringComparer]::Ordinal)
    $archive = [IO.Compression.ZipFile]::Open($Target,[IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach($name in $paths) {
            $entry = $archive.CreateEntry($name,[IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
            $inputStream = [IO.File]::OpenRead((Join-Path $Source $name))
            try {
                $entryStream = $entry.Open()
                try { $inputStream.CopyTo($entryStream) } finally { $entryStream.Dispose() }
            } finally { $inputStream.Dispose() }
        }
    } finally { $archive.Dispose() }
}
try {
    $bundle = Join-Path $stage 'bundle'
    $payload = Join-Path $bundle 'payload'
    $unpack = Join-Path $stage 'unpacked'
    $zip = Join-Path $stage 'skill.zip'
    $stageTool = Join-Path $PSScriptRoot 'stage-package.mjs'
    $dirty = if ($AllowDirty) { 'yes' } else { 'no' }
    Run $node @($stageTool,'stage',$root,$bundle,$dirty,$Tag)
    if ($layout.build -ne 'plain') {
        $npm = (Get-Command npm.cmd -CommandType Application | Select-Object -First 1).Source
        $hostPlatform = Run $node @('-p',"process.platform + '-' + process.arch")
        if ($hostPlatform -ne 'win32-x64') { throw 'Build these portable dependencies on Windows x64.' }
        if ($layout.build -eq 'rev2d') {
            $engine = 'tools/rev2d'
            $build = Join-Path $stage 'rev2d-build'
            [void][IO.Directory]::CreateDirectory($build)
            foreach($name in @('src','package.json','package-lock.json','tsconfig.json','tsconfig.build.json')) {
                Copy-Item -LiteralPath (Join-Path $root "$engine/$name") -Destination $build -Recurse
            }
            Run $npm @('--prefix',$build,'ci','--prefer-offline','--no-audit','--no-fund')
            Run (Join-Path $build 'node_modules/.bin/tsc.cmd') @('-p',(Join-Path $build 'tsconfig.build.json'))
            Copy-Item -LiteralPath (Join-Path $build 'dist') -Destination (Join-Path $payload $engine) -Recurse
        }
        $toolRoot = Join-Path $payload 'tools'
        $flags = @('--prefix',$toolRoot,'ci','--omit=dev','--prefer-offline','--no-audit','--no-fund')
        if ($layout.build -ne 'rev2d') { $flags += '--ignore-scripts' }
        Run $npm $flags
        foreach ($name in @('.bin','.package-lock.json')) {
            $target = Join-Path $toolRoot "node_modules/$name"
            if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
        }
    }
    Run $node @($stageTool,'seal',$root,$bundle,$dirty,$Tag)
    Write-Archive $bundle $zip
    if ($VerifyReproducible) {
        $duplicate = Join-Path $stage 'same-input.zip'
        Write-Archive $bundle $duplicate
        if ((Get-FileHash -LiteralPath $zip).Hash -ne (Get-FileHash -LiteralPath $duplicate).Hash) { throw 'ZIP is not deterministic for identical staged bytes.' }
        Write-Output 'Deterministic archive SHA-256 confirmed.'
    }

    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$unpack)
    $extractedScripts = Join-Path $unpack 'payload/scripts'
    Run $node @((Join-Path $extractedScripts 'verify-package.mjs'),$unpack)
    if ($layout.build -eq 'rev2d') {
        Run $node @((Join-Path $PSScriptRoot 'verify-skill.mjs'),$unpack,'--smoke')
    }
    Run $node @((Join-Path $extractedScripts 'smoke-skill.mjs'))
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $out))
    [IO.File]::Copy($zip,$out)
    Write-Output "Verified ZIP: $out ($((Get-Item -LiteralPath $out).Length) B)"
} finally {
    if ((Split-Path -Parent $stage) -ne ([IO.Path]::GetTempPath().TrimEnd('\','/'))) { throw "Unexpected stage root: $stage" }
    Remove-Item -LiteralPath $stage -Recurse -Force
    if (Test-Path -LiteralPath $stage) { throw "Packaging scratch remains: $stage" }
}

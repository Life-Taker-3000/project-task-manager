$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $PSScriptRoot 'WindowsLauncher.cs'
$icon = Join-Path $projectRoot 'resources\icon.ico'
$outputName = (-join ([char[]]@(0x5F00, 0x53D1, 0x542F, 0x52A8, 0x9879, 0x76EE, 0x4EFB, 0x52A1, 0x7BA1, 0x5BB6))) + '.exe'
$output = Join-Path $projectRoot $outputName
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
$forms = Join-Path $framework 'System.Windows.Forms.dll'

foreach ($required in @($source, $icon, $compiler, $forms)) {
    if (-not (Test-Path -LiteralPath $required)) {
        throw "Missing required file: $required"
    }
}

& $compiler /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ "/reference:$forms" "/win32icon:$icon" "/out:$output" $source

if ($LASTEXITCODE -ne 0) {
    throw "Launcher build failed with exit code $LASTEXITCODE"
}

Write-Host "Built: $output"

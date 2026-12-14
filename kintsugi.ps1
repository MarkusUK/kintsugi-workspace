param([string]$Folder = (Get-Location).Path, [switch]$Fullscreen)
$electron = Join-Path $PSScriptRoot 'node_modules\electron\dist\electron.exe'
if (!(Test-Path -LiteralPath $electron)) { throw 'Run npm ci in the Kintsugi workspace directory first.' }
$target = (Get-Item -LiteralPath $Folder -ErrorAction Stop).FullName
$flags = @()
if ($Fullscreen) { $flags += '--fullscreen' }
$previous = $env:ELECTRON_RUN_AS_NODE
try {
    $env:ELECTRON_RUN_AS_NODE = $null
    & $electron $PSScriptRoot open $target @flags
} finally {
    $env:ELECTRON_RUN_AS_NODE = $previous
}

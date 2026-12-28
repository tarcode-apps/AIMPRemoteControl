<#
.SYNOPSIS
    Runs the API tests of the plugin against the players of the matrix.

.DESCRIPTION
    Runs the Playwright tests of plugin\tests-api against one player after another:
    the player runs one instance only. The tests work with a copy of a player and
    a clean profile, so the players of the matrix stay as they are. The results of
    each are in results\<player>: report\ for a browser, test-results\ with the
    traces of the failed tests, report.json. Ends with a table of all of them and
    exits with 1 when a test failed.

    Needs the plugin built for the players' architectures and your own AIMP closed.

.PARAMETER Player
    Only the players of these names, wildcards allowed.

.PARAMETER Spec
    Only the test files whose path has one of these in it.

.PARAMETER Grep
    Only the tests whose name matches this regular expression.

.EXAMPLE
    .\test.ps1

.EXAMPLE
    .\test.ps1 -Player aimp_5.00.*, aimp_6.*

.EXAMPLE
    .\test.ps1 -Player *_w64 -Spec specs/playlists -Grep 'offset'
#>
[CmdletBinding()]
param(
    [string[]]$Player = @('*'),

    [string[]]$Spec = @(),

    [string]$Grep
)

$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'scripts\matrix.ps1')

$TestsDir = Join-Path $PluginRoot 'tests-api'
$Playwright = Join-Path $TestsDir 'node_modules\@playwright\test\cli.js'

function Assert-Built([string]$Architecture)
{
    $pluginDir = Get-PluginDir $Architecture
    if (-not (Test-Path -LiteralPath (Join-Path $pluginDir 'aimp_remote_control.dll')))
    {
        throw "The plugin is not built for ${Architecture}: run plugin\build-windows.ps1 -Arch $Architecture."
    }
}

function Invoke-Tests([IO.DirectoryInfo]$PlayerDir)
{
    $results = Join-Path $ResultsDir $PlayerDir.Name
    if (Test-Path -LiteralPath $results) { Remove-Item -LiteralPath $results -Recurse -Force }
    New-Item -ItemType Directory -Force $results | Out-Null
    $report = Join-Path $results 'report.json'

    $arguments = @($Playwright, 'test', '--reporter=list,json,html', '--output', (Join-Path $results 'test-results'))
    if ($Grep) { $arguments += @('--grep', $Grep) }
    $arguments += $Spec

    $env:AIMP_DIR = $PlayerDir.FullName
    $env:PLAYWRIGHT_JSON_OUTPUT_FILE = $report
    $env:PLAYWRIGHT_HTML_OUTPUT_DIR = Join-Path $results 'report'
    $env:PLAYWRIGHT_HTML_OPEN = 'never'

    $started = Get-Date
    & node $arguments | Out-Host
    $exitCode = $LASTEXITCODE

    $stats = $null
    if (Test-Path -LiteralPath $report)
    {
        $stats = (Get-Content -LiteralPath $report -Raw -Encoding utf8 | ConvertFrom-Json).stats
    }
    return [pscustomobject]@{
        Player = $PlayerDir.Name
        Passed = $stats.expected
        Failed = $stats.unexpected
        Flaky = $stats.flaky
        Skipped = $stats.skipped
        Time = ((Get-Date) - $started).ToString('mm\:ss')
        # Also when no test ran at all: the player did not start, say.
        Result = if ($exitCode -eq 0) { 'ok' } else { 'FAILED' }
    }
}

if (-not (Test-Path -LiteralPath $Playwright))
{
    throw "Playwright is not installed: run npm ci in $TestsDir."
}
$players = @(Get-MatrixPlayer $Player)
if ($players.Count -eq 0)
{
    throw "No players in ${PlayersDir}: run prepare.ps1."
}
$players | ForEach-Object { Get-PlayerArchitecture $_.FullName } | Select-Object -Unique | ForEach-Object { Assert-Built $_ }
Assert-NoPlayerRuns

$variables = 'AIMP_DIR', 'PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_HTML_OUTPUT_DIR', 'PLAYWRIGHT_HTML_OPEN'
$saved = @{}
foreach ($variable in $variables) { $saved[$variable] = [Environment]::GetEnvironmentVariable($variable) }

Push-Location $TestsDir
try
{
    $table = @(foreach ($playerDir in $players)
    {
        Write-Step "Testing $($playerDir.Name)"
        Invoke-Tests $playerDir
    })
}
finally
{
    Pop-Location
    foreach ($variable in $variables) { [Environment]::SetEnvironmentVariable($variable, $saved[$variable]) }
}

Write-Step 'Results'
$table | Format-Table -AutoSize | Out-Host
Write-Host "Reports: $ResultsDir\<player>\report\index.html"

if ($table | Where-Object { $_.Result -ne 'ok' }) { exit 1 }

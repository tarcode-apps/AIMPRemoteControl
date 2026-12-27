<#
.SYNOPSIS
    Deletes the players of the matrix.

.DESCRIPTION
    Deletes the players with their profiles, the results of their tests and their
    rules in the Windows firewall. The built plugin, which is only linked into the
    players, stays, and so do the installers unless told otherwise: prepare.ps1
    makes the players of them anew. Tells everything it deletes and the room it
    took.

    Run it as an administrator when the players have rules in the firewall, which
    those of prepare.ps1 do. An AIMP that is not of the matrix may run meanwhile.

.PARAMETER Name
    Only the players of these names, wildcards allowed.

.PARAMETER Installers
    Delete the installers of these names too, those put there by hand included.

.PARAMETER WhatIf
    Only tell what would be deleted.

.EXAMPLE
    .\clean.ps1

.EXAMPLE
    .\clean.ps1 -Name aimp_6.00.3103* -Installers
#>
[CmdletBinding()]
param(
    [string[]]$Name = @('*'),

    [switch]$Installers,

    [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'scripts\matrix.ps1')

function Select-Name
{
    process { $item = $_; if ($Name | Where-Object { $item -like $_ }) { $item } }
}

$script:Freed = 0

function Format-Size([long]$Bytes)
{
    return '{0:N1} MB' -f ($Bytes / 1MB)
}

# The links in a folder and the size of its files. Does not go through the links.
function Measure-Folder([string]$Path)
{
    $links = @()
    $size = 0L
    $folders = New-Object Collections.Generic.Stack[IO.DirectoryInfo]
    $folders.Push([IO.DirectoryInfo]$Path)
    while ($folders.Count -gt 0)
    {
        foreach ($item in $folders.Pop().GetFileSystemInfos())
        {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { $links += $item }
            elseif ($item -is [IO.DirectoryInfo]) { $folders.Push($item) }
            else { $size += $item.Length }
        }
    }
    return [pscustomobject]@{ Links = $links; Size = $size }
}

# Links are unlinked first: Remove-Item of Windows PowerShell may go through them and delete the built plugin.
function Remove-Folder([string]$What, [string]$Path)
{
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $content = Measure-Folder $Path
    foreach ($link in $content.Links)
    {
        $target = @($link.Target)[0]
        if (-not $WhatIf) { $link.Delete() }
        Write-Host "    link: $($link.FullName.Substring($Path.Length + 1)) -> $target, what it leads to stays"
    }
    if (-not $WhatIf) { Remove-Item -LiteralPath $Path -Recurse -Force }
    Write-Host "    ${What}: $Path, $(Format-Size $content.Size)"
    $script:Freed += $content.Size
}

$rules = @(Get-MatrixFirewallRule | ForEach-Object { $_.Player } | Select-Name)
$folders = @($PlayersDir, $ResultsDir | Where-Object { Test-Path -LiteralPath $_ } |
    ForEach-Object { Get-ChildItem -LiteralPath $_ -Directory } | ForEach-Object { $_.Name } | Select-Name)
$players = @($folders + $rules | Sort-Object -Unique)
$files = @()
if ($Installers)
{
    $files = @(Get-ChildItem -LiteralPath $InstallersDir -File -ErrorAction SilentlyContinue |
        Where-Object { (Test-InstallerName $_.Name) -and ($_.BaseName | Select-Name) })
}
if ($players.Count -eq 0 -and $files.Count -eq 0)
{
    Write-Host "Nothing to delete of the name $($Name -join ', ')."
    return
}

if (-not $WhatIf)
{
    Assert-NoMatrixPlayerRuns
    if ($rules.Count -gt 0) { Assert-Administrator }
}

if ($WhatIf) { Write-Step 'Nothing is deleted, this is what would be' }
foreach ($player in $players)
{
    Write-Step $player
    # The rules first: a player whose folder is gone still leaves its name in them for the next try.
    $playerRules = @($rules | Where-Object { $_ -eq $player })
    if ($playerRules.Count -gt 0)
    {
        if (-not $WhatIf) { Remove-MatrixFirewallRules $player }
        Write-Host "    firewall rules: $($playerRules.Count)"
    }
    Remove-Folder 'player' (Join-Path $PlayersDir $player)
    Remove-Folder 'test results' (Join-Path $ResultsDir $player)
}
if ($files.Count -gt 0)
{
    Write-Step 'Installers'
    foreach ($file in $files)
    {
        if (-not $WhatIf) { Remove-Item -LiteralPath $file.FullName -Force }
        Write-Host "    $($file.Name), $(Format-Size $file.Length)"
        $script:Freed += $file.Length
    }
}

$done = if ($WhatIf) { 'Would be deleted' } else { 'Deleted' }
Write-Step "${done}: players $($players.Count), firewall rules $($rules.Count), installers $($files.Count); $(Format-Size $script:Freed)"
if (-not $Installers)
{
    Write-Host '    The installers stay; -Installers deletes them too.'
}

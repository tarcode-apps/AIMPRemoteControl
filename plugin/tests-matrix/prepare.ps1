<#
.SYNOPSIS
    Makes a player of every installer in installers\.

.DESCRIPTION
    Goes through the installers and makes each player what it should be:

    - unpacks the installer into players\<its name> as a portable AIMP, when there
      is no such folder;
    - corrects its settings: the profile beside the player, no check for updates,
      no window of the first start;
    - links the built plugin into its Plugins folder, when it is not linked or
      linked to another place;
    - adds its rules to the Windows firewall, so that Windows does not ask.

    Tells every change it makes and does not start the players. What is right
    already is left alone, so after adding an installer just run the script once
    more. Run it as an administrator when there is a player to unpack or to let
    through the firewall.

.PARAMETER Name
    Only the installers of these names, wildcards allowed, without '.exe'.

.EXAMPLE
    .\prepare.ps1

.EXAMPLE
    .\prepare.ps1 -Name aimp_5.40.*
#>
[CmdletBinding()]
param(
    [string[]]$Name = @('*')
)

$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'scripts\matrix.ps1')

$InstallerTimeoutSeconds = 120

$script:Changes = 0

function Write-Change([string]$Text)
{
    Write-Host "    $Text"
    $script:Changes++
}

function Install-Player([string]$Player)
{
    $installer = Join-Path $InstallersDir "$Player.exe"
    $playerDir = Join-Path $PlayersDir $Player
    Assert-InstallerSignature $installer

    # /AUTO names the folder, as the player's own updater does.
    $process = Start-Process $installer -ArgumentList "/AUTO=`"$playerDir`" /PORTABLE /SILENT" -PassThru
    # Without the handle at hand PowerShell does not tell the exit code.
    $process.Handle | Out-Null
    if (-not $process.WaitForExit($InstallerTimeoutSeconds * 1000))
    {
        throw "$installer did not finish in $InstallerTimeoutSeconds s: close it and delete $playerDir before the next try."
    }
    if (-not (Test-Path -LiteralPath (Join-Path $playerDir 'AIMP.exe')))
    {
        throw "$installer finished with code $($process.ExitCode), but there is no AIMP.exe in $playerDir."
    }
}

# Sets the values of one section of a file of settings, the rest of it stays. The file is in UTF-16LE with a BOM, as the
# players write theirs, or keeps the encoding it has.
function Set-IniValues([string]$PlayerDir, [string]$File, [string]$Section, [Collections.IDictionary]$Values)
{
    $path = Join-Path $PlayerDir $File
    $encoding = New-Object Text.UnicodeEncoding $false, $true
    $lines = New-Object Collections.Generic.List[string]
    if (Test-Path -LiteralPath $path)
    {
        # Tells by the BOM, without one it is UTF-8.
        $reader = New-Object IO.StreamReader $path, (New-Object Text.UTF8Encoding $false), $true
        try
        {
            $lines.AddRange([string[]]($reader.ReadToEnd().TrimEnd() -split '\r?\n'))
            $encoding = $reader.CurrentEncoding
        }
        finally
        {
            $reader.Dispose()
        }
    }

    $start = $lines.IndexOf("[$Section]")
    if ($start -lt 0)
    {
        if ($lines.Count -gt 0) { $lines.Add('') }
        $lines.Add("[$Section]")
        $start = $lines.Count - 1
    }

    $changed = $false
    foreach ($key in $Values.Keys)
    {
        $line = "$key=$($Values[$key])"
        $at = $start + 1
        while ($at -lt $lines.Count -and -not $lines[$at].StartsWith('[') -and -not $lines[$at].StartsWith("$key=")) { $at++ }

        if ($at -lt $lines.Count -and $lines[$at].StartsWith("$key="))
        {
            if ($lines[$at] -eq $line) { continue }
            Write-Change "$File [$Section]: $($lines[$at]) -> $line"
            $lines[$at] = $line
        }
        else
        {
            Write-Change "$File [$Section]: $line added"
            $lines.Insert($start + 1, $line)
        }
        $changed = $true
    }

    if ($changed)
    {
        New-Item -ItemType Directory -Force (Split-Path -Parent $path) | Out-Null
        [IO.File]::WriteAllText($path, ($lines -join "`r`n") + "`r`n", $encoding)
    }
}

# The built-in skin of the player's version, as the player itself signs the settings of the skin.
function Get-BuiltInSkinId([string]$Player)
{
    switch -Regex ($Player)
    {
        '^aimp_5\.00\.' { return '13806a801778949816948c13d2b41482' }
        '^aimp_5\.0[12]\.' { return '264014ee24100f6e817a9472c62be886' }
        '^aimp_5\.03\.' { return 'bc3c3ac848ad88a13e0e6159a8a3114f' }
        # From 5.10 to 6.00 at least.
        default { return '19df152da37e831902c56a711371256f' }
    }
}

function Set-PlayerSettings([string]$Player, [string]$PlayerDir)
{
    # The profile beside the player: without it the player works with your own.
    Set-IniValues $PlayerDir 'AIMP.ini' 'System' @{ UserMode = 0 }

    # The player has no switch for it: it checks when so many days have passed since the last check. That one has to be in
    # the past (46000 is a day of 2025): the player checks at once when it is in the future.
    Set-IniValues $PlayerDir 'Profile\AIMP.ini' 'Updater' ([ordered]@{ LastCheck = 46000; CheckDelay = 36500 })

    # The window of the first start is that of the skin's settings, and whether it is shown is kept with them. The player
    # throws the file away when the id in it is not that of its skin; the window would be shown then, nothing worse.
    $skinSettings = 'Profile\Skins\Default.ini'
    if (-not (Test-Path -LiteralPath (Join-Path $PlayerDir $skinSettings)))
    {
        Set-IniValues $PlayerDir $skinSettings '!' @{ ID = Get-BuiltInSkinId $Player }
    }
    Set-IniValues $PlayerDir $skinSettings 'SkinSettingsWindow' @{ Visible = 0 }
}

function Set-PluginLink([string]$PlayerDir)
{
    $architecture = Get-PlayerArchitecture $PlayerDir
    $pluginDir = Get-PluginDir $architecture
    if (-not (Test-Path -LiteralPath $pluginDir))
    {
        Write-Warning "The plugin is not built, $pluginDir does not exist: run plugin\build-windows.ps1 -Arch $architecture, then this script again."
        return
    }

    $path = Join-Path $PlayerDir 'Plugins\aimp_remote_control'
    $link = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    if ($link)
    {
        if (-not $link.LinkType)
        {
            Write-Warning "$path is a folder and not a link, it is left as it is: delete it to have the built plugin linked."
            return
        }
        $target = @($link.Target)[0]
        if ($target -eq $pluginDir) { return }
        # The link alone, not what it leads to.
        $link.Delete()
        Write-Change "plugin: the link to $target removed"
    }
    New-Item -ItemType Junction -Path $path -Target $pluginDir | Out-Null
    Write-Change "plugin: linked to $pluginDir"
}

# Whether the player has the rules of the matrix and no others: a question of Windows left without an answer makes a rule
# that blocks, and that one wins.
function Test-FirewallRules([string]$Player, [object[]]$MatrixRules)
{
    $rules = @($MatrixRules | Where-Object { $_.Player -eq $Player })
    return $rules.Count -gt 0 -and -not ($rules | Where-Object { $_.Group -ne $FirewallGroup })
}

# As Windows would do it for the answer it offers: allowed in a private network, blocked in a public one.
function Set-FirewallRules([string]$Player, [object[]]$MatrixRules)
{
    $others = @($MatrixRules | Where-Object { $_.Player -eq $Player })
    if ($others.Count -gt 0)
    {
        Remove-MatrixFirewallRules $Player
        Write-Change "firewall: rules removed: $($others.Count)"
    }

    $rule = @{ Group = $FirewallGroup; Program = Join-Path $PlayersDir "$Player\AIMP.exe"; Direction = 'Inbound' }
    New-NetFirewallRule @rule -DisplayName "$Player, private networks" -Profile Domain, Private -Action Allow | Out-Null
    New-NetFirewallRule @rule -DisplayName "$Player, public networks" -Profile Public -Action Block | Out-Null
    Write-Change 'firewall: allowed in private networks, blocked in public ones'
}

$players = @(Get-ChildItem -LiteralPath $InstallersDir -File -ErrorAction SilentlyContinue |
    Where-Object { Test-InstallerName $_.Name } |
    ForEach-Object { $_.BaseName } |
    Where-Object { $player = $_; $Name | Where-Object { $player -like $_ } })
if ($players.Count -eq 0)
{
    throw "No installers of the name $($Name -join ', ') in ${InstallersDir}: put them there or run download.ps1."
}

# A running player writes its settings when it closes, over those set here.
Assert-NoMatrixPlayerRuns

$matrixRules = @(Get-MatrixFirewallRule)
$missing = @($players | Where-Object { -not (Test-Path -LiteralPath (Join-Path $PlayersDir $_)) })
$unknownToFirewall = @($players | Where-Object { -not (Test-FirewallRules $_ $matrixRules) })
if ($missing.Count -gt 0 -or $unknownToFirewall.Count -gt 0) { Assert-Administrator }
# It is not known what an installer does to a player that runs.
if ($missing.Count -gt 0) { Assert-NoPlayerRuns }

foreach ($player in $players)
{
    Write-Step $player
    $before = $script:Changes
    $playerDir = Join-Path $PlayersDir $player

    if ($missing -contains $player)
    {
        Install-Player $player
        Write-Change "unpacked into $playerDir"
    }
    Set-PlayerSettings $player $playerDir
    Set-PluginLink $playerDir
    if ($unknownToFirewall -contains $player) { Set-FirewallRules $player $matrixRules }

    if ($script:Changes -eq $before) { Write-Host '    nothing to change' }
}

Write-Step "Done, changes: $script:Changes"

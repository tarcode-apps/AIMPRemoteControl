# What the scripts of the matrix share. Dot-source it.

$MatrixRoot = Split-Path -Parent $PSScriptRoot
$PluginRoot = Split-Path -Parent $MatrixRoot
$InstallersDir = Join-Path $MatrixRoot 'installers'
$PlayersDir = Join-Path $MatrixRoot 'players'
$ResultsDir = Join-Path $MatrixRoot 'results'
$FirewallGroup = 'AIMP Tests Matrix'

# aimp_5.00.2344.exe, aimp_5.40.2732_w64.exe, aimp_6.00.3105_RC_3_w64.exe; not _a64ec, which is for Windows on ARM.
$InstallerPattern = '^aimp_(?<major>\d+)\.\d+\.\d+(_(alpha|beta|rc)(_\d+)?)?(_w(32|64))?\.exe$'

function Write-Step([string]$Text)
{
    Write-Host ""
    Write-Host "==> $Text" -ForegroundColor Cyan
}

function Assert-Administrator
{
    $identity = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))
    {
        throw 'Run this script as an administrator: the installers of AIMP and the firewall need these rights.'
    }
}

function Test-InstallerName([string]$Name)
{
    # The plugin does not run on a player older than 5.00.
    return ($Name -match $InstallerPattern) -and ([int]$Matches['major'] -ge 5)
}

# An installer runs with the rights of an administrator, so it must be the one the author of AIMP signed.
function Assert-InstallerSignature([string]$Path)
{
    $signature = Get-AuthenticodeSignature -LiteralPath $Path
    if ($signature.Status -ne 'Valid')
    {
        throw "$Path is not signed properly: $($signature.StatusMessage)"
    }
    if ($signature.SignerCertificate.Subject -notmatch 'E=support@aimp\.ru')
    {
        throw "$Path is not signed by the author of AIMP: $($signature.SignerCertificate.Subject)"
    }
}

# The player runs one instance only: a second start hands over to the running one.
function Assert-NoPlayerRuns
{
    $running = @(Get-Process -Name 'AIMP' -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0)
    {
        throw "AIMP is running (pid $($running.Id -join ', ')): close it first, the player runs one instance only."
    }
}

# Another AIMP may run meanwhile, only one of the matrix may not.
function Assert-NoMatrixPlayerRuns
{
    $running = @(Get-Process -Name 'AIMP' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path.StartsWith("$PlayersDir\", [StringComparison]::OrdinalIgnoreCase) })
    if ($running.Count -gt 0) { throw "A player of the matrix is running, close it first: $($running.Path -join ', ')" }
}

# The players that are unpacked, those of the given names or masks. In the order of their versions.
function Get-MatrixPlayer([string[]]$Name = @('*'))
{
    $all = @(Get-ChildItem -LiteralPath $PlayersDir -Directory -ErrorAction SilentlyContinue |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'AIMP.exe') } |
        Sort-Object Name)

    foreach ($mask in $Name)
    {
        if (-not ($all | Where-Object { $_.Name -like $mask }))
        {
            throw "No player '$mask' in $PlayersDir. Unpacked: $($all.Name -join ', ')"
        }
    }
    return $all | Where-Object { $player = $_; $Name | Where-Object { $player.Name -like $_ } }
}

# x64 or x86, by the header of the program: the names of the players up to 5.02 do not say.
function Get-PlayerArchitecture([string]$PlayerDir)
{
    $exe = Join-Path $PlayerDir 'AIMP.exe'
    $reader = New-Object IO.BinaryReader ([IO.File]::OpenRead($exe))
    try
    {
        $reader.BaseStream.Position = 0x3C
        $reader.BaseStream.Position = $reader.ReadInt32() + 4
        $machine = $reader.ReadUInt16()
    }
    finally
    {
        $reader.Dispose()
    }

    switch ($machine)
    {
        0x8664 { return 'x64' }
        0x014C { return 'x86' }
        default { throw ("{0} is for an unknown machine 0x{1:X4}" -f $exe, $machine) }
    }
}

function Get-PluginDir([string]$Architecture)
{
    return Join-Path $PluginRoot "dist\windows-$Architecture"
}

# The rules of the firewall for the players, unpacked or not: whose, and of which group. Read through COM, as the
# cmdlets tell the program of a rule to administrators only.
function Get-MatrixFirewallRule
{
    $program = '^' + [regex]::Escape($PlayersDir) + '\\(?<player>[^\\]+)\\AIMP\.exe$'
    foreach ($rule in (New-Object -ComObject HNetCfg.FwPolicy2).Rules)
    {
        if ($rule.ApplicationName -match $program)
        {
            [pscustomobject]@{ Player = $Matches['player']; Group = $rule.Grouping }
        }
    }
}

# All of them, those Windows made of its questions too. Needs an administrator.
function Remove-MatrixFirewallRules([string]$Player)
{
    $exe = Join-Path $PlayersDir "$Player\AIMP.exe"
    Get-NetFirewallApplicationFilter |
        Where-Object { $_.Program -eq $exe } |
        Get-NetFirewallRule |
        Remove-NetFirewallRule
}

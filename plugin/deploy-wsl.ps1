<#
.SYNOPSIS
    Builds the plugin into the AIMP installed in WSL and restarts it, from Windows.

.DESCRIPTION
    Copies the sources to the disk of the default WSL distribution, into
    ~/.cache/aimp-remote-control, and runs deploy-linux.sh there (stop AIMP, link
    its Plugins folder at dist/linux-x64, build): GCC reads hundreds of headers
    for every source, and over /mnt/<drive> a build takes several times longer.
    The copy is brought in step on every run, so edit the sources here, never
    there; what is built lands in dist/linux-x64 of this folder.

    AIMP is started again through a hidden wsl.exe of its own, which stays open
    for as long as AIMP runs: WSL may stop a distribution once its last wsl.exe
    session has ended, and the player with it. AIMP is started again even when
    the build fails; the script fails then too.

    The player is the one in AIMP_DIR inside WSL, /opt/aimp by default.

.PARAMETER Config
    Release (default) or Debug.

.PARAMETER Clean
    Build everything anew.

.PARAMETER NoStart
    Leave AIMP stopped, for a debugger to start it.

.PARAMETER Force
    Point the links here whatever is in their place, as after moving the
    repository (see deploy-linux.sh --force).

.EXAMPLE
    .\deploy-wsl.ps1

.EXAMPLE
    .\deploy-wsl.ps1 -Config Debug -NoStart
#>
[CmdletBinding()]
param(
    [ValidateSet('Release', 'Debug')]
    [string]$Config = 'Release',

    [switch]$Clean,

    [switch]$NoStart,

    [switch]$Force
)

$ErrorActionPreference = 'Stop'

if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) { throw 'wsl.exe was not found: WSL is not installed.' }

# wsl.exe may print warnings of its own to stderr, which Windows PowerShell would
# take for a failure under 'Stop'; the exit code tells.
function Invoke-Wsl
{
    $ErrorActionPreference = 'Continue'
    & wsl.exe @args
}

# The plugin's folder as WSL sees it; forward slashes, which wslpath takes from any shell.
$plugin = "$(Invoke-Wsl -e wslpath -a ($PSScriptRoot -replace '\\', '/') 2>$null)".Trim()
if ($LASTEXITCODE -ne 0 -or -not $plugin) { throw "WSL could not translate '$PSScriptRoot'." }

# The copy, as WSL sees it and as Windows does.
$copy, $copyUnc = Invoke-Wsl -e bash -c 'mkdir -p ~/.cache/aimp-remote-control/plugin && cd ~/.cache/aimp-remote-control/plugin && pwd -P && wslpath -w $PWD' 2>$null
if ($LASTEXITCODE -ne 0 -or -not $copyUnc) { throw 'WSL could not make the folder for the copy of the sources.' }

Write-Host ""
Write-Host "==> Copying the sources to $copy" -ForegroundColor Cyan
# From Windows, which compares the two in no time; rsync in WSL would walk /mnt/<drive>.
# Left out on both sides: what is built, and what a build does not read. X leaves out the
# alternate streams, such as the mark of a downloaded file, which would become files there.
$skipped = 'dist', 'out', 'tests-api', 'tests-matrix', 'third_party\json\tests', 'third_party\json\docs',
    'third_party\cpp-httplib\test', 'third_party\cpp-httplib\example', 'third_party\asio\src' |
    ForEach-Object { "$PSScriptRoot\$_"; "$copyUnc\$_" }
robocopy $PSScriptRoot $copyUnc /MIR /COPY:DATX /XJ /XF .git /XD $skipped /R:1 /W:1 /NFL /NDL /NJH /NJS /NP
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE." }

$flags = @('--no-start', $(if ($Config -eq 'Debug') { '--debug' } else { '--release' }))
if ($Force) { $flags += '--force' }

# The copy stands for the repository: its dist and web-client are the real ones.
# The debug information names the sources here, where a debugger looks for them.
$prepare = @(
    "cd '$copy'"
    'chmod +x *.sh'
    "mkdir -p '$plugin/dist'"
    "ln -sfn '$plugin/dist' dist"
    "ln -sfn '$plugin/../web-client' ../web-client"
    "export CXXFLAGS='-ffile-prefix-map=$copy=$plugin'"
    $(if ($Clean) { 'rm -rf out' })
) | Where-Object { $_ }
Invoke-Wsl -e bash -lc "$($prepare -join ' && ') && ./deploy-linux.sh $($flags -join ' ')"
$deployExitCode = $LASTEXITCODE

if (-not $NoStart)
{
    Write-Host ""
    Write-Host "==> Starting AIMP in WSL" -ForegroundColor Cyan
    # WSLg sets no session type or desktop, and AIMP from v6.00 build 3097 refuses
    # to start without them ("App cannot be run on  on ."); it runs on X11 there.
    $session = 'export XDG_SESSION_TYPE=${XDG_SESSION_TYPE:-x11} XDG_CURRENT_DESKTOP=${XDG_CURRENT_DESKTOP:-ubuntu:GNOME}'
    Start-Process -FilePath wsl.exe -ArgumentList '-e', 'bash', '-lc', "`"$session; exec \`"`${AIMP_DIR:-/opt/aimp}/AIMP\`"`"" -WindowStyle Hidden
}
if ($deployExitCode -ne 0) { throw "deploy-linux.sh failed with exit code $deployExitCode." }

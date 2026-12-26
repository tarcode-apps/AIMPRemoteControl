<#
.SYNOPSIS
    Builds the debug app, installs it on a device or the emulator and starts it.

.DESCRIPTION
    The device is ANDROID_SERIAL, else the first one adb sees; with none, the
    emulator of -Avd is started and the script waits for it to boot. The Gradle
    wrapper builds and installs the app, then the script starts it.

    Java is JAVA_HOME, else the runtime of Android Studio; the SDK is ANDROID_HOME,
    else sdk.dir of local.properties, else %LOCALAPPDATA%\Android\Sdk.

.PARAMETER Avd
    The emulator to start when no device is there; the first of
    `emulator -list-avds` by default.

.PARAMETER NoStart
    Install the app without starting it.

.EXAMPLE
    .\deploy.ps1

.EXAMPLE
    .\deploy.ps1 -Avd Phone_API_30
#>
[CmdletBinding()]
param(
    [string]$Avd,

    [switch]$NoStart
)

$ErrorActionPreference = 'Stop'

$Package = 'com.tarasovlabs.aimpremotecontrol'

function Write-Step([string]$Message)
{
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Find-Sdk
{
    if ($env:ANDROID_HOME) { return $env:ANDROID_HOME }
    $properties = Join-Path $PSScriptRoot 'local.properties'
    if (Test-Path $properties)
    {
        $line = Get-Content $properties | Where-Object { $_ -match '^\s*sdk\.dir\s*=' } | Select-Object -First 1
        # A properties file escapes ':' and '\'.
        if ($line) { return ($line -replace '^\s*sdk\.dir\s*=\s*', '') -replace '\\(.)', '$1' }
    }
    return Join-Path $env:LOCALAPPDATA 'Android\Sdk'
}

function Get-Devices
{
    & $Adb devices | Select-Object -Skip 1 | Where-Object { $_ -match '\tdevice$' } | ForEach-Object { ($_ -split '\t')[0] }
}

if (-not $env:JAVA_HOME)
{
    $studioJava = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'
    if (-not (Test-Path $studioJava)) { throw "No Java: set JAVA_HOME (Android Studio's own is not at $studioJava)." }
    $env:JAVA_HOME = $studioJava
}

$Sdk = Find-Sdk
$Adb = Join-Path $Sdk 'platform-tools\adb.exe'
if (-not (Test-Path $Adb)) { throw "No adb at ${Adb}: set ANDROID_HOME to the Android SDK." }

$Device = $env:ANDROID_SERIAL
if ($Device)
{
    # A device over Wi-Fi comes back on another port after it is connected again.
    if ((Get-Devices) -notcontains $Device) { throw "ANDROID_SERIAL is $Device, which adb does not see: connect it, or clear the variable to take the first device." }
}
else
{
    $Device = Get-Devices | Select-Object -First 1
    if (-not $Device)
    {
        $emulator = Join-Path $Sdk 'emulator\emulator.exe'
        if (-not $Avd) { $Avd = & $emulator -list-avds | Select-Object -First 1 }
        if (-not $Avd) { throw 'No device and no emulator: connect a device or create an AVD in Android Studio.' }
        Write-Step "Starting the emulator $Avd"
        Start-Process $emulator -ArgumentList '-avd', $Avd
        & $Adb wait-for-device
        while ((& $Adb shell getprop sys.boot_completed) -ne '1') { Start-Sleep -Seconds 2 }
        $Device = Get-Devices | Select-Object -First 1
    }
}

Write-Step "Building and installing on $Device"
# Gradle installs on every device unless told which. Told for this call alone: a variable the script set would stay
# in the session that ran it, and name the device in every later run, after it is gone too.
$keptSerial = $env:ANDROID_SERIAL
$env:ANDROID_SERIAL = $Device
# Daemons of the script's own: Gradle would take a running one of the same Java version, and that of the Kotlin
# extension of VS Code runs on a Java without jlink, which the build needs.
$daemons = Join-Path $PSScriptRoot '.gradle\daemon'
try
{
    & (Join-Path $PSScriptRoot 'gradlew.bat') -p $PSScriptRoot "-Dorg.gradle.daemon.registry.base=$daemons" installDebug
    if ($LASTEXITCODE -ne 0) { throw "Gradle failed with exit code $LASTEXITCODE." }
}
finally
{
    $env:ANDROID_SERIAL = $keptSerial
}

if ($NoStart) { return }

Write-Step 'Starting the app'
& $Adb -s $Device shell am start -n "$Package/.MainActivity" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "The app did not start: adb exit code $LASTEXITCODE." }

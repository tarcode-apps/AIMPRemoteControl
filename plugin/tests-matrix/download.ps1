<#
.SYNOPSIS
    Downloads the installers of AIMP for the matrix of players.

.DESCRIPTION
    Takes every version since 5.00 that the site of AIMP offers for Windows, x64
    and x86: the old ones, the current one and the test one. An installer that is
    already in installers\ is not downloaded again. A downloaded one is kept only
    when the author of AIMP signed it: the sums on the site are not always those
    of the files.

.PARAMETER Name
    Only the installers of these names, wildcards allowed, without '.exe'.

.PARAMETER List
    Only show what the site offers and what of it is here.

.EXAMPLE
    .\download.ps1

.EXAMPLE
    .\download.ps1 -Name aimp_6.*_w64
#>
[CmdletBinding()]
param(
    [string[]]$Name = @('*'),

    [switch]$List
)

$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'scripts\matrix.ps1')

$Site = 'https://aimp.ru'
$OldVersionsPage = "$Site/?do=download&os=desktop&cat=old"
$CurrentVersionsPage = "$Site/?do=download&os=desktop"
$UserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'

# Windows PowerShell may offer older protocols only.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
# The progress bar slows Invoke-WebRequest down many times.
$ProgressPreference = 'SilentlyContinue'

function Get-Links([string]$Page, [string]$Pattern)
{
    $html = (Invoke-WebRequest -Uri $Page -UserAgent $UserAgent -UseBasicParsing).Content
    $links = @([regex]::Matches($html, "href=`"($Pattern)`"") |
        ForEach-Object { [Net.WebUtility]::HtmlDecode($_.Groups[1].Value) } |
        Select-Object -Unique)
    if ($links.Count -eq 0)
    {
        throw "No downloads found on ${Page}: the page has probably changed."
    }
    return $links
}

# The page of the current versions links to numbers; the name of the file is in the redirect.
function Resolve-Redirect([string]$Link)
{
    $request = [Net.WebRequest]::Create("$Site$Link")
    $request.Method = 'HEAD'
    $request.AllowAutoRedirect = $false
    $request.UserAgent = $UserAgent
    $response = $request.GetResponse()
    try
    {
        $location = $response.Headers['Location']
    }
    finally
    {
        $response.Dispose()
    }
    if (-not $location)
    {
        throw "$Site$Link did not redirect to a file: the site has probably changed."
    }
    return $location
}

Write-Step 'Looking at the site'
$links = @(Get-Links $OldVersionsPage '/files/desktop/builds/[^"]+')
$links += Get-Links $CurrentVersionsPage '/\?do=download\.file[^"]+' | ForEach-Object { Resolve-Redirect $_ }

$offered = @($links |
    ForEach-Object { New-Object Uri ([Uri]$Site), $_ } |
    Where-Object { $_.Host -eq 'aimp.ru' -and (Test-InstallerName $_.Segments[-1]) } |
    Sort-Object { $_.Segments[-1] } -Unique |
    Where-Object { $file = [IO.Path]::GetFileNameWithoutExtension($_.Segments[-1]); $Name | Where-Object { $file -like $_ } })
if ($offered.Count -eq 0)
{
    throw "The site offers nothing of the name $($Name -join ', ')."
}

New-Item -ItemType Directory -Force $InstallersDir | Out-Null
foreach ($uri in $offered)
{
    $file = $uri.Segments[-1]
    $path = Join-Path $InstallersDir $file
    if (Test-Path -LiteralPath $path)
    {
        Write-Host "    $file is here"
        continue
    }
    if ($List)
    {
        Write-Host "    $file is not here" -ForegroundColor Yellow
        continue
    }

    Write-Host "    $file ..."
    # Under a name of its own until it is whole and checked; .exe, by which Windows finds the signature.
    $part = Join-Path $InstallersDir "part-$file"
    try
    {
        Invoke-WebRequest -Uri $uri -OutFile $part -UserAgent $UserAgent -UseBasicParsing
        Assert-InstallerSignature $part
        Move-Item -LiteralPath $part $path
    }
    finally
    {
        if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part }
    }
}

Write-Step 'Done'

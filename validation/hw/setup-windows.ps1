<#
.SYNOPSIS
  Prepare a Windows machine for rftk hardware validation with an RTL2832U dongle
  (RTL-SDR Blog, NooElec NESDR and other 0BDA:2838 devices).

.DESCRIPTION
  Steps, each skipped when already done:
    1. Stop Windows Update from replacing device drivers
       (policy value ExcludeWUDriversInQualityUpdate = 1). Windows Update can
       silently rebind the dongle to the vendor DVB-T driver (service
       RTL2832UUSB), after which librtlsdr fails with usb_open error -12.
    2. Bind WinUSB to interface 0 of the dongle with libwdi's wdi-simple.exe
       (the engine behind Zadig), if -WdiSimple is given. Without it, the
       script prints the Zadig steps instead.
    3. Read back the bound driver service and, if -RtlSdrDir is given, open the
       dongle once with rtl_test (receive only, a few seconds).
    4. For a HackRF One (-Vid 1D50 -ProductId 6089), if -HackRfDir is given, read
       the board identity once with hackrf_info (no receive, no transmit).

  -CheckOnly changes nothing: it reports the state of every step.

  Run from an elevated PowerShell (not needed for -CheckOnly):
    powershell -ExecutionPolicy Bypass -File validation\hw\setup-windows.ps1 -CheckOnly
    powershell -ExecutionPolicy Bypass -File validation\hw\setup-windows.ps1 `
      -WdiSimple C:\tools\wdi-simple.exe -WdiSimpleSha256 <hash> -RtlSdrDir C:\tools\rtl-sdr\x64

  This script does not download anything. Get wdi-simple.exe from a libwdi
  release you trust and pass its SHA-256; the script refuses a mismatched file.

.NOTES
  Exit codes: 0 ready, 1 a step needs action, 2 usage or permission error.
#>
[CmdletBinding()]
param(
  [switch]$CheckOnly,
  [string]$WdiSimple,
  [string]$WdiSimpleSha256,
  [string]$RtlSdrDir,
  [string]$HackRfDir,
  [string]$Vid = '0BDA',
  [string]$ProductId = '2838'
)

$ErrorActionPreference = 'Stop'
$needsAction = $false

function Write-Step([string]$name, [string]$status, [string]$detail) {
  Write-Host ('[{0,-7}] {1}: {2}' -f $status, $name, $detail)
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  ).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $CheckOnly -and -not $isAdmin) {
  Write-Host 'Run from an elevated PowerShell, or pass -CheckOnly.'
  exit 2
}

# 1. Windows Update driver exclusion
$wuKey = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate'
$current = (Get-ItemProperty $wuKey -ErrorAction SilentlyContinue).ExcludeWUDriversInQualityUpdate
if ($current -eq 1) {
  Write-Step 'driver updates' 'ok' 'Windows Update excludes drivers'
} elseif ($CheckOnly) {
  Write-Step 'driver updates' 'ACTION' 'Windows Update may replace the dongle driver; rerun without -CheckOnly'
  $needsAction = $true
} else {
  if (-not (Test-Path $wuKey)) { New-Item -Path $wuKey -Force | Out-Null }
  New-ItemProperty -Path $wuKey -Name ExcludeWUDriversInQualityUpdate -PropertyType DWord -Value 1 -Force | Out-Null
  Write-Step 'driver updates' 'set' 'ExcludeWUDriversInQualityUpdate = 1'
}

# 2. Driver bound to interface 0
function Get-DongleService {
  $dev = Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
    Where-Object { $_.InstanceId -like "USB\VID_$Vid&PID_$ProductId*" } |
    Sort-Object { if ($_.InstanceId -like '*MI_00*') { 0 } else { 1 } } |
    Select-Object -First 1
  if (-not $dev) { return $null }
  $svc = (Get-PnpDeviceProperty -InstanceId $dev.InstanceId -KeyName DEVPKEY_Device_Service -ErrorAction SilentlyContinue).Data
  return [pscustomobject]@{ InstanceId = $dev.InstanceId; Name = $dev.FriendlyName; Service = $svc }
}

$dongle = Get-DongleService
if (-not $dongle) {
  Write-Step 'dongle' 'ACTION' "no USB device VID_$Vid&PID_$ProductId present; plug it in and rerun"
  exit 1
}
Write-Step 'dongle' 'ok' ('{0} ({1})' -f $dongle.Name, $dongle.InstanceId)

if ($dongle.Service -eq 'WinUSB') {
  Write-Step 'driver' 'ok' 'WinUSB bound'
} elseif ($CheckOnly -or -not $WdiSimple) {
  Write-Step 'driver' 'ACTION' ("bound to '{0}', needs WinUSB" -f $dongle.Service)
  Write-Host '          Zadig: Options > List All Devices; pick the dongle (Bulk-In, Interface 0,'
  Write-Host "          or the RTL2838UHIDIR entry); check the USB ID reads $Vid $ProductId;"
  Write-Host '          target WinUSB; Replace Driver. Or rerun with -WdiSimple <path>.'
  $needsAction = $true
} else {
  if (-not (Test-Path $WdiSimple)) { Write-Host "wdi-simple not found: $WdiSimple"; exit 2 }
  if (-not $WdiSimpleSha256) { Write-Host 'Pass -WdiSimpleSha256 with the hash of the release you trust.'; exit 2 }
  $hash = (Get-FileHash -Algorithm SHA256 $WdiSimple).Hash
  if ($hash -ne $WdiSimpleSha256.ToUpperInvariant()) {
    Write-Host "wdi-simple hash mismatch: got $hash"
    exit 2
  }
  & $WdiSimple --vid "0x$Vid" --pid "0x$ProductId" --iid 0 --type 0
  if ($LASTEXITCODE -ne 0) { Write-Host "wdi-simple exited $LASTEXITCODE"; exit 1 }
  $dongle = Get-DongleService
  if ($dongle.Service -eq 'WinUSB') {
    Write-Step 'driver' 'set' 'WinUSB bound (read back)'
  } else {
    Write-Step 'driver' 'ACTION' ("still bound to '{0}' after wdi-simple; replug and rerun" -f $dongle.Service)
    $needsAction = $true
  }
}

# 3. Open the dongle once (receive only)
if ($RtlSdrDir) {
  $rtlTest = Join-Path $RtlSdrDir 'rtl_test.exe'
  if (-not (Test-Path $rtlTest)) {
    Write-Step 'rtl_test' 'ACTION' "not found: $rtlTest"
    $needsAction = $true
  } elseif (-not $needsAction) {
    $out = & cmd /c "`"$rtlTest`" -t 2>&1"
    $tuner = $out | Select-String -Pattern 'Found .* tuner' | Select-Object -First 1
    if ($tuner) {
      Write-Step 'rtl_test' 'ok' $tuner.Line.Trim()
    } else {
      Write-Step 'rtl_test' 'ACTION' ('could not open the dongle: ' + (($out | Select-Object -Last 3) -join ' | '))
      $needsAction = $true
    }
  }
}

# 4. Read the HackRF board identity once (hackrf_info only queries the board)
if ($HackRfDir) {
  $hackrfInfo = Join-Path $HackRfDir 'hackrf_info.exe'
  if (-not (Test-Path $hackrfInfo)) {
    Write-Step 'hackrf_info' 'ACTION' "not found: $hackrfInfo"
    $needsAction = $true
  } elseif (-not $needsAction) {
    $out = & cmd /c "`"$hackrfInfo`" 2>&1"
    $board = $out | Select-String -Pattern 'Board ID Number' | Select-Object -First 1
    $fw = $out | Select-String -Pattern 'Firmware Version' | Select-Object -First 1
    if ($board) {
      Write-Step 'hackrf_info' 'ok' (($board.Line.Trim(), $(if ($fw) { $fw.Line.Trim() })) -join '; ')
    } else {
      Write-Step 'hackrf_info' 'ACTION' ('could not open the HackRF: ' + (($out | Select-Object -Last 3) -join ' | '))
      $needsAction = $true
    }
  }
}

if ($needsAction) { exit 1 }
Write-Host 'Ready. Next: pnpm hw:selftest, then the captures in CAPTURE.md.'
exit 0

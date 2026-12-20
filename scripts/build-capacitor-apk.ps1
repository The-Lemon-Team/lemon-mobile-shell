param(
  [Parameter(Mandatory = $true)]
  [string]$AppDir,
  [Parameter(Mandatory = $true)]
  [string]$AppId,
  [string]$BuildCommand = '',
  [string]$ApkOutName = 'app-debug.apk',
  [switch]$Release,
  [switch]$SkipSync,
  [switch]$Install,
  [string]$DeviceSerial = ''
)

$ErrorActionPreference = 'Stop'

function Resolve-Java21Home {
  $candidates = @(
    $env:LEMON_JAVA21_HOME,
    (Join-Path $env:USERPROFILE '.local\jdk-21')
  )
  foreach ($base in @('C:\Program Files\Microsoft', 'C:\Program Files\Eclipse Adoptium', 'C:\Program Files\Java')) {
    if (Test-Path $base) {
      Get-ChildItem -Path $base -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match 'jdk-(2[1-4])' } |
        Sort-Object Name -Descending |
        ForEach-Object { $candidates += $_.FullName }
    }
  }
  $candidates += @(
    'C:\Program Files\Android\Android Studio\jbr',
    'C:\Program Files\Android\Android Studio1\jbr'
  )
  if ($env:JAVA_HOME) { $candidates += $env:JAVA_HOME }

  foreach ($c in $candidates) {
    if (-not $c) { continue }
    $javaExe = Join-Path $c 'bin\java.exe'
    if (Test-Path $javaExe) {
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = 'Continue'
      $verOut = (& cmd /c "`"$javaExe`" -version 2>&1") | Out-String
      $ErrorActionPreference = $prevEap
      if ($verOut -match 'version "(\d+)') {
        $major = [int]$Matches[1]
        if ($major -ge 21 -and $major -le 24) {
          return $c
        }
      }
    }
  }
  throw "JDK 21-24 not found (required by Capacitor 9 + Gradle 8.14.3). Install JDK 21 to $env:USERPROFILE\.local\jdk-21 or set LEMON_JAVA21_HOME."
}

$resolvedAppDir = (Resolve-Path $AppDir).Path
$javaHome = Resolve-Java21Home
$sdkHome = if ($env:ANDROID_HOME -and (Test-Path $env:ANDROID_HOME)) {
  $env:ANDROID_HOME
} elseif (Test-Path "$env:LOCALAPPDATA\Android\Sdk") {
  "$env:LOCALAPPDATA\Android\Sdk"
} else {
  throw "Android SDK not found. Set ANDROID_HOME or install to $env:LOCALAPPDATA\Android\Sdk"
}

$env:JAVA_HOME = $javaHome
$env:ANDROID_HOME = $sdkHome
$env:ANDROID_SDK_ROOT = $sdkHome
$env:PATH = "$javaHome\bin;$sdkHome\platform-tools;$env:PATH"

# Isolate TEMP/TMP inside app folder to avoid Windows AppData\Local\Temp esbuild lock errors
$tmpDir = Join-Path $resolvedAppDir '.tmp-build'
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
$env:TEMP = $tmpDir
$env:TMP = $tmpDir

Write-Host "[Lemon Mobile Shell] AppDir:       $resolvedAppDir" -ForegroundColor Cyan
Write-Host "[Lemon Mobile Shell] JAVA_HOME:    $javaHome" -ForegroundColor DarkCyan
Write-Host "[Lemon Mobile Shell] ANDROID_HOME: $sdkHome" -ForegroundColor DarkCyan

Push-Location $resolvedAppDir
try {
  if ($BuildCommand) {
    Write-Host "[1/3] Running web build: $BuildCommand" -ForegroundColor Cyan
    Invoke-Expression $BuildCommand
    if ($LASTEXITCODE -ne 0) { throw "Web build failed with exit code $LASTEXITCODE" }
  }

  if (-not $SkipSync) {
    Write-Host "[2/3] Syncing Capacitor Android..." -ForegroundColor Cyan
    & npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "cap sync android failed with exit code $LASTEXITCODE" }
  }

  $gradleTask = if ($Release) { 'assembleRelease' } else { 'assembleDebug' }
  $apkRel = if ($Release) {
    'android\app\build\outputs\apk\release\app-release-unsigned.apk'
  } else {
    'android\app\build\outputs\apk\debug\app-debug.apk'
  }

  Write-Host "[3/3] Compiling Android APK ($gradleTask)..." -ForegroundColor Cyan
  Push-Location (Join-Path $resolvedAppDir 'android')
  try {
    & .\gradlew.bat $gradleTask --no-daemon
    if ($LASTEXITCODE -ne 0) { throw "Gradle $gradleTask failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }

  $builtApk = Join-Path $resolvedAppDir $apkRel
  if (-not (Test-Path $builtApk)) {
    throw "Expected APK not found at $builtApk"
  }

  $distDir = Join-Path $resolvedAppDir 'dist'
  if (-not (Test-Path $distDir)) { New-Item -ItemType Directory -Path $distDir | Out-Null }
  $outApk = Join-Path $distDir $ApkOutName
  Copy-Item -Path $builtApk -Destination $outApk -Force
  $sizeMb = [Math]::Round((Get-Item $outApk).Length / 1MB, 2)
  Write-Host "APK ready: $outApk ($sizeMb MB)" -ForegroundColor Green

  if ($Install) {
    $adb = Join-Path $sdkHome 'platform-tools\adb.exe'
    if ($DeviceSerial -and $DeviceSerial -match ':') {
      $connectedTarget = (& $adb devices) | Select-String ([regex]::Escape($DeviceSerial) + "\tdevice$")
      if (-not $connectedTarget) {
        Write-Host "Connecting ADB to $DeviceSerial..." -ForegroundColor Yellow
        & $adb connect $DeviceSerial | Out-Null
      }
    } elseif (-not $DeviceSerial) {
      $connected = (& $adb devices) | Select-String "\tdevice$"
      if (-not $connected) {
        foreach ($candidate in @('192.168.1.12:5555', '100.120.61.31:5555')) {
          Write-Host "Auto-connecting ADB to $candidate..." -ForegroundColor Yellow
          & $adb connect $candidate | Out-Null
          $check = (& $adb devices) | Select-String "\tdevice$"
          if ($check) {
            $DeviceSerial = $candidate
            break
          }
        }
      }
    }
    $adbArgs = @()
    if ($DeviceSerial) { $adbArgs += @('-s', $DeviceSerial) }
    Write-Host "Installing $ApkOutName via ADB..." -ForegroundColor Cyan
    & $adb @adbArgs install -r $outApk
    if ($LASTEXITCODE -ne 0) { throw "adb install failed with exit code $LASTEXITCODE" }
    & $adb @adbArgs shell am start -n "$AppId/.MainActivity"
    Write-Host "Launched $AppId on device!" -ForegroundColor Green
  }
} finally {
  Pop-Location
}

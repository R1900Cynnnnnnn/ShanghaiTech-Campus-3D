$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

$previewUrl = 'http://localhost:4173'
$distIndex = Join-Path $projectRoot 'dist\index.html'

function Test-ServerReady {
  param([string]$Url)
  try {
    $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
    return ($resp.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Find-BrowserExecutable {
  $candidates = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LocalAppData 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:LocalAppData 'Microsoft\Edge\Application\msedge.exe')
  )

  foreach ($path in $candidates) {
    if ($path -and (Test-Path -LiteralPath $path)) {
      return $path
    }
  }

  foreach ($cmdName in @('chrome.exe', 'msedge.exe')) {
    $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source)) {
      return $cmd.Source
    }
  }

  return $null
}

if (-not (Test-Path -LiteralPath $distIndex)) {
  Write-Host '[GPU Launcher] dist/index.html not found. Running npm run build...'
  npm run build
  if ($LASTEXITCODE -ne 0) {
    throw "npm run build failed with exit code $LASTEXITCODE"
  }
}

$previewProc = $null
if (-not (Test-ServerReady -Url $previewUrl)) {
  Write-Host '[GPU Launcher] Starting Vite preview server on http://localhost:4173 ...'
  $viteBin = Join-Path $projectRoot 'node_modules\vite\bin\vite.js'
  if (Test-Path -LiteralPath $viteBin) {
    $previewProc = Start-Process -FilePath 'node.exe' `
      -ArgumentList "`"$viteBin`"", 'preview', '--port', '4173', '--strictPort' `
      -WorkingDirectory $projectRoot `
      -WindowStyle Minimized `
      -PassThru
  } else {
    $previewProc = Start-Process -FilePath 'cmd.exe' `
      -ArgumentList '/c', 'npx vite preview --port 4173 --strictPort' `
      -WorkingDirectory $projectRoot `
      -WindowStyle Minimized `
      -PassThru
  }

  $deadline = (Get-Date).AddSeconds(30)
  $ready = $false
  while ((Get-Date) -lt $deadline) {
    if (Test-ServerReady -Url $previewUrl) {
      $ready = $true
      break
    }
    if ($previewProc -and $previewProc.HasExited) {
      throw "Vite preview server exited unexpectedly with code $($previewProc.ExitCode)."
    }
    Start-Sleep -Milliseconds 350
  }

  if (-not $ready) {
    throw "Timed out waiting for $previewUrl to become reachable."
  }
} else {
  Write-Host '[GPU Launcher] Reusing running server at http://localhost:4173'
}

$browserExe = Find-BrowserExecutable
if (-not $browserExe) {
  throw 'Could not locate Chrome (chrome.exe) or Microsoft Edge (msedge.exe).'
}

$gpuProfileDir = Join-Path $env:LOCALAPPDATA 'Temp\shanghaitech-gpu-profile'
if (-not (Test-Path -LiteralPath $gpuProfileDir)) {
  New-Item -ItemType Directory -Path $gpuProfileDir -Force | Out-Null
}

$browserArgs = @(
  "--user-data-dir=`"$gpuProfileDir`"",
  '--no-first-run',
  '--no-default-browser-check',
  '--force_high_performance_gpu',
  '--use-gl=angle',
  '--use-angle=d3d11',
  '--ignore-gpu-blocklist',
  '--enable-webgl',
  $previewUrl
)

Write-Host "[GPU Launcher] Launching discrete-GPU browser: $browserExe"
Write-Host "[GPU Launcher] Scoped profile: $gpuProfileDir"
Start-Process -FilePath $browserExe -ArgumentList $browserArgs | Out-Null
Write-Host "[GPU Launcher] Opened $previewUrl with discrete GPU flags."

$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
dotnet build Hfm.csproj -c Release
if($LASTEXITCODE){throw 'Build failed'}
npm pack pretendard@1.3.9 --ignore-scripts --silent
if($LASTEXITCODE){throw "Font package unavailable"}
tar -xf pretendard-1.3.9.tgz
$pkg=Join-Path $PSScriptRoot "package"
Get-ChildItem $pkg -Recurse -File | Where-Object { $_.Name -match "^(LICENSE|OFL|Pretendard-Regular)" } | ForEach-Object { Write-Host $_.FullName }
Copy-Item (Get-ChildItem $pkg -Recurse -Filter "Pretendard-Regular.otf" | Select-Object -First 1).FullName "Pretendard-Regular.otf"
Copy-Item (Get-ChildItem $pkg -Recurse -File | Where-Object { $_.Name -match "^(LICENSE|OFL)" } | Select-Object -First 1).FullName "OFL.txt"
$iscc="${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if(!(Test-Path $iscc)){choco install innosetup --yes --no-progress}
& $iscc Hfm.iss
if($LASTEXITCODE){throw 'Setup compile failed'}
if($env:GITHUB_ACTIONS -ne 'true'){return}
npm install --no-save --ignore-scripts --prefix "$env:RUNNER_TEMP\fixtures" @electric-sql/pglite@0.3.14
if($LASTEXITCODE){throw 'fixture dependency failed'}
$env:NODE_PATH="$env:RUNNER_TEMP\fixtures\node_modules"
$service=Start-Process node -ArgumentList 'isolated.cjs' -NoNewWindow -PassThru
try {
  foreach($i in 1..60){
    if($service.HasExited){throw 'Fixture failed'}
    try{if((Invoke-RestMethod http://127.0.0.1:18467/ready).ok){break}}catch{}
    Start-Sleep 1
  }
  $dir="$env:RUNNER_TEMP\InstalledHTS"
  $setup=(Get-ChildItem out/*.exe)[0].FullName
  Write-Host "SHA256" (Get-FileHash $setup).Hash
  $p=Start-Process $setup -ArgumentList "/VERYSILENT /NORESTART /SUPPRESSMSGBOXES /DIR=`"$dir`"" -Wait -PassThru
  if($p.ExitCode){throw "Installer failed $($p.ExitCode)"}
  if((Get-FileHash "$dir\HfmTerminal.exe").Hash -ne (Get-FileHash 'bin/Release/net48/HfmTerminal.exe').Hash){throw 'Binary mismatch'}
  Write-Host 'PASS Installed binary verified'
  foreach($flags in @("--isolated-check","--isolated-check --resume")){
  $app=Start-Process "$dir\HfmTerminal.exe" -ArgumentList $flags -PassThru
  if(!$app.WaitForExit(90000)){$app.Kill();throw 'HTS timeout'}
  Get-Content "$env:TEMP\hfm-verify.txt"
  if($app.ExitCode){throw "HTS verification failed $($app.ExitCode)"}
  }
  $p=Start-Process "$dir\unins000.exe" -ArgumentList '/VERYSILENT /NORESTART' -Wait -PassThru
  if($p.ExitCode -or (Test-Path "$dir\HfmTerminal.exe")){throw 'Uninstall failed'}
  Write-Host 'PASS Removed installed HTS'
} finally {if(!$service.HasExited){$service.Kill()}}
Copy-Item "$env:TEMP/desk.png" "out/desk.png"

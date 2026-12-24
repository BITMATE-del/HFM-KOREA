$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
dotnet build Hfm.csproj -c Release
if($LASTEXITCODE){throw 'Build failed'}
$exe=Resolve-Path 'bin/Release/net48/HfmTerminal.exe'
$p=Start-Process $exe -ArgumentList '--check' -PassThru -Wait
if($p.ExitCode){throw 'Smoke test failed'}
$iscc="${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if(!(Test-Path $iscc)){choco install innosetup --yes --no-progress}
& $iscc Hfm.iss
if($LASTEXITCODE){throw 'Setup compile failed'}

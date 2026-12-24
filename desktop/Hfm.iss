[Setup]
AppId=HfmTerminal
AppName=HFM Futures Terminal
AppVersion=1.0.0
DefaultDirName={localappdata}\HfmTerminal
ArchitecturesAllowed=x64compatible
PrivilegesRequired=lowest
OutputDir=out
OutputBaseFilename=HFM-HTS-Setup-1.0.0-x64
MinVersion=10.0
[Files]
Source: "bin\Release\net48\HfmTerminal.exe"; DestDir: "{app}"; Flags: ignoreversion
[Icons]
Name: "{userprograms}\HFM Futures"; Filename: "{app}\HfmTerminal.exe"
Name: "{userdesktop}\HFM Futures"; Filename: "{app}\HfmTerminal.exe"

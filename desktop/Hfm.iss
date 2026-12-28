[Setup]
AppId=HfmTerminal
AppName=HFM Futures Terminal
AppVersion=2.0.1
DefaultDirName={localappdata}\HfmTerminal
ArchitecturesAllowed=x64compatible
PrivilegesRequired=lowest
OutputDir=out
OutputBaseFilename=HFM-HTS-Setup-2.0.1-x64
MinVersion=10.0
[Files]
Source: "bin\Release\net48\HfmTerminal.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "Pretendard-Regular.otf"; DestDir: "{app}"; Flags: ignoreversion
Source: "OFL.txt"; DestDir: "{app}"; Flags: ignoreversion
[Icons]
Name: "{userprograms}\HFM Futures"; Filename: "{app}\HfmTerminal.exe"
Name: "{userdesktop}\HFM Futures"; Filename: "{app}\HfmTerminal.exe"

from pathlib import Path
import subprocess as sp
def run(*args):sp.run(args,check=True)
with open("payload.h","w") as h:
 for name,p in [('source','Terminal.cs'),('manifest','app.manifest')]:
  b=(Path("../desktop")/p).read_bytes()
  print("static const unsigned char "+name+"[]={"+','.join(map(str,b))+"};",file=h)
libs=[]
for lib,names in [('kernel32','CreateFileW WriteFile CloseHandle CreateProcessW GetWindowsDirectoryW GetLastError WaitForSingleObject GetExitCodeProcess ExitProcess CreateDirectoryW'),('user32','MessageBoxW'),('shell32','SHGetFolderPathW ShellExecuteW')]:
 Path('api.def').write_text('LIBRARY '+lib+'.dll\nEXPORTS\n'+names.replace(' ','\n')+'\n')
 Path('api.s').write_text(''.join('.globl '+n+'\n'+n+': ret\n' for n in names.split()))
 run('as','api.s','-o','api.o')
 run('objcopy','-O','pe-x86-64','api.o','api.obj')
 run('ld','-mi386pep','--dll','--out-implib',lib+'.a','api.def','api.obj','-o','exports.tmp')
 libs.append(lib+'.a')
run('gcc','-Os','-mabi=ms','-fshort-wchar','-ffreestanding','-mno-red-zone','-fno-asynchronous-unwind-tables','-fpie','-fno-stack-protector','-c','setup.c','-o','setup.o')
run('objcopy','-O','pe-x86-64','-R','.comment','setup.o','setup.obj')
exec(Path("fix.py").read_text())
run('ld','-mi386pep','--subsystem','windows','--image-base','0x400000','--dynamicbase','--nxcompat','--entry','entry','-s','-o','../HFM-HTS-Setup-0.5.0-x64.exe','setup.obj',*libs)

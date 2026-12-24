// User-local, interactive, offline Windows build and setup. No network operations.
typedef unsigned int u32;
typedef unsigned short W;
typedef void *H;
typedef struct {u32 size; W *reserved,*desktop,*title; u32 x,y,w,h,cols,rows,fill,flags; W show,pad; unsigned char *ext; H in,out,err;} Startup;
typedef struct {H proc,thread;u32 pid,tid;} Process;
extern int MessageBoxW(H,const W*,const W*,u32),SHGetFolderPathW(H,int,H,u32,W*);
extern u32 GetWindowsDirectoryW(W*,u32),GetLastError(void),WaitForSingleObject(H,u32);
extern int CreateDirectoryW(const W*,H),CloseHandle(H),WriteFile(H,const void*,u32,u32*,H),GetExitCodeProcess(H,u32*);
extern int CreateProcessW(const W*,W*,H,H,int,u32,H,const W*,Startup*,Process*);
extern H CreateFileW(const W*,u32,u32,H,u32,u32,H),ShellExecuteW(H,const W*,const W*,const W*,const W*,int);
extern void ExitProcess(u32) __attribute__((noreturn));
#include "payload.h"
static W folder[1024],framework[1024],exe[1024],file[1024],args[4096],compiler[1024];
static Startup startup;
static Process child;
static const W title[]=L"HFM Futures   |   0.5.0 Beta";
static void fail(const W* msg){MessageBoxW(0,msg,title,16);ExitProcess(1);}
static void append(W *dst,const W *value){while(*dst)dst++;while(*value)*dst++=*value++;*dst=0;}
static void save(const W *name,const unsigned char *bytes,u32 size){
 file[0]=0;append(file,folder);append(file,name);
 H h=CreateFileW(file,0x40000000,0,0,2,128,0);
 if(h==(H)-1)fail(L"설치 폴더에 파일을 쓸 수 없습니다.");
 u32 wrote=0;int ok=WriteFile(h,bytes,size,&wrote,0);CloseHandle(h);
 if(!ok||wrote!=size)fail(L"설치 파일 쓰기 실패");
}
void entry(void){
 if(MessageBoxW(0,L"HFM 해외선물 HTS 64비트 테스트판\n\n설치 위치  %LOCALAPPDATA%\\HfmTerminal\\Beta050\nWindows .NET Framework 4.8 컴파일러로 포함된 C# 소스를 빌드합니다.\n동일 버전 재설치 시 프로그램 파일을 덮어씁니다.\n실행 후 내부 모의 주문은 운영 계좌에 반영됩니다.\n\n설치를 진행할까요?",title,0x124)!=6)ExitProcess(0);
 if(SHGetFolderPathW(0,28,0,0,folder)!=0)fail(L"로컬 앱 폴더를 찾지 못했습니다.");
 append(folder,L"\\HfmTerminal");
 if(!CreateDirectoryW(folder,0)&&GetLastError()!=183)fail(L"설치 경로 생성 실패");
 append(folder,L"\\Beta050");
 if(!CreateDirectoryW(folder,0)&&GetLastError()!=183)fail(L"설치 경로 생성 실패");
 u32 len=GetWindowsDirectoryW(framework,260);if(!len||len>=260)fail(L"Windows 경로 확인 실패");
 append(framework,L"\\Microsoft.NET\\Framework64\\v4.0.30319");
 append(compiler,framework);append(compiler,L"\\csc.exe");
 save(L"\\Terminal.cs",source,sizeof source);
 save(L"\\app.manifest",manifest,sizeof manifest);
 append(args,L"\"");append(args,compiler);append(args,L"\" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /out:HfmTerminal.exe /win32manifest:app.manifest /lib:\"");
 append(args,framework);append(args,L"\\WPF\" /reference:PresentationCore.dll,PresentationFramework.dll,WindowsBase.dll,System.Xaml.dll,System.Net.Http.dll,System.Web.Extensions.dll,System.Core.dll,System.dll,System.Xml.dll Terminal.cs");
 startup.size=sizeof startup;
 if(!CreateProcessW(compiler,args,0,0,0,0,0,folder,&startup,&child))fail(L"Windows .NET Framework 4.8이 필요합니다.");
 u32 result=1;
 WaitForSingleObject(child.proc,0xffffffff);GetExitCodeProcess(child.proc,&result);CloseHandle(child.proc);CloseHandle(child.thread);
 if(result)fail(L"HTS 컴파일 실패. 설치 폴더의 Terminal.cs와 .NET Framework 4.8 환경을 확인해 주세요.");
 append(exe,folder);append(exe,L"\\HfmTerminal.exe");
 MessageBoxW(0,L"설치 완료\n열리는 폴더에서 HfmTerminal.exe를 실행하세요.\n제거하려면 프로그램 종료 후 Beta050 폴더를 삭제하세요.",title,64);
 ShellExecuteW(0,L"open",folder,0,0,1);
 ExitProcess(0);
}

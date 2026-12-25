using System;
using System.Net.Http;
using System.IO;
using System.Windows;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Linq;
using System.Security.Cryptography.X509Certificates;
using System.Reflection;
partial class Terminal {
 readonly SortedDictionary<long,Bar> daily=new SortedDictionary<long,Bar>();
 static long GroupStamp(long stamp,bool month){
 var date=DateTimeOffset.FromUnixTimeSeconds(stamp).UtcDateTime.Date;
 var group=month?new DateTime(date.Year,date.Month,1,0,0,0,DateTimeKind.Utc):date.AddDays(-((int)date.DayOfWeek+6)%7);
 return new DateTimeOffset(group).ToUnixTimeSeconds();
 }
 void CalendarBars(){
 var data=new SortedDictionary<long,Bar>();
 foreach(var pair in daily){
 long t=GroupStamp(pair.Key,Tf=="month");
 if(!data.ContainsKey(t))data[t]=pair.Value.Copy();else data[t].Add(pair.Value,pair.Key);
 }
 chart.Data=data;
 }
 async Task MicroBars(int g){
 var resp=await Api("/api/futures/chart-trades?product="+Code);
 if(g!=generation)return;
 if(S(resp,"product")!=Code||S(resp,"source")!="MASSIVE_FUTURES_TRADES"||S(resp,"contract")=="")throw new Exception();
 var data=new SortedDictionary<long,Bar>();long last=0;
 foreach(var item in Rows(resp,"trades")){
 long ms=(long)N(item,"timestamp"),stamp=Tf=="tick"?Math.Max(last+1,ms*1000):ms/1000;last=stamp;
 var b=new Bar((double)N(item,"price"),(double)N(item,"size"));
 if(data.ContainsKey(stamp))data[stamp].Add(b,ms);else data[stamp]=b;
 }
 contract=S(resp,"contract");chart.Data=data;chart.TickMode=Tf=="tick";chart.InvalidateVisual();
 hint.Text=contract+"   최근 표본 "+data.Count+"봉"+((bool)resp["delayed"]?" · 지연":"");
 }
 static bool SignedBy(string exe,string thumb){
 var system=Environment.GetFolderPath(Environment.SpecialFolder.System);
 var info=new ProcessStartInfo(Path.Combine(system,@"WindowsPowerShell\v1.0\powershell.exe"),"-NoProfile -NonInteractive -Command \"$s=Get-AuthenticodeSignature -LiteralPath $env:HFM_SETUP_FILE; if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Thumbprint -eq $env:HFM_SETUP_SIGNER){exit 0};exit 1\""){UseShellExecute=false,CreateNoWindow=true};
 info.EnvironmentVariables["HFM_SETUP_FILE"]=exe;info.EnvironmentVariables["HFM_SETUP_SIGNER"]=thumb;
 using(var p=Process.Start(info)){return p.WaitForExit(20000)&&p.ExitCode==0;}
 }
 async Task Updates(){
 if(isolated)return;
 
 try{
 var ver=await Api("/api/hts/release");
 if(!(bool)ver["available"])return;
 var current=Assembly.GetExecutingAssembly();
 if(new Version(S(ver,"version"))<=current.GetName().Version)return;
 if(S(ver,"channel")=="download"){
 var next=new Version(S(ver,"version"));
 var downloads=Path.Combine(Dir,"Downloads");Directory.CreateDirectory(downloads);
 var dest=Path.Combine(downloads,"HFM-HTS-"+next+"-x64.exe");
 if(!File.Exists(dest)){
 using(var http=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false}){MaxResponseContentBufferSize=33554432,Timeout=TimeSpan.FromSeconds(60)}){
 var payload=await http.GetByteArrayAsync("https://hfm-ft.com/hts/download");
 using(var sha=SHA256.Create()){
 if(!string.Equals(BitConverter.ToString(sha.ComputeHash(payload)).Replace("-",""),S(ver,"sha256"),StringComparison.OrdinalIgnoreCase))return;}
 var tmp=dest+"."+Guid.NewGuid().ToString("N")+".tmp";File.WriteAllBytes(tmp,payload);File.Move(tmp,dest);
 }}
 if(!dead&&owner==""&&MessageBox.Show("새 버전 "+next+" 다운로드 완료. 설치 파일 폴더를 열까요?","HTS",MessageBoxButton.YesNo)==MessageBoxResult.Yes)Process.Start(new ProcessStartInfo(downloads){UseShellExecute=true});
 return;
 }
 var thumb=new X509Certificate2(X509Certificate.CreateFromSignedFile(current.Location)).Thumbprint;
 if(!await Task.Run(()=>SignedBy(current.Location,thumb)))return;
 var link=new Uri(S(ver,"url"));
 if(link.Scheme!="https"||link.Host!="github.com"||!link.AbsolutePath.StartsWith("/BITMATE-del/HFM-KOREA/releases/download/"))return;
 using(var http=new HttpClient{MaxResponseContentBufferSize=33554432,Timeout=TimeSpan.FromSeconds(60)}){
 byte[] bytes=await http.GetByteArrayAsync(link);
 using(var sha=SHA256.Create()){
 if(!string.Equals(BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-",""),S(ver,"sha256"),StringComparison.OrdinalIgnoreCase))return;}
 var file=Path.Combine(Dir,"Update-"+Guid.NewGuid().ToString("N")+".exe");
 File.WriteAllBytes(file,bytes);
 if(!await Task.Run(()=>SignedBy(file,thumb))){File.Delete(file);return;}
 if(dead||owner!=""||sending||unresolved!=""){File.Delete(file);return;}
 if(MessageBox.Show("서명 확인 완료 · "+S(ver,"version")+" 버전을 설치할까요?","HTS 업데이트",MessageBoxButton.YesNo)==MessageBoxResult.Yes&&owner==""&&!sending){
 Process.Start(new ProcessStartInfo(file){UseShellExecute=false});Close();
 }else File.Delete(file);
 }
 }catch{Debug.WriteLine("Update deferred");}
 }
}

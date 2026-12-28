using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using System.Linq;
using System.Globalization;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using Dict=System.Collections.Generic.Dictionary<string,object>;
using Timer=System.Windows.Threading.DispatcherTimer;

partial class Terminal:Window {
 static readonly string[] Symbols={"NQ","MNQ","ES","MES","GC","MGC","CL"};
 static readonly int[] Multipliers={20,2,50,5,100,10,1000};
 static readonly string[] Periods={"1min","5min","15min","1hour","1session","week","month","second","tick"};
 static readonly CultureInfo Inv=CultureInfo.InvariantCulture;
 static readonly JavaScriptSerializer Json=new JavaScriptSerializer{MaxJsonLength=8388608};
 static readonly string Dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"HfmTerminal");
 string Pref{get{return Path.Combine(Dir,"layout-"+owner+".txt");}}
 readonly Timer clock=new Timer{Interval=TimeSpan.FromSeconds(1)};
 readonly HttpClient client=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=true,CookieContainer=new CookieContainer()}){BaseAddress=new Uri("https://hfm-ft.com"),Timeout=TimeSpan.FromSeconds(9)};
 static Brush B(string color){return (Brush)new BrushConverter().ConvertFromString(color);}
 static TextBlock Label(string value,int size=13,string ink="#dae4f5"){
 var block=new TextBlock{Text=value,Foreground=B(ink),FontSize=size,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(8,4,8,4)};return Tone(block,TextBlock.ForegroundProperty,ink=="#dae4f5"?"ink":"muted");}
 static Button Btn(string title,Action action,string bg="#294162"){
 var b=new Button{Content=title,Background=B(bg),Foreground=Brushes.White,BorderThickness=new Thickness(0),Padding=new Thickness(12,8,12,8),Margin=new Thickness(3),Cursor=Cursors.Hand};
 if(bg=="#294162"){b.ClearValue(BackgroundProperty);b.ClearValue(ForegroundProperty);}b.Click+=(s,e)=>action();return b;}
 static TextBox Input(string val,int w){return new TextBox{Text=val,Width=w,VerticalContentAlignment=VerticalAlignment.Center,Padding=new Thickness(6),Margin=new Thickness(3)};}
 static ComboBox Select(string[] values){return new ComboBox{ItemsSource=values,SelectedIndex=0,MinWidth=86,Margin=new Thickness(3),VerticalContentAlignment=VerticalAlignment.Center};}
 static StackPanel Row(params UIElement[] items){var p=new StackPanel{Orientation=Orientation.Horizontal};foreach(var x in items)p.Children.Add(x);return p;}
 static void Dock(DockPanel d,UIElement x,System.Windows.Controls.Dock side){DockPanel.SetDock(x,side);d.Children.Add(x);}
 static DataGrid Table(){var table=new DataGrid{IsReadOnly=true,CanUserAddRows=false,SelectionMode=DataGridSelectionMode.Single,HeadersVisibility=DataGridHeadersVisibility.Column,AutoGenerateColumns=true,GridLinesVisibility=DataGridGridLinesVisibility.Horizontal,HorizontalGridLinesBrush=B("#dae4ee"),RowHeight=28,ColumnHeaderHeight=30,AlternatingRowBackground=B("#edf3fa"),Background=B("#f5f8fc"),BorderThickness=new Thickness(0),FontSize=13};Tone(table,DataGrid.BackgroundProperty,"panel");Tone(table,DataGrid.RowBackgroundProperty,"panel");Tone(table,DataGrid.AlternatingRowBackgroundProperty,"base");Tone(table,DataGrid.HorizontalGridLinesBrushProperty,"edge");table.AutoGeneratingColumn+=(s,e)=>{if(e.Column is DataGridTextColumn c){var style=new Style(typeof(TextBlock));style.Setters.Add(new Setter(TextBlock.VerticalAlignmentProperty,VerticalAlignment.Center));if(e.PropertyType==typeof(decimal)||new[]{"청산호가","예상순손익","증거금","수수료","실현손익","체결가","지정가"}.Contains(e.PropertyName)){style.Setters.Add(new Setter(TextBlock.TextAlignmentProperty,TextAlignment.Right));style.Setters.Add(new Setter(TextBlock.FontFamilyProperty,new FontFamily("Consolas, Malgun Gothic")));}c.ElementStyle=style;}};return table;}
 static string S(Dict o,string k){return o.ContainsKey(k)?Convert.ToString(o[k],Inv):"";}
 static decimal N(Dict o,string k){return decimal.Parse(S(o,k),NumberStyles.Float,Inv);}
 static string Money(decimal d){return d.ToString("#,0.##",Inv);}
 static string Time(string iso){return DateTimeOffset.Parse(iso,Inv).ToOffset(TimeSpan.FromHours(9)).ToString("MM-dd HH:mm:ss");}
 static List<Dict> Rows(Dict o,string key){return ((System.Collections.IEnumerable)o[key]).Cast<Dict>().ToList();}
 readonly ComboBox symbol=Select(Symbols),period=Select(new[]{"1분","5분","15분","1시간","일봉","주봉","월봉","1초","틱"}),kind=Select(new[]{"시장가","지정가"});
 readonly TextBlock status=Label("계좌 확인 중",13,"#fbc46a"),cash=Label("예수금  —",15),book=Label("호가 대기",15),hint=Label("시세 확인 중"),notice=Label("F5 새로고침   ·   F6 포지션   ·   F7 주문   ·   휠 확대 / 드래그 이동",12);
 readonly DataGrid positions=Table(),orders=Table();
 readonly TextBox sl=Input("",92),tp=Input("",92);
 readonly TextBox qty=Input("1",82),limit=Input("",120);
 readonly Plot chart=new Plot();
 readonly TabControl tabs=new TabControl{Height=190};
 string bookContract="",owner="",contract="",snapshot="",quoted="",unresolved="";
 bool busy,sending,dead,quoteBusy,chartBusy;
 int generation,tick;
 DateTime verified=DateTime.MinValue,quoteAt=DateTime.MinValue;
 CancellationTokenSource stream=new CancellationTokenSource();
 decimal bid,ask;
 List<Dict> holdings=new List<Dict>(),history=new List<Dict>();
 string Code{get{return (string)symbol.SelectedItem;}}
 string Tf{get{return Periods[period.SelectedIndex];}}
 [STAThread] public static int Main(string[] args){
 if(!args.Contains("--isolated-check"))return Launch(args);
 try{return Launch(args);}catch(Exception err){File.AppendAllText(Path.Combine(Path.GetTempPath(),"hfm-verify.txt"),err.ToString());return 3;}
 }
 static int Launch(string[] args){
 ServicePointManager.DefaultConnectionLimit=12;
 ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
 var app=new Application();Palette(false);app.Resources.MergedDictionaries.Add((ResourceDictionary)System.Windows.Markup.XamlReader.Load(typeof(Terminal).Assembly.GetManifestResourceStream("Skin.xaml")));
 isolated=args.Contains("--isolated-check");restartCheck=isolated&&args.Contains("--resume");
 var win=new Terminal();
 if(args.Length==0)win.Loaded+=async(s,e)=>{Directory.CreateDirectory(Dir);await win.Updates();};
 if(isolated){win.client.BaseAddress=new Uri("http://127.0.0.1:18467");win.Loaded+=async(s,e)=>await win.Verify();}
 if(args.Contains("--check")){win.Desk();win.Show();win.UpdateLayout();win.Close();return 0;}
 return app.Run(win);}
 public Terminal(){
 Title="HFM KOREA    /    해외선물 HTS    ·    내부 모의체결    2.0.1";Width=540;Height=510;WindowStartupLocation=WindowStartupLocation.CenterScreen;
 Background=B("#0B0E14");FontFamily=new FontFamily(new Uri(AppDomain.CurrentDomain.BaseDirectory), "./#Pretendard, Pretendard, Malgun Gothic");UseLayoutRounding=true;FontSize=13;
 var id=Input("",320);var password=new PasswordBox{Width=320,Margin=new Thickness(3),Padding=new Thickness(6)};
 var msg=Label("hfm-ft.com   ·   외부 거래소 주문 없음",12,"#a4bada");
 var sign=Btn("로그인",()=>{},"#1556c9");sign.IsDefault=true;
 sign.Click+=async(s,e)=>{
 if(isolated||!sign.IsEnabled)return; sign.IsEnabled=false;
 try{msg.Text="인증 중";var auth=await Api("/api/auth/login",new{id=id.Text.Trim(),password=password.Password});
 owner=S((Dict)auth["user"],"id");if(owner==""||!owner.All(char.IsDigit))throw new Exception();password.Clear();Desk();Start();}
 catch(Exception ex){msg.Text="로그인 실패   "+Error(ex);password.Clear();sign.IsEnabled=true;}};
 var p=new StackPanel{Width=330,VerticalAlignment=VerticalAlignment.Center};
 foreach(var x in new UIElement[]{TxtUI("HFM    /    FUTURES",24,"accent"),TxtUI("TERMINAL    2.0     ·     내부 모의체결",13),msg,Label("회원 아이디"),id,Label("비밀번호"),password,sign})p.Children.Add(x);Content=new Border{Child=Card(p,24),VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Center};
 Closed+=(s,e)=>{dead=true;clock.Stop();stream.Cancel();client.Dispose();};
 }
 class ApiError:Exception{public ApiError(string m):base(m){}}
 static string Error(Exception e){return e is ApiError?e.Message:"연결 또는 응답 확인 필요";}
 async Task<Dict> Api(string path,object payload=null){
 using(var req=new HttpRequestMessage(payload==null?HttpMethod.Get:HttpMethod.Post,path)){
 if(payload!=null)req.Content=new StringContent(Json.Serialize(payload),System.Text.Encoding.UTF8,"application/json");
 using(var r=await client.SendAsync(req)){
 var x=Json.Deserialize<Dict>(await r.Content.ReadAsStringAsync());
 if(r.StatusCode==HttpStatusCode.Unauthorized){verified=DateTime.MinValue;throw new ApiError("인증 만료 · 다시 로그인하세요");}
 if(!r.IsSuccessStatusCode||x==null||x.ContainsKey("error"))throw new ApiError(x==null?"응답 오류":S(x,"error"));return x;}}}
 void Desk(){
 MinWidth=1030;MinHeight=710;Width=1260;Height=850;WindowState=WindowState.Maximized;
 try{if(isolated)throw new Exception();var a=File.ReadAllLines(Pref);symbol.SelectedItem=Symbols.First(x=>x==a[0]);period.SelectedIndex=Math.Max(0,Array.IndexOf(Periods,a[1]));tabs.Height=Math.Max(165,Math.Min(360,int.Parse(a[2])));}catch{}
 var root=new DockPanel{Margin=new Thickness(10)};
 limit.IsEnabled=false;kind.SelectionChanged+=(s,e)=>limit.IsEnabled=kind.SelectedIndex==1;
 CreateDesk(root);
 symbol.SelectionChanged+=(s,e)=>Change();period.SelectionChanged+=(s,e)=>Change();
 PreviewKeyDown+=(s,e)=>{if(e.Key==Key.F5)Refresh();if(e.Key==Key.F6)tabs.SelectedIndex=0;if(e.Key==Key.F7)Go("0402");};
 Closing+=(s,e)=>{if(isolated)return;if(sending){e.Cancel=true;return;}try{Directory.CreateDirectory(Dir);File.WriteAllLines(Pref,new[]{Code,Tf,((int)tabs.Height).ToString()});}catch{}};
 }
 string PendingFile{get{return Path.Combine(isolated?Path.GetTempPath():Dir,"pending-"+owner+".txt");}}
 void Start(){if(isolated)return;
 try{
 Directory.CreateDirectory(Dir);
 if(File.Exists(PendingFile)){unresolved=File.ReadAllText(PendingFile);if(unresolved=="")unresolved="미확인";notice.Text="직전 주문 결과 확인 필요 · 자동 재전송 중지   "+unresolved;tabs.SelectedIndex=1;}
 }catch{unresolved="저장소 오류";notice.Text="로컬 주문 상태 확인 실패";}
 clock.Tick+=(s,e)=>{if(dead)return;tick++;Quote();if(tick%2==0)Account();if(tick%4==0)FillGap();if(tick%30==0||period.SelectedIndex>=7&&tick%3==0)Bars(false);if(!Fresh())status.Text="계좌 확인 중 · 마지막 조회 기준";if(!Priced())book.Text="호가 지연 · 주문 정지";};clock.Start();Change();Account();}
 bool Fresh(){return !dead&&(DateTime.UtcNow-verified).TotalSeconds<8;}
 bool Priced(){return quoted==Code&&bookContract!=""&&bookContract==contract&&(DateTime.UtcNow-quoteAt).TotalSeconds<12&&(DateTime.UtcNow-quoteAt).TotalSeconds>=-1;}
 void Refresh(){if(!dead){Account();Quote();Bars(false);}}
 void Change(){generation++;lastTradeMs=0;quoteAt=DateTime.MinValue;samples.Clear();WatchRows();sl.Clear();tp.Clear();chart.Guards.Clear();chart.ClearLines();daily.Clear();chart.TickMode=Tf=="tick";cash.Text="계좌 및 선택 종목 갱신 중";stream.Cancel();stream=new CancellationTokenSource();contract=quoted="";limit.Clear();chart.Data=new SortedDictionary<long,Bar>();chart.Entries=new double[0];chart.Offset=0;chart.InvalidateVisual();book.Text="호가 대기";hint.Text="조회 중";snapshot="";Pulse();Quote();Bars(false);if(period.SelectedIndex<4)Live(generation,stream.Token);}
 void Older(){if(chart.Data.Count>0)Bars(true);}
 void Detach(){var copy=new Plot{Data=chart.Data,Entries=chart.Entries,TickMode=chart.TickMode,Study=chart.Study,Light=light};int g=generation;var w=new Window{Owner=this,Content=copy,Title=Code+"   "+Tf+"   /   분리 차트",Width=860,Height=560};var timer=new Timer{Interval=TimeSpan.FromSeconds(1)};timer.Tick+=(s,e)=>{if(g!=generation){copy.Bid=copy.Ask=0;copy.InvalidateVisual();w.Title="조회 시점 고정   /   "+w.Title;timer.Stop();return;}copy.Data=chart.Data;copy.Bid=Priced()?chart.Bid:0;copy.Ask=Priced()?chart.Ask:0;copy.Entries=chart.Entries;copy.InvalidateVisual();};timer.Start();w.Closed+=(s,e)=>timer.Stop();w.Show();}
 async void Account(){await ReadAccount();}
 public sealed class HoldingView:System.ComponentModel.INotifyPropertyChanged{
 public string 종목{get;set;} public string 방향{get;set;} public decimal 계약{get;set;} public decimal 평균단가{get;set;}
 public string 청산호가{get;private set;}="—"; public string 예상순손익{get;private set;}="—";
 public string 손절{get;set;} public string 익절{get;set;} public string 증거금{get;set;} public string 진입{get;set;} public string ID{get;set;}
 public event System.ComponentModel.PropertyChangedEventHandler PropertyChanged;
 public void Mark(decimal? price,int mult){
 string next=price.HasValue?Money(price.Value):"—";
 if(청산호가==next)return;
 청산호가=next;
 예상순손익=price.HasValue?(Math.Floor((price.Value-평균단가)*(방향=="매수"?1:-1)*mult*계약*1400+.5m)-1500*계약).ToString("+#,0;-#,0;0",Inv)+" 원":"—";
 PropertyChanged?.Invoke(this,new System.ComponentModel.PropertyChangedEventArgs("청산호가"));
 PropertyChanged?.Invoke(this,new System.ComponentModel.PropertyChangedEventArgs("예상순손익"));
 }
 }
 void MarkPositions(){
 if(!(positions.ItemsSource is HoldingView[] list))return;
 foreach(var item in list)item.Mark(Fresh()&&Priced()&&item.종목==Code&&item.진입!="기존"?(decimal?)(item.방향=="매수"?bid:ask):null,Multipliers[symbol.SelectedIndex]);
 }
 async Task ReadAccount(){
 if(busy||sending||dead)return;busy=true;
 try{
 var f=await Api("/api/futures/internal/state");
 var core=f;enhanced=S(f,"htsVersion")=="1";
 if(S(core,"accountId")!=owner||S(f,"accountId")!=owner||!(bool)f["executionEnabled"])throw new Exception();
 var rows=Rows(f,"positions");var trades=Rows(f,"orders");
 var balance=N((Dict)core["wallet"],"futuresBalance");
 var legacy=Rows(core,"legacy").Where(x=>S(x,"state")=="OPEN"&&S(x,"product")=="FUTURES").ToList();
 if(rows.Any(x=>S(x,"state")!="OPEN"||N(x,"qty")<=0||N(x,"entry")<=0||S(x,"id")==""))throw new Exception();
 decimal locked=rows.Sum(x=>N(x,"marginKrw"));
 var table=rows.Concat(legacy).Select(x=>new HoldingView{종목=S(x,"symbol"),방향=S(x,"side")=="BUY"?"매수":"매도",계약=N(x,"qty"),평균단가=N(x,"entry"),손절=S(x,"sl"),익절=S(x,"tp"),증거금=S(x,"marginKrw"),진입=S(x,"openedAt")==""?"기존":Time(S(x,"openedAt")) ,ID=S(x,"id")}).ToArray();
 var ledger=trades.Select(x=>new{처리시각=Time(S(x,"updatedAt")),종목=S(x,"symbol"),구분=S(x,"action")=="CLOSE"?"청산":"진입",방향=S(x,"side")=="BUY"?"매수":"매도",수량=N(x,"qty"),상태=S(x,"status"),지정가=S(x,"limitPrice"),체결가=S(x,"fillPrice"),수수료=S(x,"feeKrw"),실현손익=S(x,"realizedPnlKrw"),ID=S(x,"id")}).ToArray();
 string key=Json.Serialize(table)+Json.Serialize(ledger);
 if(key!=snapshot){
 var saved=positions.SelectedItem as HoldingView;
 positions.ItemsSource=table;if(saved!=null)positions.SelectedItem=table.FirstOrDefault(z=>z.ID==saved.ID&&z.계약==saved.계약);
 orders.ItemsSource=ledger;ApplyFilter();snapshot=key;}
 if(!isolated&&history.Count>0){
 foreach(var t in trades.Where(t=>S(t,"status")=="FILLED"&&!history.Any(h=>S(h,"id")==S(t,"id")&&S(h,"status")=="FILLED")).Take(1))
 notice.Text="체결   "+S(t,"symbol")+"  "+S(t,"side")+"  "+S(t,"qty")+"계약   "+S(t,"fillPrice");}
 holdings=rows;history=trades;
 var selected=rows.Where(x=>S(x,"symbol")==Code).ToArray();
 chart.Entries=selected.Select(x=>(double)N(x,"entry")).ToArray();chart.InvalidateVisual();
 string pnl=Priced()?Money(selected.Sum(x=>Math.Floor(((S(x,"side")=="BUY"?bid-N(x,"entry"):N(x,"entry")-ask)*Multipliers[symbol.SelectedIndex]*N(x,"qty")*1400)+0.5m)-1500*N(x,"qty"))):"—";
 cash.Text="예수금   "+Money(balance)+" 원      내부 증거금   "+Money(locked)+" 원       보유   "+table.Length+"건       "+Code+" 예상 순손익   "+pnl+" 원";
 verified=lastGood=DateTime.UtcNow;funds=legacy.Count==0&&f.ContainsKey("pendingKrw")?(decimal?)(balance-locked-N(f,"pendingKrw")):null;Pulse();SyncGuards();status.Text=!enhanced?"호환 서버 대기 · 조회 전용":"계좌 정상   "+DateTime.Now.ToString("HH:mm:ss");
 }catch(Exception ex){verified=DateTime.MinValue;status.Text="갱신 지연 · 마지막 조회 기준   "+Error(ex);}
 finally{busy=false;}}
 async void Quote(){await ReadQuote();}
 async Task ReadQuote(){
 if(quoteBusy||dead)return;quoteBusy=true;var g=generation;
 try{var q=await Api("/api/futures/top-of-book?product="+Code);
 if(g!=generation)return;
 if(!(bool)q["available"]||S(q,"product")!=Code||N(q,"ageSeconds")>=12)throw new Exception();
 var stamp=DateTimeOffset.Parse(S(q,"asOf"),Inv).UtcDateTime;if(quoted==Code&&bookContract==S(q,"contract")&&stamp<quoteAt)return;
 bid=N((Dict)q["bid"],"price");ask=N((Dict)q["ask"],"price");
 if(bid<=0||ask<bid)throw new Exception();
 quoteAt=DateTimeOffset.Parse(S(q,"asOf"),Inv).UtcDateTime;quoted=Code;bookContract=S(q,"contract");
 CheckPrice();BookView(q);Pulse();book.Text=Priced()?"매도 "+ask+"\n매수 "+bid:"지연 · 주문 정지";
 }catch{if(g==generation){quoted="";Pulse();book.Text="호가 지연 · 주문 정지";}}
 finally{quoteBusy=false;if(g!=generation&&!dead)Quote();}}
 async void Bars(bool older){await LoadBars(older);}
 async Task LoadBars(bool older){
 if(chartBusy||dead)return;chartBusy=true;var g=generation;
 try{
 if(period.SelectedIndex>=7){await MicroBars(g);return;}
 bool calendar=Tf=="week"||Tf=="month";
 string bucket=calendar?"1session":Tf;
 var path="/api/futures/market?product="+Code+"&period="+bucket;
 if(older)path+="&before="+(calendar?daily.First().Key:chart.Data.First().Key)+"&contract="+Uri.EscapeDataString(contract);
 var r=await Api(path);if(g!=generation)return;
 var next=S(r,"contract");if(next.Length==0||S(r,"product")!=Code||S(r,"period")!=bucket)throw new Exception();
 if(next!=contract){if(older)throw new Exception();lastTradeMs=0;contract=next;daily.Clear();chart.Data=new SortedDictionary<long,Bar>();}
 var candles=Rows(r,"candles");
 foreach(var x in candles){var t=(long)N(x,"time");var source=calendar?daily:chart.Data;if(older&&source.ContainsKey(t))continue;
 var fresh=new Bar(x);
 if(!calendar&&period.SelectedIndex<4&&source.TryGetValue(t,out var live)&&live.Seen>0&&t==source.Last().Key&&t+Bucket()>DateTimeOffset.UtcNow.ToUnixTimeSeconds()-3){
 live.H=Math.Max(live.H,fresh.H);live.L=Math.Min(live.L,fresh.L);live.V=Math.Max(live.V,fresh.V);
 }else source[t]=fresh;}if(calendar)CalendarBars();
 hint.Text=contract+"   ·   "+chart.Data.Count+"봉   "+(candles.Count==0?"추가 데이터 없음":"");
 chart.InvalidateVisual();
 }catch{if(g==generation)hint.Text="차트 지연 · 다시 조회 중";}
 finally{chartBusy=false;if(g!=generation&&!dead)Bars(false);}}
 async void Live(int g,CancellationToken token){
 while(g==generation&&!dead){
 try{
 using(var r=await client.GetAsync("/api/futures/live?product="+Code,HttpCompletionOption.ResponseHeadersRead,token))
 using(token.Register(()=>r.Dispose()))
 using(var reader=new StreamReader(await r.Content.ReadAsStreamAsync())){
 r.EnsureSuccessStatusCode();string line;
 while((line=await reader.ReadLineAsync())!=null){
 if(g!=generation||dead)return;
 if(!line.StartsWith("data: ")||Tf=="1session"||chart.Data.Count==0)continue;
 var x=Json.Deserialize<Dict>(line.Substring(6));
 if(S(x,"source")!="MASSIVE_FUTURES_AGG_1SEC"||S(x,"product")!=Code||S(x,"contract")!=contract)continue;
 long sec=(long)N(x,"timestamp")/1000;
 AcceptTrade(sec,new Bar(x),sec*1000);
 }}}
 catch{}if(!token.IsCancellationRequested)await Task.Delay(3500);
 }}
 long lastTradeMs;
 bool gapBusy;
 int Bucket()=>new[]{60,300,900,3600}[period.SelectedIndex];
 void AcceptTrade(long sec,Bar data,long ms){
 if(period.SelectedIndex>=4||chart.Data.Count==0||ms<=lastTradeMs)return;
 long step=Bucket(),t=sec-sec%step;
 var last=chart.Data.Last();if(t<last.Key)return;
 if(t==last.Key)last.Value.Add(data,sec);else{data.Seen=sec;chart.Data[t]=data;}
 lastTradeMs=ms;ShowPrices();chart.InvalidateVisual();
 }
 async void FillGap(){
 if(gapBusy||dead||period.SelectedIndex>=4||chart.Data.Count==0||DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()-lastTradeMs<3500)return;
 int g=generation;gapBusy=true;
 try{
 var response=await Api("/api/futures/chart-trades?product="+Code);
 if(dead||g!=generation||S(response,"product")!=Code||S(response,"contract")!=contract||S(response,"source")!="MASSIVE_FUTURES_TRADES"||(bool)response["delayed"])return;
 var trades=Rows(response,"trades");if(trades.Count==0)return;
 long newest=(long)N(trades.Last(),"timestamp");long age=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()-newest;
 if(age>12000||age< -1000)return;
 foreach(var group in trades.Where(x=>(long)N(x,"timestamp")>lastTradeMs&&(long)N(x,"timestamp")>=newest-12000).GroupBy(x=>(long)N(x,"timestamp")/1000)){
 Bar bar=null;foreach(var x in group){var v=new Bar((double)N(x,"price"),0);if(bar==null)bar=v;else bar.Add(v,group.Key);}
 AcceptTrade(group.Key,bar,(long)N(group.Last(),"timestamp"));
 }
 }catch{}finally{gapBusy=false;}
 }
 void ShowPrices(){
 long age=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()-lastTradeMs;
 string role=period.SelectedIndex>=4&&period.SelectedIndex<7?"봉 종가":period.SelectedIndex>=7?"체결 표본":lastTradeMs==0?"최근 봉":age>12000?"체결 지연":"체결";
 headPrice.Text=Code+"  "+role+"  "+(chart.Data.Count==0?"—":chart.Data.Last().Value.C.ToString("#,0.00",Inv));
 bool ok=Priced()&&offer.IsEnabled;
 chart.Bid=ok?(double)bid:0;chart.Ask=ok?(double)ask:0;
 bidText.Text=ok?"매수 "+Money(bid):"";
 askText.Text=ok?"매도 "+Money(ask):quoted==Code&&contract!=""&&bookContract!=contract?"월물 불일치 · 주문 정지":"호가 대기";
 chart.InvalidateVisual();
 }
  void Review(){if(unresolved==""||!Fresh())return;
 if(MessageBox.Show("주문과 체결 내역을 대조했습니까? 자동 재전송하지 않습니다.\n"+unresolved,"확인 필요",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)==MessageBoxResult.Yes){try{File.Delete(PendingFile);}catch{notice.Text="잠금 저장 파일 확인 필요";return;}unresolved="";notice.Text="잠금 해제 · 자동 재주문 없음";}}
 async void Trade(string action){await Place(action);}
 async Task Place(string action){
 if(sending||dead)return;
 if(!enhanced||!Fresh()||unresolved!=""){notice.Text="계좌 상태 및 이전 주문 결과를 먼저 확인하세요.";return;}
 string code=Code,side=action,id="",key=Guid.NewGuid().ToString(),type=kind.SelectedIndex==0?"MARKET":"LIMIT";
 int? expected=null;bool partialExit=action=="PARTIAL";bool close=partialExit||action=="CLOSE",cancel=action=="CANCEL";int n;decimal? price=null;
 if(close||cancel){
 var grid=close?positions:orders;var item=grid.SelectedItem;
 if(item==null||tabs.SelectedIndex!=(close?0:1)){notice.Text="해당 탭에서 행을 먼저 선택하세요.";return;}
 id=(string)item.GetType().GetProperty("ID").GetValue(item,null);
 var record=(close?holdings:history).FirstOrDefault(x=>S(x,"id")==id);
 if(record==null||(cancel&&S(record,"status")!="HELD")){notice.Text="처리 가능한 항목이 아닙니다.";return;}
 code=S(record,"symbol");n=(int)N(record,"qty");side=close?(S(record,"side")=="BUY"?"SELL":"BUY"):S(record,"side");type="MARKET";
 if(close){expected=n;if(partialExit&&(!int.TryParse(qty.Text,out n)||n<1||n>=expected.Value)){notice.Text="보유 수량 미만의 부분청산 수량을 입력하세요.";return;}}
 if(close&&code!=Code){notice.Text="청산할 종목을 상단에서 선택하세요.";return;}
 }else{
 if(!int.TryParse(qty.Text,out n)||n<1||n>100){notice.Text="계약 수량은 1~100입니다.";return;}
 if(type=="LIMIT"){decimal v;decimal unit=code=="CL"?0.01m:code.EndsWith("GC")?0.1m:0.25m;
 if(!decimal.TryParse(limit.Text,NumberStyles.AllowDecimalPoint,Inv,out v)||v<=0||v%unit!=0){notice.Text="지정가 호가 단위   "+unit;return;}price=v;}}
 if(!cancel&&!Priced()){notice.Text="시세 지연으로 주문을 중지했습니다.";return;}
 string submittedContract=bookContract;string summary=code+" "+(cancel?"":submittedContract)+"   "+(cancel?"주문 취소":partialExit?"부분 청산":close?"전량 청산":"신규 진입")+"   "+(side=="BUY"?"매수":"매도")+"   "+n+"계약   "+(cancel?id:price.HasValue?price.ToString():"시장가");
 if(!isolated&&MessageBox.Show(summary+"\n내부 모의체결 · 주문을 진행할까요?","주문 확인",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes)return;
 if(busy||!Fresh()||(!cancel&&(!Priced()||code!=Code||submittedContract!=bookContract))){notice.Text="계좌 또는 호가 갱신 중입니다. 다시 확인하세요.";return;}
 try{
 using(var marker=new FileStream(PendingFile,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
 var bytes=System.Text.Encoding.UTF8.GetBytes(cancel?id:key);marker.Write(bytes,0,bytes.Length);marker.Flush(true);}
 }catch{notice.Text="다른 주문 확인 중 또는 로컬 기록 실패 · 주문 전송 중지";return;}
 sending=true;verified=DateTime.MinValue;notice.Text="처리 중   "+summary;
 try{
 var result=cancel?await Api("/api/futures/internal/cancel",new{id=id}):await Api("/api/futures/internal/order",new{action=close?"CLOSE":"OPEN",symbol=code,qty=n,side=side,requestKey=key,type=type,limitPrice=price,expectedQty=expected,contract=submittedContract,positionId=close?id:null});
 if(!(bool)result["ok"])throw new Exception();
 notice.Text=summary+"   "+(cancel?"취소 완료":S((Dict)result["order"],"status")+"   "+S((Dict)result["order"],"id"));
 File.Delete(PendingFile);
 }catch(Exception ex){unresolved=cancel?id:key;notice.Text="재전송 중지 · 주문 내역 확인   "+Error(ex)+"   "+unresolved;tabs.SelectedIndex=1;}
 finally{sending=false;await ReadAccount();}}
 public class Bar{
 public double O,H,L,C,V;public long Seen;
 public Bar Copy(){return (Bar)MemberwiseClone();}
 public Bar(double v,double size){O=C=L=H=v;V=size;}
 public Bar(Dict x){O=(double)N(x,"open");H=(double)N(x,"high");L=(double)N(x,"low");C=(double)N(x,"close");V=(double)N(x,"volume");}
 public void Add(Bar b,long sec){Seen=sec;C=b.C;H=Math.Max(H,b.H);L=Math.Min(L,b.L);V+=b.V;}}
 partial class Plot:FrameworkElement{
 public SortedDictionary<long,Bar> Data=new SortedDictionary<long,Bar>();
 public double[] Entries=new double[0];
 public double Bid,Ask;public int Offset,Modes=1,Study; public bool Light,TickMode;
 int count=100,origin;Point pointer=new Point(-1,-1),start;
 Brush Rise=>Light?B("#cc2941"):B("#ff6678"); Brush Fall=>Light?B("#155ecd"):B("#589bff"); Brush Muted=>Light?B("#4e6278"):B("#9db4d0");Brush Gold=>Light?B("#825400"):B("#ffca72"); Brush Mint=>Light?B("#00795e"):B("#54d8b4");
 public Plot(){
 ClipToBounds=true;Cursor=Cursors.Cross;
 MouseWheel+=(s,e)=>{count=Math.Max(20,Math.Min(450,count+(e.Delta<0?10:-10)));InvalidateVisual();};
 MouseLeftButtonDown+=(s,e)=>{if(BeginGuard(e.GetPosition(this)))return;start=e.GetPosition(this);if(ClickLine(start))return;origin=Offset;CaptureMouse();};
 MouseLeftButtonUp+=(s,e)=>{ReleaseMouseCapture();EndGuard(e.GetPosition(this));};
 MouseLeave+=(s,e)=>{pointer.X=-1;InvalidateVisual();};
 MouseMove+=(s,e)=>{pointer=e.GetPosition(this);if(IsMouseCaptured&&drag==null)Offset=Math.Max(0,Math.Min(Data.Count-10,origin+(int)((pointer.X-start.X)*count/Math.Max(1,ActualWidth-90))));InvalidateVisual();};}
 void Txt(DrawingContext d,string text,double x,double y,Brush b){d.DrawText(new FormattedText(text,Inv,System.Windows.FlowDirection.LeftToRight,new Typeface("Consolas"),12,b,VisualTreeHelper.GetDpi(this).PixelsPerDip),new Point(x,y));}
 protected override void OnRender(DrawingContext d){
 double w=ActualWidth-85,h=ActualHeight-58-(Study>0&&ActualHeight>260?66:0);
 d.DrawRectangle(Light?Brushes.White:B("#121722"),null,new Rect(0,0,ActualWidth,ActualHeight));
 if(w<120||h<80||Data.Count==0){Txt(d,"WAITING FOR DATA",20,20,Muted);return;}
 Offset=Math.Max(0,Math.Min(Offset,Data.Count-1));
 int end=Data.Count-Offset,begin=Math.Max(0,end-count);var list=Data.Skip(begin).Take(end-begin).ToArray();
 double dx=w/list.Length,max=list.Max(x=>x.Value.H),min=list.Min(x=>x.Value.L),vol=Math.Max(1,list.Max(x=>x.Value.V));
 double range=Math.Max(max-min,.01);min-=range*.06;max+=range*.06;
 Func<double,double> Y=v=>32+(max-v)/(max-min)*h*.79;
 var grid=new Pen(B(Light?"#d6e1ee":"#293142"),1);
 for(int i=0;i<6;i++){double v=min+(max-min)*i/5;d.DrawLine(grid,new Point(0,Y(v)),new Point(w,Y(v)));if(Offset!=0||Math.Abs(Y(v)-Y(list[list.Length-1].Value.C))>17)Txt(d,v.ToString("0.00"),w+6,Y(v)-7,Muted);}
 int selected=pointer.X>=0&&pointer.X<w?(int)(pointer.X/dx):list.Length-1;
 selected=Math.Min(selected,list.Length-1);var focus=list[selected].Value;
 Txt(d,"O "+focus.O+"   H "+focus.H+"   L "+focus.L+"   C "+focus.C+"   V "+focus.V+"    "+(Modes==0?"":Modes==1?"MA20":"MA20  BB20"),9,7,Muted);
 var points=new Point[3];var up=Rise;var down=Fall;
 for(int i=0;i<list.Length;i++){
 var b=list[i].Value;double x=(i+.5)*dx,bw=Math.Max(1,dx*.66);var ink=b.C>=b.O?up:down;
 d.DrawLine(new Pen(ink,1),new Point(x,Y(b.H)),new Point(x,Y(b.L)));
 d.DrawRectangle(ink,null,new Rect(x-bw/2,Math.Min(Y(b.C),Y(b.O)),bw,Math.Max(1,Math.Abs(Y(b.C)-Y(b.O)))));
 double vh=b.V/vol*h*.13;d.DrawRectangle(ink,null,new Rect(x-bw/2,h+28-vh,bw,vh));
 if(i%Math.Max(1,(int)Math.Ceiling(104/dx))==0&&x<w-80)Txt(d,DateTimeOffset.FromUnixTimeSeconds(TickMode?list[i].Key/1000000:list[i].Key).ToOffset(TimeSpan.FromHours(9)).ToString(TickMode?"HH:mm:ss":"MM/dd HH:mm"),x,h+34,Muted);
 if(Modes>0&&i>=19){
 double mean=0,sq=0;for(int k=i-19;k<=i;k++){var v=list[k].Value.C;mean+=v/20;sq+=v*v/20;}
 double band=2*Math.Sqrt(Math.Max(0,sq-mean*mean));
 for(int j=0;j<(Modes==1?1:3);j++){var p=new Point(x,Y(mean+(j==0?0:j==1?band:-band)));if(i>19)d.DrawLine(new Pen(j==0?Gold:Muted,1),points[j],p);points[j]=p;}}}
 DrawLines(d,list,Y,min,max,dx,w,h);Overlay(d,Y,min,max,w,h,list[selected].Key);
 foreach(double entry in Entries)if(entry>=min&&entry<=max){d.DrawLine(new Pen(Mint,1),new Point(0,Y(entry)),new Point(w,Y(entry)));Txt(d,"AVG "+entry,w-110,Y(entry)-16,Mint);}
 if(Study>0&&ActualHeight>260&&list.Length>35){
 var values=StudyValues(Data.Take(end).Select(x=>x.Value).ToArray(),Study).Skip(begin).ToArray();
 int first=Math.Max(0,Study==2?26-begin:14-begin);
 double lo=values.Skip(first).Min(),hi=values.Skip(first).Max();
 Func<int,Point> at=i=>new Point((i+.5)*dx,h+112-(values[i]-lo)*44/Math.Max(.00001,hi-lo));
 var pen=new Pen(Light?Brushes.DarkCyan:Mint,1.3);
 for(int i=first+1;i<values.Length;i++)d.DrawLine(pen,at(i-1),at(i));
 Txt(d,new[]{"","RSI","MACD","%K","ATR"}[Study],w+5,h+65,Muted);
 if(selected>=first)Txt(d,values[selected].ToString("0.00"),w+5,h+85,pen.Brush);
 }
 if(pointer.X>=0&&pointer.X<w&&pointer.Y>=30&&pointer.Y<h+29){
 var pen=new Pen(Muted,1){DashStyle=DashStyles.Dot};d.DrawLine(pen,new Point(pointer.X,28),new Point(pointer.X,h+29));d.DrawLine(pen,new Point(0,pointer.Y),new Point(w,pointer.Y));
 d.DrawRectangle(Light?B("#e0eaf4"):B("#293142"),null,new Rect(w,pointer.Y-9,84,19));Txt(d,(max-(pointer.Y-32)*(max-min)/(h*.79)).ToString("0.00"),w+6,pointer.Y-7,Gold);}
 }}
}

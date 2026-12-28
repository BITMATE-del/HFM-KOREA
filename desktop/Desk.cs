using System;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Input;
using System.Windows.Controls.Primitives;
partial class Terminal{
 static readonly string[] Screens={"0100  종합시세","0101  관심종목","0201  종합주문","0202  호가주문","0203  미체결","0301  종합차트","0302  멀티차트","0401  계좌잔고","0402  거래내역","0403  일별 · 월별 손익","0501  환경설정"};
 void Go(string code){
 switch(code.Trim()){
 case "0100":case "0101":modeBox.SelectedIndex=1;onlyFav=code.Trim()=="0101";WatchRows();break;
 case "0201":ticketTabs.SelectedIndex=0;qty.Focus();qty.SelectAll();break;
 case "0202":ticketTabs.SelectedIndex=0;offer.BringIntoView();offer.Focus();break;
 case "0203":case "0402":tabs.SelectedIndex=1;filterBox.SelectedIndex=code.Trim()=="0203"?1:0;break;
 case "0301":Detach();break;
 case "0302":if(layout.SelectedIndex==0)layout.SelectedIndex=1;Wall();break;
 case "0401":tabs.SelectedIndex=0;positions.Focus();break;
 case "0403":_=Journal(1);break;
 case "0501":Settings();break;
 default:notice.Text="화면번호를 확인하세요. 전체 메뉴에서 목록을 볼 수 있습니다.";return;
 }screen.Clear();
 }
 void Settings(){
 var win=new Window{Title="0501   환경설정",Owner=this,Width=350,Height=345,WindowStartupLocation=WindowStartupLocation.CenterOwner,FontFamily=FontFamily};
 Tone(win,BackgroundProperty,"base");
 win.Content=Card(Col(TxtUI("화면 설정",18),Btn("다크 / 라이트 전환",()=>{light=!light;ApplyTheme();}),Btn("좌우 바꾸기 · 자유배치",ToggleSide),Btn("기본 배치 복원",()=>{flipped=false;listWidth=206;ticketWidth=294;modeBox.SelectedIndex=1;tabs.Height=200;ResizeDesk();}),Btn("현재 배치 저장",SaveDesk),TxtUI("경계선을 끌면 크기를 조절할 수 있습니다.",12,"muted"),Btn("닫기",win.Close)),14);win.ShowDialog();
 }
 void ApplyFilter(){
 if(orders.ItemsSource==null)return;
 string state=new[]{"","HELD","FILLED","CANCELLED"}[Math.Max(0,filterBox.SelectedIndex)];
 orders.Items.Filter=o=>state==""||(string)o.GetType().GetProperty("상태").GetValue(o,null)==state;
 }
 UIElement Ticket(){
 offer.Click+=(s,e)=>UseBook(true);demand.Click+=(s,e)=>UseBook(false);
 qty.TextChanged+=(s,e)=>Estimate();
 var quick=Strip(new[]{1,2,3,5,10}.Select(n=>ActionBtn(n.ToString(),()=>qty.Text=n.ToString())).ToArray());
 var buy=Btn("매수 진입",()=>Trade("BUY"),"#D53348");var sell=Btn("매도 진입",()=>Trade("SELL"),"#2163D9");buy.Height=sell.Height=40;
 var entry=Col(Row(kind,Label("계약"),qty),quick,Row(Label("주문가격"),limit),estimate);
 buy.ToolTip=sell.ToolTip="반대 주문은 별도 진입입니다.";
 var exits=Col(TxtUI("선택한 포지션  ·  잔량 전체",12,"muted"),Row(Label("손절"),sl),Row(Label("익절"),tp),Strip(ActionBtn("예약 적용",async()=>await Manage("protect")),ActionBtn("예약 해제",async()=>await Manage("clear"))),TxtUI("SL / TP 선을 끌어 변경 후 확인",12,"muted"));
 var edit=Col(TxtUI("진입 탭에 가격과 수량 입력 후",12),TxtUI("미체결 행을 선택하세요.",12),Strip(ActionBtn("지정가 정정",async()=>await Manage("amend")),ActionBtn("미체결 취소",()=>Trade("CANCEL"))),Btn("거래 결과 확인 후 잠금 해제",Review));
 ticketTabs.Items.Add(new TabItem{Header="진입",Content=entry});ticketTabs.Items.Add(new TabItem{Header="스탑 · OCO",Content=exits});ticketTabs.Items.Add(new TabItem{Header="정정 · 취소",Content=edit});
 var close=Strip(ActionBtn("입력 수량 부분청산",()=>Trade("PARTIAL")),ActionBtn("선택 전량청산",()=>Trade("CLOSE")));
 var body=new DockPanel();Dock(body,close,System.Windows.Controls.Dock.Bottom);var tradeRow=Strip(buy,sell);Dock(body,tradeRow,System.Windows.Controls.Dock.Bottom);
 ticketTabs.SelectionChanged+=(s,e)=>{if(e.Source==ticketTabs)tradeRow.Visibility=ticketTabs.SelectedIndex==0?Visibility.Visible:Visibility.Collapsed;};
 Dock(body,orderTitle,System.Windows.Controls.Dock.Top);
 book.Visibility=Visibility.Collapsed;
 body.Children.Add(Scroll(Col(book,offer,demand,ticketTabs)));
 return body;
 }
 void CreateDesk(DockPanel root){
 LoadDesk();Tone(this,BackgroundProperty,"base");
 var menu=Btn("전체 메뉴  ▾",()=>{});var pop=new ContextMenu{PlacementTarget=menu,Placement=PlacementMode.Bottom};
 foreach(string line in Screens){var it=new MenuItem{Header=line};it.Click+=(s,e)=>Go(line.Substring(0,4));pop.Items.Add(it);}
 menu.Click+=(s,e)=>pop.IsOpen=true;
 screen.MaxLength=4;screen.ToolTip="화면번호 입력 후 Enter";screen.KeyDown+=(s,e)=>{if(e.Key==Key.Enter){Go(screen.Text);e.Handled=true;}};
 var logo=TxtUI("HFM",21,"accent");logo.FontWeight=FontWeights.Black;
 var top=new DockPanel();
 Dock(top,Row(Btn("설정",Settings),Btn("새로고침",Refresh),Btn("로그아웃",async()=>{if(sending)return;clock.Stop();dead=true;stream.Cancel();try{await Api("/api/auth/logout",new{});}catch{}Close();})),System.Windows.Controls.Dock.Right);
 top.Children.Add(Scroll(Row(logo,TxtUI("FUTURES   2.0.1",12),TxtUI("내부 모의체결",12,"accent"),menu,TxtUI("번호",11,"muted"),screen,modeBox,status),true));
 Dock(root,Card(top,3),System.Windows.Controls.Dock.Top);
 var info=new DockPanel();cash.FontSize=14;Dock(info,latency,System.Windows.Controls.Dock.Right);info.Children.Add(Scroll(cash,true));Dock(root,info,System.Windows.Controls.Dock.Top);
 Dock(root,Scroll(notice,true),System.Windows.Controls.Dock.Bottom);
 var footer=new DockPanel();Dock(footer,Row(filterBox,Btn("원장 · 손익",async()=>await Journal())),System.Windows.Controls.Dock.Right);
 var alertArea=new DockPanel();AddActions(alertArea);footer.Children.Add(Scroll(alertArea,true));Dock(root,footer,System.Windows.Controls.Dock.Bottom);
 tabs.Items.Add(new TabItem{Header="0401   보유 포지션",Content=positions});tabs.Items.Add(new TabItem{Header="0402   주문 · 체결  /  최근 200건",Content=orders});
 filterBox.SelectionChanged+=(s,e)=>{tabs.SelectedIndex=1;ApplyFilter();};
 Dock(root,tabs,System.Windows.Controls.Dock.Bottom);
 var grip=new Thumb{Height=6,Cursor=Cursors.SizeNS,Background=Brushes.Transparent,Opacity=.26};grip.DragDelta+=(s,e)=>{tabs.Height=Math.Max(112,Math.Min(ActualHeight-460,tabs.Height-e.VerticalChange));};Dock(root,grip,System.Windows.Controls.Dock.Bottom);
 var wl=new DockPanel();Dock(wl,Strip(ActionBtn("종합시세",()=>{onlyFav=false;WatchRows();}),ActionBtn("★ 관심",()=>{onlyFav=true;WatchRows();})),System.Windows.Controls.Dock.Top);
 Dock(wl,TxtUI("매수호가 · 최근 45표본\n첫 값 대비 등락률",11,"muted"),System.Windows.Controls.Dock.Bottom);wl.Children.Add(Scroll(watch));WatchRows();
 leftCard=Card(wl);rightCard=Card(Ticket());
 var tools=new DockPanel();
 var drawing=Select(new[]{"이동","수평선","추세선","피보나치"});drawing.SelectionChanged+=(s,e)=>chart.SetTool(drawing.SelectedIndex);
 studies.SelectionChanged+=(s,e)=>{chart.Study=studies.SelectedIndex;chart.InvalidateVisual();};
 Dock(tools,Scroll(Row(headPrice,bidText,askText,timerLabel),true),System.Windows.Controls.Dock.Top);
 var bar=new WrapPanel();drawing.MinWidth=68;studies.MinWidth=74;layout.MinWidth=63;
 foreach(var item in new UIElement[]{symbol,period,ActionBtn("과거봉",Older),ActionBtn("최근",()=>{chart.Offset=0;chart.InvalidateVisual();}),ActionBtn("MA / 밴드",()=>{chart.Modes=(chart.Modes+1)%3;chart.InvalidateVisual();}),studies,drawing,ActionBtn("선 삭제",chart.ClearLines),layout,ActionBtn("분할",Wall),ActionBtn("분리",Detach),hint})bar.Children.Add(item);
 Dock(tools,bar,System.Windows.Controls.Dock.Top);tools.Children.Add(chart);graphCard=Card(tools);
 for(int i=0;i<5;i++)deskGrid.ColumnDefinitions.Add(new ColumnDefinition());
 Func<GridSplitter> splitter=()=>new GridSplitter{HorizontalAlignment=HorizontalAlignment.Stretch,VerticalAlignment=VerticalAlignment.Stretch,Background=Brushes.Transparent,ResizeDirection=GridResizeDirection.Columns,ResizeBehavior=GridResizeBehavior.PreviousAndNext,Cursor=Cursors.SizeWE};
 lSplit=splitter();rSplit=splitter();
 foreach(var spl in new[]{lSplit,rSplit}){spl.DragStarted+=(s,e)=>{if(modeBox.SelectedIndex!=4){listWidth=Math.Max(150,leftCard.ActualWidth);ticketWidth=rightCard.ActualWidth;modeBox.SelectedIndex=4;}};spl.DragCompleted+=(s,e)=>{Remember();ArrangeDesk(false);};}
 foreach(var item in new UIElement[]{leftCard,lSplit,graphCard,rSplit,rightCard}){Grid.SetColumn(item,deskGrid.Children.Count);deskGrid.Children.Add(item);}
 root.Children.Add(deskGrid);Content=root;
 modeBox.SelectionChanged+=(s,e)=>{ArrangeDesk(true);ResizeDesk();};
 deskGrid.SizeChanged+=(s,e)=>{if(e.WidthChanged)ArrangeDesk(false);};
 SizeChanged+=(s,e)=>ResizeDesk();Closing+=(s,e)=>SaveDesk();
 clock.Tick+=(s,e)=>{Pulse();if(tick%2==0)WatchTick();};
 ArrangeDesk(false);Pulse();
 if(modeBox.SelectedIndex==3&&!isolated)Dispatcher.BeginInvoke(new Action(Wall));
 }
}

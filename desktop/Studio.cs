using System;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Input;
using System.Collections.Generic;
using System.Threading.Tasks;
using Dict=System.Collections.Generic.Dictionary<string,object>;
partial class Terminal{
 static void Palette(bool day){
 var r=Application.Current.Resources;
 string[] keys={"base","panel","tile","edge","ink","muted","accent","selected","rise","fall"};
 var colors=day?"EFF3F8 FFFFFF EAF0F6 D8E1EB 132639 4E6278 00795E D2F0EA C32941 155ECD":"0B0E14 121722 1C2534 293142 E6EAF0 A1B0C4 39DCAC 184740 FF6678 589BFF";
 int i=0;foreach(var c in colors.Split(' '))r[keys[i++]]=B("#"+c);
 }
 static T Tone<T>(T x,DependencyProperty prop,string key)where T:FrameworkElement{x.SetResourceReference(prop,key);return x;}
 static TextBlock TxtUI(string s,int size=13,string tone="ink"){return Tone(Label(s,size),TextBlock.ForegroundProperty,tone);}
 static Border Card(UIElement content,int pad=4){return Tone(new Border{Child=content,CornerRadius=new CornerRadius(7),Padding=new Thickness(pad),ClipToBounds=true},Border.BackgroundProperty,"panel");}
 static ScrollViewer Scroll(UIElement x,bool across=false){return new ScrollViewer{Content=x,HorizontalScrollBarVisibility=across?ScrollBarVisibility.Auto:ScrollBarVisibility.Disabled,VerticalScrollBarVisibility=across?ScrollBarVisibility.Disabled:ScrollBarVisibility.Auto};}
 static StackPanel Col(params UIElement[] xs){var p=new StackPanel();foreach(var x in xs)p.Children.Add(x);return p;}
 static Grid Strip(params UIElement[] xs){var g=new Grid();foreach(var x in xs){Grid.SetColumn(x,g.ColumnDefinitions.Count);g.ColumnDefinitions.Add(new ColumnDefinition());g.Children.Add(x);}return g;}
 static Button ActionBtn(string title,Action act){var b=Btn(title,act);b.Padding=new Thickness(5,5,5,5);return b;}
 readonly ComboBox modeBox=Select(new[]{"기본형","전문가형","스캘핑형","멀티차트형","자유배치형"});
 readonly Grid deskGrid=new Grid();
 readonly TextBlock latency=TxtUI("시세 대기",12,"muted"),estimate=TxtUI("",12,"muted"),headPrice=TxtUI("—",20),timerLabel=TxtUI("",12,"accent"),orderTitle=TxtUI("",16);
 readonly Button offer=ActionBtn("매도 대기",()=>{}),demand=ActionBtn("매수 대기",()=>{});
 readonly HashSet<string> fav=new HashSet<string>();
 readonly StackPanel watch=new StackPanel();
 readonly Dictionary<string,TextBlock> quotes=new Dictionary<string,TextBlock>();
 readonly Dictionary<string,System.Windows.Shapes.Polyline> sparks=new Dictionary<string,System.Windows.Shapes.Polyline>();
 readonly Dictionary<string,List<decimal>> samples=new Dictionary<string,List<decimal>>();
 readonly TextBox screen=Input("",58);
 readonly TabControl ticketTabs=new TabControl();
 readonly ComboBox filterBox=Select(new[]{"전체 주문","미체결","체결","취소"});
 Border leftCard,rightCard,graphCard;
 GridSplitter lSplit,rSplit;
 bool flipped,onlyFav,watchBusy;
 double listWidth=206,ticketWidth=294;
 int cycleIndex;
 decimal? funds;
 DateTime lastGood;
 string DisplayFile=>Path.Combine(Dir,"display-"+owner+".txt");
 void ApplyTheme(){
 Palette(light);chart.Light=light;chart.InvalidateVisual();
 foreach(Window window in OwnedWindows)Repaint(window);
 }
 void Repaint(DependencyObject o){if(o is Plot p){p.Light=light;p.InvalidateVisual();return;}for(int i=0;i<VisualTreeHelper.GetChildrenCount(o);i++)Repaint(VisualTreeHelper.GetChild(o,i));}
 void Remember(){
 if(modeBox.SelectedIndex!=4||deskGrid.ActualWidth<100)return;
 if(leftCard.ActualWidth>100)listWidth=leftCard.ActualWidth;
 if(rightCard.ActualWidth>150)ticketWidth=rightCard.ActualWidth;
 }
 void ArrangeDesk(bool launch){
 int mode=modeBox.SelectedIndex;bool free=mode==4,swap=free&&flipped;
 double w=Math.Max(960,deskGrid.ActualWidth);
 double l=free?Math.Min(listWidth,w*.26):Math.Max(166,Math.Min(270,w*.15));
 double r=free?Math.Min(ticketWidth,w*.37):Math.Max(272,Math.Min(385,w*(mode==2?.32:.245)));
 if(mode==2||mode==3)l=0;
 if(mode==0)l=0;
 Grid.SetColumn(leftCard,swap?4:0);Grid.SetColumn(rightCard,swap?0:4);
 leftCard.Visibility=l==0?Visibility.Collapsed:Visibility.Visible;
 for(int i=0;i<5;i++){
 var col=deskGrid.ColumnDefinitions[i];int j=swap?4-i:i;
 col.MinWidth=j==2?285:j==4?264:j==0&&l>0?148:0;
 col.Width=j==2?new GridLength(1,GridUnitType.Star):new GridLength(j==0?l:j==4?r:j==1&&l==0?0:6);
 }
 lSplit.Visibility=l==0?Visibility.Collapsed:Visibility.Visible;
 if(launch){if(mode==3){if(layout.SelectedIndex==0)layout.SelectedIndex=1;Wall();}
 else if(wall!=null)wall.Close();
 if(!free)tabs.Height=mode==2?165:mode==1?195:158;}
 }
 void ResizeDesk(){
 tabs.Height=Math.Max(112,Math.Min(tabs.Height,Math.Max(112,ActualHeight-570)));
 ArrangeDesk(false);
 }
 void ToggleSide(){Remember();flipped=!flipped;modeBox.SelectedIndex=4;ArrangeDesk(false);}
 void SaveDesk(){
 if(isolated||sending)return;
 Remember();try{Directory.CreateDirectory(Dir);File.WriteAllLines(DisplayFile,new[]{light.ToString(),layout.SelectedIndex.ToString(),studies.SelectedIndex.ToString(),flipped?"Left":"Right",modeBox.SelectedIndex.ToString(),listWidth.ToString(Inv),ticketWidth.ToString(Inv),string.Join(",",fav),onlyFav.ToString(),chart.Modes.ToString()});}catch{}
 }
 void LoadDesk(){
 modeBox.SelectedIndex=1;
 if(!isolated)try{var v=File.ReadAllLines(DisplayFile);
 light=v[0]=="True";layout.SelectedIndex=Math.Max(0,Math.Min(3,int.Parse(v[1])));studies.SelectedIndex=Math.Max(0,Math.Min(4,int.Parse(v[2])));flipped=v[3]=="Left";
 modeBox.SelectedIndex=v.Length>4?Math.Max(0,Math.Min(4,int.Parse(v[4]))):flipped?4:1;
 if(v.Length>8){listWidth=Math.Max(150,Math.Min(500,double.Parse(v[5],Inv)));ticketWidth=Math.Max(264,Math.Min(650,double.Parse(v[6],Inv)));foreach(var code in v[7].Split(','))if(Symbols.Contains(code))fav.Add(code);onlyFav=v[8]=="True";}
 if(v.Length>9)chart.Modes=Math.Max(0,Math.Min(2,int.Parse(v[9])));
 }catch{}
 ApplyTheme();chart.Study=studies.SelectedIndex;
 }
 void WatchRows(){
 watch.Children.Clear();quotes.Clear();sparks.Clear();
 foreach(string c in Symbols.Where(x=>!onlyFav||fav.Contains(x)).OrderByDescending(x=>fav.Contains(x))){
 var star=ActionBtn(fav.Contains(c)?"★":"☆",()=>{if(!fav.Remove(c))fav.Add(c);WatchRows();});
 Tone(star,ForegroundProperty,fav.Contains(c)?"accent":"muted");
 var price=TxtUI("시세 대기",12,"muted");price.FontFamily=new FontFamily("Consolas");quotes[c]=price;
 var path=new System.Windows.Shapes.Polyline{Height=15,Stretch=Stretch.Fill,Margin=new Thickness(7,0,7,3),StrokeThickness=1.4};sparks[c]=path;
 var name=TxtUI(c,14,c==Code?"accent":"ink");name.FontWeight=FontWeights.Bold;
 var tag=Card(Col(Row(star,name),price,path),1);tag.Cursor=Cursors.Hand;
 tag.MouseLeftButtonUp+=(s,e)=>{symbol.SelectedItem=c;};tag.Margin=new Thickness(0,1,0,2);
 if(c==Code)Tone(tag,Border.BackgroundProperty,"selected");
 watch.Children.Add(tag);
 }
 if(watch.Children.Count==0)watch.Children.Add(TxtUI("☆ 로 추가하세요",12,"muted"));
 }
 void Sample(string code,decimal value){
 if(!quotes.ContainsKey(code))return;
 if(!samples.ContainsKey(code))samples[code]=new List<decimal>();
 var line=samples[code];line.Add(value);if(line.Count>45)line.RemoveAt(0);
 decimal change=(value/line[0]-1)*100;
 var role=change>0?"rise":change<0?"fall":"ink";
 var t=quotes[code];Tone(t,TextBlock.ForegroundProperty,role);t.Text=value.ToString("0.00",Inv)+"   "+change.ToString("+0.00;-0.00;0.00",Inv)+"%";
 t.ToolTip="매수 1호가 · 수신 "+DateTime.Now.ToString("HH:mm:ss");
 var p=sparks[code];Tone(p,System.Windows.Shapes.Shape.StrokeProperty,role);p.Points=new PointCollection(line.Select((x,i)=>new Point(i,-(double)x)));
 }
 async void WatchTick(){
 if(watchBusy||dead||isolated||leftCard.Visibility!=Visibility.Visible)return;
 var pool=quotes.Keys.Where(x=>x!=Code).ToArray();if(pool.Length==0)return;
 string c=pool[cycleIndex++%pool.Length];watchBusy=true;
 try{var q=await Api("/api/futures/top-of-book?product="+c);
 if(c==Code||dead)return;
 if(!(bool)q["available"]||S(q,"product")!=c||N(q,"ageSeconds")>=12)throw new Exception();
 decimal price=N((Dict)q["bid"],"price");if(price<=0)throw new Exception();Sample(c,price);}
 catch{if(c!=Code&&quotes.ContainsKey(c))quotes[c].Text="시세 지연";}finally{watchBusy=false;}
 }
 void Estimate(){
 int n;if(!int.TryParse(qty.Text,out n)||n<1||n>100||symbol.SelectedIndex<0){estimate.Text="계약 수량 1~100";return;}
 decimal per=new[]{500000,50000,2500000,330000,3500000,450000,2200000}[symbol.SelectedIndex];
 estimate.Text="증거금  "+Money(n*per)+"원  ·  편도 "+Money(n*1500)+"원\n예상 주문 가능  "+(funds.HasValue&&Fresh()?Math.Min(100,Math.Floor(Math.Max(0,funds.Value)/(per+1500))).ToString():"—")+"계약  /  서버 최종 확인";
 }
 void Pulse(){
 MarkPositions();var valid=Priced()&&offer.Tag as string==Code&&demand.Tag as string==Code;offer.IsEnabled=demand.IsEnabled=valid;
 latency.Text=(valid?"호가 "+(DateTime.UtcNow-quoteAt).TotalSeconds.ToString("0.0")+"초 전":"호가 대기")+"   ·   계좌 "+(lastGood==default(DateTime)?"—":lastGood.ToString("HH:mm:ss"));
 Tone(latency,TextBlock.ForegroundProperty,valid&&Fresh()?"accent":"muted");
 if(!valid){offer.Tag=demand.Tag=null;offer.Content="매도  —";demand.Content="매수  —";if(quotes.ContainsKey(Code))quotes[Code].Text="시세 대기";}
 headPrice.Text=chart.Data.Count==0?Code:Code+"   "+chart.Data.Last().Value.C.ToString("#,0.00",Inv);
 int idx=period.SelectedIndex;timerLabel.Text="";
 if(idx>=0&&idx<4&&chart.Data.Count>0){
 long step=new[]{60,300,900,3600}[idx];long left=chart.Data.Last().Key+step-DateTimeOffset.UtcNow.ToUnixTimeSeconds();
 timerLabel.Text=left>0&&left<=step?TimeSpan.FromSeconds(left).ToString(@"mm\:ss"):"갱신 대기";}
 orderTitle.Text=Code+"    /    0201  주문";Estimate();
 }
 void BookView(Dict q){
 if(!Priced())return;
 decimal SizeOf(string k){decimal v;return decimal.TryParse(S((Dict)q[k],"size"),out v)&&v>=0?v:-1;}
 var a=SizeOf("ask");var b=SizeOf("bid");
 void ShowLevel(Button x,string title,decimal price,decimal size,string color){
 var t=TxtUI(title+"     "+price.ToString("#,0.00",Inv)+"      "+(size<0?"—":size.ToString()+"계약"),14,color);
 x.Padding=new Thickness(1);var g=new Grid{Width=216};if(a+b>0&&a>=0&&b>=0)g.Children.Add(Tone(new Border{Width=219*(double)(size/(a+b)),HorizontalAlignment=HorizontalAlignment.Left,Opacity=.18},Border.BackgroundProperty,color));
 g.Children.Add(t);x.Content=g;x.Tag=Code;x.IsEnabled=true;
 }
 ShowLevel(offer,"매도",ask,a,"fall");ShowLevel(demand,"매수",bid,b,"rise");
 Sample(Code,bid);Pulse();
 }
 void UseBook(bool isOffer){if(!Priced())return;kind.SelectedIndex=1;limit.Text=(isOffer?ask:bid).ToString(Inv);}
}

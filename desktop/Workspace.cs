using TimerAlias=System.Windows.Threading.DispatcherTimer;
using System;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Threading;
partial class Terminal{
 bool light;
 readonly ComboBox layout=Select(new[]{"1 화면","4 화면","9 화면","16 화면"});
 readonly ComboBox studies=Select(new[]{"지표 없음","RSI 14","MACD","스토캐스틱","ATR 14"});
 readonly SemaphoreSlim slots=new SemaphoreSlim(3);
 Window wall;
 void Theme(DependencyObject node){
 if(node is TextBlock && ((TextBlock)node).Parent is StackPanel)((TextBlock)node).Foreground=light?B("#172d47"):B("#dae4f5");
 if(node is Plot){((Plot)node).Light=light;((Plot)node).InvalidateVisual();return;}
 if(node is DataGrid||node is Button||node is ComboBox||node is TextBox)return;
 for(int i=0;i<VisualTreeHelper.GetChildrenCount(node);i++)Theme(VisualTreeHelper.GetChild(node,i));
 }
 void Tools(DockPanel root,StackPanel panel){
 var wrap=new ScrollViewer{Content=panel,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
 Action switchTheme=()=>{Background=light?B("#e9eff6"):B("#0c1525");panel.Background=light?Brushes.White:B("#14243b");Theme(root);};
 var side=System.Windows.Controls.Dock.Right;
 var drawing=Select(new[]{"이동","수평선","추세선","피보나치"});drawing.SelectionChanged+=(s,e)=>chart.SetTool(drawing.SelectedIndex);
 var bar=Row(layout,Btn("분할 열기",Wall),studies,drawing,Btn("선 지우기",chart.ClearLines),Btn("테마",()=>{light=!light;switchTheme();}),Btn("주문창 이동",()=>{side=side==System.Windows.Controls.Dock.Right?System.Windows.Controls.Dock.Left:System.Windows.Controls.Dock.Right;DockPanel.SetDock(wrap,side);}),Btn("내역 확대",()=>tabs.Height=tabs.Height>=325?180:tabs.Height+55));
 Dock(root,bar,System.Windows.Controls.Dock.Top);Dock(root,wrap,side);
 studies.SelectionChanged+=(s,e)=>{chart.Study=studies.SelectedIndex;chart.InvalidateVisual();};
 var prefs=Path.Combine(Dir,"display-"+owner+".txt");
 try{if(!isolated){var lines=File.ReadAllLines(prefs);light=lines[0]=="True";layout.SelectedIndex=Math.Max(0,Math.Min(3,int.Parse(lines[1])));studies.SelectedIndex=Math.Max(0,Math.Min(4,int.Parse(lines[2])));if(lines[3]=="Left")side=System.Windows.Controls.Dock.Left;DockPanel.SetDock(wrap,side);}}catch{}
 Dispatcher.BeginInvoke(DispatcherPriority.Loaded,switchTheme);
 Closing+=(s,e)=>{if(isolated||sending)return;try{Directory.CreateDirectory(Dir);File.WriteAllLines(prefs,new[]{light.ToString(),layout.SelectedIndex.ToString(),studies.SelectedIndex.ToString(),side.ToString()});}catch{}};
 }
 void Wall(){
 if(wall!=null)wall.Close();
 int size=1+layout.SelectedIndex;
 var grid=new System.Windows.Controls.Primitives.UniformGrid{Rows=size,Columns=size};
 var window=new Window{Owner=this,Title="HFM   /   멀티 차트 · 30초 갱신",Content=grid,Width=1150,Height=770,Background=Background};
 wall=window;bool closed=false;
 var cycle=new TimerAlias{Interval=TimeSpan.FromSeconds(30)};
 window.Closed+=(s,e)=>{closed=true;cycle.Stop();wall=null;};
 for(int i=0;i<size*size;i++){
 var box=new DockPanel{Margin=new Thickness(2),Background=B("#16283e")};
 var product=Select(Symbols);var periodBox=Select(Periods.Take(5).ToArray());product.SelectedIndex=(symbol.SelectedIndex+i)%Symbols.Length;periodBox.SelectedIndex=(period.SelectedIndex+i/Symbols.Length)%5;
 var label=Label("조회 중",11);var plot=new Plot{Light=light,Study=studies.SelectedIndex};
 Dock(box,Row(product,periodBox,label),System.Windows.Controls.Dock.Top);box.Children.Add(plot);grid.Children.Add(box);
 int version=0;
 Action fetch=async()=>{
 int versionAtStart=++version;string code=(string)product.SelectedItem,tf=(string)periodBox.SelectedItem;
 await slots.WaitAsync();
 try{
 if(closed||versionAtStart!=version)return;
 var value=await Api("/api/futures/market?product="+code+"&period="+tf);
 if(closed||versionAtStart!=version)return;
 var rows=Rows(value,"candles");
 if(rows.Count==0||S(value,"product")!=code||S(value,"period")!=tf)throw new Exception();
 var next=new SortedDictionary<long,Bar>();foreach(var r in rows)next[(long)N(r,"time")]=new Bar(r);
 plot.Data=next;label.Text=S(value,"contract")+" "+next.Last().Value.C;plot.InvalidateVisual();
 }catch{if(versionAtStart==version)label.Text="갱신 지연";}finally{slots.Release();}
 };
 SelectionChangedEventHandler change=(s,e)=>{plot.Data.Clear();plot.InvalidateVisual();label.Text="조회 중";fetch();};
 product.SelectionChanged+=change;periodBox.SelectionChanged+=change;
 cycle.Tick+=(s,e)=>fetch();fetch();
 }
 window.Show();cycle.Start();
 }
 static double[] Series(double[] data,int n){
 double a=2.0/(n+1);var y=new double[data.Length];y[0]=data[0];
 for(int i=1;i<y.Length;i++)y[i]=y[i-1]+a*(data[i]-y[i-1]);return y;
 }
 static double[] StudyValues(Bar[] bars,int mode){
 var values=new double[bars.Length];
 if(mode==2){
 var prices=bars.Select(x=>x.C).ToArray();
 return Series(prices,12).Zip(Series(prices,26),(a,b)=>a-b).ToArray();
 }
 double gain=0,loss=0,atr=0;
 for(int i=1;i<bars.Length;i++){
 var b=bars[i];double prev=bars[i-1].C,delta=b.C-prev;
 double tr=Math.Max(b.H,prev)-Math.Min(b.L,prev);
 gain+= (Math.Max(0,delta)-gain)/Math.Min(i,14);
 loss+= (Math.Max(0,-delta)-loss)/Math.Min(i,14);
 atr+= (tr-atr)/Math.Min(i,14);
 if(mode==1)values[i]=gain+loss==0?50:100*gain/(gain+loss);
 if(mode==4)values[i]=atr;
 if(mode==3){double hi=b.H,lo=b.L;for(int j=Math.Max(0,i-13);j<i;j++){hi=Math.Max(hi,bars[j].H);lo=Math.Min(lo,bars[j].L);}values[i]=hi==lo?50:100*(b.C-lo)/(hi-lo);}
 }
 return values;
 }
}

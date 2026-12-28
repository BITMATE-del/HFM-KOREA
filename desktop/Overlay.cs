using System;
using System.Linq;
using System.Windows;
using System.Windows.Media;
using System.Collections.Generic;
partial class Terminal{
 public class Guard{public string id,kind,original;public double price,y;}
 void SyncGuards(){
 chart.Guards.Clear();
 foreach(var row in holdings.Where(x=>S(x,"symbol")==Code)){
 foreach(var key in new[]{"sl","tp"})if(S(row,key)!="")chart.Guards.Add(new Guard{id=S(row,"id"),kind=key,price=(double)N(row,key),original=S(row,"sl")+"|"+S(row,"tp")+"|"+S(row,"qty")});
 }
 chart.MoveGuard=(guard,v)=>{
 var r=holdings.FirstOrDefault(x=>S(x,"id")==guard.id&&S(x,"symbol")==Code);
 if(r==null||guard.original!=S(r,"sl")+"|"+S(r,"tp")+"|"+S(r,"qty")||!Fresh()||!Priced()){notice.Text="현재 수량과 예약을 다시 확인하세요.";return;}
 decimal step=Code=="CL"?.01m:Code.EndsWith("GC")?.1m:.25m;
 var price=Math.Round((decimal)v/step)*step;if(price<=0||price==(decimal)guard.price)return;
 var item=positions.Items.Cast<object>().FirstOrDefault(x=>(string)x.GetType().GetProperty("ID").GetValue(x,null)==guard.id);
 if(item==null)return;
 tabs.SelectedIndex=0;positions.SelectedItem=item;ticketTabs.SelectedIndex=1;
 sl.Text=guard.kind=="sl"?price.ToString(Inv):S(r,"sl");tp.Text=guard.kind=="tp"?price.ToString(Inv):S(r,"tp");
 _=Manage("protect");
 };
 chart.InvalidateVisual();
 }
 partial class Plot{
 public List<Guard> Guards=new List<Guard>();
 public Action<Guard,double> MoveGuard;
 Guard drag;
 bool BeginGuard(Point p){
 if(Tool!=0||anchorAtPoint==null||p.X>ActualWidth-85)return false;
 var hits=Guards.Where(a=>a.y>0&&Math.Abs(a.y-p.Y)<5).ToList();if(hits.Count!=1)return false;
 drag=hits[0];CaptureMouse();return true;
 }
 void EndGuard(Point p){
 var g=drag;drag=null;InvalidateVisual();
 if(g!=null&&anchorAtPoint!=null&&p.Y>30&&p.Y<ActualHeight-55&&p.X>0&&p.X<ActualWidth-85)MoveGuard?.Invoke(g,anchorAtPoint(p));
 }
 void Overlay(DrawingContext d,Func<double,double> Y,double min,double max,double w,double h,long time){
 if(Offset==0){
 if(Bid>0&&Ask>=Bid){
 foreach(var level in new[]{Bid,Ask})if(level>=min&&level<=max){
 var pen=new Pen(level==Ask?Fall:Rise,1.4){DashStyle=DashStyles.Dash};
 d.DrawLine(pen,new Point(0,Y(level)),new Point(w,Y(level)));}}
 var last=Data.Last().Value;var ink=last.C>=last.O?Rise:Fall;double y=Y(last.C);
 d.DrawLine(new Pen(ink,1){DashStyle=DashStyles.Dot},new Point(0,y),new Point(w,y));
 d.DrawRoundedRectangle(ink,null,new Rect(w,y-10,84,20),3,3);
 Txt(d,last.C.ToString("0.00",Inv),w+6,y-7,Light?Brushes.White:Brushes.Black);
 }
 foreach(var g in Guards){
 g.y=-1;if(g.price<min||g.price>max)continue;
 g.y=Y(g.price);var ink=g.kind=="sl"?Fall:Rise;var y=drag!=null&&g.kind==drag.kind&&g.id==drag.id?pointer.Y:g.y;
 d.DrawLine(new Pen(ink,1.3){DashStyle=DashStyles.Dash},new Point(0,y),new Point(w,y));Txt(d,g.kind.ToUpperInvariant()+"  "+(g.y==y?g.price:anchorAtPoint(pointer)).ToString("0.00"),8,y-15,ink);
 }
 if(pointer.X>=0&&pointer.X<w&&pointer.Y>=30&&pointer.Y<h+29){
 var x=Math.Max(0,Math.Min(w-119,pointer.X-60));
 d.DrawRoundedRectangle(Light?B("#e0eaf4"):B("#293142"),null,new Rect(x,h+30,118,20),3,3);
 Txt(d,DateTimeOffset.FromUnixTimeSeconds(TickMode?time/1000000:time).ToOffset(TimeSpan.FromHours(9)).ToString("MM/dd HH:mm:ss"),x+6,h+32,Gold);}
 }
 }
}

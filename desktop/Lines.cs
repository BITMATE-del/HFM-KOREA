using System;
using System.Windows;
using System.Windows.Media;
using System.Collections.Generic;
using System.Linq;
partial class Terminal{
 partial class Plot{
 public int Tool;
 struct Anchor{public long time;public double value;}
 struct Shape{public int tool;public Anchor a,b;}
 List<Shape> shapes=new List<Shape>();
 Anchor? first;
 Func<Point,Anchor> anchorAt;
 public void ClearLines(){shapes.Clear();first=null;anchorAt=null;anchorAtPoint=null;InvalidateVisual();}
 public void SetTool(int t){Tool=t;first=null;InvalidateVisual();}
 bool ClickLine(Point position){
 if(Tool==0)return false;
 if(anchorAt==null||Data.Count==0)return true;
 var here=anchorAt(position);
 if(first==null&&Tool!=1)first=here;
 else{shapes.Add(new Shape{tool=Tool,a=first??here,b=here});first=null;}
 InvalidateVisual();return true;
 }
 void DrawLines(DrawingContext d,KeyValuePair<long,Bar>[] bars,Func<double,double> y,double min,double max,double dx,double width,double height){
 anchorAt=point=>new Anchor{time=bars[Math.Min(bars.Length-1,Math.Max(0,(int)(point.X/dx)))].Key,value=max-(point.Y-32)*(max-min)/(height*.79)};
 anchorAtPoint=point=>anchorAt(point).value;
 var times=bars.Select(x=>x.Key).ToArray();
 Func<Anchor,double> xCoord=p=>{int i=Array.BinarySearch(times,p.time);return (i>=0?i+.5:~i)*dx;};
 var pen=new Pen(Light?Brushes.DarkMagenta:Brushes.Orchid,1.4);
 d.PushClip(new RectangleGeometry(new Rect(0,32,width,height*.79)));
 foreach(var item in shapes){
 if(item.tool==2)d.DrawLine(pen,new Point(xCoord(item.a),y(item.a.value)),new Point(xCoord(item.b),y(item.b.value)));
 else foreach(double level in item.tool==1?new double[]{0}:new double[]{0,.236,.382,.5,.618,.786,1}){
 double price=item.a.value+level*(item.b.value-item.a.value);
 d.DrawLine(pen,new Point(0,y(price)),new Point(width,y(price)));
 Txt(d,(item.tool==1?"":level.ToString("P1")+" ")+price.ToString("0.00"),8,y(price)-15,pen.Brush);}
 }
 if(first.HasValue)d.DrawEllipse(pen.Brush,null,new Point(xCoord(first.Value),y(first.Value.value)),4,4);
 d.Pop();
 }
 }
}

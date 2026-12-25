using System;
using System.Linq;
using System.Collections.Generic;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
partial class Terminal {
 readonly Dictionary<string,decimal> alerts=new Dictionary<string,decimal>(),previous=new Dictionary<string,decimal>();
 readonly TextBox target=Input("",85);
 void CheckPrice(){
 if(!Priced())return;
 decimal last,level;
 if(alerts.TryGetValue(Code,out level)&&previous.TryGetValue(Code,out last)&&((last<level&&bid>=level)||(last>level&&bid<=level)||level==bid)){
 alerts.Remove(Code);notice.Text=Code+"  매수호가 "+level+" 도달 · 현재 "+bid;}
 previous[Code]=bid;
 }
 void AddActions(DockPanel root){
 var row=Row(Btn("매매일지 · 원장",async()=>await Journal()),Label("매수호가 알림"),target,Btn("설정",()=>{
 decimal value;if(!Priced()||!decimal.TryParse(target.Text,NumberStyles.AllowDecimalPoint,Inv,out value)||value<=0){notice.Text="호가와 알림 가격을 확인하세요.";return;}
 alerts[Code]=value;previous[Code]=bid;notice.Text=Code+"  "+value+" 알림 설정 · 선택 중인 종목만 감시";}),Btn("해제",()=>{alerts.Remove(Code);notice.Text=Code+" 알림 해제";}),Label("차트 우클릭 · 지정가 / 청산",12));
 Dock(root,row,System.Windows.Controls.Dock.Top);
 chart.MouseRightButtonUp+=(s,e)=>{
 if(!Priced()||chart.anchorAtPoint==null)return;
 decimal step=Code=="CL"?0.01m:Code.EndsWith("GC")?0.1m:0.25m;
 decimal px=Math.Round((decimal)chart.anchorAtPoint(e.GetPosition(chart))/step)*step;
 if(px<=0)return;
 string sym=Code;
 var menu=new ContextMenu();
 foreach(var side in new[]{"BUY","SELL"}){
 var entry=new MenuItem{Header=sym+" "+px+" 지정가 "+(side=="BUY"?"매수":"매도")};
 entry.Click+=(a,b)=>{if(Code!=sym)return;kind.SelectedIndex=1;limit.Text=px.ToString(Inv);Trade(side);};menu.Items.Add(entry);}
 foreach(var h in holdings.Where(h=>S(h,"symbol")==sym)){
 string id=S(h,"id");var close=new MenuItem{Header=S(h,"side")+" "+S(h,"qty")+"계약 전량 시장가 청산"};
 close.Click+=(a,b)=>{if(sym!=Code)return;var item=positions.Items.Cast<object>().FirstOrDefault(x=>(string)x.GetType().GetProperty("ID").GetValue(x,null)==id);if(item==null)return;tabs.SelectedIndex=0;positions.SelectedItem=item;Trade("CLOSE");};menu.Items.Add(close);}
 menu.IsOpen=true;};
 }
 async System.Threading.Tasks.Task Journal(){
 try{
 var response=await Api("/api/futures/internal/journal");
 if(S(response,"accountId")!=owner||dead)return;
 var data=Rows(response,"rows");
 if(data.Any(x=>S(x,"delta")==""))throw new Exception();
 var pane=new TabControl();
 Action<string,object> tab=(name,rows)=>{var grid=Table();grid.ItemsSource=(System.Collections.IEnumerable)rows;pane.Items.Add(new TabItem{Header=name,Content=grid});};
 var names=new Dictionary<string,string>{{"OPEN","진입"},{"PARTIAL","부분청산"},{"SL","예약 손절"},{"TP","예약 익절"},{"CLOSE","전량청산"},{"STOP_OUT","강제청산"}};
 tab("변경 사유 · 거래원장",data.Select(x=>new{한국시간=DateTimeOffset.Parse(S(x,"time")).ToOffset(TimeSpan.FromHours(9)).ToString("yyyy-MM-dd HH:mm:ss"),종목=S(x,"symbol"),사유=names[S(x,"reason")],방향=S(x,"side"),수량=N(x,"qty"),단가=N(x,"price"),수수료=N(x,"fee"),잔액변동=N(x,"delta"),처리후잔액=N(x,"balance"),주문번호=S(x,"id")}).ToList());
 foreach(var mode in new[]{"일별","월별","종목별"}){
 tab(mode,data.GroupBy(x=>mode=="종목별"?S(x,"symbol"):DateTimeOffset.Parse(S(x,"time")).ToOffset(TimeSpan.FromHours(9)).ToString(mode=="일별"?"yyyy-MM-dd":"yyyy-MM")).Select(g=>new{구분=g.Key,체결건수=g.Count(),수수료=g.Sum(x=>N(x,"fee")),순손익_원장기준=g.Sum(x=>N(x,"delta"))}).ToList());}
 if(isolated){if(data.Count!=5||data.Sum(x=>N(x,"delta"))!=-317000||!data.Any(x=>S(x,"reason")=="SL")||!data.Any(x=>S(x,"reason")=="PARTIAL"))throw new Exception("Journal mismatch");return;}
 new Window{Title="체결일 기준 · 진입 수수료 포함   "+((bool)response["truncated"]?"최근 5,000건 한정":"전체 체결"),Content=pane,Owner=this,Width=1040,Height=540}.Show();
 }catch{if(isolated)throw;notice.Text="원장 조회 실패 · 거래 내역을 재확인하세요.";}
 }
 partial class Plot{public Func<Point,double> anchorAtPoint;}
}

using System;
using System.Linq;
using System.IO;
using System.Globalization;
using System.Windows;
using System.Threading.Tasks;
using System.Windows.Controls;
partial class Terminal{
 static bool isolated,restartCheck;
 bool enhanced;
 async Task Verify(){
 string log=Path.Combine(Path.GetTempPath(),"hfm-verify.txt");
 Action<string> report=x=>File.AppendAllText(log,x+Environment.NewLine);
 try{
 if(!client.BaseAddress.IsLoopback)throw new Exception("Fixture must be local");
 var auth=await Api("/api/auth/login",new{id="fixture",password="local-only"});
 owner=S((System.Collections.Generic.Dictionary<string,object>)auth["user"],"id");
 Desk();UpdateLayout();await LoadBars(false);await ReadQuote();await ReadAccount();
 if(!Fresh()||!Priced()||!enhanced)throw new Exception("Account/quote "+status.Text+" "+book.Text+" "+hint.Text);
 report("PASS Login and market data");
 var edge=chart.Data.Last().Key;
 var synced=chart.Data.Last().Value;
 synced.Seen=edge+1;synced.C=22001;
 await LoadBars(false);
 if(chart.Data.Last().Value.C!=22001||chart.Bid!=(double)bid||chart.Ask!=(double)ask)throw new Exception("Snapshot rewind or quote mismatch");
 synced.C=22000;string actualMonth=bookContract;bookContract="OTHER";Pulse();
 if(chart.Bid!=0||chart.Ask!=0||Priced())throw new Exception("Contract mismatch");
 bookContract=actualMonth;await ReadQuote();Pulse();if(chart.Ask!=(double)ask)throw new Exception("Book recovery");
 report("PASS price synchronization, stale snapshot and contract mismatch");
 if(!restartCheck){
 for(int m=0;m<5;m++){if(m==3)continue;modeBox.SelectedIndex=m;light=!light;ApplyTheme();UpdateLayout();if(chart.ActualWidth<120||rightCard.ActualWidth<250)throw new Exception("Layout "+m+" "+chart.ActualWidth);}
 modeBox.SelectedIndex=1;UseBook(true);if(kind.SelectedIndex!=1||Bound(limit)!=ask)throw new Exception("Book click");kind.SelectedIndex=0;limit.Clear();
 Go("0203");if(filterBox.SelectedIndex!=1)throw new Exception("Filter");Go("0402");Go("0401");
 WindowState=WindowState.Normal;Width=1440;Height=930;UpdateLayout();await Task.Delay(350);
 report("PASS themes, layouts, book, navigation");
 }
 if(!restartCheck){
 for(int i=1;i<=4;i++){studies.SelectedIndex=i;chart.InvalidateVisual();UpdateLayout();}
 layout.SelectedIndex=3;Wall();await Task.Delay(800);wall.UpdateLayout();if(((System.Windows.Controls.Primitives.UniformGrid)wall.Content).Children.Count!=16)throw new Exception("Grid");wall.Close();report("PASS 16 panels");await ReadQuote();await ReadAccount();
 qty.Text="2";await Place("BUY");
 if(holdings.Count!=1||N(holdings[0],"qty")!=2)throw new Exception(notice.Text);
 if(((HoldingView[])positions.ItemsSource)[0].예상순손익=="—")throw new Exception("Missing mark");
 report("PASS Open two contracts and mark");
 UpdateLayout();await Task.Delay(300);
  var bmp=new System.Windows.Media.Imaging.RenderTargetBitmap((int)ActualWidth,(int)ActualHeight,96,96,System.Windows.Media.PixelFormats.Pbgra32);bmp.Render((System.Windows.Media.Visual)Content);
 var enc=new System.Windows.Media.Imaging.PngBitmapEncoder();enc.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(bmp));using(var targetFile=File.Create(Path.Combine(Path.GetTempPath(),"desk.png")))enc.Save(targetFile);

 File.WriteAllText(Path.Combine(Path.GetTempPath(),"hts-position-id"),S(holdings[0],"id"));Application.Current.Shutdown(0);return;}
 if(holdings.Count!=1||N(holdings[0],"qty")!=2||S(holdings[0],"id")!=File.ReadAllText(Path.Combine(Path.GetTempPath(),"hts-position-id")))throw new Exception("Restart mismatch");report("PASS Restart with same position ID and quantity");
 string original=S(holdings[0],"id");await Api("/fixture/offline");
 for(int i=0;i<100;i++){await ReadAccount();if(Fresh()||holdings.Count!=1||S(holdings[0],"id")!=original)throw new Exception("Disconnect state loss");}
 await Api("/fixture/online");await ReadAccount();await ReadQuote();if(!Fresh()||S(holdings[0],"id")!=original)throw new Exception("Restore");report("PASS 100 broken responses and recovery");
 positions.SelectedIndex=0;qty.Text="1";await Place("PARTIAL");
 if(holdings.Count!=1||N(holdings[0],"qty")!=1)throw new Exception(notice.Text);
 report("PASS Partial close");
 positions.SelectedIndex=0;await Place("CLOSE");
 if(holdings.Count!=0)throw new Exception(notice.Text);
 report("PASS Full close");
 kind.SelectedIndex=1;limit.Text="21000";await Place("BUY");
 tabs.SelectedIndex=1;orders.SelectedIndex=0;limit.Text="21100";await Manage("amend");
 if(S(history[0],"status")!="HELD"||N(history[0],"limitPrice")!=21100)throw new Exception(notice.Text);
 orders.SelectedIndex=0;await Place("CANCEL");
 if(S(history[0],"status")!="CANCELLED")throw new Exception(notice.Text);
 report("PASS Limit amend and cancellation");
 kind.SelectedIndex=0;tabs.SelectedIndex=0;await Place("SELL");
 positions.SelectedIndex=0;sl.Text="22005";tp.Text="21990";await Manage("protect");
 if(N(holdings[0],"sl")!=22005)throw new Exception(notice.Text);
 await Api("/fixture/trigger");await ReadAccount();
 if(holdings.Count!=0||!(bool)(await Api("/fixture/verify"))["ok"])throw new Exception("Unreconciled");
 report("PASS Short OCO and wallet");
 await Journal();report("PASS ledger and exit reasons");
 Application.Current.Shutdown(0);
 }catch(Exception ex){report(ex.ToString()+" "+notice.Text);Application.Current.Shutdown(2);}
 }
 decimal? Bound(TextBox t){if(string.IsNullOrWhiteSpace(t.Text))return null;return decimal.Parse(t.Text,NumberStyles.AllowDecimalPoint,Inv);}
 async Task Manage(string mode){
 if(!enhanced||sending||busy||!Fresh()||unresolved!=""){notice.Text="계좌 및 주문 상태를 확인하세요.";return;}
 bool amend=mode=="amend";var item=(amend?orders:positions).SelectedItem;
 if(item==null||tabs.SelectedIndex!=(amend?1:0)){notice.Text="주문 또는 보유 행을 선택하세요.";return;}
 var id=(string)item.GetType().GetProperty("ID").GetValue(item,null);
 var r=(amend?history:holdings).FirstOrDefault(x=>S(x,"id")==id);
 if(r==null||Code!=S(r,"symbol")||(amend&&S(r,"status")!="HELD")||(mode!="clear"&&!Priced())){notice.Text="선택 종목 · 호가 · 주문 상태를 확인하세요.";return;}
 int n=(int)N(r,"qty");decimal? price=null,loss=null,gain=null;
 try{
 if(amend){price=Bound(limit);n=int.Parse(qty.Text);if(!(price>0)||n<1||n>100)throw new Exception();}
 if(mode=="protect"){loss=Bound(sl);gain=Bound(tp);if(!loss.HasValue&&!gain.HasValue)throw new Exception();}
 }catch{notice.Text="가격과 계약 수를 확인하세요.";return;}
 string sym=Code,month=bookContract,key=Guid.NewGuid().ToString();
 var msg=sym+" "+S(r,"side")+" "+n+"계약   "+(amend?"지정가 정정 "+price:mode=="clear"?"예약 해제":"손절 "+loss+"  익절 "+gain+"\n추가 진입분 포함 잔량 전체 시장가 청산 · 시세 지연 시 체결가 차이 가능");
 if(!isolated&&MessageBox.Show(msg,"내부 주문 확인",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes)return;
 if(!Fresh()||sending||sym!=Code||(mode!="clear"&&(!Priced()||bookContract!=month)))return;
 sending=true;
 try{
 using(var marker=new FileStream(PendingFile,FileMode.CreateNew,FileAccess.Write,FileShare.None)){var bytes=System.Text.Encoding.UTF8.GetBytes(key);marker.Write(bytes,0,bytes.Length);marker.Flush(true);}
 var result=await Api("/api/futures/internal/manage",new{mode,id,key,symbol=sym,contract=month,qty=n,expectedQty=(int)N(r,"qty"),sl=loss,tp=gain,limitPrice=price});
 if(!(bool)result["ok"])throw new Exception();File.Delete(PendingFile);notice.Text="처리 완료   "+msg;
 }catch(Exception e){unresolved=key;notice.Text="처리 내역 재확인   "+Error(e);}
 finally{sending=false;await ReadAccount();}
 }
}

"use strict";
(function(global){
 const instances=new WeakMap();
 const KST_DATE_TIME=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
 const KST_HOUR_MIN=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",hour12:false});
 const KST_DAY=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"2-digit",day:"2-digit"});
 function formatChartTime(time,kind){
  // Unix timestamps remain UTC instants. Convert only axis/crosshair labels,
  // never candle timestamps, otherwise live trade buckets and history diverge.
  if(typeof time==="number"&&Number.isFinite(time)){
   const date=new Date(time*1000);
   if(kind==="day")return KST_DAY.format(date);
   if(kind==="full")return KST_DATE_TIME.format(date);
   return KST_HOUR_MIN.format(date);
  }
  if(typeof time==="string")return time;
  if(time&&typeof time==="object"&&Number.isInteger(time.year)){
   const date=String(time.year)+"-"+String(time.month).padStart(2,"0")+"-"+String(time.day).padStart(2,"0");
   return kind==="day"?date.slice(5).replace("-","/"):date;
  }
  return String(time??"");
 }
 function kstTickMark(time,tickType){
  // Lightweight Charts tick marks: 0 Year, 1 Month, 2 DayOfMonth,
  // 3 Time, 4 TimeWithSeconds. Other/unknown types retain a full label.
  if(typeof time==="number"){
   if(tickType===3||tickType===4)return formatChartTime(time,"time");
   if(tickType===2)return formatChartTime(time,"day");
   if(tickType===1||tickType===0){
    const p=KST_DATE_TIME.formatToParts(new Date(time*1000));
    const find=t=>p.find(x=>x.type===t)?.value||"";
    return tickType===0?find("year")+"년":find("month")+"월";
   }
  }
  return formatChartTime(time,"day");
 }

 const cache=new Map();
 function legend(el,text){
  let status=el.querySelector(".hfm-market-chart-status");
  if(!status){status=document.createElement("div");status.className="hfm-market-chart-status";el.appendChild(status)}
  status.textContent=text;
 }
 function barsFor(series,stock){
  const map=new Map();
  for(const x of series){
   const t=x.time;
   if(!(typeof t==="number"||typeof t==="string"))continue;
   const open=Number(x.open),close=Number(x.close),high=Number(x.high),low=Number(x.low);
   const vol=Math.max(0,Number(x.vol??x.volume??0));
   if(![open,close,high,low,vol].every(Number.isFinite)||open<=0||close<=0||high<Math.max(open,close)||low>Math.min(open,close))continue;
   map.set(String(t),{time:t,open,close,high,low,vol});
  }
  return [...map.values()].sort((a,b)=>String(a.time).localeCompare(String(b.time))).slice(-25000);
 }
 // Detect corrections to earlier candles, not just the last candle.
 // Otherwise a provider refresh can replace a partial bar while the chart stays stale.
 function barFingerprint(data,end=data.length){
  let hash=2166136261;
  for(let i=0;i<end;i++){
   const b=data[i],t=typeof b.time==="number"?b.time:Date.parse(b.time)/1000||0;
   for(const n of [t,b.open,b.high,b.low,b.close,b.vol]){
    const scaled=Math.round(n*10000);
    hash=Math.imul(hash^(scaled|0),16777619)>>>0;
    hash=Math.imul(hash^((scaled/4294967296)|0),16777619)>>>0;
   }
  }
  return hash;
 }
 function average(data,n){
  let sum=0;
  return data.map((bar,i)=>{
   sum+=bar.close;if(i>=n)sum-=data[i-n].close;
   return {time:bar.time,value:sum/Math.min(i+1,n)}
  });
 }
 function indicatorSettings(value){
  const provider=global.HFMChartIndicators;
  return provider?.sanitize?.(value)||{ma5:true,ma20:true,ma60:true,volume:true,bollinger:false};
 }
 function bollingerFor(data){
  return global.HFMChartIndicators?.bollinger?.(data,20,2)||[];
 }
 function applyLastBand(bands,data){
  if(!bands?.length)return;
  const values=bollingerFor(data),last=values.at(-1);
  if(!last)return;
  for(const [key,line] of [["upper",bands[0]],["middle",bands[1]],["lower",bands[2]]])line.update({time:last.time,value:last[key]});
 }
 function dispose(el){
  const old=instances.get(el);
  if(!old)return;
  old.observer?.disconnect();
  old.chart?.remove();
  instances.delete(el);
 }
 function mount(el,{symbol,tf,dark=false,stock=false,series=[],source="",feedError="",indicators,onNeedOlder=null}={}){
  if(!el)return;
  const library=global.LightweightCharts;
  if(!library?.createChart||!library.CandlestickSeries){
   legend(el,"차트 엔진을 불러오는 중입니다. 연결 상태를 확인해 주세요.");
   return;
  }
  const data=barsFor(series,stock);
  const options=indicatorSettings(indicators);
  const key=[symbol,tf,dark?"dark":"light",source,JSON.stringify(options)].join("|");
  const allHash=barFingerprint(data),prefixHash=barFingerprint(data,Math.max(0,data.length-1));
  const signature=[data.length,allHash,data[0]?.time,data.at(-1)?.time,data.at(-1)?.open,data.at(-1)?.high,data.at(-1)?.low,data.at(-1)?.close,data.at(-1)?.vol].join("|");
  const old=instances.get(el);
  if(old)old.onNeedOlder=onNeedOlder;
  if(old?.key===key && old?.signature===signature)return;
  // Incremental live candle updates avoid rebuilding thousands of history bars every second.
  if(old?.key===key && data.length && old.firstTime===data[0].time &&
    (data.length===old.count||data.length===old.count+1) &&
    (data.length===old.count?old.lastTime===data.at(-1).time&&old.prefixHash===prefixHash:old.lastTime===data.at(-2).time&&old.allHash===prefixHash)){
   const last=data.at(-1),scale=old.chart.timeScale(),range=scale.getVisibleLogicalRange();
   const atRight=!range||range.to>=old.count-12;
   old.candles.update({time:last.time,open:last.open,high:last.high,low:last.low,close:last.close});
   old.volume.update({time:last.time,value:last.vol,color:last.close>=last.open?"#ed768a":"#6d91e6"});
   for(const [i,period] of [5,20,60].entries()){
    const values=data.slice(-period),averageValue=values.reduce((sum,bar)=>sum+bar.close,0)/values.length;
    old.lines[i].update({time:last.time,value:averageValue});
   }
   applyLastBand(old.bands,data);
   old.signature=signature;old.count=data.length;old.allHash=allHash;old.prefixHash=prefixHash;old.firstTime=data[0].time;old.lastTime=data.at(-1).time;old.lastTime=last.time;
   if(atRight)scale.scrollToRealTime();
   return;
  }
  if(old?.key===key && data.length){
   const scale=old.chart.timeScale(),range=scale.getVisibleLogicalRange();
   const atRight=!range||range.to>=old.count-12;
   // Keep the currently viewed candle in place when earlier history is prepended.
   const prepend=old.firstTime!==data[0].time?Math.max(0,data.findIndex(x=>x.time===old.firstTime)):0;
   const candlesData=data.map(x=>({time:x.time,open:x.open,high:x.high,low:x.low,close:x.close}));
   old.candles.setData(candlesData);
   old.volume.setData(data.map(x=>({time:x.time,value:x.vol,color:x.close>=x.open?"#ed768a":"#6d91e6"})));
   for(const [i,period] of [5,20,60].entries())old.lines[i].setData(average(data,period));
   if(old.bands?.length){const b=bollingerFor(data);for(const [key,line] of [["upper",old.bands[0]],["middle",old.bands[1]],["lower",old.bands[2]]])line.setData(b.map(v=>({time:v.time,value:v[key]})))}
   old.signature=signature;old.count=data.length;old.allHash=allHash;old.prefixHash=prefixHash;old.firstTime=data[0].time;old.lastTime=data.at(-1).time;
   if(atRight)scale.scrollToRealTime();
   else if(range)scale.setVisibleLogicalRange({from:range.from+prepend,to:range.to+prepend});
   return;
  }
  if(old)dispose(el);
  el.replaceChildren();
  if(data.length===0){
   legend(el,stock?"해당 시간대의 확인된 시세 데이터가 없습니다.":feedError?"시세를 불러오지 못했습니다. 잠시 후 다시 연결합니다.":"실시간 시세를 연결 중입니다…");
   el.dataset.chartStatus="unavailable";
   return;
  }
  el.dataset.chartStatus="ready";
  const target=document.createElement("div");target.className="hfm-market-chart-canvas";el.appendChild(target);
  const colorUp="#ef5972",colorDown="#4b73e6";
  let chart;
  try{
   chart=library.createChart(target,{
    width:Math.max(260,target.clientWidth||el.clientWidth),
    height:Math.max(290,target.clientHeight||el.clientHeight),
    layout:{background:{type:library.ColorType.Solid,color:dark?"#111827":"#ffffff"},textColor:dark?"#bdc9dd":"#8899b2",fontFamily:"Arial, 'Malgun Gothic', sans-serif",fontSize:11},
    grid:{vertLines:{color:dark?"#263248":"#f1f4f8"},horzLines:{color:dark?"#263248":"#f1f4f8"}},
    rightPriceScale:{borderVisible:false,scaleMargins:{top:.1,bottom:.22}},
    timeScale:{borderVisible:false,timeVisible:tf!=="일봉",secondsVisible:false,barSpacing:8,rightOffset:5,fixLeftEdge:false,tickMarkFormatter:kstTickMark},
    crosshair:{mode:library.CrosshairMode.Normal,vertLine:{color:"#b2c2e4",labelBackgroundColor:"#3865ad"},horzLine:{color:"#b2c2e4",labelBackgroundColor:"#3865ad"}},
    localization:{locale:"ko-KR",timeFormatter:time=>formatChartTime(time,tf==="일봉"?"day":"full")},
    handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:true},
    handleScale:{mouseWheel:true,pinch:true}
   });
   const candles=chart.addSeries(library.CandlestickSeries,{upColor:colorUp,downColor:colorDown,borderUpColor:colorUp,borderDownColor:colorDown,wickUpColor:colorUp,wickDownColor:colorDown});
   candles.setData(data.map(x=>({time:x.time,open:x.open,high:x.high,low:x.low,close:x.close})));
   const vol=chart.addSeries(library.HistogramSeries,{priceFormat:{type:"volume"},priceScaleId:"volume",lastValueVisible:false,priceLineVisible:false,visible:options.volume});
   chart.priceScale("volume").applyOptions({scaleMargins:{top:.80,bottom:0}});
   vol.setData(data.map(x=>({time:x.time,value:x.vol,color:x.close>=x.open?"#ed768a":"#6d91e6"})));
   const lines=[];
   for(const [period,color,enabled]of [[5,"#e1a54e",options.ma5],[20,"#c85986",options.ma20],[60,"#6379cc",options.ma60]]){
    const line=chart.addSeries(library.LineSeries,{color,lineWidth:1,visible:enabled,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
    line.setData(average(data,period));lines.push(line);
   }
   const bands=[];
   if(options.bollinger){
    const values=bollingerFor(data);
    for(const [key,color]of [["upper","#7c93b8"],["middle","#9aaabe"],["lower","#7c93b8"]]){
     const line=chart.addSeries(library.LineSeries,{color,lineWidth:1,lineStyle:2,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
     line.setData(values.map(v=>({time:v.time,value:v[key]})));
     bands.push(line);
    }
   }
   // Open on readable recent candles rather than fitting thousands of history bars.
   const focusLatest=()=>chart.timeScale().setVisibleLogicalRange({from:Math.max(0,data.length-80),to:data.length+5});
   focusLatest();
   requestAnimationFrame(()=>{if(target.isConnected)focusLatest()});
   const observer=new ResizeObserver(()=>{
    if(!target.isConnected)return;
    chart.applyOptions({width:Math.max(260,target.clientWidth),height:Math.max(290,target.clientHeight)});
   });
   observer.observe(target);
   const instance={chart,observer,key,signature,allHash,prefixHash,count:data.length,firstTime:data[0].time,lastTime:data.at(-1).time,candles,volume:vol,lines,bands,onNeedOlder,lastHistoryCheck:0};
   instances.set(el,instance);
   chart.timeScale().subscribeVisibleLogicalRangeChange(range=>{
    if(!range||!instance.onNeedOlder||range.from>25||Date.now()-instance.lastHistoryCheck<1600)return;
    instance.lastHistoryCheck=Date.now();instance.onNeedOlder();
   });
  }catch(err){
   chart?.remove();
   console.warn("HFM_CHART_RENDER_FAILED",String(err?.message||"unavailable").slice(0,70));
   el.replaceChildren();legend(el,"차트를 표시할 수 없습니다. 차트 엔진 연결을 확인해 주세요.");
  }
 }
 global.HFMMarketChart=Object.freeze({mount,dispose});
})(window);

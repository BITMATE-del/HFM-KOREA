"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const html=fs.readFileSync(path.join(__dirname,"..","index.html"),"utf8");
test("stock navigation must iterate querySelectorAll collections, never querySelector",()=>{
 const wrong=[...html.matchAll(/(?<!\$)\$\((['"])[^'"]+\1\)\.forEach/g)];
 assert.equal(wrong.length,0,wrong.map(x=>x[0]).join(", "));
 for(const selector of ["[data-stock-tab]","[data-stock-goto]","[data-stock-remove]","[data-goto-symbol]","[data-quote-page]"]){
  assert.ok(html.includes("$$('"+selector+"').forEach"),"Missing collection listener "+selector);
 }
});
test("account state fetch failure is not triggered by an ordinary view render error",()=>{
 assert.match(html,/try\{render\(\)\}catch\(viewError\)/);
 assert.match(html,/HFM_RENDER_ERROR/);
});

test("stock order request accepts validated KRX codes and stable browser idempotency UUIDs",()=>{
 const engine=require("../stock-internal-engine");
 const requestKey="550e8400-e29b-41d4-a716-446655440000";
 assert.deepEqual(engine.checkOrder({symbol:"005930",side:"BUY",qty:1,requestKey}),{symbol:"005930",side:"BUY",qty:1,id:requestKey,requestKey});
 assert.equal(engine.checkOrder({symbol:5930,side:"SELL",qty:"1",requestKey}).symbol,"005930");
 assert.throws(()=>engine.checkOrder({symbol:"005930",side:"BUY",qty:1}),/INVALID_STOCK_ORDER/);
});

test("open domestic stock positions retain cost basis and show their percentage return",()=>{
 const vm=require("node:vm");
 const begin=html.indexOf("function stockPositionCost(position){");
 const end=html.indexOf("function refreshPositionPnL(){",begin);
 assert.ok(begin>0&&end>begin,"missing stock return valuation helpers");
 const segment=html.slice(begin,end);
 const context={stockFeed:{quotes:{"005930":{price:12000}}},getSym:()=>({kind:"stocks"}),price:()=>12000};
 vm.runInNewContext(segment,context);
 const position={id:"STOCK:005930",symbol:"005930",side:"BUY",qty:10,entry:10000,costKrw:"100000"};
 assert.equal(context.stockPositionCost(position),100000);
 assert.equal(context.stockPositionReturn(position),20);
 assert.equal(context.positionFloatingPnl(position),20000);
 assert.equal(context.stockPositionReturn({...position,costKrw:"110000"}),10000/110000*100);
 delete context.stockFeed.quotes["005930"];
 assert.equal(context.stockPositionReturn(position),null);
 assert.equal(context.positionFloatingPnl(position),null);
 assert.match(html,/data-position-return/);
 assert.match(html,/보유주식 수익률/);
 assert.match(html,/id="stock-return-total"/);
 assert.match(html,/costKrw:p.costKrw\?\?null/);
 assert.match(html,/data\.stockCash\+stockMarketValue/);
 assert.doesNotMatch(html,/filter\(p=>getSym\(p\.symbol\)\.kind==='stocks'\)\.slice\(0,30\)/);
});
test("market quote updates keep stock positions and their aggregate return refreshed",()=>{
 assert.match(html,/else if\(session\.on&&session\.page==='stocks'\)\{refreshPositionPnL\(\)\}/);
 assert.match(html,/id="stock-account-equity"/);
 assert.match(html,/id="stock-unrealized"/);
 assert.match(html,/if\(!q\)\{/);
 assert.match(html,/refreshPositionPnL\(\);return/);
 assert.doesNotMatch(html,/for\(const el of \$\('#trade-current,#book-current'\)\)/);
});

test("entire trading web inline script remains parseable after holdings UI changes",()=>{
 const vm=require("node:vm");
 const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).filter(x=>x.trim());
 assert.ok(scripts.length>0);
 for(const script of scripts)assert.doesNotThrow(()=>new vm.Script(script));
});

test("Naver stock changes preserve correct previous close on up and down days",()=>{
 const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
 const source=fs.readFileSync(path.join(__dirname,"../server.js"),"utf8");
 const begin=source.indexOf("price=stockNumber(row.closePriceRaw??row.closePrice);");
 const end=source.indexOf('rawTime=String(row.localTradedAt||"");',begin);
 assert.ok(begin>0&&end>begin);
 const logic=source.slice(begin,end);
 const functionText='(row)=>{let price=0,previousClose=0;const stockNumber=v=>Number(String(v??"").replace(/,/g,""));'+logic+'return {price,previousClose}}';
 const normalize=vm.runInNewContext(functionText);
 const rise=normalize({closePriceRaw:"191700",compareToPreviousClosePriceRaw:"12600",compareToPreviousPrice:{code:"2",name:"RISING"}});
 const fall=normalize({closePriceRaw:"180000",compareToPreviousClosePriceRaw:"12600",compareToPreviousPrice:{code:"5",name:"FALLING"}});
 assert.equal(rise.previousClose,179100);
 assert.equal(fall.previousClose,192600);
 assert.equal(rise.price,191700);
 assert.equal(fall.price,180000);
});
test("stock order rejects closed session as market-closed rather than stale",()=>{
 const {checkQuote}=require("../stock-internal-engine");
 assert.throws(()=>checkQuote({price:190000,asOf:"2026-11-30T06:30:00.000Z",source:"NAVER_UNOFFICIAL",marketStatus:"CLOSED",tradeable:false}),/MARKET_CLOSED/);
});


test("HSI displays full maintenance instead of exposing order controls",()=>{
 const vm=require("node:vm");
 const start=html.indexOf("function tradePage(kind){"),end=html.indexOf("function bottomTable(){",start);
 assert.ok(start>0&&end>start);
 const rendered=vm.runInNewContext(html.slice(start,end)+"\ntradePage('futures')",{
  session:{symbol:"HSI"},orderRows:positions=>{assert.equal(positions,true);return ""},head:()=>'<header>해외선물 거래</header>',
  instrumentSelect:()=>'<select id="symbol-select"><option value="HSI">항셍지수</option></select>'
 });
 assert.match(rendered,/현재 점검 중인 종목입니다/);
 assert.doesNotMatch(rendered,/id="buy-btn"|id="sell-btn"|id="hfm-market-chart"|data-submit/);
});

test("account recovery retains the last verified snapshot and isolates futures endpoint failures",()=>{
 assert.match(html,/Promise\.allSettled\(\[stateRequest\('\/api\/trading\/state'\),stateRequest\('\/api\/futures\/internal\/state'\)\]\)/);
 assert.match(html,/tradingState\.futuresReady=futures\.status==='fulfilled'/);
 assert.match(html,/tradingState\.lastFutures\|\|\{orders:\[\],positions:\[\]\}/);
 assert.match(html,/scheduleTradingStateRetry\(\)/);
 assert.match(html,/timeoutSignal\(9500\)/);
 assert.doesNotMatch(html,/Promise\.all\(\[apiCall\('\/api\/trading\/state'\),apiCall\('\/api\/futures\/internal\/state'\)\]\)/);
 assert.match(html,/if\(getSym\(session\.symbol\)\.kind==='futures'&&!tradingState\.futuresReady\)/);
});
test("futures quote status cannot hang indefinitely or throw while the quote is missing",()=>{
 assert.match(html,/timeoutSignal\(27000\)/);
 assert.match(html,/},7500\);/);
 assert.match(html,/clearTimeout\(slowTimer\)/);
 assert.match(html,/err\?\.name==="AbortError"\|\|err\?\.name==="TimeoutError"/);
 assert.match(html,/if\(heading\)heading\.textContent=error\?/);
 assert.match(html,/if\(book\)book\.textContent='—'/);
 assert.match(html,/if\(change\)change\.textContent=error\?/);
});

test("read-only chart fetch can wait for Basic provider cooldown without weakening order quote rules",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../server.js"),"utf8");
 const begin=source.indexOf('  if(url.pathname==="/api/futures/market"){');
 const end=source.indexOf('  if(url.pathname==="/api/economic-calendar"){',begin);
 assert.ok(begin>0&&end>begin);
 const market=source.slice(begin,end);
 assert.match(market,/await marketChartFetch\("\/futures\/v1\/contracts"/);
 assert.match(market,/await marketChartFetch\("\/futures\/v1\/aggs\/"/);
 assert.match(source,/first\.code!=="COOLDOWN"/);
 assert.match(source,/first\.retryAfter\*1000\+100/);
 assert.match(source,/async function executionQuote\(symbol\)/);
 assert.match(source,/const contracts=await massiveFetch\("\/futures\/v1\/contracts"/);
});

test("unlicensed display-only depth never spends the basic market chart API quota",()=>{
 const server=fs.readFileSync(path.join(__dirname,"../server.js"),"utf8");
 const start=server.indexOf('  if(url.pathname==="/api/futures/top-of-book"){');
 const end=server.indexOf('  // Read-only live trade samples',start);
 assert.ok(start>0&&end>start);
 const block=server.slice(start,end);
 assert.match(block,/if\(process\.env\.MASSIVE_FUTURES_PAID!=="true"\)return jsonResponse\(res,503/);
 assert.ok(block.indexOf('REALTIME_ENTITLEMENT_REQUIRED')<block.indexOf('await massiveFetch('));
 assert.match(server,/if\(process\.env\.HFM_PROVIDER_STARTUP_DIAGNOSTICS==="true"\)/);
});

test("futures account permission re-renders when degraded endpoint recovers",()=>{
 assert.match(html,/priorFuturesReady=tradingState\.futuresReady/);
 assert.match(html,/priorAccountError=tradingState\.error/);
 assert.match(html,/priorFuturesReady!==tradingState\.futuresReady/);
 assert.match(html,/priorAccountError!==tradingState\.error/);
});

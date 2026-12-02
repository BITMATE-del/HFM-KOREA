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
 assert.match(html,/if\(\$\('#trade-current'\)\)\$\('#trade-current'\)\.textContent=err\?/);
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

test("futures quotes show a bounded loading state and recover automatically",()=>{
 assert.match(html,/AbortSignal\.timeout\(11000\)/);
 assert.match(html,/Date\.now\(\)-\(futuresFeed\.lastRequest\[key\]\|\|0\)<9000/);
 assert.match(html,/시세 연결 지연/);
 assert.match(html,/setInterval\(\(\)=>\{if\(session\.on&&session\.page==='futures'\)loadFuturesView\(\)\},10000\)/);
});

test("HSI renders a full maintenance screen without chart, orderbook or buy/sell actions",()=>{
 const vm=require("node:vm");
 const begin=html.indexOf("function tradePage(kind){"),end=html.indexOf("function bottomTable(){",begin);
 assert.ok(begin>0&&end>begin,"trading view not found");
 const htmlResult=vm.runInNewContext(html.slice(begin,end)+"\ntradePage('futures')",{
  session:{symbol:"HSI"},head:()=>'<header>해외선물 거래</header>',
  instrumentSelect:()=>'<select id="symbol-select"><option value="HSI">항셍지수</option></select>'
 });
 assert.match(htmlResult,/현재 점검 중인 종목입니다/);
 assert.match(htmlResult,/차트·호가·매수·매도/);
 assert.match(htmlResult,/id="symbol-select"/);
 assert.doesNotMatch(htmlResult,/id="buy-btn"|id="sell-btn"|id="hfm-market-chart"|id="book-rows"|data-submit/);
 assert.match(html,/if\(session\.symbol==='HSI'\)\{toast\('항셍지수 선물은 현재 점검 중으로 거래할 수 없습니다\.'/);
});

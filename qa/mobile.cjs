const {chromium}=require('playwright-core'),fs=require('fs');
(async()=>{const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
try{
for(const width of [320,360,390,430,768,1366]){const page=await browser.newPage({viewport:{width,height:844},isMobile:width<900,hasTouch:width<900});
let mode=0;let errors=[];page.on('pageerror',e=>errors.push(e.message));
page.on('pageerror',e=>console.log('err',e.message.slice(0,110)));
page.on('console',m=>{if(m.text().includes('HFM_RENDER'))console.log(m.text())});
await page.route('**/*',r=>{
 let path=new URL(r.request().url()).pathname;
 if(path==='/')return r.fulfill({body:fs.readFileSync("index.html","utf8").replace("const liveTicks=", "window.t={session,syncTradingState,get tradingState(){return tradingState},futuresFeed,manageFuturesLiveStream,pullFuturesTop,pullFuturesChartTrades,pullFuturesMarket,renderTopOfBook};const liveTicks="),contentType:"text/html"});
 if(path==='/vendor/lightweight-charts.js')return r.fulfill({path:"node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js",contentType:"application/javascript"});
 const url=new URL(r.request().url()),period=url.searchParams.get("period"),product=url.searchParams.get("product"),contract="NQH7";
 const time=Math.floor(Date.now()/60000)*60;
 if(path.endsWith('/market'))return r.fulfill({json:{product,period,contract,quote:{price:22000,previousClose:21998},candles:url.searchParams.has('before')?[]:Array.from({length:70},(_,i)=>({time:time-(69-i)*60,open:21999,close:22000,high:22001,low:21998,volume:4}))}});
 if(path.endsWith('/top-of-book'))return r.fulfill({json:{product,contract,available:true,asOf:new Date().toISOString(),bid:{price:22000,size:13},ask:{price:22000.25,size:25}}});
 if(path.endsWith('/chart-trades'))return r.fulfill({json:{product,contract,ageSeconds:0,delayed:false,trades:[{timestamp:Date.now(),price:22002,size:2}]}});
 if(/\.(css|js)$/.test(path)&&fs.existsSync(path.slice(1)))return r.fulfill({path:path.slice(1)});
 let base={positions:[],orders:[],accountId:"99"};
 if(path==='/api/auth/me')return r.fulfill({json:{authenticated:true,user:{id:"99",username:"isolated",name:"테스트"}}});
 if(path==='/api/trading/state')return r.fulfill({json:{...base,wallet:{futuresBalance:"1000000",stocksBalance:"0"},fills:[]}});
 if(path==='/api/futures/internal/state')return r.fulfill({json:mode===1?{}:{...base,executionEnabled:true,positions:mode===2?[]:[{id:'T1',state:'OPEN',symbol:'NQ',side:'BUY',qty:2,entry:21000,marginKrw:'1000000',openedAt:new Date().toISOString()}]}});
 return r.fulfill({json:{}})});
await page.addInitScript(()=>{window.EventSource=class extends EventTarget{constructor(){super();window.es=this}close(){}}});
await page.goto("https://isolated.test/");await page.waitForTimeout(600);
page.setDefaultTimeout(4000);
const assert=require('node:assert/strict'),m=page.locator('#menu-toggle'),d=page.locator('#mobile-drawer');
await page.waitForSelector('[data-close]',{state:'attached'});
mode=1;await page.evaluate(()=>t.syncTradingState());
await page.waitForFunction(()=>!t.tradingState.pending&&!t.tradingState.futuresReady);
assert(await page.locator('[data-close]').count());assert(await page.isDisabled('#buy-btn'));
mode=0;await page.evaluate(()=>t.syncTradingState());
await page.waitForFunction(()=>t.tradingState.futuresReady);
assert(await page.locator('[data-close]').count());
const theme=page.locator('#theme-button'),dark=()=>page.evaluate(()=>document.body.classList.contains('dark'));
if(await theme.isVisible()){let prev=await dark();await theme.click();assert.notEqual(prev,await dark());await theme.click();assert.equal(prev,await dark())}
if(width<900){
 await m.tap();assert(await d.isVisible());assert.equal(await d.locator('[data-destination]').count(),9);
 await d.locator('[data-destination="notices"]').tap();assert(!(await d.isVisible()));assert.equal(await page.evaluate(()=>t.session.page),'notices');
 await m.tap();await page.touchscreen.tap(width-5,140);assert(!(await d.isVisible()));
 await m.tap();await page.locator('#drawer-close').tap();assert(!(await d.isVisible()));
 await m.tap();await page.keyboard.press("Escape");await d.waitFor({state:'hidden'});
 for(const dest of ['orders','pnl','account','support','wallet','calendar','stocks']){
 await m.tap();await d.locator('[data-destination="'+dest+'"]').tap();assert(!(await d.isVisible()));assert.equal(await page.evaluate(()=>t.session.page),dest)}
 await m.tap();await d.locator('[data-destination="futures"]').tap();assert.equal(await page.evaluate(()=>t.session.page),'futures');
}else{assert(!(await m.isVisible()));await page.locator('#sidebar [data-page=notices]').click();assert.equal(await page.evaluate(()=>t.session.page),'notices')}
assert.deepEqual(errors,[]);console.log('PASS navigation',width);await page.close()}
}finally{await browser.close()}})()
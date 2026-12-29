const {chromium}=require('playwright-core'),fs=require('fs');
(async()=>{const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
try{
for(const width of [360,390,430,1366]){const page=await browser.newPage({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600});
let mode=0;let errors=[];page.on('pageerror',e=>errors.push(e.message));
page.on('pageerror',e=>console.log('err',e.message.slice(0,110)));
page.on('console',m=>{if(m.text().includes('HFM_RENDER'))console.log(m.text())});
await page.route('**/*',r=>{
 let path=new URL(r.request().url()).pathname;
 if(path==='/')return r.fulfill({body:fs.readFileSync("index.html","utf8").replace("const liveTicks=", "window.t={session,futuresFeed,manageFuturesLiveStream,pullFuturesTop,pullFuturesChartTrades,pullFuturesMarket,renderTopOfBook};const liveTicks="),contentType:"text/html"});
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
await page.goto("https://isolated.test/");await page.waitForTimeout(1400);
console.log(width,errors, (await page.locator("body").innerText()).slice(0,300));
console.log(await page.evaluate(async()=>{
const {session,futuresFeed:f,manageFuturesLiveStream,pullFuturesChartTrades,pullFuturesMarket,renderTopOfBook}=t;
manageFuturesLiveStream();
const el=x=>document.querySelector(x),key='NQ|1min',check=(n)=>{let a=el('#book-current').textContent,b=el('#trade-current').textContent,c=f.bars[key].candles.at(-1).close;console.log(a,b,c);if(a!==b||Number(a.replaceAll(',',''))!==n||c!==n)throw Error([a,b,c,n].join('/'))};
if(!el('#hfm-market-chart canvas'))throw Error('no chart');
if(el('#ask-total').textContent!=='25'||el('#bid-total').textContent!=='13')throw Error('sizes');
if(el('#book-rows').querySelectorAll('.book-row').length!==1||el('#bid-rows').querySelectorAll('.book-row').length!==1||document.querySelectorAll('.is-reference').length||document.querySelector('.orderbook-panel').textContent.includes('참고'))throw Error('fabricated-depth');
await pullFuturesChartTrades();check(22002);
const emit=(timestamp,close,contract='NQH7')=>es.dispatchEvent(new MessageEvent('bar',{data:JSON.stringify({source:'MASSIVE_FUTURES_AGG_1SEC',product:'NQ',timestamp,open:22001,high:22005,low:21999,close,volume:5,contract})}));
f.bars["NQ|5min"]={...f.bars[key],candles:[{...f.bars[key].candles.at(-1),time:Math.floor(Date.now()/300000)*300}]};const now=Date.now();emit(now+120,22003);check(22003);if(f.bars['NQ|5min'].candles.at(-1).close!==22003)throw Error('5min');emit(now-800,22001);check(22003);emit(now+250,22004,'NQM7');check(22003);
f.lastRequest[key]=0;await pullFuturesMarket("NQ","1분");check(22003);
f.top.NQ.asOf=new Date(now-30000).toISOString();renderTopOfBook('NQ');if(el('.is-real[data-book-price]'))throw Error('stale book');
return ['PASS sync, fallback, out-of-order, contract, REST, stale quote',document.documentElement.scrollWidth,el('#live-prices').getBoundingClientRect().width]}));
if(errors.length)throw Error(errors.join());await page.close()}
}finally{await browser.close()}})()

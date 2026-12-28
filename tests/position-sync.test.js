const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict'),test=require('node:test');
const html=fs.readFileSync('index.html','utf8');
test('account scripts parse',()=>{for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(m[1])});
test('loss, invalid JSON, wrong account, recovery and confirmed close',async()=>{
 const c=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},appState:{user:{id:'1'}},data:{},session:{on:true,page:'futures'},render(){},resolveHeldStockNames(){},timeoutSignal(){},setTimeout(){return 1},clearTimeout(){}});
 vm.runInContext(html.slice(html.indexOf('const tradingState='),html.indexOf('async function submitServerOrder'))+';this.s=tradingState',c);
 const base={orders:[],positions:[],accountId:'1',executionEnabled:true};
 let f={...base,positions:[{id:'abc',symbol:'NQ',side:'BUY',qty:1,entry:100,state:'OPEN'}]};
 c.fetch=async path=>({ok:true,json:async()=>path.includes('trading')?{...base,wallet:{futuresBalance:'1000',stocksBalance:'0'},fills:[]}:f});
 async function poll(){c.syncTradingState();await new Promise(r=>setImmediate(r))}
 await poll();assert.equal(c.data.positions.length,1);
 for(let i=0;i<100;i++){
 f=[null,{},{...base,accountId:'2'},undefined][i%4];await poll();assert.equal(c.s.futuresReady,false);assert.equal(c.data.positions[0].id,'abc')}
 f=base;c.syncTradingState();c.s.epoch++;await new Promise(r=>setImmediate(r));assert.equal(c.data.positions.length,1);
 await poll();assert.equal(c.s.futuresReady,true);assert.equal(c.data.positions.length,0)
});
test('mobile positions distinguish loading, settled, and delayed display',()=>{
 const state={loaded:false,futuresReady:false};
 const c=vm.createContext({session:{page:'futures',bottom:'positions'},tradingState:state,appState:{user:{}},data:{orders:[],positions:[]},X:String,dt:String,fmt:String});
 vm.runInContext(html.slice(html.indexOf('function orderRows('),html.indexOf('function tradePage(')),c);
 vm.runInContext(html.slice(html.indexOf('function bottomTable()'),html.indexOf('function accountTable()'))+html.split('\n').find(x=>x.startsWith('function accountTable()')),c);
 assert.match(c.bottomTable(),/계좌 확인 중/);
 state.loaded=true;state.futuresReady=true;
 c.data.orders.push({symbol:'NQ',qty:2,action:'CLOSE',id:'1234',internalFutures:true,status:'filled',at:'2026',fillPrice:21001});
 assert.doesNotMatch(c.bottomTable(),/최근 청산 체결/);assert.match(c.bottomTable(),/보유 포지션이 없습니다/);
 state.error='stale';state.futuresReady=false;
 assert.match(c.bottomTable(),/갱신 지연/);assert.doesNotMatch(c.bottomTable(),/보유 포지션이 없습니다/);
});

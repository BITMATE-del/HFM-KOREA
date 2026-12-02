"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
const engine=fs.readFileSync(path.join(__dirname,"../futures-internal-engine.js"),"utf8");

test("additional entry action is available only for an existing internal futures lot",()=>{
 assert.match(html,/o\.internalFutures\?\`<button class="btn btn-small" data-add-position=/);
 assert.match(html,/o\.side==='BUY'\?'추가 매수':'추가 매도'/);
 assert.match(html,/\[data-add-position\]/);
 assert.match(html,/function addToFuturesPosition\(id\)/);
});
test("additional entry uses existing secured futures OPEN order, bound to the lot symbol and direction",()=>{
 const start=html.indexOf("function addToFuturesPosition(id){");
 const end=html.indexOf("function closePosition(id){",start);
 assert.ok(start>0&&end>start);
 const src=html.slice(start,end);
 assert.match(src,/latest\.symbol!==p\.symbol\|\|latest\.side!==p\.side/);
 assert.match(src,/action:'OPEN',symbol:p\.symbol,side:p\.side,qty:selectedQty,type:'MARKET'/);
 assert.match(src,/requestKey=crypto\.randomUUID\(\)/);
 assert.match(src,/Number\.isSafeInteger\(amount\)/);
 assert.match(src,/syncTradingState\(\)/);
 assert.doesNotMatch(src,/UPDATE hf_|DELETE FROM|\/api\/stocks\/internal/);
});
test("the secured futures engine combines same-side positions with margin and fee checks",()=>{
 assert.match(engine,/if\(o\.action==="OPEN"\)/);
 assert.match(engine,/calc\.availableMargin/);
 assert.match(engine,/mergeOpenPosition\(c,userId,id,o\.symbol,o\.side,o\.qty,price,margin\)/);
 assert.match(engine,/mergeOpenPosition\(c,order\.user_id,order\.id,order\.symbol,order\.side,order\.qty,px,margin\)/);
 assert.match(engine,/CREATE UNIQUE INDEX IF NOT EXISTS hf_futures_open_one_direction/);
 assert.match(engine,/INSERT INTO hf_futures_internal_positions/);
 assert.match(engine,/UNIQUE\(user_id,request_key\)/);
 assert.match(engine,/WALLET_UPDATE_FAILED/);
});
test("all inline scripts still parse",()=>{
 const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)];
 for(const s of scripts)if(s[1].trim())assert.doesNotThrow(()=>new vm.Script(s[1]));
});

test("additional long or short averages into one position with original opening time and stable ID",()=>{
 const {weightedEntry,input}=require("../futures-internal-engine");
 const first=weightedEntry(1,22000.25,2,22001.25);
 assert.ok(Math.abs(first-22000.9166666667)<0.000001);
 assert.equal(weightedEntry(2,22002,1,21999),22001);
 assert.throws(()=>weightedEntry(10000,22000,1,22001),/POSITION_QTY_LIMIT/);
 const key="00000000-0000-4000-8000-000000000009";
 assert.equal(input({symbol:"NQ",side:"SELL",action:"OPEN",qty:100,type:"MARKET",requestKey:key}).qty,100);
 assert.throws(()=>input({symbol:"NQ",side:"SELL",action:"OPEN",qty:101,type:"MARKET",requestKey:key}),/INVALID_ORDER/);
 assert.equal(input({symbol:"NQ",side:"SELL",action:"CLOSE",qty:101,type:"MARKET",positionId:key,requestKey:key}).qty,101);
 assert.match(engine,/state='MERGED',merged_into=\$2/);
 assert.match(engine,/FUTURES_POSITION_CONSOLIDATED/);
 assert.match(engine,/SMOKE_POSITION_MERGE_FAILED/);
 assert.match(engine,/SMOKE_MERGE_DOUBLE_COUNT/);
 assert.match(engine,/SMOKE_OPPOSITE_SIDE_MERGED/);
});
test("additional entry UI states weighted-average merging rather than separate lots",()=>{
 assert.match(html,/추가 진입하면 같은 종목·같은 방향 포지션의 계약수가 합산되고 평균 진입가가 가중평균으로 변경됩니다/);
 assert.doesNotMatch(html,/추가 진입은 별도의 체결 포지션으로 기록됩니다/);
});

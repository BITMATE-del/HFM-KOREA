"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const events=require("../stock-event-api");
const load=name=>fs.readFileSync(path.join(__dirname,"..",name),"utf8");
test("event grant accepts zero-cost simulated shares and multiple distinct members",()=>{
 const data=events.validGrant({symbol:"005930",qty:"1",unitCostKrw:"0",eventKey:"EVENT-REG-1",eventName:"신규회원 지급",userIds:["1","2"],notifyMember:true,notificationTitle:"지급 완료"});
 assert.equal(data.qty,1);assert.equal(data.unitCostKrw,0);assert.deepEqual(data.userIds,["1","2"]);
 assert.equal(data.symbol,"005930");assert.equal(data.notifyMember,true);
});
test("event grant rejects invalid or duplicated requests without member asset changes",()=>{
 const request={symbol:"005930",qty:"1",unitCostKrw:"0",eventKey:"EVENT-REG-1",eventName:"신규회원 지급",userIds:["1"]};
 for(const invalid of [{userIds:["1","1"]},{symbol:"ABCD"},{qty:0},{unitCostKrw:-1},{eventKey:""}]){
  assert.throws(()=>events.validGrant({...request,...invalid}),/INVALID_EVENT_REQUEST/);
 }
});
test("21-day restriction is based on the actual grant date",()=>{
 const grantedAt="2026-11-30T01:00:00.000Z";
 assert.equal(events.LOCK_DAYS,21);
 assert.equal(events.lockedUntil(grantedAt).toISOString(),"2026-12-21T01:00:00.000Z");
});
test("admin page restores grants, multi-selection, reversal and notification settings",()=>{
 const admin=load("admin.html");
 assert.match(admin,/data-tab="stockEvents"/);
 assert.match(admin,/async function stockEvents\(\)/);
 assert.match(admin,/\/api\/admin\/stock-events/);
 assert.match(admin,/notificationTitle/);
 assert.match(admin,/eventSelection/);
 assert.match(admin,/data-event-reverse/);
 for(const script of [...admin.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]){
  assert.doesNotThrow(()=>new vm.Script(script[1]));
 }
});
test("sales respect gifted-share lock while preserving ordinary holdings",()=>{
 const engine=load("stock-internal-engine.js"),api=load("stock-event-api.js"),server=load("server.js"),web=load("index.html");
 assert.match(server,/stockEvents\.route\(req,res,url\)/);
 assert.match(engine,/stockEvents\.consumeForSale\(c,userId,symbol,qty/);
 assert.match(api,/if\(qty>Number\(totalQty\)-locked\)fail\("EVENT_SHARES_LOCKED"\)/);
 assert.match(api,/Math\.min\(qty,ordinary\)/);
 assert.match(api,/SELL_CONSUME/);
 assert.match(api,/reversed_at=NOW\(\),available_qty=0/);
 assert.match(engine,/SMOKE_EVENT_AFTER_LOCK_FAILED/);
 assert.match(web,/\/api\/stock-event-messages/);
 assert.match(web,/EVENT_SHARES_LOCKED/);
});

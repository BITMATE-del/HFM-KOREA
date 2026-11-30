"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {normalizeRow,normalizeFeed,getCalendar}=require("../economic-calendar");
test("calendar maps calendar week timestamps to UTC and keeps only provided figures",()=>{
 const item=normalizeRow({title:"Non-Farm Employment Change",country:"USD",date:"2026-12-04T08:30:00-05:00",impact:"High",forecast:"92K",previous:"165K"});
 assert.equal(item.at,"2026-12-04T13:30:00.000Z");
 assert.equal(item.importance,"높음");assert.equal(item.actual,null);
 assert.equal(item.forecast,"92K");
});
test("calendar rejects malformed dates and sorts weekly events by ISO timestamp",()=>{
 assert.equal(normalizeRow({title:"CPI",country:"USD",date:"unknown"}),null);
 assert.equal(normalizeRow({title:"",country:"USD",date:"2026-12-04T08:30:00-05:00"}),null);
 const sorted=normalizeFeed([{title:"B",country:"USD",date:"2026-12-04T10:00:00-05:00",impact:"Medium"},{title:"A",country:"CNY",date:"2026-11-30T20:30:00-05:00",impact:"Low"}]);
 assert.deepEqual(sorted.map(x=>x.title),["A","B"]);
});
test("economic calendar uses one server-side upstream fetch for repeated reads",async()=>{
 let count=0;const now=Date.UTC(2026,10,30);
 const fetcher=async()=>{count++;return {ok:true,text:async()=>JSON.stringify([{title:"CPI",country:"USD",date:"2026-11-30T09:45:00-05:00",impact:"High",forecast:"3%",previous:"2%"}])}};
 const first=await getCalendar(fetcher,()=>now);
 const second=await getCalendar(fetcher,()=>now+1000);
 assert.equal(count,1);assert.deepEqual(first.events,second.events);assert.equal(first.stale,false);
});
test("calendar view has no hard-coded placeholder rows and displays unavailable actuals honestly",()=>{
 const page=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
 const server=fs.readFileSync(path.join(__dirname,"../server.js"),"utf8");
 assert.match(page,/\/api\/economic-calendar/);
 assert.match(page,/calendarKst/);
 assert.match(page,/calendar-impact/);
 assert.doesNotMatch(page,/일정 데이터 미연동/);
 assert.match(server,/economicCalendar\.getCalendar\(\)/);
});

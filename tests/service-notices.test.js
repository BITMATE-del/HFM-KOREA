"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {notices,seedServiceNotices}=require("../service-notices");
test("member notices show natural titles and no archive disclaimers",()=>{
 assert.equal(notices.length,45);
 assert.ok(notices.every(n=>n.title.length<=160&&n.body.length<=10000));
 assert.ok(notices.every(n=>!n.title.includes("아카이브")&&!n.body.includes("최초 게시 시각")&&!n.body.includes("아카이브")));
 assert.ok(notices.some(n=>n.title.includes("2024년 6월 서비스 개설")));
 assert.equal(new Set(notices.map(n=>n.title)).size,45);
});
test("existing notices are updated in place, retain original timestamps and preserve custom text",async()=>{
 const calls=[];
 await seedServiceNotices({query:async(sql,args)=>{calls.push({sql,args});return{rowCount:1}}});
 assert.equal(calls.length,90);
 assert.equal(calls.filter(x=>x.sql.startsWith("UPDATE")).length,45);
 assert.equal(calls.filter(x=>x.sql.startsWith("INSERT")).length,45);
 assert.ok(calls.every(x=>!x.sql.includes("created_at")));
 assert.ok(calls.every(x=>x.sql.includes("NOT EXISTS")));
 assert.ok(calls.some(x=>x.args.some(v=>typeof v==="string"&&v.startsWith("[운영 안내 아카이브"))));
});
test("notices page shows normal date, category and search but no archive UI",()=>{
 const src=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
 assert.match(src,/noticeFilter/);
 assert.match(src,/notice-type/);
 assert.match(src,/notice-keyword/);
 assert.doesNotMatch(src,/noticeArchiveFilter|notice-year|아카이브의 연월/);
 const app=fs.readFileSync(path.join(__dirname,"../app-api.js"),"utf8");
 assert.match(app,/seedServiceNotices\(pool\)/);
 const scripts=[...src.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).filter(x=>x.trim());
 assert.ok(scripts.length);
 for(const script of scripts)assert.doesNotThrow(()=>new vm.Script(script));
});

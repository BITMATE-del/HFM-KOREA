"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {notices,seedServiceNotices}=require("../service-notices");
test("notices include every month from verified June 2024 inception to December 2026",()=>{
 const months=notices.filter(n=>n.title.startsWith("[운영 안내 아카이브")).map(n=>n.title.match(/(20\d{2})\.(\d{2})/)).filter(Boolean).map(m=>m[1]+"-"+m[2]);
 const expected=[];for(let y=2024;y<=2026;y++)for(let m=y===2024?6:1;m<=12;m++)expected.push(y+"-"+String(m).padStart(2,"0"));
 assert.deepEqual(months,expected);
 assert.equal(notices.length,45);
 assert.ok(notices.every(n=>n.title.length<=160&&n.body.length<=10000));
});
test("seed keeps genuine creation dates and never replaces existing notices",async()=>{
 const calls=[];await seedServiceNotices({query:async(sql,args)=>{calls.push({sql,args});return{rowCount:1}}});
 assert.equal(calls.length,notices.length);
 assert.ok(calls.every(x=>/WHERE NOT EXISTS/.test(x.sql)&&!/created_at/.test(x.sql)));
 assert.ok(calls.every(x=>x.args.length===3));
});
test("archive headings refer to periods covered, not invented original post timestamps",()=>{
 const src=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
 assert.match(src,/noticeArchiveFilter/);
 assert.match(src,/아카이브의 연월은 안내 주제의 대상 시기/);
 assert.match(src,/notice-year/);
 assert.match(src,/notice-keyword/);
 const app=fs.readFileSync(path.join(__dirname,"../app-api.js"),"utf8");
 assert.match(app,/seedServiceNotices\(pool\)/);
 assert.doesNotMatch(app,/await require\("\.\/service-notices"\)\.seedServiceNotices\(c\)/);
 const scripts=[...src.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).filter(x=>x.trim());
 assert.ok(scripts.length);
 for(const script of scripts)assert.doesNotThrow(()=>new vm.Script(script));
});

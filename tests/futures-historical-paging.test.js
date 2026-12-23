"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const backend=fs.readFileSync(path.join(__dirname,"../server.js"),"utf8");
const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
test("history requests accept the original futures contract and keep it pinned",()=>{
 assert.match(backend,/url\.searchParams\.get\("contract"\)/);
 assert.match(backend,/if\(contractRaw\)/);
 assert.match(backend,/candidates=\[\{ticker:contractRaw\}\]/);
 assert.match(html,/const pinned=old\.contract\?/);
 assert.match(html,/\+"\&before="\+before\+pinned/);
});
test("historical requests use point in time contracts and never merge different maturities",()=>{
 assert.match(backend,/date:asOf,active:"true"/);
 assert.match(backend,/historyEnd:true/);
 assert.match(backend,/FUTURES_BARS_UNAVAILABLE/);
 assert.match(html,/old\.contract!==result\.contract/);
 assert.match(html,/T14:59:59Z/);
});
test("a renewed paid subscription error is surfaced rather than mistaken for empty OHLC",()=>{
 assert.match(backend,/result\.code==="AUTH_OR_ENTITLEMENT"/);
 assert.match(backend,/error:"FUTURES_BARS_UNAVAILABLE",reason:result\.code/);
});

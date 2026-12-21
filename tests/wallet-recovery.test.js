"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {wallet}=require("../funding-api");

function fakeDb({ledger=[],approved=[],historical=false}={}){
 const calls=[];
 let stored=null;
 let reads=0;
 const db={
  calls,
  async query(sql,params=[]){
   calls.push({sql,params});
   if(sql.startsWith("SELECT futures_balance,stocks_balance FROM hf_wallets")){
    reads++;
    return stored?{rowCount:1,rows:[stored]}:{rowCount:0,rows:[]};
   }
   if(sql.includes("DISTINCT ON (account)"))
    return {rowCount:ledger.length,rows:ledger};
   if(sql.includes("FROM hf_funding_requests WHERE user_id=$1 AND status='APPROVED'"))
    return {rowCount:approved.length,rows:approved};
   if(sql.startsWith("SELECT to_regclass"))
    return {rowCount:1,rows:[{rel:historical&&params[0]==="public.hf_orders"?"hf_orders":null}]};
   if(sql.includes("FROM information_schema.columns"))
    return {rowCount:1,rows:[{column_name:"user_id"}]};
   if(sql.startsWith("SELECT 1 FROM hf_orders"))
    return historical?{rowCount:1,rows:[{exists:1}]}:{rowCount:0,rows:[]};
   if(sql.startsWith("INSERT INTO hf_wallets(")){
    stored={futures_balance:params[1],stocks_balance:params[2]};
    return {rowCount:1,rows:[{user_id:params[0]}]};
   }
   if(sql.startsWith("INSERT INTO hf_audit("))return {rowCount:1,rows:[]};
   throw Error("Unexpected SQL: "+sql);
  }
 };
 return db;
}
test("new member without history gets zero-initialized wallet",async()=>{
 const db=fakeDb();
 const result=await wallet(db,17);
 assert.equal(result.futures_balance,"0");
 assert.equal(result.stocks_balance,"0");
 assert.equal(db.calls.filter(x=>x.sql.startsWith("INSERT INTO hf_wallets")).length,1);
 assert.equal(db.calls.filter(x=>x.sql.startsWith("INSERT INTO hf_audit")).length,1);
});
test("missing wallet with verified ledger is recovered using last recorded balances",async()=>{
 const db=fakeDb({
  ledger:[{account:"FUTURES",balance_after:"5000042",id:"51"},{account:"STOCKS",balance_after:"80000",id:"52"}],
  approved:[{account:"FUTURES",cnt:1}]
 });
 const result=await wallet(db,31);
 assert.equal(result.futures_balance,"5000042");
 assert.equal(result.stocks_balance,"80000");
 assert.equal(db.calls.find(x=>x.sql.startsWith("INSERT INTO hf_wallets")).params[1],"5000042");
});
test("missing wallet with trades but no ledger is never silently reset to zero",async()=>{
 const db=fakeDb({historical:true});
 await assert.rejects(()=>wallet(db,47),/WALLET_RECOVERY_REQUIRED/);
 assert.equal(db.calls.filter(x=>x.sql.startsWith("INSERT INTO hf_wallets")).length,0);
});
test("approved funding with no corresponding ledger requires manual recovery",async()=>{
 const db=fakeDb({approved:[{account:"FUTURES",cnt:1}]});
 await assert.rejects(()=>wallet(db,3),/WALLET_RECOVERY_REQUIRED/);
 assert.equal(db.calls.filter(x=>x.sql.startsWith("INSERT INTO hf_wallets")).length,0);
});

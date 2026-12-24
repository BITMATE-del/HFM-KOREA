// Isolated adapter, no network, no PostgreSQL or production credentials.
const {DatabaseSync}=require('node:sqlite'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('fs');
const tmp=fs.mkdtempSync(require('os').tmpdir()+'/hfm-isolated-'),file=tmp+'/orders.db';
let db=new DatabaseSync(file);db.exec("PRAGMA journal_mode=WAL;");
db.exec(`
create table hf_users(id integer primary key,status text);
create table hf_wallets(user_id integer primary key,futures_balance integer,updated_at);
create table hf_member_restrictions(user_id,futures_blocked);
create table hf_futures_internal_orders(id text primary key,user_id integer,request_key,action,symbol,side,qty,order_type,limit_price,position_id,status,fill_price,fee_krw,realized_pnl_krw,source,quote_at,fx_krw,unique(user_id,request_key));
create table hf_futures_internal_positions(id text primary key,user_id integer,open_order_id unique,symbol,side,qty,entry_price real,margin_krw,state default 'OPEN',closed_at,close_order_id unique);
create table hf_positions(user_id,symbol,qty,state,product);
create table hf_funding_requests(user_id,amount,account,kind,status);
create table hf_wallet_ledger(user_id,request_id,futures_order_id unique,account,delta integer,balance_after integer);
create table hf_audit(actor_id,action,target,detail);
`);
const c={async query(sql,params=[]){
 const binds=[];
 sql=sql.replace(/ FOR UPDATE/g,'').replace(/::(bigint|jsonb)/g,'').replaceAll('NOW()','CURRENT_TIMESTAMP').replace(/\$(\d+)/g,(_,i)=>{binds.push(params[i-1]);return '?'});
 const rows=db.prepare(sql).all(...binds);return {rowCount:rows.length,rows};
}};
function load(){
 let m={exports:{}};
 new Function("module","require",fs.readFileSync('futures-internal-engine.js','utf8'))(m,p=>p==='./funding-api'?{wallet:async()=>{}}:['./app-api','./stock-internal-engine'].includes(p)?{}:require(p));
 return m.exports;
}
let engine=load();
const one=(s,...args)=>db.prepare(s).get(...args);
function quote(){return {asOf:new Date().toISOString(),symbol:'NQ',source:'MASSIVE_FUTURES',licensed:true,marketOpen:true,bid:21999.75,ask:22000}}
async function order(u,o){
 db.exec("BEGIN");
 try{let r=await engine.executeInTransaction(c,u,o,quote());db.exec("COMMIT");return r}
 catch(e){db.exec("ROLLBACK");throw e}
}
const request=(action,id)=>engine.input({symbol:"NQ",action,side:id?'SELL':'BUY',qty:1,type:'MARKET',requestKey:crypto.randomUUID(),positionId:id});
(async()=>{
 let restarts=0;
 for(let u=1;u<=500;u++){
 db.exec("insert into hf_users values("+u+",'ACTIVE');insert into hf_wallets values("+u+",10000000,NULL)");
 const open=request('OPEN');
 assert.equal((await order(u,open)).duplicate,false);
 assert.equal((await order(u,open)).duplicate,true);
 if(u%16===0&&restarts<30){db.close();db=new DatabaseSync(file);engine=load();restarts++}
 const id=one("select id from hf_futures_internal_positions where user_id=? and state='OPEN'",u).id;
 let close=request("CLOSE",id);
 await order(u,close);assert.equal((await order(u,close)).duplicate,true);
 await assert.rejects(order(u,request("CLOSE",id)),/POSITION_NOT_OPEN/);
 assert.equal(one("select futures_balance b from hf_wallets where user_id=?",u).b,10000000-3000-7000);
 }
 assert.equal(one("select count(*) n from hf_futures_internal_positions where state='OPEN'").n,0);
 assert.equal(one("select count(*) n from hf_wallet_ledger").n,1000);
 assert.equal(one("select count(*) n from hf_futures_internal_orders where status='FILLED'").n,1000);
 assert.equal(restarts,30);
 console.log('Passed: 1000 fills, 1000 idempotent retries, 500 rejected second closes, 30 reopen cycles');
 const http=require('node:http'),server=http.createServer(async(req,res)=>{
 const user=Number(req.url.slice(1));const o=await c.query("SELECT * FROM hf_futures_internal_orders WHERE user_id=$1",[user]);
 setTimeout(()=>res.end(JSON.stringify(o.rows)),2500);
 });
 server.listen(0,'127.0.0.1',2048,async()=>{try{
 await Promise.all(Array.from({length:500},(_,i)=>new Promise((resolve,reject)=>{
 setTimeout(()=>http.get('http://127.0.0.1:'+server.address().port+'/'+(i+1),{agent:false},res=>{let str='';res.on('data',d=>str+=d);res.on('end',()=>{const rows=JSON.parse(str);assert.equal(rows.length,2);assert(rows.every(r=>r.user_id===i+1));resolve()})}).on('error',reject),Math.floor(i/10)*30)})));
 console.log("500 parallel loopback order history reads passed");
 }finally{server.close();db.close();fs.rmSync(tmp,{recursive:true});}});
})()

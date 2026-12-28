const {PGlite}=require('@electric-sql/pglite'),http=require('node:http'),assert=require('node:assert/strict'),fs=require('fs'),crypto=require('crypto');
(async()=>{
 let db=new PGlite();
 await db.exec(`
 create table hf_users(id bigint primary key,status text);
 create table hf_wallets(user_id bigint primary key,futures_balance bigint,updated_at timestamptz);
 create table hf_member_restrictions(user_id bigint,futures_blocked boolean);
 create table hf_positions(id bigint,entry_price numeric,side text,user_id bigint,symbol text,qty int,state text,product text);
 create table hf_funding_requests(user_id bigint,amount bigint,account text,kind text,status text);
 create table hf_wallet_ledger(user_id bigint,request_id uuid,account text,delta bigint,balance_after bigint);
 create table hf_audit(actor_id bigint,action text,target text,detail jsonb);
 insert into hf_users values(1,'ACTIVE');
 insert into hf_wallets values(1,10000000,now());`);
 const pool={async connect(){return pool},release(){},async query(s,p){const r=await db.query(s,p);return {rows:r.rows,rowCount:r.rows.length||r.affectedRows}}};
 const cookie=crypto.randomUUID();
 for(const [path,exports] of Object.entries({'../app-api':{pool,auth:async req=>req.headers.cookie==='sid='+cookie?{id:1}:null},'../funding-api':{wallet:async()=>{}},'../stock-internal-engine':{ensure:async()=>{}}})){
 const id=require.resolve(path);require.cache[id]={id,filename:id,loaded:true,exports}}
 const engine=require('../futures-internal-engine');
 await engine.ensure();
 let bid=21999.75;
 const quote=async symbol=>({symbol,bid,ask:bid+.25,asOf:new Date().toISOString(),source:'MASSIVE_FUTURES',licensed:true,marketOpen:true,contract:'NQH7'});
 let serial=Promise.resolve(),offline=false;
 async function handle(req,res){
 const url=new URL(req.url,'http://127.0.0.1'),p=url.pathname;
 const send=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x))};
 if(p==='/ready')return send({ok:true});
 if(p==='/api/auth/login'){
 let raw='';for await(const s of req)raw+=s;
 assert.deepEqual(JSON.parse(raw),{id:'fixture',password:'local-only'});
 res.setHeader("Set-Cookie","sid="+cookie+"; HttpOnly; Path=/");return send({user:{id:'1'}})}
 if(req.headers.cookie!=='sid='+cookie){res.writeHead(401);return res.end()}
 if(p==="/fixture/offline"||p==="/fixture/online"){offline=p.endsWith("offline");return send({ok:true})}
 if(offline&&p.endsWith("internal/state")){res.destroy();return}
 if(await engine.route(req,res,url,quote))return;
 const money=async()=>Number((await db.query('select futures_balance from hf_wallets')).rows[0].futures_balance);
 if(p==='/api/trading/state')return send({accountId:'1',positions:[],wallet:{futuresBalance:await money()}});
 if(p==='/api/futures/top-of-book')return send({product:'NQ',contract:'NQH7',available:true,ageSeconds:0,asOf:new Date().toISOString(),bid:{price:bid,size:21},ask:{price:bid+.25,size:13}});
 if(p==='/api/futures/market')return send({product:url.searchParams.get('product'),contract:'NQH7',period:url.searchParams.get('period'),candles:Array.from({length:100},(_,i)=>({time:Math.floor(Date.now()/60000)*60+(i-99)*60,open:Math.round(21975+i/4+Math.sin(i/4)*5),close:i===99?22000:Math.round(21975+(i+1)/4+Math.sin((i+1)/4)*5),high:Math.round(21979+i/4+Math.sin(i/4)*5),low:Math.round(21971+i/4+Math.sin(i/4)*5),volume:2+i%9}))});
 if(p==='/fixture/trigger'){bid=22010;await engine.risk.scan(quote);await engine.risk.scan(quote);return send({ok:true})}
 if(p==='/fixture/verify'){
 const st=await engine.state(1);assert.equal(st.positions.length,0);assert.equal(st.orders.filter(o=>o.status==='FILLED').length,5);
 assert.equal(st.orders.filter(o=>o.status==='CANCELLED').length,2);
 assert.deepEqual(st.orders.filter(o=>o.status==="FILLED").reverse().map(o=>[o.action,o.side,o.qty]),[["OPEN","BUY",2],["CLOSE","SELL",1],["CLOSE","SELL",1],["OPEN","SELL",1],["CLOSE","BUY",1]]);assert.equal(await money(),9683000);
 const ledger=(await db.query("select * from hf_wallet_ledger")).rows;
 assert.equal(ledger.length,5);assert.equal(ledger.reduce((v,r)=>v+Number(r.delta),10000000),await money());
 assert.equal((await db.query("select * from hf_audit where action='HTS_EXIT_TRIGGER'")).rows.length,1);
 const samples=[];
 for(let i=0;i<50;i++){
 const t=performance.now();const check=await engine.state(1);assert.equal(check.wallet.futuresBalance,"9683000");assert.equal(check.positions.length,0);samples.push(performance.now()-t);
 }
 console.log("PASS snapshot p95 ms",samples.sort((a,b)=>a-b)[47]);
 const dump=await db.dumpDataDir();
 const recovered=new PGlite({loadDataDir:dump});
 for(const name of ['hf_wallets','hf_wallet_ledger','hf_futures_internal_positions','hf_futures_internal_orders','hf_audit']){
 const query='SELECT row_to_json(t)::text AS payload FROM '+name+' t ORDER BY 1';
 assert.deepEqual((await recovered.query(query)).rows,(await db.query(query)).rows)}
 await recovered.close();console.log("PASS isolated backup restored five tables");
 console.log("PASS Windows installed HTS - 5 fills, 2 cancelled, one OCO, balanced ledger",await money());
 return send({ok:true})}
 res.writeHead(404);res.end()
 }
 http.createServer((req,res)=>{serial=serial.then(()=>handle(req,res)).catch(e=>{console.error(e);res.statusCode=500;res.end('{}')})}).listen(18467,'127.0.0.1');
})().catch(e=>{console.error(e);process.exit(1)})

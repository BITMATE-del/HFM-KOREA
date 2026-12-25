const {PGlite}=require('@electric-sql/pglite'),http=require('node:http'),assert=require('node:assert/strict'),fs=require('fs'),crypto=require('crypto');
(async()=>{
 const db=new PGlite();
 await db.exec(`
 create table hf_users(id bigint primary key,status text);
 create table hf_wallets(user_id bigint primary key,futures_balance bigint,updated_at timestamptz);
 create table hf_member_restrictions(user_id bigint,futures_blocked boolean);
 create table hf_positions(id bigint,entry_price numeric,side text,user_id bigint,symbol text,qty int,state text,product text);
 create table hf_funding_requests(user_id bigint,amount bigint,account text,kind text,status text);
 create table hf_wallet_ledger(user_id bigint,request_id uuid,account text,delta bigint,balance_after bigint);
 create table hf_audit(actor_id bigint,action text,target text,detail jsonb);
 insert into hf_users select i,'ACTIVE' from generate_series(1,500)i;
 insert into hf_wallets select i,10000000,now() from generate_series(1,500)i;`);
 const users=new Map(Array.from({length:500},(_,i)=>[crypto.randomUUID(),i+1]));
 const pool={async connect(){return pool},release(){},async query(s,p){const r=await db.query(s,p);return {rows:r.rows,rowCount:r.rows.length||r.affectedRows}}};
 for(const [path,exports] of Object.entries({'./app-api':{pool,auth:async req=>({id:users.get(req.headers.cookie)})},'./funding-api':{wallet:async()=>{}},'./stock-internal-engine':{ensure:async()=>{}}})){
 const id=require.resolve(path);require.cache[id]={id,filename:id,loaded:true,exports}}
 const engine=require('./'+process.argv[2]);await engine.ensure();
 const quote=async symbol=>({symbol,bid:21999.75,ask:22000,asOf:new Date().toISOString(),source:'MASSIVE_FUTURES',licensed:true,marketOpen:true,contract:'NQH7'});
 const state='/api/futures/internal/state',order='/api/futures/internal/order';
 let active=0,peak=0,errors=0,rounds=0,checks=0,worst=0,clients=0,start=0,detail='boot',maxGap=0;
 const metrics=()=>({detail,seconds:Math.floor(process.uptime()-start),clients,peak,rounds,checks,errors,worstMs:worst,maxGap,rss:Math.round(process.memoryUsage().rss/1048576)});
 const probe=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(metrics()))});
 probe.listen(Number(process.env.PORT||3000),'::');
 const srv=http.createServer(async(req,res)=>{
 if(!users.has(req.headers.cookie)){res.writeHead(401);res.end();return}
 active++;peak=Math.max(active,peak);res.on('close',()=>active--);
 if(rounds===0&&req.url===state)await new Promise(r=>setTimeout(r,1200));
 try{await engine.route(req,res,new URL(req.url,'http://localhost'),quote)}catch(e){res.destroy()}
 });
 srv.keepAliveTimeout=125000;
 srv.on("connection",s=>{clients++;s.on("close",()=>clients--)});
 await new Promise(r=>srv.listen(0,'127.0.0.1',2048,r));
 const peers=[...users].map(([cookie,id])=>({cookie,id,agent:new http.Agent({keepAlive:true,maxSockets:1})}));
 function call(peer,body){return new Promise((resolve,reject)=>{
 const req=http.request({host:'127.0.0.1',port:srv.address().port,path:body?order:state,method:body?'POST':'GET',agent:peer.agent,headers:{cookie:peer.cookie,'Content-Type':'application/json'}},res=>{
 let s='';res.on('data',x=>s+=x);res.on('error',reject);res.on('end',()=>{try{assert.equal(res.statusCode,200);resolve(JSON.parse(s))}catch(e){reject(e)}})});
 req.on('error',reject);req.setTimeout(30000,()=>req.destroy(new Error('deadline')));req.end(body?JSON.stringify(body):undefined);
 })}
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const action=(side,pos)=>({symbol:'NQ',action:pos?'CLOSE':'OPEN',positionId:pos,side,qty:1,type:'MARKET',requestKey:crypto.randomUUID()});
 start=process.uptime();let last=start;
 detail='running';console.log('SOAK_STARTED',JSON.stringify(metrics()));
 while(rounds<4){
 const before=process.uptime();maxGap=Math.max(maxGap,Math.round(before-last));last=before;
 const p=peers[rounds%500];
 try{
 const open=action('BUY');assert.equal((await call(p,open)).order.status,'FILLED');assert.equal((await call(p,open)).duplicate,true);
 const durations=[];
 const results=await Promise.allSettled(peers.map(async x=>{
 let t=Date.now();const v=await call(x);assert.equal(v.accountId,String(x.id));assert.equal(v.positions.length,x===p?1:0);
 if(x===p)assert.equal(v.positions[0].qty,1);
 checks++;durations.push(Date.now()-t);return v.positions[0]?.id;
 }));
 assert.equal(results.filter(r=>r.status==='rejected').length,0);
 assert.equal(clients,500);assert.equal(peak,500);
 const id=results[p.id-1].value;assert.ok(id);
 const close=action("SELL",id);assert.equal((await call(p,close)).order.status,'FILLED');assert.equal((await call(p,close)).duplicate,true);
 assert.equal((await call(p)).positions.length,0);
 assert.equal(Number((await db.query("select futures_balance from hf_wallets where user_id=$1",[p.id])).rows[0].futures_balance),10000000-10000*(1+Math.floor(rounds/500)));
 worst=Math.max(worst,...durations);rounds++;
 durations.sort((a,b)=>a-b);console.log("BENCH",process.argv[2],rounds,durations[249],durations[474],durations[499]);console.log("SOAK_PROGRESS",JSON.stringify(metrics()));
 }catch(e){errors++;console.error('SOAK_FAILED',rounds,String(e.message).slice(0,130));break}
 await wait(200);
 }
 detail=errors===0&&rounds===4&&maxGap<90&&clients===500?'passed':'failed';
 console.log('SOAK_FINISHED',JSON.stringify(metrics()));process.exit(detail==='passed'?0:1);
})().catch(e=>{console.error('SOAK_FAILED',e.message);process.exit(1)});

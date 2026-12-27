"use strict";
const crypto=require("node:crypto");
const core=require("./app-api"),funding=require("./funding-api"),stocks=require("./stock-internal-engine"),calc=require("./settlement-core");
const {pool,auth}=core;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYMS=new Set(Object.keys(calc.SPECS));
const DDL=[
 "CREATE TABLE IF NOT EXISTS hf_futures_internal_orders(id UUID PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES hf_users(id),request_key UUID NOT NULL,action VARCHAR(6) NOT NULL CHECK(action IN ('OPEN','CLOSE')),symbol VARCHAR(10) NOT NULL,side VARCHAR(4) NOT NULL CHECK(side IN ('BUY','SELL')),qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 100),order_type VARCHAR(8) NOT NULL CHECK(order_type IN ('MARKET','LIMIT')),limit_price NUMERIC(18,5),position_id UUID,status VARCHAR(12) NOT NULL CHECK(status IN ('HELD','FILLED','CANCELLED')),fill_price NUMERIC(18,5),fee_krw BIGINT NOT NULL DEFAULT 0,realized_pnl_krw BIGINT,source VARCHAR(40),quote_at TIMESTAMPTZ,fx_krw INTEGER,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(user_id,request_key))",
 "CREATE INDEX IF NOT EXISTS hf_futures_internal_orders_pending ON hf_futures_internal_orders(status,created_at) WHERE status='HELD'",
 "CREATE TABLE IF NOT EXISTS hf_futures_internal_positions(id UUID PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES hf_users(id),open_order_id UUID NOT NULL UNIQUE REFERENCES hf_futures_internal_orders(id),close_order_id UUID UNIQUE REFERENCES hf_futures_internal_orders(id),symbol VARCHAR(10) NOT NULL,side VARCHAR(4) NOT NULL CHECK(side IN ('BUY','SELL')),qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 100),entry_price NUMERIC(18,5) NOT NULL,margin_krw BIGINT NOT NULL,state VARCHAR(8) NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','CLOSED')),opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),closed_at TIMESTAMPTZ)",
 "CREATE INDEX IF NOT EXISTS hf_futures_internal_positions_user ON hf_futures_internal_positions(user_id,state)",
 "ALTER TABLE hf_wallet_ledger ADD COLUMN IF NOT EXISTS futures_order_id UUID UNIQUE REFERENCES hf_futures_internal_orders(id)",
 "ALTER TABLE hf_futures_internal_positions ADD COLUMN IF NOT EXISTS merged_into UUID",
 "ALTER TABLE hf_futures_internal_positions DROP CONSTRAINT IF EXISTS hf_futures_internal_positions_state_check",
 "ALTER TABLE hf_futures_internal_positions ADD CONSTRAINT hf_futures_internal_positions_state_check CHECK(state IN ('OPEN','CLOSED','MERGED'))",
 "ALTER TABLE hf_futures_internal_positions DROP CONSTRAINT IF EXISTS hf_futures_internal_positions_qty_check",
 "ALTER TABLE hf_futures_internal_positions ADD CONSTRAINT hf_futures_internal_positions_qty_check CHECK(qty BETWEEN 1 AND 10000)",
 "ALTER TABLE hf_futures_internal_orders DROP CONSTRAINT IF EXISTS hf_futures_internal_orders_qty_check",
 "ALTER TABLE hf_futures_internal_orders ADD CONSTRAINT hf_futures_internal_orders_qty_check CHECK(qty BETWEEN 1 AND 10000)",require("./hts-risk").ddl,
 "CREATE INDEX IF NOT EXISTS hf_orders_member_recent ON hf_futures_internal_orders(user_id,created_at DESC,id DESC)",
 "CREATE INDEX IF NOT EXISTS hf_hts_audit_ref ON hf_audit(actor_id,target,action)"
];
let ready=null;
const MAX_TOTAL_QTY=10000;
function weightedEntry(currentQty,currentEntry,newQty,newEntry){
 const qty=Number(currentQty)+Number(newQty);
 if(!Number.isSafeInteger(qty)||qty<1||qty>MAX_TOTAL_QTY)fail("POSITION_QTY_LIMIT");
 return (Number(currentQty)*Number(currentEntry)+Number(newQty)*Number(newEntry))/qty;
}
// Preserve historical order records and old position IDs; only the consolidated row stays OPEN.
async function consolidateLegacyPositions(c){
 const groups=await c.query("SELECT user_id,symbol,side FROM hf_futures_internal_positions WHERE state='OPEN' GROUP BY user_id,symbol,side HAVING COUNT(*)>1");
 for(const group of groups.rows){
  const lots=await c.query("SELECT * FROM hf_futures_internal_positions WHERE user_id=$1 AND symbol=$2 AND side=$3 AND state='OPEN' ORDER BY opened_at,id FOR UPDATE",[group.user_id,group.symbol,group.side]);
  if(lots.rowCount<2)continue;
  const [primary,...extra]=lots.rows;
  const qty=lots.rows.reduce((sum,p)=>sum+Number(p.qty),0);
  if(!Number.isSafeInteger(qty)||qty>MAX_TOTAL_QTY)fail("POSITION_QTY_LIMIT");
  const margin=lots.rows.reduce((sum,p)=>sum+Number(p.margin_krw),0);
  const avg=lots.rows.reduce((sum,p)=>sum+Number(p.qty)*Number(p.entry_price),0)/qty;
  await c.query("UPDATE hf_futures_internal_positions SET qty=$2,entry_price=$3,margin_krw=$4 WHERE id=$1",[primary.id,qty,avg.toFixed(5),margin]);
  for(const p of extra){
   await c.query("UPDATE hf_futures_internal_positions SET state='MERGED',merged_into=$2 WHERE id=$1 AND state='OPEN'",[p.id,primary.id]);
  }
  await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'FUTURES_POSITION_CONSOLIDATED',$2,$3::jsonb)",[group.user_id,primary.id,JSON.stringify({symbol:group.symbol,side:group.side,positionIds:lots.rows.map(p=>p.id),qty,entry:avg,marginKrw:margin})]);
 }
}
async function mergeOpenPosition(c,userId,orderId,symbol,side,qty,price,margin){
 const current=await c.query("SELECT * FROM hf_futures_internal_positions WHERE user_id=$1 AND symbol=$2 AND side=$3 AND state='OPEN' FOR UPDATE",[userId,symbol,side]);
 if(current.rowCount>1)fail("POSITION_CONSOLIDATION_REQUIRED");
 if(!current.rowCount){
  await c.query("INSERT INTO hf_futures_internal_positions(id,user_id,open_order_id,symbol,side,qty,entry_price,margin_krw) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[crypto.randomUUID(),userId,orderId,symbol,side,qty,price,margin]);
  return;
 }
 const pos=current.rows[0],total=Number(pos.qty)+qty;
 const avg=weightedEntry(pos.qty,pos.entry_price,qty,price);
 await c.query("UPDATE hf_futures_internal_positions SET qty=$2,entry_price=$3,margin_krw=margin_krw+$4 WHERE id=$1 AND state='OPEN'",[pos.id,total,avg.toFixed(5),margin]);
 await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'FUTURES_POSITION_ADDED',$2,$3::jsonb)",[userId,pos.id,JSON.stringify({orderId,symbol,side,addedQty:qty,addedPrice:price,totalQty:total,averageEntry:avg})]);
}

const fail=code=>{const e=Error(code);e.code=code;throw e};
// An averaged entry from multiple fills need not fall on an exchange tick.
// Only the executed exit quote must be tick-aligned. The stored weighted entry
// remains unchanged for reporting and accounting.
function consolidatedClosePnlKrw({symbol,side,entry,exit,qty,krwPerUsd}){
 const spec=calc.specFor(symbol);
 calc.toTicks(symbol,exit);
 if(!Number.isFinite(entry)||entry<=0||entry>=100000000)fail("INVALID_PRICE");
 if(!Number.isSafeInteger(qty)||qty<1||qty>MAX_TOTAL_QTY)fail("INVALID_QTY");
 if(!Number.isSafeInteger(krwPerUsd)||krwPerUsd<1||krwPerUsd>10000)fail("INVALID_FX");
 if(side!=="BUY"&&side!=="SELL")fail("INVALID_SIDE");
 const gross=Math.round((exit-entry)*spec.mult*qty*krwPerUsd*(side==="BUY"?1:-1));
 const fee=1500*qty;
 if(!Number.isSafeInteger(gross)||!Number.isSafeInteger(gross-fee))fail("PNL_OVERFLOW");
 return gross-fee;
}

function ensure(){if(!ready)ready=(async()=>{await stocks.ensure();const c=await pool.connect();try{await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(18202,2033)");for(const q of DDL)await c.query(q);await consolidateLegacyPositions(c);await c.query("CREATE UNIQUE INDEX IF NOT EXISTS hf_futures_open_one_direction ON hf_futures_internal_positions(user_id,symbol,side) WHERE state='OPEN'");await c.query("COMMIT")}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}})().catch(e=>{ready=null;throw e});return ready}
const send=(res,code,data)=>{res.writeHead(code,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});res.end(JSON.stringify(data))};
async function read(req){let length=0,s="";for await(const chunk of req){length+=chunk.length;if(length>4096)fail("INVALID_BODY");s+=chunk}try{return JSON.parse(s)}catch{fail("INVALID_JSON")}}
function input(b){
 const symbol=String(b.symbol||"").toUpperCase(),side=String(b.side||"").toUpperCase();
 const qty=Number(b.qty),type=String(b.type||"MARKET").toUpperCase();
 const action=String(b.action||"OPEN").toUpperCase(),key=String(b.requestKey||"");
 const limit=b.limitPrice===null||b.limitPrice===undefined?null:Number(b.limitPrice);
 const positionId=String(b.positionId||"");
 if(!SYMS.has(symbol)||!["BUY","SELL"].includes(side)||!Number.isSafeInteger(qty)||qty<1||qty>(action==="CLOSE"?MAX_TOTAL_QTY:100)||!["MARKET","LIMIT"].includes(type)||!["OPEN","CLOSE"].includes(action)||!UUID.test(key))fail("INVALID_ORDER");
 if(type==="LIMIT"){if(!Number.isFinite(limit)||limit<=0)fail("INVALID_TICK_PRICE");calc.toTicks(symbol,limit)}
 if(action==="CLOSE"&&(!UUID.test(positionId)||type!=="MARKET"))fail("INVALID_POSITION");
 if(action==="OPEN"&&positionId)fail("INVALID_POSITION");
 return {symbol,side,qty,type,action,key,limit,expectedQty:b.expectedQty,contract:b.contract,positionId:action==="CLOSE"?positionId:null};
}
function checkQuote(q,symbol){
 if(!q||q.symbol!==symbol||q.source!=="MASSIVE_FUTURES"||!q.licensed||q.marketOpen===false)fail("REFERENCE_QUOTE_UNAVAILABLE");
 const time=Date.parse(q.asOf);
 if(!Number.isFinite(time)||time>Date.now()+1000||Date.now()-time>15000)fail("REFERENCE_QUOTE_STALE");
 for(const x of ["bid","ask"]){if(!Number.isFinite(q[x])||q[x]<=0)fail("REFERENCE_QUOTE_UNAVAILABLE");calc.toTicks(symbol,q[x])}
 if(q.bid>q.ask)fail("REFERENCE_QUOTE_UNAVAILABLE");
 return q;
}
function tradeable(o,q){
 if(o.action==="CLOSE")return true;
 if(o.type==="MARKET")return true;
 return o.side==="BUY"?q.ask<=o.limit:q.bid>=o.limit;
}
function quotePrice(o,q){return o.side==="BUY"?q.ask:q.bid}
function serializeOrder(x){return {id:x.id,action:x.action,symbol:x.symbol,side:x.side,qty:x.qty,type:x.order_type,limitPrice:x.limit_price===null?null:Number(x.limit_price),status:x.status,fillPrice:x.fill_price===null?null:Number(x.fill_price),feeKrw:String(x.fee_krw),realizedPnlKrw:x.realized_pnl_krw===null?null:String(x.realized_pnl_krw),createdAt:x.created_at,updatedAt:x.updated_at}}
async function state(userId){
 await ensure();
 const row=(await pool.query(`SELECT w.futures_balance::text AS balance,
 (SELECT COALESCE(SUM(amount),0)::text FROM hf_funding_requests WHERE user_id=$1 AND account='FUTURES' AND kind='WITHDRAW' AND status='PENDING') AS pending_krw,
 (SELECT json_agg(o) FROM (SELECT id,action,symbol,side,qty,order_type,limit_price,status,fill_price,fee_krw,realized_pnl_krw,created_at,updated_at FROM hf_futures_internal_orders WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 200) o) AS orders,
 (SELECT json_agg(t) FROM (SELECT p.id,p.symbol,p.side,p.qty,p.entry_price,p.opened_at,p.margin_krw,p.state,e.sl,e.tp,e.contract AS protection_contract FROM hf_futures_internal_positions p LEFT JOIN hf_hts_exit e ON e.position_id=p.id WHERE p.user_id=$1 AND p.state='OPEN' ORDER BY p.opened_at DESC) t) AS positions,
 (SELECT json_agg(l) FROM (SELECT id::text,symbol,side,qty,entry_price AS entry,product,state FROM hf_positions WHERE user_id=$1 AND product='FUTURES' AND state='OPEN') l) AS legacy
 FROM hf_wallets w WHERE user_id=$1`,[userId])).rows[0];
 if(row?.balance==null)fail("WALLET_RECOVERY_REQUIRED");
 const orders={rows:row.orders||[]},positions={rows:row.positions||[]};
 return {htsVersion:1,pendingKrw:row.pending_krw,accountId:String(userId),wallet:{futuresBalance:row.balance},legacy:row.legacy||[],executionEnabled:true,orders:orders.rows.map(serializeOrder),positions:positions.rows.map(x=>({id:x.id,symbol:x.symbol,side:x.side,qty:x.qty,entry:Number(x.entry_price),sl:x.sl,tp:x.tp,protectionContract:x.protection_contract,openedAt:x.opened_at,marginKrw:String(x.margin_krw),state:x.state}))};
}
async function executeInTransaction(c,userId,o,q){
 // Reconcile a missing wallet only from verified historical ledger entries.
 // Never implicitly replace an established account with a zero balance.
 await funding.wallet(c,userId);
 const wallet=await c.query("SELECT futures_balance FROM hf_wallets WHERE user_id=$1 FOR UPDATE",[userId]);
 if(!wallet.rowCount)fail("WALLET_RECOVERY_REQUIRED");
 const existing=await c.query("SELECT * FROM hf_futures_internal_orders WHERE user_id=$1 AND request_key=$2 FOR UPDATE",[userId,o.key]);
 if(existing.rowCount){
  const x=existing.rows[0];
  if(x.symbol!==o.symbol||x.side!==o.side||x.qty!==o.qty||x.action!==o.action||x.order_type!==o.type||String(x.position_id||"")!==String(o.positionId||"")||(o.type==="LIMIT"&&Number(x.limit_price)!==o.limit))fail("IDEMPOTENCY_CONFLICT");
  return {duplicate:true,order:serializeOrder(x)};
 }
 const account=await c.query("SELECT status FROM hf_users WHERE id=$1",[userId]);
 if(account.rows[0]?.status!=="ACTIVE")fail("MEMBER_NOT_ACTIVE");
 const blocked=await c.query("SELECT futures_blocked FROM hf_member_restrictions WHERE user_id=$1",[userId]);
 if(blocked.rows[0]?.futures_blocked)fail("FUTURES_TRADING_RESTRICTED");
 let pos=null;
 if(o.action==="CLOSE"){
  const p=await c.query("SELECT * FROM hf_futures_internal_positions WHERE id=$1 AND user_id=$2 AND state='OPEN' FOR UPDATE",[o.positionId,userId]);
  if(!p.rowCount)fail("POSITION_NOT_OPEN");
  pos=p.rows[0];
  if(pos.symbol!==o.symbol||pos.side===o.side||(o.expectedQty==null?pos.qty!==o.qty:pos.qty!==o.expectedQty||pos.qty<o.qty))fail("POSITION_MISMATCH");
 }
 if(q)checkQuote(q,o.symbol);
 if(o.contract&&o.contract!==q?.contract)fail("REFERENCE_QUOTE_STALE");
 const fill=!!q&&tradeable(o,q);
 if(o.action==="CLOSE"&&!fill)fail("REFERENCE_QUOTE_UNAVAILABLE");
 const id=crypto.randomUUID(),price=fill?quotePrice(o,q):null;
 const fee=fill?(o.action==="CLOSE"?1500*o.qty:calc.feesFor(o.qty)):0;
 const status=fill?"FILLED":"HELD";
 const balance=Number(wallet.rows[0].futures_balance);
 if(!Number.isSafeInteger(balance))fail("INVALID_BALANCE");
 let delta=0,realized=null,margin=0;
 if(fill){
  if(o.action==="OPEN"){
   const prev=await c.query("SELECT symbol,qty,margin_krw FROM hf_futures_internal_positions WHERE user_id=$1 AND state='OPEN'",[userId]);
   const legacy=await c.query("SELECT symbol,qty FROM hf_positions WHERE user_id=$1 AND state='OPEN' AND product='FUTURES'",[userId]);
   const locked=prev.rows.reduce((sum,p)=>sum+Number(p.margin_krw),0)+legacy.rows.reduce((sum,p)=>sum+calc.marginFor(p.symbol,p.qty),0);
   const pending=await c.query("SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM hf_funding_requests WHERE user_id=$1 AND account='FUTURES' AND kind='WITHDRAW' AND status='PENDING'",[userId]);
   margin=calc.marginFor(o.symbol,o.qty);
   if(calc.availableMargin({balanceKrw:balance,lockedKrw:locked,pendingWithdrawalsKrw:Number(pending.rows[0].amount)})<margin+fee)fail("INSUFFICIENT_MARGIN");
   delta=-fee;
  }else{
   const fx=1400; // Explicit fixed KRW/USD accounting rate until an audited live FX feed is supplied.
   realized=consolidatedClosePnlKrw({symbol:o.symbol,side:pos.side,entry:Number(pos.entry_price),exit:price,qty:o.qty,krwPerUsd:fx});
   delta=realized;
  }
  if(!Number.isSafeInteger(balance+delta)||balance+delta<0)fail("INSUFFICIENT_SETTLEMENT_BALANCE");
 }
 await c.query("INSERT INTO hf_futures_internal_orders(id,user_id,request_key,action,symbol,side,qty,order_type,limit_price,position_id,status,fill_price,fee_krw,realized_pnl_krw,source,quote_at,fx_krw) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)",[id,userId,o.key,o.action,o.symbol,o.side,o.qty,o.type,o.limit,o.positionId,status,price,fee,realized,fill?q.source:null,fill?q.asOf:null,fill?1400:null]);
 if(fill){
  if(o.action==="OPEN")await mergeOpenPosition(c,userId,id,o.symbol,o.side,o.qty,price,margin);
  else if(pos.qty>o.qty){
   const release=Math.floor(Number(pos.margin_krw)/pos.qty*o.qty);
   const remaining=await c.query("UPDATE hf_futures_internal_positions SET qty=qty-$1,margin_krw=margin_krw-$2 WHERE id=$3 AND user_id=$4 AND state='OPEN' AND qty=$5 RETURNING qty",[o.qty,release,pos.id,userId,pos.qty]);
   if(remaining.rowCount!==1)fail("POSITION_MISMATCH");
   await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'HTS_PARTIAL_CLOSE',$2,$3::jsonb)",[userId,pos.id,JSON.stringify({orderId:id,qty:o.qty,remaining:remaining.rows[0].qty})]);
  }
  else await c.query("UPDATE hf_futures_internal_positions SET state='CLOSED',close_order_id=$1,closed_at=NOW() WHERE id=$2 AND user_id=$3 AND state='OPEN'",[id,o.positionId,userId]);
  const updated=await c.query("UPDATE hf_wallets SET futures_balance=futures_balance+$1,updated_at=NOW() WHERE user_id=$2 AND futures_balance+$1>=0 RETURNING futures_balance",[String(delta),userId]);
  if(updated.rowCount!==1||Number(updated.rows[0].futures_balance)!==balance+delta)fail("WALLET_UPDATE_FAILED");
  await c.query("INSERT INTO hf_wallet_ledger(user_id,request_id,futures_order_id,account,delta,balance_after) VALUES($1,NULL,$2,'FUTURES',$3,$4)",[userId,id,String(delta),String(balance+delta)]);
 }
 await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,$2,$3,$4::jsonb)",[userId,"FUTURES_INTERNAL_"+(fill?"FILLED":"HELD"),id,JSON.stringify({symbol:o.symbol,side:o.side,action:o.action,qty:o.qty,price,source:fill?q.source:null,quoteAt:fill?q.asOf:null})]);
 const recorded=await c.query("SELECT * FROM hf_futures_internal_orders WHERE id=$1",[id]);
 return {duplicate:false,order:serializeOrder(recorded.rows[0])};
}
async function execute(userId,o,q){
 const c=await pool.connect();try{await c.query("BEGIN");const result=await executeInTransaction(c,userId,o,q);await c.query("COMMIT");return result}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}
}
async function cancel(userId,id){
 if(!UUID.test(id))fail("INVALID_ORDER");
 const c=await pool.connect();try{await c.query("BEGIN");await funding.wallet(c,userId);const w=await c.query("SELECT futures_balance FROM hf_wallets WHERE user_id=$1 FOR UPDATE",[userId]);if(!w.rowCount)fail("WALLET_RECOVERY_REQUIRED");
 const r=await c.query("UPDATE hf_futures_internal_orders SET status='CANCELLED',updated_at=NOW() WHERE id=$1 AND user_id=$2 AND status='HELD' RETURNING *",[id,userId]);if(!r.rowCount)fail("ORDER_NOT_HELD");await c.query("COMMIT");return {order:serializeOrder(r.rows[0])}}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}
}
async function matchPending(quoteProvider){
 await ensure();const o=await pool.query("SELECT * FROM hf_futures_internal_orders WHERE status='HELD' ORDER BY created_at LIMIT 50");
 for(const order of o.rows){
  let q;try{q=checkQuote(await quoteProvider(order.symbol),order.symbol)}catch{continue}
  const obj={symbol:order.symbol,side:order.side,qty:order.qty,type:order.order_type,limit:Number(order.limit_price),action:order.action};
  if(!tradeable(obj,q))continue;
  const c=await pool.connect();try{
   await c.query("BEGIN");const wallet=await c.query("SELECT futures_balance FROM hf_wallets WHERE user_id=$1 FOR UPDATE",[order.user_id]);if(!wallet.rowCount){await c.query("ROLLBACK");continue}
   const locked=await c.query("SELECT * FROM hf_futures_internal_orders WHERE id=$1 AND status='HELD' FOR UPDATE",[order.id]);if(!locked.rowCount){await c.query("ROLLBACK");continue}
   const member=await c.query("SELECT status FROM hf_users WHERE id=$1",[order.user_id]);
   const restriction=await c.query("SELECT futures_blocked FROM hf_member_restrictions WHERE user_id=$1",[order.user_id]);
   if(member.rows[0]?.status!=="ACTIVE"||restriction.rows[0]?.futures_blocked){await c.query("ROLLBACK");continue}
   checkQuote(q,order.symbol);
   const current=Number(wallet.rows[0].futures_balance),fee=calc.feesFor(order.qty),margin=calc.marginFor(order.symbol,order.qty);
   const prev=await c.query("SELECT symbol,qty,margin_krw FROM hf_futures_internal_positions WHERE user_id=$1 AND state='OPEN'",[order.user_id]);
   const legacy=await c.query("SELECT symbol,qty FROM hf_positions WHERE user_id=$1 AND product='FUTURES' AND state='OPEN'",[order.user_id]);
   const pending=await c.query("SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM hf_funding_requests WHERE user_id=$1 AND account='FUTURES' AND kind='WITHDRAW' AND status='PENDING'",[order.user_id]);
   const used=prev.rows.reduce((n,p)=>n+Number(p.margin_krw),0)+legacy.rows.reduce((n,p)=>n+calc.marginFor(p.symbol,p.qty),0);
   if(calc.availableMargin({balanceKrw:current,lockedKrw:used,pendingWithdrawalsKrw:Number(pending.rows[0].amount)})<margin+fee){await c.query("ROLLBACK");continue}
   const px=quotePrice(obj,q);
   await c.query("UPDATE hf_futures_internal_orders SET status='FILLED',fill_price=$2,fee_krw=$3,source=$4,quote_at=$5,fx_krw=1400,updated_at=NOW() WHERE id=$1",[order.id,px,fee,q.source,q.asOf]);
   await mergeOpenPosition(c,order.user_id,order.id,order.symbol,order.side,order.qty,px,margin);
   const upd=await c.query("UPDATE hf_wallets SET futures_balance=futures_balance-$1 WHERE user_id=$2 AND futures_balance>=$1 RETURNING futures_balance",[fee,order.user_id]);if(!upd.rowCount)fail("INSUFFICIENT_BALANCE");
   await c.query("INSERT INTO hf_wallet_ledger(user_id,request_id,futures_order_id,account,delta,balance_after) VALUES($1,NULL,$2,'FUTURES',$3,$4)",[order.user_id,order.id,-fee,upd.rows[0].futures_balance]);
   await c.query("INSERT INTO hf_audit(actor_id,action,target) VALUES($1,'FUTURES_INTERNAL_FILLED',$2)",[order.user_id,order.id]);
   await c.query("COMMIT");
  }catch(e){await c.query("ROLLBACK").catch(()=>{});console.warn("FUTURES_PENDING_MATCH",String(e.code||e.message).slice(0,70))}finally{c.release()}
 }
}
const risk=require("./hts-risk").make({pool,input,executeInTransaction,checkQuote,fail});
async function route(req,res,url,quoteProvider){
 if(!url.pathname.startsWith("/api/futures/internal/"))return false;
 try{
  await ensure();
  if(req.method!=="GET"&&req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)fail("ORIGIN_MISMATCH");
  const u=await auth(req);if(!u){send(res,401,{error:"LOGIN_REQUIRED"});return true}
  if(url.pathname==="/api/futures/internal/journal"&&req.method==="GET"){
   const rows=(await pool.query(`SELECT o.id,o.updated_at AS time,o.symbol,o.side,o.action,o.qty,o.fill_price AS price,o.fee_krw AS fee,
   l.delta::text AS delta,l.balance_after::text AS balance,o.position_id,
   CASE WHEN o.action='OPEN' THEN 'OPEN'
    WHEN EXISTS(SELECT 1 FROM hf_audit WHERE actor_id=$1 AND target=o.id::text AND action='FUTURES_AUTO_LIQUIDATION') THEN 'STOP_OUT'
    WHEN a.detail->>'reason' IN ('SL','TP') THEN a.detail->>'reason'
    WHEN p.close_order_id=o.id THEN 'CLOSE' ELSE 'PARTIAL' END AS reason
   FROM hf_futures_internal_orders o LEFT JOIN hf_wallet_ledger l ON l.futures_order_id=o.id AND l.user_id=o.user_id
   LEFT JOIN hf_futures_internal_positions p ON p.id=o.position_id AND p.user_id=o.user_id
   LEFT JOIN hf_audit a ON a.actor_id=o.user_id AND a.action='HTS_EXIT_TRIGGER' AND a.target=o.position_id::text AND a.detail->>'token'=o.request_key::text
   WHERE o.user_id=$1 AND o.status='FILLED' ORDER BY o.updated_at DESC,o.id LIMIT 5001`,[u.id])).rows;
   send(res,200,{accountId:String(u.id),truncated:rows.length>5000,rows:rows.slice(0,5000)});return true;
  }
  if(url.pathname==="/api/futures/internal/manage"&&req.method==="POST"){
   const result=await risk.command(u.id,await read(req),quoteProvider);send(res,200,{ok:true,...result});return true;
  }
  if(url.pathname==="/api/futures/internal/state"&&req.method==="GET"){send(res,200,await state(u.id));return true}
  if(url.pathname==="/api/futures/internal/order"&&req.method==="POST"){
   const o=input(await read(req));
   // Idempotent retries are answered without requiring a new quote.
   const old=await pool.query("SELECT * FROM hf_futures_internal_orders WHERE user_id=$1 AND request_key=$2",[u.id,o.key]);
   if(old.rowCount){
    const x=old.rows[0];
    if(x.symbol!==o.symbol||x.side!==o.side||x.qty!==o.qty||x.action!==o.action||x.order_type!==o.type||String(x.position_id||"")!==String(o.positionId||"")||(o.type==="LIMIT"&&Number(x.limit_price)!==o.limit))fail("IDEMPOTENCY_CONFLICT");
    send(res,200,{ok:true,duplicate:true,order:serializeOrder(x)});return true;
   }
   let quote;try{quote=checkQuote(await quoteProvider(o.symbol),o.symbol)}catch(e){send(res,503,{error:e.code||"REFERENCE_QUOTE_UNAVAILABLE"});return true}
   const value=await execute(u.id,o,quote);send(res,200,{ok:true,...value});return true;
  }
  if(url.pathname==="/api/futures/internal/cancel"&&req.method==="POST"){const value=await cancel(u.id,String((await read(req)).id||""));send(res,200,{ok:true,...value});return true}
  send(res,404,{error:"NOT_FOUND"});return true;
 }catch(e){
  const code=e.code||e.message;const expected=new Set(["INVALID_ORDER","INVALID_POSITION","INVALID_TICK_PRICE","INVALID_BODY","INVALID_JSON","INVALID_PRICE","INVALID_QTY","IDEMPOTENCY_CONFLICT","ORDER_NOT_HELD","POSITION_NOT_OPEN","POSITION_MISMATCH","POSITION_QTY_LIMIT","POSITION_CONSOLIDATION_REQUIRED","INSUFFICIENT_MARGIN","INSUFFICIENT_SETTLEMENT_BALANCE","MEMBER_NOT_ACTIVE","FUTURES_TRADING_RESTRICTED","REFERENCE_QUOTE_STALE","REFERENCE_QUOTE_UNAVAILABLE","WALLET_RECOVERY_REQUIRED","ORIGIN_MISMATCH"]);
  if(!expected.has(code))console.error("FUTURES_INTERNAL_ENGINE_ERROR",String(e.message).slice(0,100));
  send(res,code==="FUTURES_TRADING_RESTRICTED"||code==="ORIGIN_MISMATCH"?403:code==="INSUFFICIENT_MARGIN"||code==="INSUFFICIENT_SETTLEMENT_BALANCE"||code==="POSITION_NOT_OPEN"||code==="ORDER_NOT_HELD"||code==="IDEMPOTENCY_CONFLICT"||code==="WALLET_RECOVERY_REQUIRED"?409:expected.has(code)?400:503,{error:expected.has(code)?code:"FUTURES_INTERNAL_UNAVAILABLE"});return true;
 }
}

async function rollbackSmoke(){
 await ensure();
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  const username="smoke_futures_"+crypto.randomBytes(8).toString("hex");
  const member=await c.query("INSERT INTO hf_users(username,password_hash,full_name,phone) VALUES($1,'SMOKE_NO_LOGIN','검증','00000000000') RETURNING id",[username]);
  const userId=member.rows[0].id;
  await c.query("INSERT INTO hf_wallets(user_id,futures_balance) VALUES($1,10000000)",[userId]);
  const quote=price=>({symbol:"NQ",bid:price,ask:price+.25,asOf:new Date().toISOString(),source:"MASSIVE_FUTURES",licensed:true,marketOpen:true});
  const open={symbol:"NQ",side:"BUY",qty:1,type:"MARKET",action:"OPEN",key:crypto.randomUUID(),limit:null,positionId:null};
  const bought=await executeInTransaction(c,userId,open,quote(22000));
  if(bought.order.status!=="FILLED"||Number(bought.order.fillPrice)!==22000.25)fail("SMOKE_OPEN_FAILED");
  const retry=await executeInTransaction(c,userId,open,quote(22000));
  if(!retry.duplicate||retry.order.id!==bought.order.id)fail("SMOKE_DUPLICATE_FAILED");
  const opened=await c.query("SELECT * FROM hf_futures_internal_positions WHERE open_order_id=$1",[bought.order.id]);
  if(opened.rowCount!==1||Number(opened.rows[0].margin_krw)!==500000)fail("SMOKE_MARGIN_FAILED");
  const close={symbol:"NQ",side:"SELL",qty:1,type:"MARKET",action:"CLOSE",key:crypto.randomUUID(),limit:null,positionId:opened.rows[0].id};
  const sold=await executeInTransaction(c,userId,close,quote(22001.25));
  if(sold.order.status!=="FILLED"||Number(sold.order.realizedPnlKrw)!==26500)fail("SMOKE_CLOSE_FAILED");
  const ledger=await c.query("SELECT delta,balance_after FROM hf_wallet_ledger WHERE user_id=$1 ORDER BY id",[userId]);
  const wallet=await c.query("SELECT futures_balance FROM hf_wallets WHERE user_id=$1",[userId]);
  if(ledger.rowCount!==2||Number(ledger.rows[0].delta)!==-1500||Number(ledger.rows[1].delta)!==26500||Number(wallet.rows[0].futures_balance)!==10025000)fail("SMOKE_LEDGER_FAILED");
  const pos=await c.query("SELECT state FROM hf_futures_internal_positions WHERE id=$1",[opened.rows[0].id]);
  if(pos.rows[0].state!=="CLOSED")fail("SMOKE_POSITION_NOT_CLOSED");
  let blocked=false;
  try{await executeInTransaction(c,userId,{...close,key:crypto.randomUUID()},quote(22001.25))}catch(e){blocked=e.code==="POSITION_NOT_OPEN";if(!blocked)throw e}
  if(!blocked)fail("SMOKE_DOUBLE_CLOSE");
  // Verify average-entry consolidation without committing real or test positions.
  const addOne={...open,key:crypto.randomUUID()};
  const first=await executeInTransaction(c,userId,addOne,quote(22000));
  const one=await c.query("SELECT id,qty,entry_price,margin_krw FROM hf_futures_internal_positions WHERE open_order_id=$1",[first.order.id]);
  if(one.rowCount!==1)fail("SMOKE_MERGE_FIRST_MISSING");
  const addTwo={...open,qty:2,key:crypto.randomUUID()};
  const second=await executeInTransaction(c,userId,addTwo,quote(22001));
  if(second.order.status!=="FILLED")fail("SMOKE_MERGE_SECOND_FAILED");
  const merged=await c.query("SELECT id,qty,entry_price,margin_krw FROM hf_futures_internal_positions WHERE user_id=$1 AND symbol='NQ' AND side='BUY' AND state='OPEN'",[userId]);
  const expectedEntry=weightedEntry(1,22000.25,2,22001.25);
  if(merged.rowCount!==1||merged.rows[0].id!==one.rows[0].id||Number(merged.rows[0].qty)!==3||Math.abs(Number(merged.rows[0].entry_price)-expectedEntry)>0.00001||Number(merged.rows[0].margin_krw)!==1500000)fail("SMOKE_POSITION_MERGE_FAILED");
  const replay=await executeInTransaction(c,userId,addTwo,quote(22001));
  if(!replay.duplicate||replay.order.id!==second.order.id)fail("SMOKE_MERGE_DUPLICATE_FAILED");
  const afterReplay=await c.query("SELECT qty FROM hf_futures_internal_positions WHERE id=$1",[one.rows[0].id]);
  if(Number(afterReplay.rows[0]?.qty)!==3)fail("SMOKE_MERGE_DOUBLE_COUNT");
  const addShort={...open,side:"SELL",key:crypto.randomUUID()};
  await executeInTransaction(c,userId,addShort,quote(22001));
  const shorts=await c.query("SELECT qty FROM hf_futures_internal_positions WHERE user_id=$1 AND symbol='NQ' AND side='SELL' AND state='OPEN'",[userId]);
  if(shorts.rowCount!==1||Number(shorts.rows[0].qty)!==1)fail("SMOKE_OPPOSITE_SIDE_MERGED");
  return {ok:true,rolledBack:true,orders:2,ledgerEntries:2,duplicateBlocked:true,doubleCloseBlocked:true,mergedQty:3,weightedEntry:Number(merged.rows[0].entry_price),oppositeSideSeparate:true};
 }finally{await c.query("ROLLBACK").catch(()=>{});c.release()}
}
module.exports={risk,ensure,route,state,input,checkQuote,execute,matchPending,executeInTransaction,rollbackSmoke,weightedEntry};

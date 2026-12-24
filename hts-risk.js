"use strict";
const crypto=require("node:crypto"),calc=require("./settlement-core");
const ddl=`CREATE TABLE IF NOT EXISTS hf_hts_exit(position_id uuid PRIMARY KEY REFERENCES hf_futures_internal_positions(id),user_id bigint NOT NULL,token uuid NOT NULL,sl numeric(18,5),tp numeric(18,5),contract text NOT NULL,updated_at timestamptz DEFAULT NOW())`;
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function crossed(p,q){
 const long=p.side==="BUY",mark=long?q.bid:q.ask;
 return p.sl!=null&&(long?mark<=+p.sl:mark>=+p.sl)?"SL":p.tp!=null&&(long?mark>=+p.tp:mark<=+p.tp)?"TP":null;
}
function make({pool,input,executeInTransaction,checkQuote,fail}){
 async function tx(uid,fn){
 const c=await pool.connect();
 try{await c.query('BEGIN');const w=await c.query("SELECT user_id FROM hf_wallets WHERE user_id=$1 FOR UPDATE",[uid]);if(!w.rowCount)fail("WALLET_RECOVERY_REQUIRED");
 const result=await fn(c);await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}
 async function command(uid,b,provider){
 if(!b||!uuid.test(b.id))fail("INVALID_ORDER");
 const clear=b.mode==="clear";
 const q=clear?null:checkQuote(await provider(b.symbol),b.symbol);
 if(q&&(!q.contract||b.contract!==q.contract))fail("REFERENCE_QUOTE_STALE");
 return tx(uid,async c=>{
 if(b.mode==="amend"){
 const old=(await c.query("SELECT * FROM hf_futures_internal_orders WHERE id=$1 AND user_id=$2 AND status='HELD' AND action='OPEN' FOR UPDATE",[b.id,uid])).rows[0];
 if(!old||b.symbol!==old.symbol)fail("ORDER_NOT_HELD");
 const o=input({symbol:old.symbol,qty:b.qty,side:old.side,type:"LIMIT",limitPrice:b.limitPrice,requestKey:b.key});
 if((await c.query("SELECT id FROM hf_futures_internal_orders WHERE user_id=$1 AND request_key=$2",[uid,o.key])).rowCount)fail("IDEMPOTENCY_CONFLICT");
 await c.query("UPDATE hf_futures_internal_orders SET status='CANCELLED',updated_at=NOW() WHERE id=$1",[old.id]);
 const result=await executeInTransaction(c,uid,o,q);
 await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'HTS_AMEND',$2,$3::jsonb)",[uid,b.id,JSON.stringify({replacement:result.order.id})]);return result;
 }
 const p=(await c.query("SELECT * FROM hf_futures_internal_positions WHERE id=$1 AND user_id=$2 AND state='OPEN' FOR UPDATE",[b.id,uid])).rows[0];
 if(!p||p.symbol!==b.symbol||p.qty!==b.expectedQty)fail("POSITION_MISMATCH");
 if(!['protect','clear'].includes(b.mode))fail("INVALID_ORDER");
 const token=crypto.randomUUID();
 if(clear)await c.query("DELETE FROM hf_hts_exit WHERE position_id=$1 AND user_id=$2",[b.id,uid]);
 else{
 if(b.sl==null&&b.tp==null)fail("INVALID_PRICE");
 for(const v of [b.sl,b.tp])if(v!=null)calc.toTicks(p.symbol,v);
 checkQuote(q,p.symbol);
 if(crossed({...p,sl:b.sl,tp:b.tp},q))fail("INVALID_PRICE");
 await c.query("INSERT INTO hf_hts_exit(position_id,user_id,token,sl,tp,contract) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(position_id) DO UPDATE SET token=EXCLUDED.token,sl=EXCLUDED.sl,tp=EXCLUDED.tp,contract=EXCLUDED.contract,updated_at=NOW()",[b.id,uid,token,b.sl??null,b.tp??null,q.contract]);
 }
 await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'HTS_PROTECTION',$2,$3::jsonb)",[uid,b.id,JSON.stringify({mode:b.mode,sl:b.sl,tp:b.tp,token})]);return {mode:b.mode};
 });
 }
 async function scan(provider){
 const rows=(await pool.query("SELECT e.*,p.symbol,p.side FROM hf_hts_exit e JOIN hf_futures_internal_positions p ON p.id=e.position_id AND p.user_id=e.user_id WHERE p.state='OPEN'")).rows;
 const quotes=new Map();
 for(const s of new Set(rows.map(p=>p.symbol)))try{quotes.set(s,checkQuote(await provider(s),s))}catch{console.warn('HTS_EXIT_QUOTE_UNAVAILABLE',s)}
 for(const r of rows){
 const q=quotes.get(r.symbol);if(!q||q.contract!==r.contract||!crossed(r,q))continue;
 try{await tx(r.user_id,async c=>{
 const p=(await c.query("SELECT p.*,e.token,e.sl,e.tp,e.contract FROM hf_futures_internal_positions p JOIN hf_hts_exit e ON p.id=e.position_id WHERE p.id=$1 AND p.user_id=$2 AND p.state='OPEN' AND e.token=$3 FOR UPDATE",[r.position_id,r.user_id,r.token])).rows[0];
 if(!p||p.contract!==q.contract)return;
 const reason=crossed(p,checkQuote(q,p.symbol));if(!reason)return;
 const o=input({symbol:p.symbol,side:p.side==='BUY'?'SELL':'BUY',type:'MARKET',action:'CLOSE',positionId:p.id,qty:p.qty,requestKey:p.token});
 await executeInTransaction(c,p.user_id,o,q);
 await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'HTS_EXIT_TRIGGER',$2,$3::jsonb)",[p.user_id,p.id,JSON.stringify({reason,token:p.token})]);
 })}catch(e){console.warn("HTS_EXIT_FAILED",e.code)}
 }}
 return {scan,command};
}
module.exports={make,ddl,crossed};

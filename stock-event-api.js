"use strict";
const crypto=require("node:crypto");
const core=require("./app-api");
const {pool,auth}=core;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SYMBOL=/^\d{6}$/;
const LOCK_DAYS=21;
const SQL=[
 "CREATE TABLE IF NOT EXISTS hf_stock_event_grants(id UUID PRIMARY KEY,event_key VARCHAR(100) NOT NULL,event_name VARCHAR(120) NOT NULL,user_id BIGINT NOT NULL REFERENCES hf_users(id),symbol CHAR(6) NOT NULL,granted_qty INTEGER NOT NULL CHECK(granted_qty>0),available_qty INTEGER NOT NULL CHECK(available_qty>=0 AND available_qty<=granted_qty),unit_cost_krw BIGINT NOT NULL DEFAULT 0 CHECK(unit_cost_krw>=0),granted_by BIGINT NOT NULL REFERENCES hf_users(id),notify_member BOOLEAN NOT NULL DEFAULT TRUE,notification_title VARCHAR(80),notification_body VARCHAR(600),granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),reversed_at TIMESTAMPTZ,UNIQUE(event_key,user_id,symbol))",
 "CREATE INDEX IF NOT EXISTS hf_stock_event_grants_member ON hf_stock_event_grants(user_id,symbol,granted_at) WHERE reversed_at IS NULL",
 "CREATE TABLE IF NOT EXISTS hf_stock_event_movements(id UUID PRIMARY KEY,grant_id UUID NOT NULL REFERENCES hf_stock_event_grants(id),user_id BIGINT NOT NULL REFERENCES hf_users(id),symbol CHAR(6) NOT NULL,kind VARCHAR(16) NOT NULL CHECK(kind IN ('GRANT','SELL_CONSUME','REVERSAL')),qty_delta INTEGER NOT NULL CHECK(qty_delta<>0),actor_id BIGINT REFERENCES hf_users(id),reference_id UUID,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
 "CREATE UNIQUE INDEX IF NOT EXISTS hf_stock_event_reversal_once ON hf_stock_event_movements(grant_id) WHERE kind='REVERSAL'",
 "CREATE TABLE IF NOT EXISTS hf_stock_event_reads(user_id BIGINT NOT NULL REFERENCES hf_users(id),grant_id UUID NOT NULL REFERENCES hf_stock_event_grants(id),read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(user_id,grant_id))"
];
let ready=null;
function ensure(){
 if(!ready)ready=(async()=>{await core.ensureReady();const c=await pool.connect();try{await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(18202,2037)");for(const sql of SQL)await c.query(sql);await c.query("COMMIT")}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}})().catch(e=>{ready=null;throw e});
 return ready;
}
const fail=code=>{const e=new Error(code);e.code=code;throw e};
const send=(res,code,data)=>{res.writeHead(code,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});res.end(JSON.stringify(data))};
async function body(req){let size=0,s="";for await(const part of req){size+=part.length;if(size>18000)fail("INVALID_BODY");s+=part}try{return JSON.parse(s)}catch{fail("INVALID_JSON")}}
function validGrant(b){
 const symbol=String(b?.symbol||"").trim(),eventKey=String(b?.eventKey||"").trim(),eventName=String(b?.eventName||"").trim();
 const qty=Number(b?.qty),unitCostKrw=Number(b?.unitCostKrw??0);
 const userIds=b?.userIds,notifyMember=b?.notifyMember!==false,notificationTitle=String(b?.notificationTitle||"").trim(),notificationBody=String(b?.notificationBody||"").trim();
 if(!SYMBOL.test(symbol)||eventKey.length<3||eventKey.length>100||eventName.length<2||eventName.length>120||!Number.isSafeInteger(qty)||qty<1||qty>100000||!Number.isSafeInteger(unitCostKrw)||unitCostKrw<0||unitCostKrw>1000000000||!Number.isSafeInteger(qty*unitCostKrw)||qty*unitCostKrw>100000000000||!Array.isArray(userIds)||!userIds.length||userIds.length>100||userIds.some(x=>!/^[1-9]\d{0,18}$/.test(String(x)))||new Set(userIds.map(String)).size!==userIds.length||notificationTitle.length>80||notificationBody.length>600)fail("INVALID_EVENT_REQUEST");
 return {symbol,eventKey,eventName,qty,unitCostKrw,userIds:userIds.map(String),notifyMember,notificationTitle,notificationBody};
}
function lockedUntil(date){return new Date(new Date(date).getTime()+LOCK_DAYS*86400000)}
// Requires stock position FOR UPDATE first. Consumes ordinary purchased shares before unlocked event lots.
async function consumeForSale(c,userId,symbol,qty,totalQty,totalCost,referenceId){
 await ensure();
 const rows=await c.query("SELECT id,available_qty,unit_cost_krw,granted_at FROM hf_stock_event_grants WHERE user_id=$1 AND symbol=$2 AND reversed_at IS NULL AND available_qty>0 ORDER BY granted_at,id FOR UPDATE",[userId,symbol]);
 const grants=rows.rows,totalEvent=grants.reduce((n,g)=>n+Number(g.available_qty),0),ordinary=Number(totalQty)-totalEvent;
 if(ordinary<0)fail("EVENT_POSITION_INCONSISTENT");
 const locked=grants.filter(g=>lockedUntil(g.granted_at).getTime()>Date.now()).reduce((n,g)=>n+Number(g.available_qty),0);
 if(qty>Number(totalQty)-locked)fail("EVENT_SHARES_LOCKED");
 if(!grants.length)return {releaseCost:null,consumedEvent:0};
 const eventCost=grants.reduce((n,g)=>n+BigInt(g.available_qty)*BigInt(g.unit_cost_krw),0n);
 const paidCost=BigInt(totalCost)-eventCost;
 if(paidCost<0n)fail("EVENT_COST_INCONSISTENT");
 const ordinarySold=Math.min(qty,ordinary),eventSold=qty-ordinarySold;
 let release=ordinarySold===ordinary?paidCost:ordinary>0?paidCost*BigInt(ordinarySold)/BigInt(ordinary):0n;
 let left=eventSold;
 for(const g of grants){
  if(left<=0)break;
  if(lockedUntil(g.granted_at).getTime()>Date.now())continue;
  const take=Math.min(left,Number(g.available_qty));
  if(take<=0)continue;
  await c.query("UPDATE hf_stock_event_grants SET available_qty=available_qty-$2 WHERE id=$1 AND available_qty>=$2",[g.id,take]);
  await c.query("INSERT INTO hf_stock_event_movements(id,grant_id,user_id,symbol,kind,qty_delta,reference_id) VALUES($1,$2,$3,$4,'SELL_CONSUME',$5,$6)",[crypto.randomUUID(),g.id,userId,symbol,-take,referenceId]);
  release+=BigInt(take)*BigInt(g.unit_cost_krw);
  left-=take;
 }
 if(left)fail("EVENT_SHARES_LOCKED");
 if(qty===Number(totalQty))release=BigInt(totalCost);
 return {releaseCost:release,consumedEvent:eventSold};
}
async function route(req,res,url){
 const p=url.pathname,isAdmin=p==="/api/admin/stock-events",isMember=p==="/api/stock-event-messages";
 if(!isAdmin&&!isMember)return false;
 try{
  if(!["GET","POST","DELETE"].includes(req.method))return send(res,405,{error:"METHOD_NOT_ALLOWED"}),true;
  if(req.method!=="GET"&&(!req.headers.origin||new URL(req.headers.origin).host!==req.headers.host))return send(res,403,{error:"ORIGIN_MISMATCH"}),true;
  const user=await auth(req);
  if(!user)return send(res,401,{error:"LOGIN_REQUIRED"}),true;
  if(isAdmin&&user.role!=="ADMIN")return send(res,403,{error:"ADMIN_REQUIRED"}),true;
  await ensure();
  if(isMember){
   if(req.method==="GET"){
    const r=await pool.query("SELECT g.id,g.event_name,g.symbol,g.granted_qty,g.notification_title,g.notification_body,g.granted_at,(rd.grant_id IS NOT NULL) AS read FROM hf_stock_event_grants g LEFT JOIN hf_stock_event_reads rd ON rd.grant_id=g.id AND rd.user_id=g.user_id WHERE g.user_id=$1 AND g.notify_member=TRUE AND g.reversed_at IS NULL ORDER BY g.granted_at DESC LIMIT 60",[user.id]);
    return send(res,200,{messages:r.rows.map(x=>({id:x.id,title:x.notification_title||"주식 이벤트 지급 완료",body:x.notification_body||x.symbol.trim()+" · "+x.granted_qty+"주 지급",eventName:x.event_name,symbol:x.symbol.trim(),qty:x.granted_qty,createdAt:x.granted_at,isRead:x.read,assetType:"모의주식"}))}),true;
   }
   if(req.method!=="POST")return send(res,405,{error:"METHOD_NOT_ALLOWED"}),true;
   const b=await body(req),id=String(b?.id||"");if(!UUID.test(id))fail("INVALID_ID");
   const q=await pool.query("INSERT INTO hf_stock_event_reads(user_id,grant_id) SELECT $1,id FROM hf_stock_event_grants WHERE id=$2 AND user_id=$1 AND notify_member=TRUE AND reversed_at IS NULL ON CONFLICT DO NOTHING RETURNING grant_id",[user.id,id]);
   return send(res,200,{ok:true}),true;
  }
  if(req.method==="GET"){
   const q=String(url.searchParams.get("q")||"").slice(0,80);
   const [members,grants]=await Promise.all([
    pool.query("SELECT id::text AS id,username,full_name AS name FROM hf_users WHERE role='MEMBER' AND ($1='' OR username ILIKE '%'||$1||'%' OR full_name ILIKE '%'||$1||'%') ORDER BY id DESC LIMIT 100",[q]),
    pool.query("SELECT g.id,g.event_key,g.event_name,g.user_id::text AS user_id,u.username,g.symbol,g.granted_qty,g.available_qty,g.unit_cost_krw,g.granted_at,g.reversed_at FROM hf_stock_event_grants g JOIN hf_users u ON u.id=g.user_id ORDER BY g.granted_at DESC LIMIT 100")
   ]);
   return send(res,200,{members:members.rows,grants:grants.rows}),true;
  }
  const b=await body(req);
  if(req.method==="POST"){
   const reqData=validGrant(b);
   // An event issues simulated account shares only. No real securities or external orders.
   await require("./stock-internal-engine").ensure();
   const listed=await require("./stock-directory").find(reqData.symbol);
   if(!listed)return send(res,404,{error:"STOCK_NOT_LISTED"}),true;
   const results=[];
   for(const userId of reqData.userIds){
    const c=await pool.connect();
    try{
     await c.query("BEGIN");
     const member=await c.query("SELECT id FROM hf_users WHERE id=$1 AND role='MEMBER' AND status='ACTIVE' FOR UPDATE",[userId]);
     if(!member.rowCount)fail("MEMBER_NOT_ACTIVE");
     const existing=await c.query("SELECT id FROM hf_stock_event_grants WHERE event_key=$1 AND user_id=$2 AND symbol=$3",[reqData.eventKey,userId,reqData.symbol]);
     if(existing.rowCount){await c.query("ROLLBACK");results.push({userId,status:"ALREADY_GRANTED"});continue}
     const prev=await c.query("SELECT qty,cost_krw FROM hf_stock_positions WHERE user_id=$1 AND symbol=$2 FOR UPDATE",[userId,reqData.symbol]);
     if(Number(prev.rows[0]?.qty||0)+reqData.qty>1000000000)fail("EVENT_QTY_LIMIT");
     const grantId=crypto.randomUUID();
     await c.query("INSERT INTO hf_stock_event_grants(id,event_key,event_name,user_id,symbol,granted_qty,available_qty,unit_cost_krw,granted_by,notify_member,notification_title,notification_body) VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11)",[grantId,reqData.eventKey,reqData.eventName,userId,reqData.symbol,reqData.qty,reqData.unitCostKrw,user.id,reqData.notifyMember,reqData.notificationTitle||null,reqData.notificationBody||null]);
     await c.query("INSERT INTO hf_stock_positions(user_id,symbol,qty,cost_krw) VALUES($1,$2,$3,$4) ON CONFLICT(user_id,symbol) DO UPDATE SET qty=hf_stock_positions.qty+EXCLUDED.qty,cost_krw=hf_stock_positions.cost_krw+EXCLUDED.cost_krw,updated_at=NOW()",[userId,reqData.symbol,reqData.qty,String(reqData.qty*reqData.unitCostKrw)]);
     await c.query("INSERT INTO hf_stock_event_movements(id,grant_id,user_id,symbol,kind,qty_delta,actor_id) VALUES($1,$2,$3,$4,'GRANT',$5,$6)",[crypto.randomUUID(),grantId,userId,reqData.symbol,reqData.qty,user.id]);
     await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'STOCK_EVENT_GRANT',$2,$3::jsonb)",[user.id,grantId,JSON.stringify({userId,symbol:reqData.symbol,qty:reqData.qty,cost:reqData.unitCostKrw,eventKey:reqData.eventKey})]);
     await c.query("COMMIT");results.push({userId,status:"GRANTED",grantId});
    }catch(e){await c.query("ROLLBACK").catch(()=>{});console.warn("STOCK_EVENT_GRANT_FAILED",String(e.code||e.message).slice(0,85));results.push({userId,status:e.code||"FAILED"})}finally{c.release()}
   }
   return send(res,200,{ok:results.some(x=>x.status==="GRANTED"),assetType:"SIMULATED_STOCK",results,success:results.filter(x=>x.status==="GRANTED").length,failed:results.filter(x=>x.status!=="GRANTED").length}),true;
  }
  if(req.method==="DELETE"){
   const id=String(b?.grantId||"");if(!UUID.test(id))fail("INVALID_GRANT_ID");
   const c=await pool.connect();
   try{
    await c.query("BEGIN");
    const original=await c.query("SELECT * FROM hf_stock_event_grants WHERE id=$1",[id]);const g=original.rows[0];
    if(!g)fail("GRANT_NOT_FOUND");
    const pos=await c.query("SELECT qty,cost_krw FROM hf_stock_positions WHERE user_id=$1 AND symbol=$2 FOR UPDATE",[g.user_id,g.symbol]);
    const grant=await c.query("SELECT * FROM hf_stock_event_grants WHERE id=$1 FOR UPDATE",[id]);const x=grant.rows[0];
    if(x.reversed_at)fail("ALREADY_REVERSED");
    if(Number(x.available_qty)!==Number(x.granted_qty))fail("EVENT_SHARES_ALREADY_USED");
    const cost=BigInt(x.granted_qty)*BigInt(x.unit_cost_krw);
    if(!pos.rowCount||BigInt(pos.rows[0].qty)<BigInt(x.granted_qty)||BigInt(pos.rows[0].cost_krw)<cost)fail("EVENT_REVERSAL_REQUIRES_REVIEW");
    await c.query("UPDATE hf_stock_positions SET qty=qty-$3,cost_krw=cost_krw-$4,updated_at=NOW() WHERE user_id=$1 AND symbol=$2",[g.user_id,g.symbol,x.granted_qty,String(cost)]);
    await c.query("UPDATE hf_stock_event_grants SET reversed_at=NOW(),available_qty=0 WHERE id=$1",[id]);
    await c.query("INSERT INTO hf_stock_event_movements(id,grant_id,user_id,symbol,kind,qty_delta,actor_id) VALUES($1,$2,$3,$4,'REVERSAL',$5,$6)",[crypto.randomUUID(),id,g.user_id,g.symbol,-x.granted_qty,user.id]);
    await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'STOCK_EVENT_REVERSAL',$2,$3::jsonb)",[user.id,id,JSON.stringify({userId:String(g.user_id),symbol:g.symbol.trim(),qty:x.granted_qty})]);
    await c.query("COMMIT");return send(res,200,{ok:true}),true;
   }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}
  }
 }catch(e){
  const code=e.code||e.message,known=new Set(["INVALID_BODY","INVALID_JSON","INVALID_EVENT_REQUEST","INVALID_GRANT_ID","INVALID_ID","GRANT_NOT_FOUND","ALREADY_REVERSED","EVENT_SHARES_ALREADY_USED","EVENT_REVERSAL_REQUIRES_REVIEW","MEMBER_NOT_ACTIVE","EVENT_QTY_LIMIT","STOCK_NOT_LISTED"]);
  if(!known.has(code))console.warn("STOCK_EVENT_ERROR",String(code).slice(0,95));
  const status=code==="GRANT_NOT_FOUND"?404:code==="EVENT_SHARES_ALREADY_USED"||code==="ALREADY_REVERSED"||code==="EVENT_REVERSAL_REQUIRES_REVIEW"?409:known.has(code)?400:503;
  return send(res,status,{error:known.has(code)?code:"STOCK_EVENT_UNAVAILABLE"}),true;
 }
 return false;
}
module.exports={ensure,route,consumeForSale,validGrant,lockedUntil,LOCK_DAYS};

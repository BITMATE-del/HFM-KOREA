"use strict";
const core=require("./app-api"),funding=require("./funding-api"),calc=require("./settlement-core");
const {randomUUID}=require("node:crypto"),{pool,auth,passHash,encryptAccount,parseBirthday}=core;
const STATEMENTS=[
 "CREATE TABLE IF NOT EXISTS hf_admin_adjustments(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES hf_users(id),actor_id BIGINT NOT NULL REFERENCES hf_users(id),request_key UUID NOT NULL,account VARCHAR(12) NOT NULL CHECK(account IN ('FUTURES','STOCKS')),delta BIGINT NOT NULL CHECK(delta<>0),before_balance BIGINT NOT NULL,after_balance BIGINT NOT NULL CHECK(after_balance>=0),created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(actor_id,request_key))",
 "ALTER TABLE hf_wallet_ledger ALTER COLUMN request_id DROP NOT NULL",
 "ALTER TABLE hf_wallet_ledger ADD COLUMN IF NOT EXISTS admin_adjustment_id BIGINT UNIQUE REFERENCES hf_admin_adjustments(id)",
 "CREATE INDEX IF NOT EXISTS hf_admin_adjustments_user ON hf_admin_adjustments(user_id,created_at DESC)",
 "CREATE TABLE IF NOT EXISTS hf_futures_entry_corrections(id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES hf_users(id),position_id UUID NOT NULL REFERENCES hf_futures_internal_positions(id), actor_id BIGINT NOT NULL REFERENCES hf_users(id), request_key UUID NOT NULL, old_entry NUMERIC(18,5) NOT NULL, new_entry NUMERIC(18,5) NOT NULL, qty INTEGER NOT NULL, symbol VARCHAR(10) NOT NULL, side VARCHAR(4) NOT NULL, reason VARCHAR(500) NOT NULL, evidence_ref VARCHAR(200) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(actor_id,request_key))",
 "CREATE INDEX IF NOT EXISTS hf_futures_entry_corrections_member ON hf_futures_entry_corrections(user_id,created_at DESC)"
];
let ready;
async function ensure(){if(!ready)ready=(async()=>{await core.ensureReady();await funding.ensure();const c=await pool.connect();try{await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(18202,2030)");for(const sql of STATEMENTS)await c.query(sql);await c.query("COMMIT")}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}})().catch(e=>{ready=null;throw e});return ready}
function json(res,status,data){res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});res.end(JSON.stringify(data))}
async function body(req){let n=0;const parts=[];for await(const p of req){n+=p.length;if(n>16000)throw Error("BODY_TOO_LARGE");parts.push(p)}try{const b=JSON.parse(Buffer.concat(parts).toString());if(!b||Array.isArray(b)||typeof b!=="object")throw Error();return b}catch{throw Error("INVALID_JSON")}}
function cleanProfile(b,mode){
 const name=String(b.name||"").trim(),phone=String(b.phone||"").replace(/[-\s]/g,""),
  birth=b.birthDate?parseBirthday(b.birthDate):null,manager=String(b.managerName||"").trim(),
  bank=String(b.bank||"").trim(),holder=String(b.accountHolder||"").trim(),
  number=String(b.accountNumber||"").replace(/[\s-]/g,""),ref=String(b.referral||"").trim();
 if(name.length<2||name.length>80||!/^(?:010\d{8}|01[16789]\d{7,8})$/.test(phone)||
   (b.birthDate&&!birth)||manager.length>80||bank.length>80||holder.length>80||ref.length>40||
   (number&&!/^\d{8,20}$/.test(number)))throw Error("INVALID_MEMBER_INFO");
 if(mode==="create"&&(!birth||!bank||!number||!holder))throw Error("INVALID_MEMBER_INFO");
 return {name,phone,birth,manager,bank,holder,number,ref};
}
async function route(req,res,url){
 const p=url.pathname;if(!p.startsWith("/api/admin/member-tools/"))return false;
 try{
  await ensure();if(req.method!=="GET"&&req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return json(res,403,{error:"ORIGIN_MISMATCH"}),true;
  const actor=await auth(req);if(!actor||actor.role!=="ADMIN")return json(res,403,{error:"ADMIN_REQUIRED"}),true;
  const m=req.method,b=m==="GET"?{}:await body(req);
  if(p==="/api/admin/member-tools/create"&&m==="POST"){
   const id=String(b.username||"").trim().toLowerCase(),pw=String(b.password||"");
   if(!/^[a-z0-9_]{4,32}$/.test(id)||pw.length<10||pw.length>128)return json(res,400,{error:"INVALID_LOGIN_INFO"}),true;
   const info=cleanProfile(b,"create"),hash=await passHash(pw),encrypted=encryptAccount(info.number);
   const c=await pool.connect();try{
    await c.query("BEGIN");
    const q=await c.query("INSERT INTO hf_users(username,password_hash,full_name,phone,referral,role) VALUES($1,$2,$3,$4,$5,'MEMBER') RETURNING id",[id,hash,info.name,info.phone,info.ref]);
    const target=q.rows[0].id;
    await c.query("INSERT INTO hf_member_profiles(user_id,birth_date,manager_name,bank_name,bank_account_cipher,bank_account_last4,account_holder) VALUES($1,$2,$3,$4,$5,$6,$7)",[target,info.birth,info.manager,info.bank,encrypted,info.number.slice(-4),info.holder]);
    await c.query("INSERT INTO hf_wallets(user_id) VALUES($1)",[target]);
    await c.query("INSERT INTO hf_audit(actor_id,action,target) VALUES($1,'ADMIN_MEMBER_CREATE',$2)",[actor.id,String(target)]);
    await c.query("COMMIT");json(res,201,{ok:true,id:String(target)});return true;
   }catch(e){await c.query("ROLLBACK").catch(()=>{});if(e.code==="23505")return json(res,409,{error:"DUPLICATE_USERNAME"}),true;throw e}finally{c.release()}
  }
  // Correction only for an existing, still-open position. Historical fills are immutable.
  const entryMatch=p.match(/^\/api\/admin\/member-tools\/(\d+)\/positions\/([0-9a-f-]{36})\/entry$/i);
  if(entryMatch&&m==="POST"){
   const memberId=entryMatch[1],positionId=entryMatch[2],newEntry=Number(b.newEntry),
    expectedEntry=Number(b.expectedEntry),reason=String(b.reason||"").trim(),
    evidenceRef=String(b.evidenceRef||"").trim(),requestKey=String(b.requestKey||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(positionId)||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestKey)||
      !Number.isFinite(newEntry)||newEntry<=0||newEntry>=100000000||
      Math.abs(newEntry*100000-Math.round(newEntry*100000))>0.00001||
      !Number.isFinite(expectedEntry)||expectedEntry<=0||
      reason.length<10||reason.length>500||evidenceRef.length<6||evidenceRef.length>200)
    return json(res,400,{error:"INVALID_ENTRY_CORRECTION"}),true;
   const c=await pool.connect();
   try{
    await c.query("BEGIN");
    const member=await c.query("SELECT role FROM hf_users WHERE id=$1 FOR UPDATE",[memberId]);
    if(!member.rowCount||member.rows[0].role!=="MEMBER"){
     await c.query("ROLLBACK");return json(res,403,{error:"MEMBER_ONLY"}),true;
    }
    // Match lock order of trade engine: wallet first, then position.
    const wallet=await c.query("SELECT user_id FROM hf_wallets WHERE user_id=$1 FOR UPDATE",[memberId]);
    if(!wallet.rowCount){await c.query("ROLLBACK");return json(res,404,{error:"WALLET_NOT_FOUND"}),true}
    const prior=await c.query("SELECT * FROM hf_futures_entry_corrections WHERE actor_id=$1 AND request_key=$2",[actor.id,requestKey]);
    if(prior.rowCount){
     const x=prior.rows[0];
     if(String(x.user_id)!==memberId||String(x.position_id)!==positionId||
        Number(x.new_entry)!==newEntry||x.reason!==reason||x.evidence_ref!==evidenceRef){
      await c.query("ROLLBACK");return json(res,409,{error:"IDEMPOTENCY_CONFLICT"}),true;
     }
     await c.query("COMMIT");
     return json(res,200,{ok:true,duplicate:true,correctionId:String(x.id)}),true;
    }
    const found=await c.query("SELECT id,symbol,side,qty,entry_price,state FROM hf_futures_internal_positions WHERE id=$1 AND user_id=$2 AND state='OPEN' FOR UPDATE",[positionId,memberId]);
    if(!found.rowCount){await c.query("ROLLBACK");return json(res,409,{error:"POSITION_NOT_OPEN"}),true}
    const pos=found.rows[0],before=Number(pos.entry_price);
    if(Math.abs(before-expectedEntry)>0.000001){
     await c.query("ROLLBACK");return json(res,409,{error:"ENTRY_CHANGED_REFRESH"}),true;
    }
    if(Math.abs(before-newEntry)<0.000001){
     await c.query("ROLLBACK");return json(res,409,{error:"UNCHANGED_ENTRY"}),true;
    }
    // The original order's fill_price and immutable order history are NOT changed.
    const update=await c.query("UPDATE hf_futures_internal_positions SET entry_price=$1 WHERE id=$2 AND user_id=$3 AND state='OPEN' RETURNING id",[newEntry.toFixed(5),positionId,memberId]);
    if(!update.rowCount){await c.query("ROLLBACK");return json(res,409,{error:"POSITION_NOT_OPEN"}),true}
    const correction=await c.query("INSERT INTO hf_futures_entry_corrections(user_id,position_id,actor_id,request_key,old_entry,new_entry,qty,symbol,side,reason,evidence_ref) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id,created_at",
     [memberId,positionId,actor.id,requestKey,before.toFixed(5),newEntry.toFixed(5),pos.qty,pos.symbol,pos.side,reason,evidenceRef]);
    await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'ADMIN_FUTURES_ENTRY_CORRECTION',$2,$3::jsonb)",
     [actor.id,String(positionId),JSON.stringify({userId:memberId,symbol:pos.symbol,side:pos.side,qty:pos.qty,oldEntry:before,newEntry,reason,evidenceRef,correctionId:String(correction.rows[0].id)})]);
    await c.query("COMMIT");
    return json(res,200,{ok:true,correctionId:String(correction.rows[0].id),oldEntry:before,newEntry,createdAt:correction.rows[0].created_at}),true;
   }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}
  }
  const positionsMatch=p.match(/^\/api\/admin\/member-tools\/(\d+)\/positions$/);
  if(positionsMatch&&m==="GET"){
   const memberId=positionsMatch[1];
   const [pos,corrections,closed]=await Promise.all([
    pool.query("SELECT p.id,p.symbol,p.side,p.qty,p.entry_price,p.margin_krw,p.opened_at,p.state FROM hf_futures_internal_positions p JOIN hf_users u ON u.id=p.user_id AND u.role='MEMBER' WHERE p.user_id=$1 AND p.state='OPEN' ORDER BY p.opened_at DESC LIMIT 100",[memberId]),
    pool.query("SELECT c.id,c.position_id,c.old_entry,c.new_entry,c.reason,c.evidence_ref,c.created_at,u.username AS admin_username FROM hf_futures_entry_corrections c JOIN hf_users u ON u.id=c.actor_id WHERE c.user_id=$1 ORDER BY c.id DESC LIMIT 50",[memberId]),
    pool.query("SELECT p.id,p.symbol,p.side,p.qty,p.entry_price,p.closed_at,p.close_order_id,o.fill_price,o.realized_pnl_krw,o.fee_krw,o.quote_at,l.delta,l.balance_after,a.detail AS liquidation_detail FROM hf_futures_internal_positions p LEFT JOIN hf_futures_internal_orders o ON o.id=p.close_order_id LEFT JOIN hf_wallet_ledger l ON l.futures_order_id=p.close_order_id LEFT JOIN hf_audit a ON a.target=p.close_order_id::text AND a.action='FUTURES_AUTO_LIQUIDATION' WHERE p.user_id=$1 AND p.state='CLOSED' ORDER BY p.closed_at DESC LIMIT 40",[memberId])
   ]);
   return json(res,200,{positions:pos.rows.map(x=>({id:x.id,symbol:x.symbol,side:x.side,qty:Number(x.qty),entry:Number(x.entry_price),marginKrw:String(x.margin_krw),openedAt:x.opened_at,state:x.state})),
    corrections:corrections.rows.map(x=>({id:String(x.id),positionId:x.position_id,oldEntry:Number(x.old_entry),newEntry:Number(x.new_entry),reason:x.reason,evidenceRef:x.evidence_ref,createdAt:x.created_at,admin:x.admin_username})),
    closed:closed.rows.map(x=>({id:x.id,symbol:x.symbol,side:x.side,qty:Number(x.qty),entry:Number(x.entry_price),exit:x.fill_price===null?null:Number(x.fill_price),realizedPnlKrw:x.realized_pnl_krw===null?null:String(x.realized_pnl_krw),feeKrw:x.fee_krw===null?null:String(x.fee_krw),chargedKrw:x.delta===null?null:String(x.delta),balanceAfter:x.balance_after===null?null:String(x.balance_after),closedAt:x.closed_at,quoteAt:x.quote_at,autoLiquidated:!!x.liquidation_detail,liquidationDetail:x.liquidation_detail||null}))}),true;
  }
  const idMatch=p.match(/^\/api\/admin\/member-tools\/(\d+)(?:\/(edit|restrictions|balance|adjustments))?$/);
  if(!idMatch)return json(res,404,{error:"NOT_FOUND"}),true;
  const target=idMatch[1],action=idMatch[2]||"view";
  if(action==="view"&&m==="GET"){
   const q=await pool.query("SELECT u.id,u.username,u.full_name,u.phone,u.referral,u.role,u.status,p.birth_date,p.manager_name,p.bank_name,p.bank_account_last4,p.account_holder,r.login_blocked,r.futures_blocked,r.stocks_blocked,r.funding_blocked,w.futures_balance,w.stocks_balance FROM hf_users u LEFT JOIN hf_member_profiles p ON p.user_id=u.id LEFT JOIN hf_member_restrictions r ON r.user_id=u.id LEFT JOIN hf_wallets w ON w.user_id=u.id WHERE u.id=$1",[target]);
   if(!q.rowCount)return json(res,404,{error:"MEMBER_NOT_FOUND"}),true;
   const x=q.rows[0];
   return json(res,200,{member:{id:String(x.id),username:x.username,name:x.full_name,phone:x.phone,referral:x.referral,role:x.role,status:x.status,birthDate:x.birth_date?new Date(x.birth_date).toISOString().slice(0,10).replace(/-/g,""):"",managerName:x.manager_name||"",bank:x.bank_name||"",accountLast4:x.bank_account_last4||"",accountHolder:x.account_holder||"",futuresBalance:String(x.futures_balance||0),stocksBalance:String(x.stocks_balance||0),restrictions:{login:!!x.login_blocked,futures:!!x.futures_blocked,stocks:!!x.stocks_blocked,funding:!!x.funding_blocked}}}),true;
  }
  if(action==="edit"&&m==="PATCH"){
   const q=(await pool.query("SELECT role FROM hf_users WHERE id=$1",[target])).rows[0];
   if(!q||q.role!=="MEMBER")return json(res,403,{error:"MEMBER_ONLY"}),true;
   const info=cleanProfile(b,"edit"),pw=String(b.newPassword||"");
   if(pw&&(pw.length<10||pw.length>128))return json(res,400,{error:"INVALID_PASSWORD"}),true;
   const encrypted=info.number?encryptAccount(info.number):null;
   const hash=pw?await passHash(pw):null;
   const c=await pool.connect();try{await c.query("BEGIN");
    await c.query("UPDATE hf_users SET full_name=$1,phone=$2,referral=$3,password_hash=COALESCE($4,password_hash),updated_at=NOW() WHERE id=$5 AND role='MEMBER'",[info.name,info.phone,info.ref,hash,target]);
    await c.query("INSERT INTO hf_member_profiles(user_id,birth_date,manager_name,bank_name,account_holder,bank_account_cipher,bank_account_last4) VALUES($1,$2,$3,$4,$5,$6,COALESCE($7,'')) ON CONFLICT(user_id) DO UPDATE SET birth_date=EXCLUDED.birth_date,manager_name=EXCLUDED.manager_name,bank_name=EXCLUDED.bank_name,account_holder=EXCLUDED.account_holder,bank_account_cipher=COALESCE(EXCLUDED.bank_account_cipher,hf_member_profiles.bank_account_cipher),bank_account_last4=CASE WHEN EXCLUDED.bank_account_cipher IS NULL THEN hf_member_profiles.bank_account_last4 ELSE EXCLUDED.bank_account_last4 END,updated_at=NOW()",[target,info.birth,info.manager,info.bank,info.holder,encrypted,info.number?info.number.slice(-4):null]);
    if(hash)await c.query("DELETE FROM hf_sessions WHERE user_id=$1",[target]);
    await c.query("INSERT INTO hf_audit(actor_id,action,target) VALUES($1,'ADMIN_MEMBER_EDIT',$2)",[actor.id,target]);
    await c.query("COMMIT");return json(res,200,{ok:true}),true;
   }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}
  }
  if(action==="restrictions"&&m==="POST"){
   const check=(key)=>typeof b[key]==="boolean";
   if(!["login","futures","stocks","funding"].every(check))return json(res,400,{error:"INVALID_RESTRICTIONS"}),true;
   const c=await pool.connect();
   try{await c.query("BEGIN");
    const q=await c.query("SELECT role FROM hf_users WHERE id=$1 FOR UPDATE",[target]);
    if(!q.rowCount||q.rows[0].role!=="MEMBER"){await c.query("ROLLBACK");return json(res,403,{error:"MEMBER_ONLY"}),true}
    await c.query("INSERT INTO hf_member_restrictions(user_id,login_blocked,futures_blocked,stocks_blocked,funding_blocked,updated_by) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_id) DO UPDATE SET login_blocked=EXCLUDED.login_blocked,futures_blocked=EXCLUDED.futures_blocked,stocks_blocked=EXCLUDED.stocks_blocked,funding_blocked=EXCLUDED.funding_blocked,updated_by=EXCLUDED.updated_by,updated_at=NOW()",[target,b.login,b.futures,b.stocks,b.funding,actor.id]);
    if(b.login)await c.query("DELETE FROM hf_sessions WHERE user_id=$1",[target]);
    await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'ADMIN_MEMBER_RESTRICTIONS',$2,$3::jsonb)",[actor.id,target,JSON.stringify({login:b.login,futures:b.futures,stocks:b.stocks,funding:b.funding})]);
    await c.query("COMMIT");return json(res,200,{ok:true}),true;
   }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}
  }
  if(action==="adjustments"&&m==="GET"){
   const q=await pool.query("SELECT id,account,delta,before_balance,after_balance,created_at FROM hf_admin_adjustments WHERE user_id=$1 ORDER BY id DESC LIMIT 40",[target]);
   return json(res,200,{items:q.rows.map(x=>({id:String(x.id),account:x.account,delta:String(x.delta),before:String(x.before_balance),after:String(x.after_balance),createdAt:x.created_at}))}),true;
  }
  if(action==="balance"&&m==="POST"){
   const account=String(b.account||""),delta=Number(b.delta),key=String(b.requestKey||"");
   if(!["FUTURES","STOCKS"].includes(account)||!Number.isSafeInteger(delta)||delta===0||Math.abs(delta)>1000000000||!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(key))return json(res,400,{error:"INVALID_ADJUSTMENT"}),true;
   const c=await pool.connect();
   try{
    await c.query("BEGIN");
    const member=await c.query("SELECT role FROM hf_users WHERE id=$1 FOR UPDATE",[target]);
    if(!member.rowCount||member.rows[0].role!=="MEMBER"){await c.query("ROLLBACK");return json(res,403,{error:"MEMBER_ONLY"}),true}
    await c.query("INSERT INTO hf_wallets(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING",[target]);
    const w=await c.query("SELECT * FROM hf_wallets WHERE user_id=$1 FOR UPDATE",[target]);
    const existing=await c.query("SELECT * FROM hf_admin_adjustments WHERE actor_id=$1 AND request_key=$2",[actor.id,key]);
    if(existing.rowCount){
     const e=existing.rows[0];if(String(e.user_id)!==target||e.account!==account||Number(e.delta)!==delta){await c.query("ROLLBACK");return json(res,409,{error:"IDEMPOTENCY_CONFLICT"}),true}
     await c.query("COMMIT");return json(res,200,{ok:true,duplicate:true,balance:String(e.after_balance)}),true;
    }
    const col=account==="FUTURES"?"futures_balance":"stocks_balance",before=BigInt(w.rows[0][col]),after=before+BigInt(delta);
    if(after<0n||after>1000000000000n){await c.query("ROLLBACK");return json(res,409,{error:"INVALID_FINAL_BALANCE"}),true}
    const pending=await c.query("SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM hf_funding_requests WHERE user_id=$1 AND account=$2 AND kind='WITHDRAW' AND status='PENDING'",[target,account]);
    let locked=0n;
    if(account==="FUTURES"){
     const pos=await c.query("SELECT symbol,qty FROM hf_positions WHERE user_id=$1 AND product='FUTURES' AND state='OPEN'",[target]);
     for(const row of pos.rows)locked+=BigInt(calc.marginFor(row.symbol,row.qty));
    }
    if(delta<0&&after<BigInt(pending.rows[0].amount)+locked){await c.query("ROLLBACK");return json(res,409,{error:"FUNDS_RESERVED"}),true}
    const adjustment=await c.query("INSERT INTO hf_admin_adjustments(user_id,actor_id,request_key,account,delta,before_balance,after_balance) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",[target,actor.id,key,account,delta,String(before),String(after)]);
    const upd=await c.query("UPDATE hf_wallets SET "+col+"=$1,updated_at=NOW() WHERE user_id=$2 RETURNING "+col+" AS balance",[String(after),target]);
    await c.query("INSERT INTO hf_wallet_ledger(user_id,request_id,admin_adjustment_id,account,delta,balance_after) VALUES($1,NULL,$2,$3,$4,$5)",[target,adjustment.rows[0].id,account,delta,String(after)]);
    await c.query("INSERT INTO hf_audit(actor_id,action,target,detail) VALUES($1,'ADMIN_BALANCE_ADJUSTMENT',$2,$3::jsonb)",[actor.id,target,JSON.stringify({account,delta,adjustmentId:String(adjustment.rows[0].id)})]);
    await c.query("COMMIT");return json(res,200,{ok:true,balance:String(upd.rows[0].balance),adjustmentId:String(adjustment.rows[0].id)}),true;
   }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e}finally{c.release()}
  }
  return json(res,404,{error:"NOT_FOUND"}),true;
 }catch(e){
  console.error("MEMBER_ADMIN_ERROR",String(e.message).slice(0,75));
  if(["INVALID_MEMBER_INFO","INVALID_JSON","BODY_TOO_LARGE"].includes(e.message))return json(res,400,{error:e.message}),true;
  return json(res,503,{error:"SERVICE_UNAVAILABLE"}),true;
 }
}
module.exports={route,ensure};

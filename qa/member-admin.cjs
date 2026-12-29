const assert=require('node:assert/strict'),{chromium}=require('playwright-core'),{randomBytes}=require('node:crypto');
const origin='http://localhost:3741',wait=ms=>new Promise(r=>setTimeout(r,ms));
const adminPass=randomBytes(18).toString('hex'),pass=randomBytes(14).toString('hex');
const local='postgresql://postgres:localfixture@127.0.0.1:5432/hfm_test';
const env={PATH:process.env.PATH,DATABASE_URL:local,PORT:'3741',HFM_BOOTSTRAP_ADMIN_ID:'testadmin',HFM_BOOTSTRAP_ADMIN_PASSWORD:adminPass,HFM_ACCOUNT_ENCRYPTION_KEY:randomBytes(32).toString('hex'),MASSIVE_FUTURES_PAID:'true',MASSIVE_API_KEY:'local-fixture'};
const server=require('node:child_process').spawn(process.execPath,['--require','./qa/market.cjs','server.js'],{env,stdio:['ignore','pipe','inherit']});
let ready=false;server.stdout.on('data',b=>{if(String(b).includes('HFM_SANDBOX_DB_READY'))ready=true});
const errors=[];
async function fields(p,id,values){for(const [k,v] of Object.entries(values))await p.fill('#'+id+' [name="'+k+'"]',v)}
async function submit(p,id,path,expected=200){
 const result=p.waitForResponse(r=>r.url()===origin+path&&r.request().method()==='POST');
 await p.click('#'+id+' button[type=submit],#'+id+' button:not([type])');
 const r=await result;assert.equal(r.status(),expected,path+' '+r.status());await r.finished()
}
async function setup(browser,admin=false){
 const p=await browser.newPage({viewport:{width:1366,height:850}});
 p.setDefaultTimeout(6000);
 p.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message)});
 p.on('dialog',d=>p.cancelMemo&&d.type()==='prompt'?d.dismiss():d.accept(d.type()==='prompt'?p.memo:undefined));
 p.on('response',r=>{if(r.status()>=400&&r.url().includes('/api/'))console.log('HTTP',r.status(),new URL(r.url()).pathname)});
 await p.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await p.goto(origin+(admin?'/admin.html':'/'));return p;
}
async function login(p,admin=false,password=pass){
 const id=admin?'login':'login-form';
 await fields(p,id,{id:admin?'testadmin':'memberqa',password:admin?adminPass:password});
 await submit(p,id,'/api/auth/login');await p.waitForSelector(admin?'#tabs':'#platform')
}
const nav=(p,k)=>p.click('#sidebar [data-page="'+k+'"]');
const tab=(p,k)=>p.click('#tabs [data-tab="'+k+'"]');
(async()=>{let browser;
try{
 for(let i=0;i<160&&!ready;i++)await wait(100);assert(ready,'local DB startup');
 browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
 const p=await setup(browser),admin=await setup(browser,true);
 await p.click('[data-auth=signup]');
 await fields(p,'signup-form',{id:'memberqa',password:pass,confirm:pass,name:'테스트',birthDate:'19900101',phone:'01000000000',accountNumber:'00000000001',accountHolder:'테스트'});
 await p.selectOption('#signup-form select',{label:'국민은행'});await p.check('#signup-form [name=agree]');
 await submit(p,'signup-form','/api/auth/register',201);
 await login(p);await login(admin,true);console.log('PASS signup and separate logins');
 await tab(admin,'members');await admin.waitForSelector('[data-open-member]');await admin.click('[data-open-member]');await admin.waitForSelector('#member-back');await admin.click('#member-back');await admin.waitForSelector('#member-find');
 await admin.route('**/api/admin/overview',async r=>{await wait(450);await r.continue()});
 const slow=admin.waitForResponse(r=>r.url().endsWith('/api/admin/overview'));await tab(admin,'overview');await tab(admin,'notices');await slow;await wait(120);
 await fields(admin,'notice-form',{title:'Fixture notice',body:'Sample body'});await admin.check('#notice-form [name=visible]');await submit(admin,'notice-form','/api/admin/notices',201);
 await p.route('**/api/notices',r=>r.fulfill({status:503,json:{error:'TEST'}}),{times:1});
 await nav(p,'notices');await p.getByText('공지사항을 불러올 수 없습니다.').waitFor();
 await nav(p,'notices');await p.waitForSelector('.notice-item');assert.match(await p.innerText('.notice-list'),/Fixture notice/);console.log('PASS members and notice');
 for(const [kind,amount] of [['deposit',3000000],['withdraw',10000]]){
 await p.route('**/api/wallet/status',async r=>{await wait(400);await r.continue()},{times:1});await nav(p,'wallet');await p.click('[data-wallet-tab="'+kind+'"]');
 await fields(p,'server-wallet-form',{amount:String(amount)});
 await wait(550);assert.equal(await p.inputValue('#server-wallet-form [name=amount]'),String(amount));await submit(p,'server-wallet-form','/api/wallet/requests',201);
 await tab(admin,'funding');admin.cancelMemo=true;let sent=0;admin.on('request',r=>{if(r.url().endsWith('/decision'))sent++});
 await admin.click('[data-decision=APPROVED]');await wait(220);assert.equal(sent,0);admin.cancelMemo=false;admin.memo='private-note-'+kind;
 const done=admin.waitForResponse(r=>r.url().endsWith('/decision'));
 await admin.click('[data-decision=APPROVED]');assert((await done).ok());await admin.waitForSelector('[data-decision=APPROVED]',{state:'detached'});
 await admin.getByText(admin.memo,{exact:true}).waitFor();
 const member=await p.request.get(origin+'/api/wallet/requests');assert(member.ok());
 const body=await member.json();assert(body.items.some(x=>x.kind===kind.toUpperCase()&&x.status==='APPROVED'));
 assert.doesNotMatch(JSON.stringify(body),/private-note-|reviewNote|review_note/);
 assert.equal((await p.request.get(origin+'/api/admin/funding')).status(),403);
 await nav(p,'wallet');await p.locator('tr').filter({hasText:kind==='deposit'?'입금':'출금'}).filter({hasText:'승인완료'}).first().waitFor();
 assert.doesNotMatch(await p.innerText('#main-content'),/private-note-/);
 console.log('PASS '+kind+' approval, admin-only memo, member status');
 }
 await p.reload();await p.waitForSelector('#platform');await p.waitForSelector('#buy-btn:enabled');
 await p.fill('#qty','2');await p.click('#buy-btn');await p.click('#modal-ok');await p.waitForSelector('[data-close]');
 await p.reload();await p.waitForSelector('[data-close]');console.log('PASS trade and reload');
 const api=async(path,body)=>{
 const r=await p.request.fetch(origin+'/api/futures/internal/'+path,{method:body?'POST':'GET',data:body,headers:{Origin:origin}});
 const j=await r.json();assert(r.ok(),path+' '+j.error);return j
 };
 const common={symbol:'NQ',contract:'NQH7'},key=()=>require('node:crypto').randomUUID();
 const pos=(await api('state')).positions.find(x=>x.state==='OPEN');assert.equal(pos.qty,2);
 const partial={...common,positionId:pos.id,side:'SELL',action:'CLOSE',expectedQty:2,qty:1,requestKey:key()};
 await api('order',partial);assert((await api('order',partial)).duplicate);
 assert.equal((await api('state')).positions.find(x=>x.id===pos.id).qty,1);
 await p.reload();await p.waitForSelector('[data-close]');console.log('PASS partial close and idempotency');
 await p.click('[data-close]');await p.click('#modal-ok');await p.waitForSelector('[data-close]',{state:'detached'});
 await p.click('[data-bottom=fills]');await p.waitForSelector('#bottom-content td:not(.empty-state)');console.log('PASS close and fills');
 const held=await api('order',{...common,qty:1,side:'BUY',type:'LIMIT',limitPrice:21800,requestKey:key()});
 assert.equal(held.order.status,'HELD');
 const changed=await api('manage',{...common,mode:'amend',id:held.order.id,key:key(),qty:1,limitPrice:21801});
 assert.equal(changed.order.status,'HELD');await api('cancel',{id:changed.order.id});
 assert(!(await api('state')).orders.some(x=>x.status==='HELD'));console.log('PASS amend cancel');
 await tab(admin,'trading');await admin.waitForSelector('#app table');
 await nav(p,'support');await p.waitForSelector('#chat-form');
 await fields(p,'chat-form',{message:'test question'});await submit(p,'chat-form','/api/support/messages',201);
 await tab(admin,'support');await admin.click('[data-thread]');await fields(admin,'support-reply',{message:'test reply'});
 await submit(admin,'support-reply','/api/admin/support/'+(await p.request.get(origin+'/api/auth/me').then(r=>r.json())).user.id,201);
 await nav(p,'support');await p.getByText('test reply',{exact:false}).first().waitFor();console.log('PASS support thread');
 await nav(p,'account');await fields(p,'account-password-form',{current:pass,next:pass+'2',verify:pass+'2'});await submit(p,'account-password-form','/api/account/password');
 await login(p,false,pass+'2');await p.click('#sign-out');await p.click('#modal-ok');await p.waitForSelector('#login-form');
 console.log('PASS password and logout');assert.deepEqual(errors,[]);
}finally{if(browser)await browser.close();server.kill()}})();

"use strict";
// Current-week calendar feed. Never infer missing actual results or dates.
const SOURCE="https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const TTL=15*60*1000;
const MAX_BYTES=650000;
let cache=null,expiresAt=0,pending=null;
const ALLOWED=new Set(["USD","EUR","GBP","JPY","CNY","AUD","NZD","CAD","CHF","KRW","All"]);
function normalizeRow(item){
 if(!item||typeof item!=="object")return null;
 const country=String(item.country||"").toUpperCase();
 if(!ALLOWED.has(country))return null;
 const ms=Date.parse(String(item.date||""));
 if(!Number.isFinite(ms)||ms<Date.UTC(2020,0,1))return null;
 const title=String(item.title||"").trim().slice(0,160);
 if(!title)return null;
 const impact=String(item.impact||"").toLowerCase();
 const importance=impact==="high"?"높음":impact==="medium"?"보통":impact==="low"?"낮음":impact==="holiday"?"휴장":"기타";
 const field=(key)=>item[key]===null||item[key]===undefined||String(item[key]).trim()===""?null:String(item[key]).trim().slice(0,60);
 return {title,currency:country,at:new Date(ms).toISOString(),importance,actual:field("actual"),forecast:field("forecast"),previous:field("previous")};
}
function normalizeFeed(data){
 if(!Array.isArray(data)||data.length>3000)throw Error("CALENDAR_FORMAT_INVALID");
 const out=data.map(normalizeRow).filter(Boolean).sort((a,b)=>a.at.localeCompare(b.at)||a.currency.localeCompare(b.currency)||a.title.localeCompare(b.title));
 if(!out.length)throw Error("CALENDAR_EMPTY");
 return out;
}
async function fetchFeed(fetcher=fetch){
 const response=await fetcher(SOURCE,{headers:{Accept:"application/json","User-Agent":"HFM-KOREA-Calendar/1.0"},signal:AbortSignal.timeout(9000)});
 if(!response.ok)throw Error("CALENDAR_HTTP_"+response.status);
 const body=await response.text();
 if(body.length>MAX_BYTES)throw Error("CALENDAR_TOO_LARGE");
 return normalizeFeed(JSON.parse(body));
}
async function getCalendar(fetcher=fetch,clock=Date.now){
 const now=clock();
 if(cache&&now<expiresAt)return {source:"Forex Factory weekly calendar",updatedAt:cache.updatedAt,stale:false,events:cache.events};
 if(pending)return pending;
 pending=(async()=>{
  try{
   const events=await fetchFeed(fetcher);
   cache={events,updatedAt:new Date(clock()).toISOString()};
   expiresAt=clock()+TTL;
   return {source:"Forex Factory weekly calendar",updatedAt:cache.updatedAt,stale:false,events};
  }catch(error){
   expiresAt=clock()+60000;
   console.warn("ECONOMIC_CALENDAR_FETCH_FAILED",String(error.message).slice(0,90));
   // Never replay an older week's events as if they were this week's schedule.
   if(cache&&cache.events.some(x=>Math.abs(Date.parse(x.at)-now)<4*24*3600000)){
    return {source:"Forex Factory weekly calendar",updatedAt:cache.updatedAt,stale:true,events:cache.events};
   }
   throw Error("CALENDAR_UNAVAILABLE");
  }finally{pending=null}
 })();
 return pending;
}
module.exports={SOURCE,normalizeRow,normalizeFeed,fetchFeed,getCalendar};

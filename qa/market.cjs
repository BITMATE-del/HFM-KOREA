if(process.env.DATABASE_URL!=='postgresql://postgres:localfixture@127.0.0.1:5432/hfm_test'||process.env.MASSIVE_API_KEY!=='local-fixture')throw Error('isolated only');
const native=global.fetch;global.fetch=async(input,init)=>{let u=new URL(input);if(['localhost','127.0.0.1'].includes(u.hostname))return native(input,init);let results=[];
if(u.pathname.endsWith('/contracts'))results=[{ticker:'NQH7',days_to_maturity:80}];
if(u.pathname.includes('/quotes/'))results=[{bid_price:21999.75,ask_price:22000,bid_size:20,ask_size:10,timestamp:String(BigInt(Date.now())*1000000n)}];
return Response.json({status:"OK",results})};
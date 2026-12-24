const {crossed}=require('./hts-risk'),a=require('node:assert/strict');
const long={side:"BUY",sl:99,tp:101},short={side:"SELL",sl:101,tp:99};
a.equal(crossed(long,{bid:99,ask:99.25}),'SL');
a.equal(crossed(long,{bid:101,ask:101.25}),'TP');
a.equal(crossed(long,{bid:100.75,ask:101}),null);
a.equal(crossed(short,{bid:100.75,ask:101}),'SL');
a.equal(crossed(short,{bid:98.75,ask:99}),'TP');
a.equal(crossed(short,{bid:99,ask:99.25}),null);
a.equal(crossed({...long,tp:null},{bid:101,ask:101.25}),null);
a.equal(crossed({...short,sl:null},{bid:101,ask:101.25}),null);
console.log('PASS 8 exit boundary cases')

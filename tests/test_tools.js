const T=require(require('path').join(__dirname,'../js/tools.js'));let bad=0;const ok=(c,m)=>{if(!c){bad++;console.log('FAIL',m)}};
// resample
const base=[];for(let i=0;i<40;i++)base.push({time:86400*100+i*900,open:i,high:i+2,low:i-1,close:i+1,volume:1});
let r=T.resample(base,'30m');ok(r.length===20,'30m len '+r.length);ok(r[0].high===3&&r[0].low===-1&&r[0].close===2&&r[0].open===0,'30m ohlc');
// misaligned start drops first partial
r=T.resample(base.slice(1),'30m');ok(r.length===19,'drop partial start '+r.length);
// weekly: Monday alignment
const d=[];const mon=345600+604800*10;for(let i=-2;i<16;i++)d.push({time:mon+i*86400,open:1,high:2,low:0,close:1});
r=T.resample(d,'1w');ok(r.length===2&&r[0].time===mon&&r[1].time===mon+604800,'1w '+JSON.stringify(r.map(x=>x.time-mon)));
// tToL/lToT roundtrip
const c=base.map((b,i)=>({...b}));for(const l of [-3,0,5.5,39,45.25]){ok(Math.abs(T.tToL(c,T.lToT(c,l))-l)<1e-9,'roundtrip '+l)}
// evalPosition
const k=[{time:0,low:9,high:11},{time:1,low:9.5,high:10.2},{time:2,low:9.9,high:10.1},{time:3,low:10,high:12.1},{time:4,low:7,high:12}];
let o=T.evalPosition({dir:'long',t1:0,entry:10,stop:9,rr:2},k,3);ok(o.status==='win'&&o.fillIdx===1&&o.exitIdx===3&&o.r===2,'long win '+JSON.stringify(o));
o=T.evalPosition({dir:'long',t1:0,entry:10,stop:9,rr:2},k,2);ok(o.status==='open','open before tp');
o=T.evalPosition({dir:'long',t1:0,entry:10,stop:9,rr:2},k,4);ok(o.status==='win','tp before later sl');
o=T.evalPosition({dir:'long',t1:2,entry:10,stop:9,rr:2},k,4);ok(o.status==='loss'||o.status==='win','late'); // fill idx3 (low 10 touches), idx4 low7<=9 sl, high 12<14 -> loss
ok(o.status==='loss','sl on idx4 '+JSON.stringify(o));
o=T.evalPosition({dir:'short',t1:0,entry:10,stop:11,rr:2},k,4);ok(o.status==='loss','short: same-bar SL first '+JSON.stringify(o)); // fill idx1; idx1 high10.2<11; idx3 high12.1>=11 -> loss
o=T.evalPosition({dir:'long',t1:4,entry:10,stop:9,rr:2},k,4);ok(o.status==='pending','no peek: nothing after t1');
o=T.evalPosition({dir:'long',t1:0,entry:10,stop:11,rr:2},k,4);ok(o.status==='bad','wrong side');
// same-bar sl+tp: sl wins, and no TP on fill bar
o=T.evalPosition({dir:'long',t1:0,entry:10,stop:9.9,rr:1},[{time:0,low:9,high:11},{time:1,low:9.8,high:11}],1);ok(o.status==='loss','fill-bar sl first '+JSON.stringify(o));
// stats
const S=T.stats([2,-1,2,-1]);ok(S.n===4&&S.winrate===.5&&S.exp===.5&&S.total===2&&S.maxDD===1,'stats '+JSON.stringify(S));
console.log(bad?bad+' FAIL':'tools core ok');process.exit(bad?1:0)

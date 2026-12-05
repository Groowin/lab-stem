// fxc.js: (1) research_fx.js-пен паритет (r және кіру уақыты), (2) look-ahead жоқ (префикс), (3) resolve() == find() нәтижесі.
const E = require('../js/engine.js'), F = require('../js/fxc.js');
process.argv[2] = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'data';
const RX = require('./research_fx.js');
let bad = 0; const ok = (c, m) => { if (!c) { bad++; if (bad < 15) console.log('ҚАТЕ:', m); } };

for (const [seed, n] of [[31, 6000], [32, 6000]]) {
  const c = E.makeDemoCandles({ seed, n }), atr = E.atrSeries(c, 14);
  // 1) паритет: бір аяқ/k үшін research event().cont.r == evalLeg().r (аяқталған мәмілелер)
  let cmp = 0;
  for (const g of RX.legs(c, atr)) {
    const e = RX.event(c, atr, g, 1.414), leg = F.legs(c, atr, 3, 4).find(x => x.ci === g.ci && x.A === g.A && x.B === g.B);
    ok(!!leg, 'аяқ табылмады');
    const s = leg && F.evalLeg(c, atr, leg, 1.414);
    if (e && e.cont) {
      ok(s && s.status !== 'pending' && s.status !== 'cancelled', 'research cont бар, fxc жоқ');
      if (s && (s.status === 'win' || s.status === 'loss' || s.status === 'timeout')) { cmp++; ok(Math.abs(s.r - e.cont.r) < 1e-9, `r: ${s.r} vs ${e.cont.r}`); ok(c[s.entryIdx].time === e.cont.t0, 'кіру уақыты'); }
    } else ok(!s || s.status === 'cancelled' || s.status === 'pending', 'fxc сигнал бар, research cont жоқ');
  }
  console.log(`паритет seed ${seed}: салыстырылды ${cmp}`);
  // 2) look-ahead жоқ: префикс сигналы = толық сериядағы сол сигнал (jA + 1 < кесу)
  const tr = F.dailyTrend(c.filter((_, i) => i % 24 === 0).map(b => ({ time: b.time - (b.time % 86400), close: b.close })));
  const full = F.find(c, atr, tr), key = s => `${s.jA}|${s.d}|${s.sl.toFixed(6)}|${s.tp.toFixed(6)}`, fset = new Map(full.map(s => [key(s), s]));
  let pc = 0;
  for (let m = 1500; m < c.length; m += 701) {
    const sub = c.slice(0, m), part = F.find(sub, E.atrSeries(sub, 14), tr);
    for (const s of part) if (s.jA + 1 < m - 1) { pc++; const f = fset.get(key(s)); ok(!!f, `префикс сигналы толық қатарда жоқ (jA=${s.jA}, кесу ${m})`); if (f) ok(f.status === s.status || s.status === 'open' || s.status === 'pending', 'күй сәйкес емес'); }
  }
  console.log(`префикс салыстыру: ${pc}, толық сигнал: ${full.length}`);
  // 3) resolve == find нәтижесі
  let rc = 0;
  for (const s of full) {
    const r = F.resolve(c, { d: s.d, created: s.tAcc, sl: s.sl, tp: s.tp });
    rc++; ok(r.status === s.status, `resolve күйі ${r.status} vs ${s.status}`);
    if (s.r !== null && r.r !== null) ok(Math.abs(r.r - s.r) < 1e-9, `resolve r ${r.r} vs ${s.r}`);
  }
  console.log(`resolve салыстыру: ${rc}`);
}
console.log(bad ? `ҚАТЕ: ${bad}` : 'fxc: бәрі дұрыс');
process.exit(bad ? 1 : 0);

// AI (brain.js): (1) look-ahead жоқ — деректі кескенде өткен сетаптардың бағасы (p, EV, сынып, SL/TP) өзгермейді;
// (2) кездейсоқ серуенде AI «жақсы» сетап ойлап таппайды; (3) калькулятор; (4) CRT live нұсқасы зерттеу нұсқасымен сәйкес.
const E = require('../js/engine.js'), B = require('../js/brain.js'), CRT = require('../js/crt.js');
let bad = 0; const ok = (c, m) => { if (!c) { bad++; if (bad < 20) console.log('ҚАТЕ:', m); } };

for (const seed of [3, 11]) {
  const c = E.makeDemoCandles({ seed, n: 3200 }), ref = E.makeDemoCandles({ seed: seed + 100, n: 3200 });
  ref.forEach((b, i) => { b.time = c[i].time; });
  const full = B.analyze(c, { ref }), N = 2600, pre = B.analyze(c.slice(0, N), { ref: ref.slice(0, N) });
  const key = s => `${s.i}|${s.model}|${s.dir}|${s.sl.toFixed(6)}`, mp = new Map(full.setups.map(s => [key(s), s]));
  let cmp = 0;
  for (const s of pre.setups) {
    if (s.i > N - 120) continue;
    const f = mp.get(key(s)); ok(f, `seed ${seed}: толық деректе сетап жоқ ${key(s)}`); if (!f) continue; cmp++;
    ok(Math.abs(f.ev - s.ev) < 1e-9 && Math.abs(f.p - s.p) < 1e-9 && f.grade === s.grade && Math.abs(f.tp - s.tp) < 1e-9, `seed ${seed}: баға өзгерді ${key(s)} ev ${s.ev}→${f.ev}`);
    if (s.status !== 'pending' && s.status !== 'open') ok(f.status === s.status && f.r === s.r, `seed ${seed}: нәтиже өзгерді ${key(s)}`);
  }
  ok(cmp > 300, `seed ${seed}: салыстыру аз (${cmp})`);
  const g = full.stats.graded;
  console.log(`seed ${seed}: салыстырылды ${cmp}; барлығы n=${full.stats.all.n} exp ${full.stats.all.exp.toFixed(3)}; A+/A n=${g.n || 0}`);
  ok(!(g.n >= 30 && g.exp - g.ci > 0), `seed ${seed}: кездейсоқ деректе A+/A «табысты» шықты`);
}

// калькулятор: 1000 USDT, 1% тәуекел, кіру 100, стоп 98 → 5 дана (комиссиясыз)
const z = B.size({ balance: 1000, riskPct: 1, entry: 100, sl: 98, tp: 106, feeBps: 0 });
ok(Math.abs(z.qty - 5) < 1e-9 && Math.abs(z.notional - 500) < 1e-9 && Math.abs(z.tp$ - 30) < 1e-9, 'калькулятор');
const z2 = B.size({ balance: 1000, riskPct: 1, entry: 100, sl: 98, feeBps: 6 });
ok(z2.qty < 5 && Math.abs(z2.qty * (2 + 198 * 6e-4) - 10) < 1e-9, 'калькулятор комиссиямен');

// CRT: live entries() ↔ зерттеу crt(reclaim) бірдей кіру мен стоп (толық 2-шамдарда)
const c15 = E.makeDemoCandles({ seed: 9, n: 6000 }).map((b, i) => Object.assign({}, b, { time: 1.7e9 - (1.7e9 % 86400) + i * 3600 }));
const live = CRT.entries(c15, 3600, 86400), res = CRT.crt(c15, 3600, 86400, 'reclaim');
const L = new Map(live.map(e => [e.i + 1, e]));
let m = 0; for (const t of res) { const e = L.get(t.i); if (!e) continue; m++; ok(e.dir === t.d && Math.abs(c15[t.i].open - t.entry) < 1e-9, 'CRT сәйкессіз'); }
ok(res.length > 20 && m >= res.length * 0.9, `CRT live/зерттеу сәйкестігі ${m}/${res.length}`);

console.log(bad ? `brain: ${bad} қате` : 'brain: бәрі дұрыс'); process.exit(bad ? 1 : 0);

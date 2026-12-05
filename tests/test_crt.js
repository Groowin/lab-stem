// CRT: (1) агрегация, (2) шығу саясаттарының қолмен есептелген жағдайлары, (3) префикс (look-ahead жоқ), (4) демо-жүгіру жұмыс істейді.
const E = require('../js/engine.js'), X = require('./research_crt.js');
let bad = 0; const ok = (c, m) => { if (!c) { bad++; if (bad < 15) console.log('ҚАТЕ:', m); } }, near = (a, b) => Math.abs(a - b) < 1e-9;
const B = (o, h, l, c) => ({ time: 0, open: o, high: h, low: l, close: c });

// (2) simulate
let s = X.simulate([B(100, 104.5, 100, 104), B(104, 109, 103, 108.5)], 0, 1, 1, 100, 98, 104, 108);
ok(near(s.A, 2) && near(s.B, 4) && near(s.C, 3), `long TP1→TP2: ${s.A},${s.B},${s.C}`);
s = X.simulate([B(100, 101, 97, 98)], 0, 0, 1, 100, 98, 104, 108); ok(s.A === -1 && s.B === -1 && s.C === -1, 'стоп');
s = X.simulate([B(100, 105, 97, 100)], 0, 0, 1, 100, 98, 104, 108); ok(s.A === -1 && s.C === -1, 'бір шамда стоп+тейк = стоп');
s = X.simulate([B(100, 104.5, 99, 104), B(104, 105, 99.9, 101)], 0, 1, 1, 100, 98, 104, 108); ok(near(s.A, 2) && near(s.C, 1) && near(s.B, 0.5), `BE: ${s.A},${s.B},${s.C}`);
s = X.simulate([B(100, 109, 100.5, 108)], 0, 0, 1, 100, 98, 104, 108); ok(near(s.A, 2) && near(s.B, 4) && near(s.C, 3), `TP1+TP2 бір шамда: ${s.C}`);
s = X.simulate([B(100, 101, 91.5, 92)], 0, 0, -1, 100, 102, 96, 92); ok(near(s.A, 2) && near(s.B, 4) && near(s.C, 1), `short бір шам (консервативті BE): ${s.C}`);
s = X.simulate([B(100, 101, 95, 96.5), B(96.5, 97, 94, 95)], 0, 1, -1, 100, 102, 96, 92); ok(near(s.A, 2) && near(s.C, 1 + 0.5 * 2.5), `short TP1 + мерзім: ${s.C}`);   // lastClose=(100-95)/2=2.5

// (1) агрегация: 15m → 1h; жетіспейтін шам бар сағат тасталады
const c = E.makeDemoCandles({ seed: 5, n: 2000 }).map((b, i) => Object.assign({}, b, { time: 1.7e9 - (1.7e9 % 3600) + i * 900 }));
const cg = c.filter((_, i) => i !== 41), h = X.aggregate(cg, 900, 3600);
ok(h.length === Math.floor(2000 / 4) - 1, `агрегация саны ${h.length}`);
for (const x of h.slice(0, 50)) { let hi = -1e18, lo = 1e18; for (let i = x.i0; i <= x.i1; i++) { hi = Math.max(hi, cg[i].high); lo = Math.min(lo, cg[i].low); } ok(x.high === hi && x.low === lo && x.open === cg[x.i0].open && x.close === cg[x.i1].close && x.i1 - x.i0 === 3, 'агрегация мәні'); }

// (3) префикс: кесілген қатардағы мәміле толық қатардағымен бірдей (look-ahead жоқ)
let cmp = 0, tot = 0;
for (const [per, step, seed] of [[3600, 900, 7], [14400, 900, 8], [86400, 3600, 9]]) {
  const cc = E.makeDemoCandles({ seed, n: 9000 }).map((b, i) => Object.assign({}, b, { time: 1.7e9 - (1.7e9 % 86400) + i * step }));
  for (const mode of ['htf', 'reclaim', 'mss']) {
    const full = X.crt(cc, step, per, mode, { minR: 0 }), key = t => t.t0 + '|' + t.d, fm = new Map(full.map(t => [key(t), t])); tot += full.length;
    for (const cut of [4000, 6500]) {
      const sub = cc.slice(0, cut), part = X.crt(sub, step, per, mode, { minR: 0 });
      for (const t of part) if (t.t0 < sub[cut - 1].time - 3 * per) { cmp++; const f = fm.get(key(t)); ok(!!f, `префикс мәмілесі толық қатарда жоқ (${mode})`); if (f) ok(near(f.entry, t.entry) && near(f.A, t.A) && near(f.B, t.B) && near(f.C, t.C), `префикс нәтижесі өзгерді (${mode})`); }
    }
  }
}
console.log(`CRT префикс: салыстырылды ${cmp}, толық мәміле ${tot}`); ok(cmp > 20, 'мәміле аз — тест әлсіз');
console.log(bad ? `ҚАТЕ: ${bad}` : 'crt: бәрі дұрыс'); process.exit(bad ? 1 : 0);

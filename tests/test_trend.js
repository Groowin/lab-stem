// Тренд портфелі (trend.js): (1) сигнал 0..1; (2) look-ahead жоқ — кейінгі күндер бұрынғы позицияны өзгертпейді; (3) портфель салмақтары шектен аспайды.
const E = require('../js/engine.js'), TR = require('../js/trend.js');
let bad = 0; const ok = (c, m) => { if (!c) { bad++; if (bad < 15) console.log('ҚАТЕ:', m); } };
const mk = s => E.makeDemoCandles({ seed: s, n: 900 }).map((b, i) => Object.assign({}, b, { time: 1.6e9 - (1.6e9 % 86400) + i * 86400 }));
const ser = { A: mk(1), B: mk(2), C: mk(3) };
const raw = TR.raw3(ser.A), pos = TR.positions(ser.A, raw);
ok(raw.every(v => v >= 0 && v <= 1), 'raw 0..1');
const raw2 = TR.raw3(ser.A.slice(0, 600)), pos2 = TR.positions(ser.A.slice(0, 600), raw2);
for (let i = 0; i < 600; i++) ok(Math.abs(raw2[i] - raw[i]) < 1e-12 && Math.abs(pos2[i] - pos[i]) < 1e-12, 'look-ahead ' + i);
ok(pos.every(v => v >= 0 && v <= 1.5 + 1e-9), 'позиция шегі');
const pf = TR.portfolio(ser), pf2 = TR.portfolio({ A: ser.A.slice(0, 700), B: ser.B.slice(0, 700), C: ser.C.slice(0, 700) });
for (let i = 0; i < pf2.ret.length - 1; i++) ok(Math.abs(pf2.ret[i] - pf.ret[i]) < 1e-12, 'портфель look-ahead ' + i);
const sw = Object.values(pf.weights).reduce((a, b) => a + b.w, 0);
ok(sw >= 0 && sw <= 2 * 1.5 + 1e-9 && pf.metrics && isFinite(pf.metrics.sharpe), 'салмақтар/метрика');
console.log(bad ? `trend: ${bad} қате` : `trend: бәрі дұрыс (Sharpe кездейсоқ деректе ${pf.metrics.sharpe.toFixed(2)})`); process.exit(bad ? 1 : 0);

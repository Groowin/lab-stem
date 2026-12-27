// ИМПУЛЬС сетабының бақылаулары: (1) бағыты кездейсоқ баға → ≈ −шығын болуы керек; (2) тренд бойымен кездейсоқ кіру, сол шығу;
// (3) TP қосу; (4) тренд портфелімен корреляция және бірге ұстау.
'use strict';
const I = require('./research_impulse.js'), { flip, agg } = require('./research_behavior.js'), E = require('../js/engine.js'), FX = require('../js/fxc.js'), TR = require('../js/trend.js');
const fs = require('fs'), O = { k: 1, sl: 2, hold: 48 }, ALL = I.OLD.concat(I.NEW), real = Object.assign({}, I.DB), sh = (l, a) => console.log(`${l.padEnd(44)} ${I.st(a).s}`);
sh('нақты', I.run(ALL, O));
const nul = []; for (let z = 1; z <= 8; z++) { for (const s of ALL) { if (!real[s]) continue; const c = flip(real[s].c, z * 104729 + ALL.indexOf(s) * 7919 + 13), atr = E.atrSeries(c, 14); I.DB[s] = { c, atr, tr: FX.dailyTrend(agg(c, 14400, 86400)), legs: FX.legs(c, atr, 3, 4) }; } nul.push(I.st(I.run(ALL, O))); }
console.log('кездейсоқ бағыт, 8 қайталау: net ' + nul.map(q => q.m.toFixed(3)).join(' ') + ` | орташа ${(nul.reduce((s, q) => s + q.m, 0) / 8).toFixed(3)}R`);
Object.assign(I.DB, real);
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function randomTrend(syms, p) { const out = []; for (const s of syms) { const D = I.DB[s]; if (!D) continue; let busy = -1; for (let i = 250; i < D.c.length; i++) { if (i <= busy || rnd() > p) continue; const T = D.tr(D.c[i].time + 14400); if (!T) continue; const t = I.trade(D, { i, d: T, g: null }, O); if (t) { t.sym = s; busy = t.x; out.push(t); } } } return out; }
const SP = Date.UTC(2023, 6, 1) / 1000, GR = { 'негізгі, ескі': [I.OLD, t => t.t1 < SP], 'негізгі, жаңа': [I.OLD, t => t.t0 >= SP], 'жаңа монета, ескі': [I.NEW, t => t.t1 < SP], 'жаңа монета, жаңа': [I.NEW, t => t.t0 >= SP], 'барлығы': [ALL, () => true] };
console.log('\nТренд бойымен КЕЗДЕЙСОҚ кіру, сол шығу (200 қайталау): сигнал кіру сәті ретінде не қосады');
for (const g of Object.keys(GR)) { const [sy, f] = GR[g], m = I.st(I.run(sy, O).filter(f)).m, v = []; for (let z = 0; z < 200; z++) v.push(I.st(randomTrend(sy, 0.02).filter(f)).m); v.sort((x, y) => x - y); console.log(`  ${g.padEnd(20)} сигнал ${m.toFixed(3)}R | кездейсоқ орташа ${(v.reduce((x, y) => x + y, 0) / 200).toFixed(3)}R, 5–95%: ${v[10].toFixed(3)}…${v[189].toFixed(3)}`); }
console.log('');
const tpRun = r => { const out = []; for (const s of ALL) { const D = I.DB[s]; if (!D) continue; let busy = -1; for (const q of I.signals(D, 1, true)) { if (q.i <= busy || q.i + 1 >= D.c.length) continue; const en = D.c[q.i + 1].open, tp = en + q.d * r * 2 * D.atr[q.i], t = I.trade(D, q, Object.assign({}, O, { tpU: (tp - q.g.A) * q.d / q.g.L })); if (t) { busy = t.x; t.sym = s; out.push(t); } } } return out; };
for (const r of [2, 3, 5, 8, 12]) sh(`TP ${r}R`, tpRun(r));
const T = I.run(ALL, O).map(t => t.net).sort((a, b) => b - a), n = T.length, sum = T.reduce((a, b) => a + b, 0); console.log(`\nШоғырлану: ең үлкен 1% мәміле (${Math.ceil(n / 100)}) пайданың ${(T.slice(0, Math.ceil(n / 100)).reduce((a, b) => a + b, 0) / sum * 100).toFixed(0)}%-ын, 5% — ${(T.slice(0, Math.ceil(n / 20)).reduce((a, b) => a + b, 0) / sum * 100).toFixed(0)}%-ын береді; медиана ${T[n >> 1].toFixed(2)}R`);
// тренд портфелімен бірге
const ser = {}; for (const s of I.OLD) ser[s + 'USDT'] = E.parseCandles(fs.readFileSync(`data/${s}USDT_1d.json`, 'utf8')); const pf = TR.portfolio(ser, {}), tm = new Map(pf.days.map((d, i) => [Math.floor((d.time || d.t || d) / 86400), pf.ret[i]]));
const a = I.run(I.OLD, O), ev = new Map(), open = []; for (const t of a) { for (let q = open.length - 1; q >= 0; q--) if (open[q].t1 < t.t0) open.splice(q, 1); if (open.length >= 6) continue; open.push(t); let p = 0; t.mk.forEach((v, i) => { const d = Math.floor((t.t0 + i * 14400) / 86400); ev.set(d, (ev.get(d) || 0) + 0.005 * (v - p)); p = v; }); }
const D0 = Math.floor(a[0].t0 / 86400), days = [...tm.keys()].filter(d => d >= D0).sort((x, y) => x - y), X = days.map(d => tm.get(d) || 0), Y = days.map(d => ev.get(d) || 0), Z = X.map((v, i) => 0.5 * v + 0.5 * Y[i]);
const S = r => { let e = 1, p = 1, dd = 0; r.forEach(v => { e *= 1 + v; p = Math.max(p, e); dd = Math.min(dd, e / p - 1); }); const m = r.reduce((s, v) => s + v, 0) / r.length, q = Math.sqrt(r.reduce((s, v) => s + (v - m) ** 2, 0) / r.length); return `CAGR ${((Math.pow(e, 365 / r.length) - 1) * 100).toFixed(1)}%  Sharpe ${(m / q * Math.sqrt(365)).toFixed(2)}  maxDD ${(dd * 100).toFixed(1)}%`; };
const mx = X.reduce((s, v) => s + v, 0) / X.length, my = Y.reduce((s, v) => s + v, 0) / Y.length; let c1 = 0, c2 = 0, c3 = 0; X.forEach((v, i) => { c1 += (v - mx) * (Y[i] - my); c2 += (v - mx) ** 2; c3 += (Y[i] - my) ** 2; });
const hc = days.findIndex(d => d >= Date.UTC(2023, 6, 1) / 864e5), l3 = days.length - 365;
console.log(`\nКорреляция (күндік) ${(c1 / Math.sqrt(c2 * c3)).toFixed(2)}`); for (const [nm, r] of [['Тренд портфелі', X], ['Импульс (10 монета)', Y], ['50/50', Z]]) console.log(`  ${nm.padEnd(20)} толық: ${S(r)} | 2023-07+: ${S(r.slice(hc))} | соңғы 365 күн: ${S(r.slice(l3))}`);

// ИМПУЛЬС сетабы: импульс шыңынан (B) асып 1.204·L-ден тыс ЖАБЫЛУ (закрепление) + күндік тренд бағыты → келесі ашылуда кіру.
// Ереже тек ЕСКІ жартыда (10 негізгі монета, < SPLIT) таңдалады; содан кейін өзгертпей: (1) жаңа жарты, (2) бұрын еш зерттеуде қолданылмаған 16 монета.
// Шығын: комиссия+слиппедж bps/жақ, funding: long үшін 1 bp / 8 сағ (short-қа пайда есептелмейді).
// Қолдану: node tests/research_impulse.js [dataDir=data] [bps=6]
'use strict';
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), FX = require('../js/fxc.js'), IM = require('../js/impulse.js');
const DIR = process.argv[2] || 'data', BPS = Number(process.argv[3] || 6), TF = 14400, SPLIT = Date.UTC(2023, 6, 1) / 1000;
const OLD = 'BTC ETH SOL BNB XRP ADA DOGE AVAX LINK LTC'.split(' '), NEW = 'DOT ATOM NEAR UNI ETC BCH TRX FIL AAVE XLM ALGO SAND VET HBAR ICP EOS'.split(' ');
const load = (s, tf) => { const f = path.join(DIR, `${s}USDT_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };
const DB = {}; for (const s of OLD.concat(NEW)) { const c = load(s, '4h'), d = load(s, '1d'); if (c && d && d.length > 250) { const atr = E.atrSeries(c, 14); DB[s] = { c, atr, tr: FX.dailyTrend(d), legs: FX.legs(c, atr, 3, 4) }; } }

const signals = (D, k, useTrend) => IM.signals(D.c, D.atr, useTrend ? D.tr : null, { k, legs: D.legs });
function trade(D, s, o) {                       // o: {sl: ATR есе | 'zone', hold, trail: ATR есе|0, tpU}
  const { c, atr } = D, e = s.i + 1; if (e >= c.length || !(atr[s.i] > 0)) return null;
  const en = c[e].open, a = atr[s.i], d = s.d; let sl = o.sl === 'zone' ? s.g.A + d * o.k * s.g.L - d * 0.15 * a : c[s.i].close - d * o.sl * a; const risk = (en - sl) * d; if (!(risk > 0.3 * a)) return null;
  const tp = o.tpU ? s.g.A + d * o.tpU * s.g.L : null; if (tp !== null && (tp - en) * d <= 0) return null;
  let ext = en, x = null, px, j; const mk = [];
  for (j = e; j < c.length && j < e + o.hold; j++) {
    const b = c[j];
    if (d > 0 ? b.low <= sl : b.high >= sl) { px = d > 0 ? Math.min(sl, j > e ? b.open : sl) : Math.max(sl, j > e ? b.open : sl); x = j; break; }   // гэп болса ашылу бағасы
    if (tp !== null && (d > 0 ? b.high >= tp : b.low <= tp)) { px = tp; x = j; break; }
    ext = d > 0 ? Math.max(ext, b.high) : Math.min(ext, b.low); mk.push((b.close - en) * d / risk);
    if (o.trail) { const t = ext - d * o.trail * a; if ((t - sl) * d > 0) sl = t; }            // келесі шамнан бастап күшінде
  }
  if (x === null) { if (e + o.hold > c.length) return null; x = j - 1; px = c[x].close; mk.pop(); }
  const cost = (2 * BPS / 1e4 + (d > 0 ? (x - e + 1) / 2 / 1e4 : 0)) * en / risk, net = (px - en) * d / risk - cost; mk.push(net);
  return { t0: c[e].time, t1: c[x].time, d, net, cost, bars: x - e + 1, mk, e, x };
}
function run(syms, o) {
  const out = []; for (const s of syms) { const D = DB[s]; if (!D) continue; let busy = -1; for (const q of signals(D, o.k, o.trend !== false)) { if (q.i <= busy) continue; const t = trade(D, q, o); if (!t) continue; t.sym = s; busy = t.x; out.push(t); } } return out.sort((a, b) => a.t0 - b.t0);
}
const mon = t => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
function st(a) {
  const n = a.length; if (n < 20) return { n, s: `n=${n} (аз)`, t: NaN, m: NaN }; const m = a.reduce((s, t) => s + t.net, 0) / n, g = {}; a.forEach(t => { const k = mon(t.t0); g[k] = (g[k] || 0) + t.net - m; });
  const v = Object.values(g), G = v.length, se = Math.sqrt(v.reduce((s, x) => s + x * x, 0) * G / (G - 1)) / n, w = a.filter(t => t.net > 0), l = a.filter(t => t.net <= 0), pf = w.reduce((s, t) => s + t.net, 0) / -l.reduce((s, t) => s + t.net, 0);
  return { n, m, t: m / se, s: `n=${String(n).padEnd(5)} win ${(w.length / n * 100).toFixed(0)}%  net ${m >= 0 ? '+' : ''}${m.toFixed(3)}R ±${(1.96 * se).toFixed(3)} (t${m >= 0 ? '+' : ''}${(m / se).toFixed(1)})  PF ${pf.toFixed(2)}` };
}
/* Портфель: әр мәміле тәуекелі risk·equity, бір мезгілде ең көбі maxPos (бір бағытта), күн сайын нарық бағасымен */
function port(a, risk, maxPos) {
  const open = [], ev = new Map(); let taken = 0;
  for (const t of a) { for (let q = open.length - 1; q >= 0; q--) if (open[q].t1 < t.t0) open.splice(q, 1); if (open.length >= maxPos) continue; open.push(t); taken++; let p = 0; t.mk.forEach((v, i) => { const day = Math.floor((t.t0 + i * TF) / 86400); ev.set(day, (ev.get(day) || 0) + v - p); p = v; }); }
  const ds = [...ev.keys()].sort((x, y) => x - y); if (!ds.length) return null; let eq = 1, pk = 1, dd = 0, s = 0, ss = 0, n = 0; const yr = {};
  for (let d = ds[0]; d <= ds[ds.length - 1]; d++) { const r = risk * (ev.get(d) || 0); eq *= 1 + r; pk = Math.max(pk, eq); dd = Math.min(dd, eq / pk - 1); s += r; ss += r * r; n++; const y = new Date(d * 864e5).getUTCFullYear(); yr[y] = (yr[y] || 1) * (1 + r); }
  const m = s / n, sd = Math.sqrt(ss / n - m * m); return { taken, cagr: Math.pow(eq, 365 / n) - 1, sh: m / sd * Math.sqrt(365), dd, yr };
}
const pp = p => p ? `мәміле ${p.taken}  CAGR ${(p.cagr * 100).toFixed(1)}%  Sharpe ${p.sh.toFixed(2)}  maxDD ${(p.dd * 100).toFixed(1)}%  | ` + Object.entries(p.yr).map(([y, v]) => `${y}: ${v >= 1 ? '+' : ''}${((v - 1) * 100).toFixed(0)}%`).join('  ') : '-';

if (require.main === module) {
  console.log(`ИМПУЛЬС+ЗАКРЕПЛЕНИЕ+ТРЕНД, 4h, комиссия ${BPS} bps/жақ + funding. Бөлу: ${new Date(SPLIT * 1000).toISOString().slice(0, 10)}. t — ай кластерімен.\nНегізгі: ${OLD.filter(s => DB[s]).join(' ')}\nЖаңа (бұрын қолданылмаған): ${NEW.filter(s => DB[s]).join(' ')}\n`);
  const V = {}; for (const k of [1.0]) { V['ескі FXC шығуы (SL аймақ, TP k+1)'] = { k, sl: 'zone', hold: 100, tpU: k + 1 }; for (const sl of [2, 3, 4]) { V[`SL ${sl}ATR, 48 шам`] = { k, sl, hold: 48 }; V[`SL ${sl}ATR, трейл ${sl}ATR`] = { k, sl, hold: 300, trail: sl }; V[`SL ${sl}ATR, трейл ${sl + 2}ATR`] = { k, sl, hold: 300, trail: sl + 2 }; } }
  console.log('1) ТАҢДАУ — тек негізгі монеталар, ескі жарты'); let best = null;
  for (const nm of Object.keys(V)) { const r = st(run(OLD, V[nm]).filter(t => t.t1 < SPLIT)); console.log(`   ${nm.padEnd(36)} ${r.s}`); if (!best || r.t > best.t) best = { nm, t: r.t }; }
  const o = V[best.nm]; console.log(`   → таңдалды (ең жоғары t): ${best.nm}\n\n2) ТЕКСЕРУ — ереже бекітілген. k=1.0 мен 48 шам идеясы behavior зерттеуінен, ол негізгі монеталардың жаңа жартысын да көрген; ең таза тексеріс — ЖАҢА монеталар`);
  const A = run(OLD, o), B = run(NEW, o), sh = (l, a) => console.log(`   ${l.padEnd(36)} ${st(a).s}`);
  sh('негізгі, жаңа жарты', A.filter(t => t.t0 >= SPLIT)); sh('ЖАҢА монеталар, ескі кезең', B.filter(t => t.t1 < SPLIT)); sh('ЖАҢА монеталар, жаңа кезең', B.filter(t => t.t0 >= SPLIT)); sh('барлық жаңа кезең (26 монета)', A.concat(B).filter(t => t.t0 >= SPLIT));
  sh('long (барлығы)', A.concat(B).filter(t => t.d > 0)); sh('short (барлығы)', A.concat(B).filter(t => t.d < 0)); sh('соңғы 365 күн', A.concat(B).filter(t => t.t0 >= Math.max(...A.map(x => x.t0)) - 365 * 86400));
  console.log('\n3) БАСҚА НҰСҚАЛАР ЖАҢА КЕЗЕҢДЕ (тұрақтылық, таңдау емес)'); for (const nm of Object.keys(V)) console.log(`   ${nm.padEnd(36)} негізгі ${st(run(OLD, V[nm]).filter(t => t.t0 >= SPLIT)).s}\n   ${''.padEnd(36)} жаңа м. ${st(run(NEW, V[nm])).s}`);
  console.log('\n4) БАҚЫЛАУ: сол шығумен'); for (const k of [1.2, 1.414, 1.618, 2.0]) sh(`k=${k}`, run(OLD.concat(NEW), Object.assign({}, o, { k }))); sh('k=1.0', A.concat(B)); sh('k=1.0, тренд сүзгісіз', run(OLD.concat(NEW), Object.assign({}, o, { trend: false })));
  const all = A.concat(B).sort((x, y) => x.t0 - y.t0);
  console.log('\n5) ПОРТФЕЛЬ (мәміле тәуекелі 0.5%, ең көбі 6 позиция)'); console.log('   негізгі 10, толық    ' + pp(port(A, 0.005, 6))); console.log('   26 монета, толық     ' + pp(port(all, 0.005, 6))); console.log('   26 монета, жаңа кезең ' + pp(port(all.filter(t => t.t0 >= SPLIT), 0.005, 6)));
  const b = A.concat(B), av = b.reduce((s, t) => s + t.bars, 0) / b.length; console.log(`\nОрташа ұстау ${av.toFixed(0)} шам (${(av / 6).toFixed(1)} күн), орташа шығын ${(b.reduce((s, t) => s + t.cost, 0) / b.length).toFixed(3)}R`);
}
module.exports = { signals, trade, run, st, port, DB, OLD, NEW };

// Баға мінез-құлқы: (A) fib деңгейлері ерекше ме, (B) закрепление жалғаса ма, (C) әр модельдің таза бағыт ақпараты, (D) тренд/уақыт заңдылықтары.
// Мұнда SL/TP оңтайландыру ЖОҚ: симметриялы кедергі (бірдей қашықтық екі жаққа) немесе бекітілген горизонттағы қайтарым.
// Нөл-топ: әр 5m шамның бағыты кездейсоқ аударылады (волатильдік пен шам пішіні сақталады, бағыт жады жойылады).
// t-статистика апта бойынша кластерленген (барлық монета бірге), себебі монеталар бірге қозғалады, сигналдар қабаттасады.
// Қолдану: node tests/research_behavior.js [dataDir=data] [sections=ABCDE]
'use strict';
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), CF = require('../js/confluence.js'), FX = require('../js/fxc.js'), CRT = require('../js/crt.js'), BR = require('../js/brain.js');
const DIR = process.argv[2] || 'data', SEC = process.argv[3] || 'ABCDE';
const C10 = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'], C3 = C10.slice(0, 3);
const cache = {};
function load(s, tf) { const k = s + tf; if (!(k in cache)) { const f = path.join(DIR, `${s}_${tf}.json`); cache[k] = fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; } return cache[k]; }
function agg(c, step, per) {                    // тек толық топтар
  const out = [], m = per / step; let i = 0;
  while (i < c.length) { const k = Math.floor(c[i].time / per) * per; let j = i, h = -Infinity, l = Infinity, v = 0; while (j < c.length && Math.floor(c[j].time / per) * per === k) { h = Math.max(h, c[j].high); l = Math.min(l, c[j].low); v += c[j].volume || 0; j++; } if (j - i === m) out.push({ time: k, open: c[i].open, high: h, low: l, close: c[j - 1].close, volume: v }); i = j; }
  return out;
}
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function flip(c, seed) {                        // шамды log-кеңістікте кездейсоқ айналау
  const r = rng(seed); let p = c[0].open; const out = new Array(c.length);
  for (let i = 0; i < c.length; i++) {
    const b = c[i], s = r() < 0.5 ? 1 : -1, g = i ? Math.log(b.open / c[i - 1].close) : 0, o = p * Math.exp(s * g);
    const cl = o * Math.exp(s * Math.log(b.close / b.open)), x = o * Math.exp(s * Math.log(b.high / b.open)), y = o * Math.exp(s * Math.log(b.low / b.open));
    out[i] = { time: b.time, open: o, high: Math.max(x, y), low: Math.min(x, y), close: cl, volume: b.volume }; p = cl;
  }
  return out;
}
const CW = Number(process.env.CLUSTER_DAYS || 7), week = t => Math.floor((t - 345600) / (86400 * CW));   // CLUSTER_DAYS=30 — ұзақ горизонт үшін қаталырақ
function clus(a) {                              // a: [{t, x}] → орташа, апта-кластерлі SE
  const n = a.length; if (n < 30) return { n, m: NaN, se: NaN, t: NaN };
  const m = a.reduce((s, q) => s + q.x, 0) / n, g = new Map(); for (const q of a) { const w = week(q.t); g.set(w, (g.get(w) || 0) + q.x - m); }
  let v = 0; for (const u of g.values()) v += u * u; const G = g.size, se = Math.sqrt(v * G / (G - 1)) / n; return { n, m, se, t: m / se, G };
}
const pc = v => (v * 100).toFixed(1), sg = (v, d = 3) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(d) : 'n/a';

/* ===== A. Деңгейге тигенде реакция ма, жалғасу ма ===== */
const RET = [0.3, 0.35, 0.382, 0.4, 0.45, 0.5, 0.55, 0.6, 0.618, 0.65, 0.705, 0.75, 0.786, 0.85, 0.9];
const EXT = [1.1, 1.2, 1.272, 1.3, 1.35, 1.414, 1.5, 1.55, 1.618, 1.7, 1.8, 1.9, 2.0, 2.1, 2.2, 2.3, 2.414, 2.5, 2.618, 2.7, 2.8, 3.0];
const FIB = new Set([0.382, 0.5, 0.618, 0.705, 0.786, 1.272, 1.414, 1.618, 2.0, 2.414, 2.618]);
function levelsRun(c5, step, per, acc) {
  const c = agg(c5, step, per), atr = E.atrSeries(c, 14), legs = FX.legs(c, atr, 3, 4), idx = new Map(c5.map((b, i) => [b.time, i]));
  for (const g of legs) {
    const s0 = idx.get(c[g.ci].time + per), b0 = idx.get(c[g.bIdx].time); if (s0 === undefined || b0 === undefined) continue;
    const end = Math.min(c5.length, s0 + 120 * per / step), a = atr[g.ci], d = g.d;
    let mn = Infinity; for (let j = g.bIdx + 1; j <= g.ci; j++) mn = Math.min(mn, d > 0 ? (c[j].low - g.A) / g.L : (g.A - c[j].high) / g.L);
    const one = (u, q) => {                     // q: жақындау бағыты (кеңеюде d, қайтуда −d)
      const p = g.A + d * u * g.L; let t = -1;
      for (let j = s0; j < end; j++) {
        const hi = d > 0 ? (c5[j].high - g.A) / g.L : (g.A - c5[j].low) / g.L, lo = d > 0 ? (c5[j].low - g.A) / g.L : (g.A - c5[j].high) / g.L;
        if (u > 1) { if (hi >= u) { t = j; break; } if (lo <= 0) return; } else { if (lo <= u) { t = j; break; } if (hi >= 1) return; }
      }
      if (t < 0) return;
      for (const [H, h] of [['atr', a], ['zone', 0.204 * g.L]]) {
        let r = null; const lim = Math.min(c5.length, t + 200 * per / step);
        for (let j = t; j < lim; j++) {
          const on = q > 0 ? c5[j].high >= p + h : c5[j].low <= p - h, bk = j > t && (q > 0 ? c5[j].low <= p - h : c5[j].high >= p + h);
          if (on && bk) { r = 0.5; break; } if (on) { r = 0; break; } if (bk) { r = 1; break; }
        }
        if (r !== null) { const k = H + '|' + u; (acc[k] = acc[k] || []).push({ t: c5[t].time, x: r }); }
      }
    };
    for (const r of RET) if (mn > 1 - r) one(1 - r, -d);
    for (const u of EXT) one(u, d);
  }
}
function secA() {
  console.log('\n######## A. FIB ДЕҢГЕЙЛЕРІ: тигенде кері қайту ықтималдығы (симметриялы кедергі, 5m дәлдікпен) ########');
  console.log('Кездейсоқ серуенде ≈50% (5m дәлдік қатесіне байланысты сәл төмен). «Нөл» = бағыты кездейсоқ аударылған баға, 6 қайталау. ◀ = fib деңгейі');
  for (const [tf, per] of [['1h', 3600], ['4h', 14400]]) {
    const real = {}, nul = {};
    for (const s of C3) { const c5 = load(s, '5m'); if (!c5) continue; levelsRun(c5, 300, per, real); for (let k = 1; k <= 6; k++) levelsRun(flip(c5, k * 7919 + s.charCodeAt(0)), 300, per, nul); }
    for (const [H, lab] of [['atr', 'кедергі ±1 ATR'], ['zone', 'кедергі ±0.204·L (аймақ ені)']]) {
      console.log(`\n[${tf} импульс, BTC+ETH+SOL, 730 күн, ${lab}]\n  деңгей       n     қайту%  ±95%   нөл%    айырма   t`);
      const fibD = [], non = [];
      for (const [u, nm] of [...RET.map(r => [1 - r, 'қайту ' + r]), ...EXT.map(u => [u, 'кеңею ' + u])]) {
        const a = clus(real[H + '|' + u] || []), b = clus(nul[H + '|' + u] || []); if (!(a.n >= 30)) continue;
        const lvl = u > 1 ? u : Math.round((1 - u) * 1000) / 1000, isF = FIB.has(lvl), dd = a.m - b.m, t = dd / Math.hypot(a.se, b.se); (isF ? fibD : non).push(dd);
        console.log(`  ${nm.padEnd(12)} ${String(a.n).padEnd(5)} ${pc(a.m).padStart(5)}   ${pc(1.96 * a.se).padStart(4)}   ${pc(b.m).padStart(5)}   ${sg(dd * 100, 1).padStart(5)}   ${sg(t, 1)} ${isF ? '◀' : ''}`);
      }
      const av = x => x.reduce((s, v) => s + v, 0) / x.length; console.log(`  Орташа айырма: fib деңгейлері ${sg(av(fibD) * 100, 2)} п.п., жай деңгейлер ${sg(av(non) * 100, 2)} п.п.`);
    }
  }
}

/* ===== B. Закрепление: аймақтың арғы шетінен тыс жабылғаннан кейін ±0.5L симметриялы кедергі ===== */
function dtrend(s) { const d = load(s, '1d'); return d ? FX.dailyTrend(d) : () => 0; }
function c1h(s) { return load(s, '1h') || (load(s, '5m') ? agg(load(s, '5m'), 300, 3600) : null); }
function secB() {
  console.log('\n######## B. ЗАКРЕПЛЕНИЕ: шам k+0.204-тен тыс жабылды → келесі ашылудан ±0.5L, қайсысы бұрын? (жалғасу %) ########');
  for (const [tf, syms] of [['1h', C3], ['4h', C10]]) {
    console.log(`\n[${tf}, ${syms.length} монета]   k      барлығы               тренд бойымен          трендке қарсы          трендсіз`);
    for (const k of [1.0, 1.2, 1.414, 1.6, 1.8, 2.0, 2.2, 2.414, 2.6]) {
      const o = { all: [], w: [], a: [], f: [] };
      for (const s of syms) {
        const c = tf === '1h' ? c1h(s) : load(s, tf); if (!c) continue; const atr = E.atrSeries(c, 14), tr = dtrend(s), dur = tf === '1h' ? 3600 : 14400, seen = new Set();
        for (const g of FX.legs(c, atr, 3, 4)) {
          let j = g.ci + 1, hit = -1; const far = k + 0.204, u = p => g.d > 0 ? (p - g.A) / g.L : (g.A - p) / g.L;
          for (; j < Math.min(c.length - 1, g.ci + 121); j++) { if ((g.d > 0 ? u(c[j].low) : u(c[j].high)) <= 0) break; if (u(c[j].close) >= far) { hit = j; break; } }
          if (hit < 0 || seen.has(hit + '|' + g.d)) continue; seen.add(hit + '|' + g.d);
          const e = c[hit + 1].open, h = 0.5 * g.L; let r = null;
          for (j = hit + 1; j < Math.min(c.length, hit + 401); j++) { const up = c[j].high >= e + h, dn = c[j].low <= e - h; if (up && dn) { r = 0.5; break; } if (up || dn) { r = (up ? 1 : -1) === g.d ? 1 : 0; break; } }
          if (r === null) continue; const T = tr(c[hit].time + dur), q = { t: c[hit].time, x: r - 0.5 }; o.all.push(q); (T === g.d ? o.w : T === -g.d ? o.a : o.f).push(q);
        }
      }
      const f = a => { const q = clus(a); return Number.isFinite(q.m) ? `${pc(q.m + 0.5)}% (n${q.n}, t${sg(q.t, 1)})`.padEnd(23) : `n${q.n}`.padEnd(23); };
      console.log(`                    ${k.toFixed(3)}${k === 1.414 || k === 2.414 ? '◀' : ' '} ${f(o.all)}${f(o.w)}${f(o.a)}${f(o.f)}`);
    }
  }
}

/* ===== C. Модельдердің таза бағыт ақпараты ===== */
function candidates(s, c, bs, ref) {
  const raw = CF.detect(c, { rawOnly: true, ref }), atr = raw.atr, tr = dtrend(s), out = raw.ents.map(e => ({ i: e.i, dir: e.dir, entry: e.entry, valid: e.valid || 1, tp: null, model: e.model, tags: e.tags || [] }));
  const legs = FX.legs(c, atr, 3, 4);
  for (const k of [1.414, 2.414]) {
    FX.find(c, atr, tr, { k }).forEach(q => out.push({ i: q.jA, dir: q.d, entry: null, model: k < 2 ? 'fxc' : 'fxc2', tags: [] }));
    if (BR.fadeEntries) BR.fadeEntries(c, atr, k, legs).forEach(e => out.push({ i: e.i, dir: e.dir, entry: null, model: e.model, tags: [] }));
  }
  const per = bs <= 1800 ? 14400 : bs <= 7200 ? 86400 : 0; if (per) CRT.entries(c, bs, per).forEach(e => out.push({ i: e.i, dir: e.dir, entry: null, model: 'crt', tags: [] }));
  return { out, atr, tr };
}
function secC() {
  console.log('\n######## C. МОДЕЛЬДЕРДІҢ ТАЗА БАҒЫТ АҚПАРАТЫ: кіруден кейінгі H шамдағы қозғалыс (ATR), SL/TP-сіз ########');
  console.log('Монетаның жалпы дрейфі алынып тасталған. «шығын» = 12 bps (6 bps × 2) ATR бірлігінде. |t|≥3 ғана елеулі (≈100 сынақ).');
  const HS = [4, 12, 48];
  for (const [tf, bs, syms] of [['15m', 900, C3], ['1h', 3600, C3], ['4h', 14400, C10]]) {
    const R = {}; let cs = [];
    for (const s of syms) {
      const get = x => tf === '15m' ? (load(x, '5m') ? agg(load(x, '5m'), 300, 900) : load(x, '15m')) : tf === '1h' ? c1h(x) : load(x, '4h');
      const c = get(s); if (!c) continue; const ref = get(s === 'BTCUSDT' ? 'ETHUSDT' : 'BTCUSDT'), { out, atr, tr } = candidates(s, c, bs, ref), n = c.length, mid = c[n >> 1].time;
      const drift = HS.map(h => { let m = 0, k = 0; for (let i = 200; i + h < n; i++) if (atr[i] > 0) { m += (c[i + h].close - c[i].close) / atr[i]; k++; } return m / k; });
      for (let i = 200; i < n; i += 50) if (atr[i] > 0) cs.push(12e-4 * c[i].close / atr[i]);
      const seen = new Set();
      for (const e of out) {
        const a = atr[e.i]; if (!(a > 0)) continue; let f = -1, px;
        if (e.entry === null) { f = e.i + 1; if (f >= n) continue; px = c[f].open; }
        else { for (let j = e.i + 1; j <= Math.min(n - 1, e.i + e.valid); j++) if (e.dir > 0 ? c[j].low <= e.entry : c[j].high >= e.entry) { f = j; break; } if (f < 0) continue; px = e.dir > 0 ? Math.min(e.entry, c[f].open) : Math.max(e.entry, c[f].open); }
        const key = e.model + f + e.dir; if (seen.has(key)) continue; seen.add(key); if (f + 48 >= n) continue;
        const T = tr(c[e.i].time + bs), row = { t: c[f].time, h2: c[f].time >= mid, tr: T === e.dir ? 'w' : T === -e.dir ? 'a' : 'f', tags: e.tags.length, x: HS.map((h, z) => e.dir * ((c[f + h - 1].close - px) / a - drift[z])) };
        (R[e.model] = R[e.model] || []).push(row);
      }
    }
    cs.sort((a, b) => a - b); console.log(`\n[${tf}, ${syms.length} монета] медиана шығын ${cs[cs.length >> 1].toFixed(2)} ATR\n  модель    n      H=4            H=12           H=48           | H=12: 1-жарты  2-жарты | тренд бойымен   қарсы`);
    const f = (a, z) => { const q = clus(a.map(r => ({ t: r.t, x: r.x[z] }))); return `${sg(q.m)} (t${sg(q.t, 1)})`.padEnd(15); };
    const all = []; Object.keys(R).sort().forEach(m => { const a = R[m]; all.push(...a); console.log(`  ${m.padEnd(8)} ${String(a.length).padEnd(6)} ${f(a, 0)}${f(a, 1)}${f(a, 2)}| ${f(a.filter(r => !r.h2), 1)}${f(a.filter(r => r.h2), 1)}| ${f(a.filter(r => r.tr === 'w'), 1)}${f(a.filter(r => r.tr === 'a'), 1)}`); });
    console.log(`  БАРЛЫҒЫ  ${String(all.length).padEnd(6)} ${f(all, 0)}${f(all, 1)}${f(all, 2)}| ${f(all.filter(r => !r.h2), 1)}${f(all.filter(r => r.h2), 1)}| ${f(all.filter(r => r.tr === 'w'), 1)}${f(all.filter(r => r.tr === 'a'), 1)}`);
    for (const [lo, hi, nm] of [[0, 2, '0–2 тег'], [3, 5, '3–5 тег'], [6, 99, '6+ тег']]) { const a = all.filter(r => r.tags >= lo && r.tags <= hi); console.log(`  ${nm.padEnd(8)} ${String(a.length).padEnd(6)} ${f(a, 0)}${f(a, 1)}${f(a, 2)}| ${f(a.filter(r => !r.h2), 1)}${f(a.filter(r => r.h2), 1)}`); }
  }
}

/* ===== D. Тренд жады және волатильдік ===== */
function secD() {
  console.log('\n######## D. ТРЕНД ЖАДЫ (10 монета, күндік): өткен L күн бағыты → келесі 5 күн қозғалысы (волатильдікке бөлінген) ########');
  console.log('  L      барлығы            жоғары тренд→      төмен тренд→(шорт)  ≤2022             ≥2023');
  const cut = Date.UTC(2023, 0, 1) / 1000;
  for (const L of [1, 3, 5, 10, 20, 50, 100, 200]) {
    const o = [];
    for (const s of C10) { const d = load(s, '1d'); if (!d) continue; const lr = d.map((b, i) => i ? Math.log(b.close / d[i - 1].close) : 0); for (let i = 200; i + 5 < d.length; i += 5) { let v = 0; for (let j = i - 29; j <= i; j++) v += lr[j] ** 2; v = Math.sqrt(v / 30 * 5); const sgn = Math.sign(d[i].close - d[i - L].close); if (sgn) o.push({ t: d[i].time, d: sgn, x: sgn * Math.log(d[i + 5].close / d[i].close) / v }); } }
    const f = a => { const q = clus(a); return `${sg(q.m)} (t${sg(q.t, 1)})`.padEnd(19); };
    console.log(`  ${String(L).padEnd(6)} ${f(o)}${f(o.filter(q => q.d > 0))}${f(o.filter(q => q.d < 0))}${f(o.filter(q => q.t < cut))}${f(o.filter(q => q.t >= cut))}`);
  }
  console.log('\n  Волатильдік жады: бүгінгі диапазон мен k күннен кейінгі диапазон корреляциясы (log), 10 монета орташасы');
  const cr = (x, y) => { const n = x.length, a = x.reduce((s, v) => s + v, 0) / n, b = y.reduce((s, v) => s + v, 0) / n; let p = 0, q = 0, r = 0; for (let i = 0; i < n; i++) { p += (x[i] - a) * (y[i] - b); q += (x[i] - a) ** 2; r += (y[i] - b) ** 2; } return p / Math.sqrt(q * r); };
  console.log('  ' + [1, 2, 5, 10, 20].map(k => { let m = 0, z = 0; for (const s of C10) { const d = load(s, '1d'); if (!d) continue; const r = d.map(b => Math.log(Math.max(1e-6, Math.log(b.high / b.low)))); m += cr(r.slice(0, -k), r.slice(k)); z++; } return `k=${k}: ${(m / z).toFixed(2)}`; }).join('   '));
  let m = 0, z = 0; for (const s of C10) { const d = load(s, '1d'); if (!d) continue; const r = d.map((b, i) => i ? Math.log(b.close / d[i - 1].close) : 0).slice(1); m += cr(r.slice(0, -1), r.slice(1)); z++; } console.log(`  Салыстыру үшін БАҒЫТ жады (күндік қайтарым, k=1): ${(m / z).toFixed(2)}`);
}
/* ===== E. FXC бақылауы: 1.414 саны маңызды ма, әлде кез келген тренд бойымен серпіліс пе ===== */
function secE() {
  console.log('\n######## E. FXC БАҚЫЛАУЫ: басқа k мәндері және «тренд бойымен кездейсоқ кіру» (ATR, монета дрейфі алынған) ########');
  for (const [tf, syms] of [['1h', C3], ['4h', C10]]) {
    console.log(`\n[${tf}]  нұсқа               n      H=12             H=48             | H=48: 1-жарты     2-жарты`);
    const R = {}, dur = tf === '1h' ? 3600 : 14400;
    for (const s of syms) {
      const c = tf === '1h' ? c1h(s) : load(s, tf); if (!c) continue; const atr = E.atrSeries(c, 14), tr = dtrend(s), n = c.length, mid = c[n >> 1].time;
      const dr = [12, 48].map(h => { let m = 0, k = 0; for (let i = 200; i + h < n; i++) if (atr[i] > 0) { m += (c[i + h].close - c[i].close) / atr[i]; k++; } return m / k; });
      const put = (nm, i, d) => { if (i + 49 >= n || !(atr[i] > 0)) return; const px = c[i + 1].open; (R[nm] = R[nm] || []).push({ t: c[i].time, h2: c[i].time >= mid, x: [12, 48].map((h, z) => d * ((c[i + h].close - px) / atr[i] - dr[z])) }); };
      for (const k of [1.0, 1.1, 1.2, 1.3, 1.414, 1.5, 1.6, 1.8, 2.0, 2.2, 2.414, 2.6]) FX.find(c, atr, tr, { k }).forEach(q => put('k=' + k.toFixed(3), q.jA, q.d));
      for (let i = 200; i < n; i += 7) { const T = tr(c[i].time + dur); if (T) put('тренд, кез келген сәт', i, T); }
      let last = -99; for (let i = 220; i < n; i++) { const T = tr(c[i].time + dur); if (!T || i - last < 12) continue; let m = T > 0 ? -Infinity : Infinity; for (let j = i - 20; j < i; j++) m = T > 0 ? Math.max(m, c[j].high) : Math.min(m, c[j].low); if (T > 0 ? c[i].close > m : c[i].close < m) { last = i; put('тренд + 20-шам бұзу', i, T); } }
    }
    const f = (a, z) => { const q = clus(a.map(r => ({ t: r.t, x: r.x[z] }))); return `${sg(q.m)} (t${sg(q.t, 1)})`.padEnd(17); };
    for (const k of Object.keys(R).sort()) { const a = R[k]; console.log(`      ${(k + (k === 'k=1.414' || k === 'k=2.414' ? ' ◀' : '')).padEnd(22)} ${String(a.length).padEnd(6)} ${f(a, 0)}${f(a, 1)}| ${f(a.filter(r => !r.h2), 1)}${f(a.filter(r => r.h2), 1)}`); }
  }
}
if (require.main === module) { if (SEC.includes('A')) secA(); if (SEC.includes('B')) secB(); if (SEC.includes('C')) secC(); if (SEC.includes('D')) secD(); if (SEC.includes('E')) secE(); }
module.exports = { flip, agg, clus };

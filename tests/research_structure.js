// BTC/ETH баға құрылымын сипаттайтын зерттеу (модельсіз): синхрондық, уақыт заңдылықтары, FVG мінезі, sweep, PDH/PDL, волатильдік.
// Әр нәтиже екі жартыда (A=1-жарты, B=2-жарты) және «аралас шамдар» (bootstrap) нөл-тобымен салыстырылады.
// Қолдану: node tests/research_structure.js [dataDir] [A=BTCUSDT] [B=ETHUSDT]
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js');
const dir = process.argv[2] || 'data', SA = process.argv[3] || 'BTCUSDT', SB = process.argv[4] || 'ETHUSDT';
const load = (s, tf) => { const f = path.join(dir, `${s}_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };
const sum = a => a.reduce((x, y) => x + y, 0), mean = a => a.length ? sum(a) / a.length : NaN;
const sd = a => { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(sum(a.map(x => (x - m) ** 2)) / (a.length - 1)); };
const tstat = a => a.length > 2 ? mean(a) / (sd(a) / Math.sqrt(a.length)) : NaN;
const fx = (v, d = 3) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(d) : '  n/a';
const corr = (x, y) => { const mx = mean(x), my = mean(y); let a = 0, b = 0, c = 0; for (let i = 0; i < x.length; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; c += (y[i] - my) ** 2; } return a / Math.sqrt(b * c); };
const line = (name, a) => `${name.padEnd(34)} n=${String(a.length).padEnd(5)} орташа ${fx(mean(a))}  t=${fx(tstat(a), 2)}`;
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }

// Шамдарды араластыру (серияны бұзады, таралуын сақтайды) — нөл-топ
function shuffleBars(c, seed) {
  const r = rng(seed), T = c.map((b, i) => ({ body: Math.log(b.close / b.open), up: Math.log(b.high / Math.max(b.open, b.close)), dn: Math.log(Math.min(b.open, b.close) / b.low), gap: i ? Math.log(b.open / c[i - 1].close) : 0 }));
  for (let i = T.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [T[i], T[j]] = [T[j], T[i]]; }
  let p = c[0].open; return T.map((t, i) => { const o = p * Math.exp(t.gap), cl = o * Math.exp(t.body), hi = Math.max(o, cl) * Math.exp(t.up), lo = Math.min(o, cl) * Math.exp(-t.dn); p = cl; return { time: c[i].time, open: o, high: hi, low: lo, close: cl, volume: c[i].volume || 0 }; });
}
const halves = c => [c.slice(0, c.length >> 1), c.slice(c.length >> 1)];

const A1 = load(SA, '1h'), B1 = load(SB, '1h');
if (!A1 || !B1) { console.log('1h дерек жоқ'); process.exit(0); }
console.log(`Дерек: ${SA}/${SB} 1h, ${new Date(A1[0].time * 1000).toISOString().slice(0, 10)} → ${new Date(A1[A1.length - 1].time * 1000).toISOString().slice(0, 10)}`);

/* ================= A. Синхрондық BTC↔ETH ================= */
function aligned(a, b) { const mb = new Map(b.map(x => [x.time, x])), X = [], Y = []; for (const x of a) { const y = mb.get(x.time); if (y) { X.push(x); Y.push(y); } } return [X, Y]; }
const lrets = c => c.map((x, i) => i ? Math.log(x.close / c[i - 1].close) : 0).slice(1);
function secA(tf, a, b) {
  const [X, Y] = aligned(a, b), rx = lrets(X), ry = lrets(Y);
  console.log(`\n--- ${tf}: ${SA}↔${SB} қайтарымдар корреляциясы (бүкіл / 1-жарты / 2-жарты): ${corr(rx, ry).toFixed(3)} / ${corr(rx.slice(0, rx.length >> 1), ry.slice(0, ry.length >> 1)).toFixed(3)} / ${corr(rx.slice(rx.length >> 1), ry.slice(ry.length >> 1)).toFixed(3)}`);
  const beta = corr(rx, ry) * sd(ry) / sd(rx), sameSign = mean(rx.map((v, i) => (v > 0) === (ry[i] > 0) ? 1 : 0));
  console.log(`    beta(${SB}~${SA}) ${beta.toFixed(2)}, бағыты сәйкес шамдар ${(sameSign * 100).toFixed(0)}%, ETH/BTC волатильдік қатынасы ${(sd(ry) / sd(rx)).toFixed(2)}`);
  const out = []; for (let k = -3; k <= 3; k++) { const xs = [], ys = []; for (let i = 3; i < rx.length - 3; i++) { xs.push(rx[i]); ys.push(ry[i + k]); } out.push(`${k >= 0 ? '+' : ''}${k}:${corr(xs, ys).toFixed(3)}`); }
  console.log(`    lead-lag corr(${SA}[t], ${SB}[t+k]) (k>0: ${SA} бастайды): ${out.join('  ')}`);
}
console.log('\n######## A. СИНХРОНДЫҚ ########');
secA('1h', A1, B1);
const A4 = load(SA, '4h'), B4 = load(SB, '4h'); if (A4 && B4) secA('4h', A4, B4);
const A1d = load(SA, '1d'), B1d = load(SB, '1d'); if (A1d && B1d) secA('1d', A1d, B1d);

// Дивергенция (SMT): бір актив 24-сағ экстремумды жаңартты, екіншісі жоқ → келесі 12 сағатта не болады
function smt(X, Y, tag) {
  const W = 24, H = 12, res = { both: [], onlyX: [], onlyY: [] }, resL = { both: [], onlyX: [], onlyY: [] };
  const nh = (c, i) => { let m = -Infinity; for (let j = i - W; j < i; j++) if (c[j].high > m) m = c[j].high; return c[i].high > m; };
  const nl = (c, i) => { let m = Infinity; for (let j = i - W; j < i; j++) if (c[j].low < m) m = c[j].low; return c[i].low < m; };
  let lastH = -99, lastL = -99;
  for (let i = W + 3; i < X.length - H; i++) {
    const fx_ = Math.log(X[i + H].close / X[i].close), fy = Math.log(Y[i + H].close / Y[i].close);
    const hx = nh(X, i), hy = nh(Y, i) || nh(Y, i - 1) || nh(Y, i - 2);
    if (hx && i - lastH >= H) { lastH = i; (hy ? res.both : res.onlyX).push([fx_, fy]); }
    else if (!hx && nh(Y, i) && !(nh(X, i - 1) || nh(X, i - 2)) && i - lastH >= H) { lastH = i; res.onlyY.push([fx_, fy]); }
    const lx = nl(X, i), ly = nl(Y, i) || nl(Y, i - 1) || nl(Y, i - 2);
    if (lx && i - lastL >= H) { lastL = i; (ly ? resL.both : resL.onlyX).push([fx_, fy]); }
    else if (!lx && nl(Y, i) && !(nl(X, i - 1) || nl(X, i - 2)) && i - lastL >= H) { lastL = i; resL.onlyY.push([fx_, fy]); }
  }
  const pr = (name, a) => console.log(`${name.padEnd(30)} n=${String(a.length).padEnd(4)} ${SA} ${fx(mean(a.map(v => v[0])) * 100, 2)}% (t=${fx(tstat(a.map(v => v[0])), 1)})  ${SB} ${fx(mean(a.map(v => v[1])) * 100, 2)}% (t=${fx(tstat(a.map(v => v[1])), 1)})  ${SB}−${SA} ${fx(mean(a.map(v => v[1] - v[0])) * 100, 2)}% (t=${fx(tstat(a.map(v => v[1] - v[0])), 1)})`);
  console.log(`  [${tag}] жаңа 24-сағ ЖОҒАРЫ → келесі 12 сағатта қайтарым:`); pr('  екеуі де жаңартты', res.both); pr(`  тек ${SA}`, res.onlyX); pr(`  тек ${SB}`, res.onlyY);
  console.log(`  [${tag}] жаңа 24-сағ ТӨМЕН → келесі 12 сағатта қайтарым:`); pr('  екеуі де жаңартты', resL.both); pr(`  тек ${SA}`, resL.onlyX); pr(`  тек ${SB}`, resL.onlyY);
}
{
  const [X, Y] = aligned(A1, B1), h = X.length >> 1;
  console.log('\nSMT дивергенция (1h):'); smt(X.slice(0, h), Y.slice(0, h), '1-жарты'); smt(X.slice(h), Y.slice(h), '2-жарты');
}

/* ================= B. Уақыт заңдылықтары ================= */
console.log('\n######## B. УАҚЫТ ЗАҢДЫЛЫҚТАРЫ (UTC) ########');
function secB(name, c) {
  const byH = Array.from({ length: 24 }, () => ({ r: [], rg: [] }));
  c.forEach(b => { const h = new Date(b.time * 1000).getUTCHours(); byH[h].r.push(Math.log(b.close / b.open) * 1e4); byH[h].rg.push(Math.log(b.high / b.low) * 1e4); });
  console.log(`\n${name}: сағат бойынша орташа қайтарым (bp) және орташа диапазон (bp). |t|>2.5 белгіленген`);
  let l1 = '', l2 = ''; for (let h = 0; h < 24; h++) { const t = tstat(byH[h].r); l1 += `${String(h).padStart(2)}:${fx(mean(byH[h].r), 1)}${Math.abs(t) > 2.5 ? '*' : ' '} `; l2 += `${String(h).padStart(2)}:${mean(byH[h].rg).toFixed(0).padStart(3)}  `; if (h === 11) { console.log('  қайтарым ' + l1); console.log('  диапазон ' + l2); l1 = l2 = ''; } }
  console.log('  қайтарым ' + l1); console.log('  диапазон ' + l2);
  const days = {}; c.forEach(b => { const d = Math.floor(b.time / 86400); (days[d] = days[d] || []).push(b); });
  const hiH = new Array(24).fill(0), loH = new Array(24).fill(0); let nd = 0;
  Object.values(days).forEach(d => { if (d.length < 23) return; nd++; let hi = d[0], lo = d[0]; d.forEach(b => { if (b.high > hi.high) hi = b; if (b.low < lo.low) lo = b; }); hiH[new Date(hi.time * 1000).getUTCHours()]++; loH[new Date(lo.time * 1000).getUTCHours()]++; });
  const grp = (a, s, e) => (sum(a.slice(s, e)) / nd * 100).toFixed(0).padStart(3) + '%';
  console.log(`  күн экстремумы қай уақытта (${nd} күн; кездейсоқ болса әр топ ≈ тең үлес): 00-06 ${grp(hiH, 0, 6)}/${grp(loH, 0, 6)}  06-12 ${grp(hiH, 6, 12)}/${grp(loH, 6, 12)}  12-18 ${grp(hiH, 12, 18)}/${grp(loH, 12, 18)}  18-24 ${grp(hiH, 18, 24)}/${grp(loH, 18, 24)}   (биік/төмен)`);
  const dow = Array.from({ length: 7 }, () => []); Object.entries(days).forEach(([d, a]) => { if (a.length < 23) return; dow[(Number(d) + 4) % 7].push(Math.log(a[a.length - 1].close / a[0].open) * 100); });
  console.log('  апта күні бойынша күндік қайтарым % (Дс..Жс): ' + [1, 2, 3, 4, 5, 6, 0].map(k => `${['Жс', 'Дс', 'Сс', 'Ср', 'Бс', 'Жм', 'Сб'][k]} ${fx(mean(dow[k]), 2)}(t${fx(tstat(dow[k]), 1)})`).join('  '));
}
secB(SA, A1); secB(SB, B1);

/* ================= C. FVG мінезі ================= */
console.log('\n######## C. FVG: қашан толады, қашан сыйлайды ########');
function ema(c, n) { const k = 2 / (n + 1), o = []; let p = null; c.forEach(b => { p = p === null ? b.close : b.close * k + p * (1 - k); o.push(p); }); return o; }
function fvgStats(c, rr) {
  const atr = E.atrSeries(c, 14), e200 = ema(c, 200), out = [];
  for (let i = 210; i < c.length - 60; i++) {
    const a = atr[i]; if (!(a > 0)) continue;
    for (const d of [1, -1]) {
      const ok = d > 0 ? c[i].low > c[i - 2].high : c[i].high < c[i - 2].low; if (!ok) continue;
      const lo = d > 0 ? c[i - 2].high : c[i].high, hi = d > 0 ? c[i].low : c[i - 2].low, size = (hi - lo) / a; if (size < 0.15) continue;
      const mb = Math.abs(c[i - 1].close - c[i - 1].open) / a, disp = mb >= 1.5, trend = d > 0 ? c[i].close > e200[i] : c[i].close < e200[i];
      const hr = new Date(c[i].time * 1000).getUTCHours(), ses = hr < 7 ? 'Азия' : hr < 12 ? 'Лондон' : hr < 21 ? 'НЙ' : 'кеш';
      let touch = -1; for (let j = i + 1; j <= i + 48; j++) { if (d > 0 ? c[j].low <= hi : c[j].high >= lo) { touch = j; break; } if (d > 0 ? c[j].close < lo : c[j].close > hi) break; }
      const rec = { d, size, disp, trend, ses, touched: touch >= 0, r: null };
      if (touch >= 0) {
        const entry = d > 0 ? hi : lo, sl = d > 0 ? lo - 0.1 * a : hi + 0.1 * a, risk = Math.abs(entry - sl), tp = entry + d * rr * risk; let res = null;
        for (let j = touch; j < Math.min(c.length, touch + 48); j++) { const slHit = d > 0 ? c[j].low <= sl : c[j].high >= sl, tpHit = d > 0 ? c[j].high >= tp : c[j].low <= tp; if (slHit) { res = -1; break; } if (tpHit && j > touch) { res = rr; break; } }
        if (res === null) { const j = Math.min(c.length - 1, touch + 47); res = d * (c[j].close - entry) / risk; }
        rec.r = res;
      }
      out.push(rec);
    }
  }
  return out;
}
function fvgReport(label, st) {
  const bucket = (name, f) => { const g = st.filter(f), t = g.filter(x => x.touched), rs = t.map(x => x.r); return `${name.padEnd(16)} FVG ${String(g.length).padEnd(5)} жанасты ${(t.length / g.length * 100).toFixed(0).padStart(3)}%   жанасқаннан кейін R(RR1.5) ${fx(mean(rs), 3)} (t ${fx(tstat(rs), 1)}) win ${(rs.filter(x => x > 0).length / (rs.length || 1) * 100).toFixed(0)}%`; };
  console.log(`  ${label}`);
  console.log('   ' + bucket('барлығы', () => true));
  console.log('   ' + bucket('өлшем <0.4 ATR', x => x.size < 0.4)); console.log('   ' + bucket('өлшем 0.4–1 ATR', x => x.size >= 0.4 && x.size < 1)); console.log('   ' + bucket('өлшем ≥1 ATR', x => x.size >= 1));
  console.log('   ' + bucket('displacement', x => x.disp)); console.log('   ' + bucket('displacement жоқ', x => !x.disp));
  console.log('   ' + bucket('тренд бойымен', x => x.trend)); console.log('   ' + bucket('тренд қарсы', x => !x.trend));
  for (const s of ['Азия', 'Лондон', 'НЙ', 'кеш']) console.log('   ' + bucket('сессия ' + s, x => x.ses === s));
}
for (const [tf, a] of [['1h', A1], ['4h', A4]]) {
  if (!a) continue; const [h1, h2] = halves(a);
  console.log(`\n${SA} ${tf}:`); fvgReport('1-жарты', fvgStats(h1, 1.5)); fvgReport('2-жарты', fvgStats(h2, 1.5));
  const nulls = [1, 2, 3].map(s => fvgStats(shuffleBars(a, s), 1.5)), nt = nulls.map(n => n.filter(x => x.touched)), nr = nt.flat().map(x => x.r);
  console.log(`  НӨЛ-ТОП (шамдар араласқан, 3 қайталау): FVG ${nulls.map(n => n.length).join('/')}, жанасты ${(nt.flat().length / nulls.flat().length * 100).toFixed(0)}%, R(RR1.5) ${fx(mean(nr), 3)} (t ${fx(tstat(nr), 1)})`);
}

/* ================= D. Тұрақтылық / орташаға қайту ================= */
console.log('\n######## D. ТРЕНД ЖАЛҒАСУЫ НЕМЕСЕ ҚАЙТУ (автокорреляция, variance ratio) ########');
function secD(name, c) {
  const r = lrets(c), ac = [1, 2, 3, 6].map(k => corr(r.slice(0, -k), r.slice(k)));
  const vr = q => { let s = []; for (let i = q; i < c.length; i += q) s.push(Math.log(c[i].close / c[i - q].close)); return sd(s) ** 2 / (q * sd(r) ** 2); };
  const [r1, r2] = halves(c).map(lrets), acH = h => corr(h.slice(0, -1), h.slice(1));
  console.log(`  ${name.padEnd(10)} autocorr lag1/2/3/6: ${ac.map(v => v.toFixed(3)).join(' / ')}   VR(2/4/8): ${[2, 4, 8].map(q => vr(q).toFixed(2)).join('/')}   lag1 жартылар: ${acH(r1).toFixed(3)} / ${acH(r2).toFixed(3)}`);
}
for (const [n, a] of [[`${SA} 1h`, A1], [`${SB} 1h`, B1], [`${SA} 4h`, A4], [`${SB} 4h`, B4], [`${SA} 1d`, A1d], [`${SB} 1d`, B1d]]) if (a) secD(n, a);
console.log('  (VR>1 — тренд жалғасады, VR<1 — қайтады; autocorr≈0 — серуен)');

/* ================= E. Sweep және breakout ================= */
console.log('\n######## E. ЛИКВИДТІК SWEEP vs BREAKOUT (алдыңғы 20 шам экстремумы), келесі 12 шамдағы қайтарым, ATR бірлігінде ########');
function sweepStats(c) {
  const atr = E.atrSeries(c, 14), L = 20, H = 12, o = { sweepHi: [], breakHi: [], sweepLo: [], breakLo: [] }; let last = { sh: -99, bh: -99, sl: -99, bl: -99 };
  for (let i = L + 14; i < c.length - H; i++) {
    const a = atr[i]; if (!(a > 0)) continue; let mx = -Infinity, mn = Infinity; for (let j = i - L; j < i; j++) { if (c[j].high > mx) mx = c[j].high; if (c[j].low < mn) mn = c[j].low; }
    const f = (c[i + H].close - c[i].close) / a;
    if (c[i].high > mx && c[i].close < mx && i - last.sh > 3) { o.sweepHi.push(-f); last.sh = i; }          // sweep + қайту → short бағыты
    else if (c[i].close > mx && i - last.bh > 3) { o.breakHi.push(f); last.bh = i; }                       // жабылумен бұзу → long бағыты
    if (c[i].low < mn && c[i].close > mn && i - last.sl > 3) { o.sweepLo.push(f); last.sl = i; }
    else if (c[i].close < mn && i - last.bl > 3) { o.breakLo.push(-f); last.bl = i; }
  }
  return o;
}
for (const [tf, a] of [['1h', A1], ['4h', A4]]) {
  if (!a) continue; const [h1, h2] = halves(a), s1 = sweepStats(h1), s2 = sweepStats(h2), ns = [1, 2, 3].map(s => sweepStats(shuffleBars(a, s)));
  console.log(`\n${SA} ${tf} (оң = белгіленген бағытта жүрді):`);
  for (const [k, name] of [['sweepHi', 'биікті sweep+қайту → SHORT'], ['breakHi', 'биікті жабылумен бұзу → LONG'], ['sweepLo', 'төменді sweep+қайту → LONG'], ['breakLo', 'төменді жабылумен бұзу → SHORT']])
    console.log(`  ${name.padEnd(30)} 1-жарты ${fx(mean(s1[k]), 3)} (n${s1[k].length}, t${fx(tstat(s1[k]), 1)})  2-жарты ${fx(mean(s2[k]), 3)} (n${s2[k].length}, t${fx(tstat(s2[k]), 1)})  нөл ${fx(mean(ns.flatMap(n => n[k])), 3)}`);
}

/* ================= F. Алдыңғы күн биігі/төмені ================= */
console.log('\n######## F. КҮНДІК: PDH/PDL және күн ашылуы ########');
function secF(name, c) {
  const days = {}; c.forEach(b => { const d = Math.floor(b.time / 86400); (days[d] = days[d] || []).push(b); });
  const D = Object.keys(days).map(Number).sort((a, b) => a - b).map(d => days[d]).filter(a => a.length >= 23).map(a => ({ o: a[0].open, h: Math.max(...a.map(b => b.high)), l: Math.min(...a.map(b => b.low)), c: a[a.length - 1].close }));
  const st = { H: 0, L: 0, both: 0, none: 0, hClosedBack: 0, hClosedAbove: 0, lClosedBack: 0, lClosedAbove: 0, n: 0 }, nxtAfterSweepH = [], nxtAfterBreakH = [], nxtAfterSweepL = [], nxtAfterBreakL = [], rngs = [], nr7 = [];
  for (let i = 8; i < D.length - 1; i++) {
    const p = D[i - 1], d = D[i]; st.n++; const tH = d.h > p.h, tL = d.l < p.l; if (tH && tL) st.both++; else if (tH) st.H++; else if (tL) st.L++; else st.none++;
    const nx = Math.log(D[i + 1].c / d.c) * 100;
    if (tH) { if (d.c < p.h) { st.hClosedBack++; nxtAfterSweepH.push(nx); } else { st.hClosedAbove++; nxtAfterBreakH.push(nx); } }
    if (tL) { if (d.c > p.l) { st.lClosedBack++; nxtAfterSweepL.push(nx); } else { st.lClosedAbove++; nxtAfterBreakL.push(nx); } }
    const rg = (x) => (x.h - x.l) / x.c, prev7 = D.slice(i - 7, i).map(rg); rngs.push(rg(d) / mean(prev7)); if (rg(p) === Math.min(...D.slice(i - 7, i).map(rg))) nr7.push(rg(d) / mean(prev7));
  }
  const pc = v => (v / st.n * 100).toFixed(0) + '%';
  console.log(`  ${name}: ${st.n} күн. Алдыңғы күн биігін алды ${pc(st.H + st.both)}, төменін алды ${pc(st.L + st.both)}, екеуін де ${pc(st.both)}, ешқайсысын ${pc(st.none)}`);
  console.log(`    PDH алынған күні: жабылу PDH-тан төмен (sweep) ${st.hClosedBack}, жоғары (бұзу) ${st.hClosedAbove}. Келесі күн қайтарымы: sweep-тен кейін ${fx(mean(nxtAfterSweepH), 2)}% (t${fx(tstat(nxtAfterSweepH), 1)}), бұзудан кейін ${fx(mean(nxtAfterBreakH), 2)}% (t${fx(tstat(nxtAfterBreakH), 1)})`);
  console.log(`    PDL алынған күні: жабылу PDL-дан жоғары (sweep) ${st.lClosedBack}, төмен (бұзу) ${st.lClosedAbove}. Келесі күн қайтарымы: sweep-тен кейін ${fx(mean(nxtAfterSweepL), 2)}% (t${fx(tstat(nxtAfterSweepL), 1)}), бұзудан кейін ${fx(mean(nxtAfterBreakL), 2)}% (t${fx(tstat(nxtAfterBreakL), 1)})`);
  console.log(`    NR7 (алдыңғы күн 7 күннің ең тарсы) кейін диапазон ${mean(nr7).toFixed(2)}× орташа (n${nr7.length}); барлық күн ${mean(rngs).toFixed(2)}×`);
}
secF(SA, A1); secF(SB, B1);
console.log('\n(* t-статистика: |t|<2 — кездейсоқтықтан ажыратылмайды; көп тест жасалғандықтан |t|>3 керек.)');

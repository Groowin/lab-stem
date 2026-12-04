// Импульс-экстенш зонасы (сенің fib: 0 = аяқ басы A, 1 = аяқ аяғы B, зона = A + [k, k+0.204]·(B−A), B-дан әрі).
// Екі ойын: FADE — зонаға тигенде бұрылысқа қарсы кіру (тейк = k−0.414 L, стоп = зонаның арғы шеті + 0.15 ATR);
//           CONT — закрепление (шам арғы шектен тыс ЖАБЫЛДЫ) кейін жалғасуға кіру (тейк = k+1.0 L, стоп = зонаның жақын шеті − 0.15 ATR).
// Бақылау: бірдей ені бар басқа k (1.2…2.6). Контекст: үлкен ТФ аяғының 141–161 зонасымен беттесу; күндік тренд (EMA50/200).
// Look-ahead жоқ: аяқ B swing расталғанда (K шамнан кейін) ғана белгілі; үлкен ТФ зонасы сол ТФ шамы жабылғаннан кейін ғана.
// Қолдану: node tests/research_fx.js [dataDir] [bps=6] [tfs=15m,1h,4h,1d]  env: SYMS_A, SYMS_B, K (swing, 3), MINATR (4)
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), M = require('../js/models.js');
const dir = process.argv[2] || 'data', bps = Number(process.argv[3] || 6), TFS = (process.argv[4] || '15m,1h,4h,1d').split(',');
const SA = (process.env.SYMS_A || 'BTCUSDT,ETHUSDT').split(','), SB = (process.env.SYMS_B || 'SOLUSDT,BNBUSDT').split(',');
const K = Number(process.env.K || 3), MINATR = Number(process.env.MINATR || 4);
const DUR = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 }, BIG = { '15m': '1h', '1h': '4h', '4h': '1d' };
const KS = [1.2, 1.414, 1.6, 1.8, 2.0, 2.2, 2.6], WZ = 0.204, FADE_T = 0.414, CONT_T = 1.0, BUF = 0.15, W = 120, H = 100;
const load = (s, tf) => { const f = path.join(dir, `${s}_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };

/* ---- zigzag аяқтар (нақты уақытта белгілі) ---- */
function legs(c, atr) {
  const sw = M.swings(c, K), piv = [], out = [];
  const emit = (A, B, ci) => {
    const L = Math.abs(B.p - A.p), a = atr[ci];
    if (a > 0 && L >= MINATR * a) out.push({ A: A.p, B: B.p, aIdx: A.idx, bIdx: B.idx, ci, d: B.p > A.p ? 1 : -1, L, la: L / a });
  };
  for (let ci = 0; ci < c.length; ci++) for (const s of (sw[ci] || [])) {
    const cur = { kind: s[0], idx: s[1], p: s[2], ci };
    const last = piv[piv.length - 1];
    if (!last) { piv.push(cur); continue; }
    if (last.kind !== cur.kind) { piv.push(cur); emit(last, cur, ci); }
    else if (cur.kind === 'H' ? cur.p > last.p : cur.p < last.p) { piv[piv.length - 1] = cur; if (piv.length >= 2) emit(piv[piv.length - 2], cur, ci); }
  }
  return out;
}
const uf = (b, g) => g.d > 0 ? (b.high - g.A) / g.L : (g.A - b.low) / g.L;
const ub = (b, g) => g.d > 0 ? (b.low - g.A) / g.L : (g.A - b.high) / g.L;
const uc = (b, g) => g.d > 0 ? (b.close - g.A) / g.L : (g.A - b.close) / g.L;
const uo = (b, g) => g.d > 0 ? (b.open - g.A) / g.L : (g.A - b.open) / g.L;

function event(c, atr, g, k) {
  const n = c.length; let t = -1;
  for (let j = g.ci + 1; j < Math.min(n, g.ci + 1 + W); j++) {
    if (ub(c[j], g) <= 0) return null;                    // аяқ толық қайтты — жарамсыз
    if (uf(c[j], g) >= k) { t = j; break; }
  }
  if (t < 0) return null;
  const a = atr[t], L = g.L, px = g.A + g.d * k * L, cost = risk => 2 * bps / 1e4 * px / (risk * L);
  const far = k + WZ;
  // --- FADE ---
  const rf = WZ + BUF * a / L, slF = far + BUF * a / L, tpF = k - FADE_T, rrF = FADE_T / rf; let fr = null, last = Math.min(n - 1, t + H);
  for (let j = t; j <= last; j++) {
    if (uf(c[j], g) >= slF) { fr = -1; break; }
    if (j > t && ub(c[j], g) <= tpF) { fr = rrF; break; }
  }
  if (fr === null) fr = (k - uc(c[last], g)) / rf;
  const fade = { r: fr, net: fr - cost(rf) };
  // --- реакция/закрепление классификациясы ---
  let cls = 'TO', jA = -1;
  for (let j = t; j <= last; j++) {
    if (uc(c[j], g) >= far) { cls = 'ACC'; jA = j; break; }
    if (ub(c[j], g) <= tpF) { cls = 'REV'; break; }
  }
  // --- CONT (закреплениеден кейін) ---
  let cont = null;
  if (jA >= 0 && jA + 1 < n) {
    const u0 = uo(c[jA + 1], g), sl = k - BUF * a / L, tp = k + CONT_T;
    if (u0 < tp && u0 > sl) {
      const risk = u0 - sl, rew = tp - u0, rr = rew / risk, l2 = Math.min(n - 1, jA + H); let r = null, xj = l2;
      for (let j = jA + 1; j <= l2; j++) {
        if (ub(c[j], g) <= sl) { r = -1; xj = j; break; }
        if (uf(c[j], g) >= tp) { r = rr; xj = j; break; }
      }
      if (r === null) r = (uc(c[l2], g) - u0) / risk;
      cont = { r, net: r - 2 * bps / 1e4 * px / (risk * L), win: r > 0, t0: c[jA + 1].time, t1: c[xj].time, d: g.d };
    }
  }
  return { t, time: c[t].time, k, cls, fade, cont, price: px };
}

/* ---- күндік тренд ---- */
function dailyTrend(sym) {
  const d = load(sym, '1d'); if (!d) return () => 0;
  const cl = d.map(b => b.close), ema = n => { const k = 2 / (n + 1), o = []; let p = null; for (const v of cl) { p = p === null ? v : v * k + p * (1 - k); o.push(p); } return o; };
  const e50 = ema(50), e200 = ema(200), tr = cl.map((v, i) => i < 200 ? 0 : v > e50[i] && e50[i] > e200[i] ? 1 : v < e50[i] && e50[i] < e200[i] ? -1 : 0);
  return ts => { let lo = 0, hi = d.length; while (lo < hi) { const m = (lo + hi) >> 1; if (d[m].time + 86400 <= ts) lo = m + 1; else hi = m; } return lo > 0 ? tr[lo - 1] : 0; };
}
/* ---- үлкен ТФ 141–161 зоналары (тірі кезеңімен) ---- */
function bigZones(c, atr, dur) {
  return legs(c, atr).map(g => {
    let end = c[Math.min(c.length - 1, g.ci + W)].time;
    for (let j = g.ci + 1; j < Math.min(c.length, g.ci + 1 + W); j++) if (ub(c[j], g) <= 0 || uc(c[j], g) >= 1.618) { end = c[j].time; break; }
    const p1 = g.A + g.d * 1.414 * g.L, p2 = g.A + g.d * 1.618 * g.L;
    return { d: g.d, lo: Math.min(p1, p2), hi: Math.max(p1, p2), t0: c[g.ci].time + dur, t1: end };
  });
}

function main() {
const ev = [];                                                // {grp, tf, sym, k, ...}
for (const tf of TFS) for (const [grp, syms] of [['A', SA], ['B', SB]]) for (const sym of syms) {
  const c = load(sym, tf); if (!c) continue;
  const atr = E.atrSeries(c, 14), trend = dailyTrend(sym);
  const bc = BIG[tf] ? load(sym, BIG[tf]) : null, bz = bc ? bigZones(bc, E.atrSeries(bc, 14), DUR[BIG[tf]]) : null;
  for (const g of legs(c, atr)) for (const k of KS) {
    const e = event(c, atr, g, k); if (!e) continue;
    const tr = trend(e.time), fadeDir = -g.d;
    e.grp = grp; e.tf = tf; e.sym = sym; e.la = g.la;
    e.fadeAl = tr === 0 ? 'flat' : (tr === fadeDir ? 'with' : 'against');       // FADE бағыты трендпен
    e.contAl = tr === 0 ? 'flat' : (tr === g.d ? 'with' : 'against');           // CONT бағыты трендпен
    if (k === 1.414 && bz) {
      const p1 = g.A + g.d * 1.414 * g.L, p2 = g.A + g.d * 1.618 * g.L, lo = Math.min(p1, p2), hi = Math.max(p1, p2);
      e.big = bz.some(z => z.d === g.d && z.t0 <= e.time && e.time <= z.t1 && z.lo <= hi && lo <= z.hi) ? 'yes' : 'no';
    }
    ev.push(e);
  }
}

/* ---- есеп ---- */
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
function ci(a) { if (a.length < 3) return 0; const m = mean(a); return 1.96 * Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) / a.length); }
const sg = v => (v >= 0 ? '+' : '') + v.toFixed(3);
function row(es) {
  if (es.length < 15) return `n=${es.length} (аз)`;
  const rev = es.filter(e => e.cls === 'REV').length / es.length, acc = es.filter(e => e.cls === 'ACC').length / es.length;
  const cs = es.filter(e => e.cls === 'ACC' && e.cont), cw = cs.length ? cs.filter(e => e.cont.win).length / cs.length : NaN;
  const fn = es.map(e => e.fade.net), cn = cs.map(e => e.cont.net);
  return `n=${String(es.length).padEnd(5)} REV ${(rev * 100).toFixed(0).padStart(2)}% ACC ${(acc * 100).toFixed(0).padStart(2)}% | FADE ${sg(mean(fn))}±${ci(fn).toFixed(2)} | CONT(n${cs.length}) win ${isNaN(cw) ? '–' : (cw * 100).toFixed(0) + '%'} ${cn.length >= 15 ? sg(mean(cn)) + '±' + ci(cn).toFixed(2) : '–'}`;
}
console.log(`Комиссия ${bps} bps/жақ; swing K=${K}, аяқ ≥ ${MINATR} ATR; зона [k, k+${WZ}]·L; FADE: тейк k−${FADE_T}L; CONT: тейк k+${CONT_T}L.`);
console.log('REV = закреплениеге дейін k−0.414L-ге қайтты; ACC = шам арғы шектен тыс жабылды; FADE/CONT — комиссиядан кейінгі орташа R.\n');
for (const tf of TFS) {
  const A = ev.filter(e => e.tf === tf && e.grp === 'A').sort((x, y) => x.time - y.time), cut = A.length ? A[A.length >> 1].time : 0;
  console.log(`\n=== ТФ ${tf} (бөліну ${new Date(cut * 1000).toISOString().slice(0, 10)}) ===`);
  for (const k of KS) {
    const f = (g, half) => ev.filter(e => e.tf === tf && e.k === k && e.grp === g && (half === undefined || (half === 0 ? e.time < cut : e.time >= cut)));
    console.log(` k=${k.toFixed(3)}${k === 1.414 ? '◀' : ' '} D  ${row(f('A', 0))}\n         H  ${row(f('A', 1))}\n         B  ${row(f('B'))}`);
  }
  const base = ev.filter(e => e.tf === tf && e.k === 1.414);
  const part = (lab, pick) => console.log(`   ${lab.padEnd(22)} A ${row(base.filter(e => e.grp === 'A' && pick(e)))}\n   ${''.padEnd(22)} B ${row(base.filter(e => e.grp === 'B' && pick(e)))}`);
  console.log('  -- k=1.414 контекст бойынша');
  if (BIG[tf]) { part(`үлкен ТФ (${BIG[tf]}) зонасымен беттесті`, e => e.big === 'yes'); part('беттеспеді', e => e.big === 'no'); }
  part('FADE трендпен', e => e.fadeAl === 'with'); part('FADE тренд қарсы', e => e.fadeAl === 'against'); part('тренд жоқ', e => e.fadeAl === 'flat');
  part('аяқ <6 ATR', e => e.la < 6); part('аяқ 6–12 ATR', e => e.la >= 6 && e.la < 12); part('аяқ ≥12 ATR', e => e.la >= 12);
  // CONT үшін тренд бағыты
  const cs = base.filter(e => e.cls === 'ACC' && e.cont);
  for (const al of ['with', 'against', 'flat']) { const g = cs.filter(e => e.contAl === al), x = g.map(e => e.cont.net); console.log(`   CONT, жалғасу ${al.padEnd(7)} n=${g.length} ${x.length >= 15 ? 'win ' + (g.filter(e => e.cont.win).length / g.length * 100).toFixed(0) + '% net ' + sg(mean(x)) + '±' + ci(x).toFixed(2) : '–'}`); }
}
}
if (require.main === module) main();
module.exports = { legs, event, dailyTrend, load, E };

// Скальп-стратегиялар зерттеуі: интернет/YouTube-та танымал индикатор-стратегиялар, параметрлері ӘДЕПКІ (оптимизациясыз).
// Кіру: сигнал шамы жабылғаннан кейін келесі шамның open-ында. Бір шамда SL мен TP екеуі тисе, SL деп есептеледі (консервативті).
// Комиссия: бір жаққа bps (0 / 4 maker / 10 taker), R-ге аударылады: cost = 2·bps/1e4 · entry / risk.
// Қолдану: node tests/research_scalp.js [dataDir=data]   env: SYMS, TFS (мыс. 1m,5m,15m,1h)
'use strict';
const fs = require('fs'), path = require('path');
const DIR = process.argv[2] || 'data';
const SYMS = (process.env.SYMS || 'BTCUSDT,ETHUSDT,SOLUSDT').split(',');
const TFS = (process.env.TFS || '1m,5m,15m,1h').split(',');
const FEES = [0, 4, 10];
const TF_MIN = { '1m': 1, '5m': 5, '15m': 15, '1h': 60 };

// ---------- деректер ----------
function load(sym, tf) {
  const f = path.join(DIR, `${sym}_${tf}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8')).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
  return null;
}
function aggregate(c, k) {                    // 5m → 15m/1h (тек толық топтар)
  const out = [], sec = c.length > 1 ? (c[1].t - c[0].t) * k : 0;
  let cur = null;
  for (const b of c) {
    const t0 = Math.floor(b.t / sec) * sec;
    if (!cur || cur.t !== t0) { if (cur && cur.n === k) out.push(cur); cur = { t: t0, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, n: 1 }; }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; cur.n++; }
  }
  if (cur && cur.n === k) out.push(cur);
  return out;
}
function series(sym, tf) {
  if (tf === '1m') return load(sym, '1m');
  const b5 = load(sym, '5m'); if (!b5) return load(sym, tf);
  return tf === '5m' ? b5 : aggregate(b5, TF_MIN[tf] / 5);
}

// ---------- индикаторлар ----------
const N = a => a.length;
function ema(x, n) { const o = new Float64Array(N(x)), k = 2 / (n + 1); o[0] = x[0]; for (let i = 1; i < N(x); i++) o[i] = x[i] * k + o[i - 1] * (1 - k); return o; }
function sma(x, n) { const o = new Float64Array(N(x)).fill(NaN); let s = 0; for (let i = 0; i < N(x); i++) { s += x[i]; if (i >= n) s -= x[i - n]; if (i >= n - 1) o[i] = s / n; } return o; }
function stdev(x, n) { const m = sma(x, n), o = new Float64Array(N(x)).fill(NaN); for (let i = n - 1; i < N(x); i++) { let s = 0; for (let j = i - n + 1; j <= i; j++) s += (x[j] - m[i]) ** 2; o[i] = Math.sqrt(s / n); } return o; }
function rma(x, n) { const o = new Float64Array(N(x)); o[0] = x[0]; for (let i = 1; i < N(x); i++) o[i] = (o[i - 1] * (n - 1) + x[i]) / n; return o; }
function rsi(cl, n) {
  const up = new Float64Array(N(cl)), dn = new Float64Array(N(cl));
  for (let i = 1; i < N(cl); i++) { const d = cl[i] - cl[i - 1]; up[i] = Math.max(d, 0); dn[i] = Math.max(-d, 0); }
  const u = rma(up, n), d = rma(dn, n); return u.map((v, i) => d[i] === 0 ? 100 : 100 - 100 / (1 + v / d[i]));
}
function trueRange(c) { return c.map((b, i) => i ? Math.max(b.h - b.l, Math.abs(b.h - c[i - 1].c), Math.abs(b.l - c[i - 1].c)) : b.h - b.l); }
function atr(c, n) { return rma(Float64Array.from(trueRange(c)), n); }
function highest(x, n, i) { let m = -Infinity; for (let j = Math.max(0, i - n + 1); j <= i; j++) m = Math.max(m, x[j]); return m; }
function lowest(x, n, i) { let m = Infinity; for (let j = Math.max(0, i - n + 1); j <= i; j++) m = Math.min(m, x[j]); return m; }
function vwapDaily(c) {                       // UTC күн басында қайта есептеледі
  const o = new Float64Array(N(c)); let pv = 0, vv = 0, day = -1;
  for (let i = 0; i < N(c); i++) { const d = Math.floor(c[i].t / 86400); if (d !== day) { day = d; pv = 0; vv = 0; } const tp = (c[i].h + c[i].l + c[i].c) / 3; pv += tp * c[i].v; vv += c[i].v; o[i] = vv ? pv / vv : tp; }
  return o;
}
function supertrend(c, n, m) {                // dir: 1 өсу / -1 түсу, line: стоп сызығы
  const a = atr(c, n), dir = new Int8Array(N(c)), line = new Float64Array(N(c));
  let up = 0, dn = 0, d = 1;
  for (let i = 0; i < N(c); i++) {
    const hl2 = (c[i].h + c[i].l) / 2, bu = hl2 - m * a[i], bd = hl2 + m * a[i];
    up = i && c[i - 1].c > up ? Math.max(bu, up) : bu;
    dn = i && c[i - 1].c < dn ? Math.min(bd, dn) : bd;
    if (i) { if (d === -1 && c[i].c > dn) d = 1; else if (d === 1 && c[i].c < up) d = -1; }
    dir[i] = d; line[i] = d === 1 ? up : dn;
  }
  return { dir, line };
}
function utbot(c, key, n) {                   // UT Bot Alerts (QuantNomad): ATR trailing stop
  const a = atr(c, n), ts = new Float64Array(N(c)), cl = c.map(b => b.c);
  for (let i = 0; i < N(c); i++) {
    const nl = key * a[i], p = i ? ts[i - 1] : cl[0], pc = i ? cl[i - 1] : cl[0];
    if (cl[i] > p && pc > p) ts[i] = Math.max(p, cl[i] - nl);
    else if (cl[i] < p && pc < p) ts[i] = Math.min(p, cl[i] + nl);
    else ts[i] = cl[i] > p ? cl[i] - nl : cl[i] + nl;
  }
  return ts;
}
function linreg(x, n, i) { let sx = 0, sy = 0, sxy = 0, sxx = 0; for (let k = 0; k < n; k++) { const y = x[i - n + 1 + k]; sx += k; sy += y; sxy += k * y; sxx += k * k; } const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n; return a + b * (n - 1); }

// ---------- орындау ----------
// sig: {i, dir, sl, tp|null, maxHold, exit(j)->bool (шам жабылуында шығу)}
function run(c, sigs, fees) {
  const out = []; let busy = -1;
  for (const s of sigs) {
    const e = s.i + 1; if (e >= N(c) || s.i <= busy) continue;
    const entry = c[e].o, risk = (entry - s.sl) * s.dir; if (!(risk > 0) || (s.minRisk && risk < s.minRisk)) continue;
    let px = null, j = e;
    for (; j < N(c) && j <= e + s.maxHold; j++) {
      const b = c[j];
      if (s.dir > 0 ? b.l <= s.sl : b.h >= s.sl) { px = j === e ? s.sl : (s.dir > 0 ? Math.min(b.o, s.sl) : Math.max(b.o, s.sl)); break; }
      if (s.tp != null && (s.dir > 0 ? b.h >= s.tp : b.l <= s.tp)) { px = j > e && (s.dir > 0 ? b.o > s.tp : b.o < s.tp) ? b.o : s.tp; break; }
      if (s.exit && s.exit(j)) { px = b.c; break; }
    }
    if (px == null) { j = Math.min(j, N(c) - 1); px = c[j].c; }
    const gross = (px - entry) * s.dir / risk, riskPct = risk / entry;
    out.push({ t: c[e].t, gross, riskPct, net: fees.map(f => gross - 2 * f / 1e4 / riskPct), vol: s.vol, hold: j - e });
    busy = j;
  }
  return out;
}

// ---------- стратегиялар (әдепкі параметрлер) ----------
function prep(c) {
  const cl = Float64Array.from(c.map(b => b.c)), hi = Float64Array.from(c.map(b => b.h)), lo = Float64Array.from(c.map(b => b.l));
  const A = atr(c, 14), atrPct = A.map((v, i) => v / cl[i]);
  // волатильдік перцентилі: соңғы 500 шамдағы ATR%-ның рангі (тек өткенмен)
  const volP = new Float64Array(N(c));
  for (let i = 0; i < N(c); i++) { const s = Math.max(0, i - 499); let k = 0; for (let j = s; j < i; j++) if (atrPct[j] < atrPct[i]) k++; volP[i] = i - s ? k / (i - s) : 0.5; }
  return { cl, hi, lo, A, atrPct, volP, e9: ema(cl, 9), e21: ema(cl, 21), e50: ema(cl, 50), e200: ema(cl, 200), r14: rsi(cl, 14), r2: rsi(cl, 2), vw: vwapDaily(c) };
}
const W = 250; // қыздыру
const STRATS = {
  // 1. EMA 9/21 қиылысу + EMA200 тренд сүзгісі. SL 1.5 ATR, TP 2R
  ema_cross(c, P) {
    const s = [];
    for (let i = W; i < N(c); i++) {
      const up = P.e9[i] > P.e21[i] && P.e9[i - 1] <= P.e21[i - 1], dn = P.e9[i] < P.e21[i] && P.e9[i - 1] >= P.e21[i - 1];
      if (up && P.cl[i] > P.e200[i]) s.push(bracket(i, 1, P.cl[i] - 1.5 * P.A[i], 2, P));
      if (dn && P.cl[i] < P.e200[i]) s.push(bracket(i, -1, P.cl[i] + 1.5 * P.A[i], 2, P));
    }
    return s;
  },
  // 2. Connors RSI(2): тренд бойынша шектен тыс кері кету. Шығу: close > EMA5 (шортта <). SL 2 ATR
  rsi2(c, P) {
    const e5 = ema(P.cl, 5), s = [];
    for (let i = W; i < N(c); i++) {
      if (P.cl[i] > P.e200[i] && P.r2[i] < 10) s.push({ i, dir: 1, sl: P.cl[i] - 2 * P.A[i], tp: null, maxHold: 30, exit: j => P.cl[j] > e5[j], vol: P.volP[i] });
      if (P.cl[i] < P.e200[i] && P.r2[i] > 90) s.push({ i, dir: -1, sl: P.cl[i] + 2 * P.A[i], tp: null, maxHold: 30, exit: j => P.cl[j] < e5[j], vol: P.volP[i] });
    }
    return s;
  },
  // 3. VWAP + EMA50/200 тренд + RSI14 50-ді қиып өту (тренд бойынша откат). SL 1.5 ATR, TP 2R
  vwap_rsi(c, P) {
    const s = [];
    for (let i = W; i < N(c); i++) {
      if (P.e50[i] > P.e200[i] && P.cl[i] > P.vw[i] && P.r14[i] > 50 && P.r14[i - 1] <= 50) s.push(bracket(i, 1, P.cl[i] - 1.5 * P.A[i], 2, P));
      if (P.e50[i] < P.e200[i] && P.cl[i] < P.vw[i] && P.r14[i] < 50 && P.r14[i - 1] >= 50) s.push(bracket(i, -1, P.cl[i] + 1.5 * P.A[i], 2, P));
    }
    return s;
  },
  // 4. Supertrend(10,3) бұрылысы + EMA200. SL = supertrend сызығы, шығу = кері бұрылыс
  supertrend(c, P) {
    const st = supertrend(c, 10, 3), s = [];
    for (let i = W; i < N(c); i++) {
      if (st.dir[i] !== st.dir[i - 1]) {
        const d = st.dir[i]; if (d * (P.cl[i] - P.e200[i]) <= 0) continue;
        s.push({ i, dir: d, sl: st.line[i], tp: null, maxHold: 500, exit: j => st.dir[j] !== d, vol: P.volP[i] });
      }
    }
    return s;
  },
  // 5. UT Bot (key=1, ATR 10) + EMA200. Шығу = кері сигнал, SL 2 ATR (апаттан қорғау)
  utbot(c, P) {
    const ts = utbot(c, 1, 10), s = [];
    for (let i = W; i < N(c); i++) {
      const buy = P.cl[i] > ts[i] && P.cl[i - 1] <= ts[i - 1], sell = P.cl[i] < ts[i] && P.cl[i - 1] >= ts[i - 1];
      if (buy && P.cl[i] > P.e200[i]) s.push({ i, dir: 1, sl: P.cl[i] - 2 * P.A[i], tp: null, maxHold: 500, exit: j => P.cl[j] < ts[j], vol: P.volP[i] });
      if (sell && P.cl[i] < P.e200[i]) s.push({ i, dir: -1, sl: P.cl[i] + 2 * P.A[i], tp: null, maxHold: 500, exit: j => P.cl[j] > ts[j], vol: P.volP[i] });
    }
    return s;
  },
  // 6. Squeeze Momentum (LazyBear): BB(20,2) KC(20,1.5)-тен шыққанда, импульс бағытымен. SL 1.5 ATR, TP 2R
  squeeze(c, P) {
    const n = 20, bbS = stdev(P.cl, n), m = sma(P.cl, n), tr = Float64Array.from(trueRange(c)), rng = sma(tr, n), s = [];
    const val = new Float64Array(N(c)), base = new Float64Array(N(c));
    for (let i = n; i < N(c); i++) base[i] = P.cl[i] - ((highest(P.hi, n, i) + lowest(P.lo, n, i)) / 2 + m[i]) / 2;
    for (let i = 2 * n; i < N(c); i++) val[i] = linreg(base, n, i);
    const sqzOn = i => m[i] - 2 * bbS[i] > m[i] - 1.5 * rng[i] && m[i] + 2 * bbS[i] < m[i] + 1.5 * rng[i];
    for (let i = W; i < N(c); i++) {
      if (!(sqzOn(i - 1) && !sqzOn(i))) continue;
      if (val[i] > 0 && val[i] > val[i - 1]) s.push(bracket(i, 1, P.cl[i] - 1.5 * P.A[i], 2, P));
      if (val[i] < 0 && val[i] < val[i - 1]) s.push(bracket(i, -1, P.cl[i] + 1.5 * P.A[i], 2, P));
    }
    return s;
  },
  // 7. Bollinger кері қайту: close BB(20,2)-ден тыс + RSI14 30/70. TP = орта сызық, SL 1.5 ATR
  bb_revert(c, P) {
    const m = sma(P.cl, 20), sd = stdev(P.cl, 20), s = [];
    for (let i = W; i < N(c); i++) {
      if (P.cl[i] < m[i] - 2 * sd[i] && P.r14[i] < 30) s.push({ i, dir: 1, sl: P.cl[i] - 1.5 * P.A[i], tp: null, maxHold: 50, exit: j => P.cl[j] >= m[j], vol: P.volP[i] });
      if (P.cl[i] > m[i] + 2 * sd[i] && P.r14[i] > 70) s.push({ i, dir: -1, sl: P.cl[i] + 1.5 * P.A[i], tp: null, maxHold: 50, exit: j => P.cl[j] <= m[j], vol: P.volP[i] });
    }
    return s;
  },
  // 8. MACD(12,26,9) нөлден төмен/жоғары қиылысу + EMA200 («MACD + 200 EMA» YouTube). SL 1.5 ATR, TP 1.5R
  macd200(c, P) {
    const e26 = ema(P.cl, 26), e12 = ema(P.cl, 12), mm = e12.map((v, i) => v - e26[i]), sg = ema(mm, 9), s = [];
    for (let i = W; i < N(c); i++) {
      if (P.cl[i] > P.e200[i] && mm[i] < 0 && mm[i] > sg[i] && mm[i - 1] <= sg[i - 1]) s.push(bracket(i, 1, P.cl[i] - 1.5 * P.A[i], 1.5, P));
      if (P.cl[i] < P.e200[i] && mm[i] > 0 && mm[i] < sg[i] && mm[i - 1] >= sg[i - 1]) s.push(bracket(i, -1, P.cl[i] + 1.5 * P.A[i], 1.5, P));
    }
    return s;
  },
  // 9. Donchian 20 бұзылуы (турт-скальп). SL 2 ATR, шығу = 10-шамдық қарсы шекара
  donchian(c, P) {
    const s = [];
    for (let i = W; i < N(c); i++) {
      if (P.cl[i] > highest(P.hi, 20, i - 1)) s.push({ i, dir: 1, sl: P.cl[i] - 2 * P.A[i], tp: null, maxHold: 500, exit: j => P.cl[j] < lowest(P.lo, 10, j - 1), vol: P.volP[i] });
      if (P.cl[i] < lowest(P.lo, 20, i - 1)) s.push({ i, dir: -1, sl: P.cl[i] + 2 * P.A[i], tp: null, maxHold: 500, exit: j => P.cl[j] > highest(P.hi, 10, j - 1), vol: P.volP[i] });
    }
    return s;
  },
  // 10. Ликвидтілік sweep (ICT-скальп): 20-шамдық экстремумды шаншып, ішке жабылу. SL = шанш +0.1 ATR, TP 2R
  sweep(c, P) {
    const s = [];
    for (let i = W; i < N(c); i++) {
      const L = lowest(P.lo, 20, i - 1), H = highest(P.hi, 20, i - 1);
      if (P.lo[i] < L && P.cl[i] > L) s.push(bracket(i, 1, P.lo[i] - 0.1 * P.A[i], 2, P));
      if (P.hi[i] > H && P.cl[i] < H) s.push(bracket(i, -1, P.hi[i] + 0.1 * P.A[i], 2, P));
    }
    return s;
  },
  // 11. NY ашылу диапазоны (ORB): 13:30–14:00 UTC диапазонын жабылумен бұзу. SL = қарсы шекара, TP 2R, 20:00 UTC-де жабу
  orb(c, P) {
    const s = []; let day = -1, H = -Infinity, L = Infinity, done = false;
    for (let i = W; i < N(c); i++) {
      const d = Math.floor(c[i].t / 86400), m = (c[i].t % 86400) / 60;
      if (d !== day) { day = d; H = -Infinity; L = Infinity; done = false; }
      if (m >= 810 && m < 840) { H = Math.max(H, P.hi[i]); L = Math.min(L, P.lo[i]); continue; }
      if (done || m < 840 || m >= 1200 || !isFinite(H)) continue;
      const end = j => (c[j].t % 86400) / 60 >= 1200 || Math.floor(c[j].t / 86400) !== d;
      if (P.cl[i] > H) { done = true; const sg = bracket(i, 1, L, 2, P); sg.exit = end; s.push(sg); }
      else if (P.cl[i] < L) { done = true; const sg = bracket(i, -1, H, 2, P); sg.exit = end; s.push(sg); }
    }
    return s;
  },

  // 12. Supertrend(10,3) + жоғары ТФ (×4) Supertrend бағыты (тек ЖАБЫЛҒАН HTF шамы). SL = сызық, шығу = кері бұрылыс
  st_htf(c, P) {
    const st = supertrend(c, 10, 3), k = 4, hc = aggregate(c, k), hs = supertrend(hc, 10, 3), sec = c[1].t - c[0].t, s = [];
    const hdir = new Int8Array(N(c)); let h = -1;
    for (let i = 0; i < N(c); i++) { while (h + 1 < N(hc) && hc[h + 1].t + k * sec <= c[i].t + sec) h++; hdir[i] = h >= 0 ? hs.dir[h] : 0; }
    for (let i = W; i < N(c); i++) {
      if (st.dir[i] === st.dir[i - 1]) continue;
      const d = st.dir[i]; if (hdir[i] !== d) continue;
      s.push({ i, dir: d, sl: st.line[i], tp: null, maxHold: 500, exit: j => st.dir[j] !== d, vol: P.volP[i] });
    }
    return s;
  },
  // 13. Капитуляция-fade: шам диапазоны > 3 ATR және көлем > 3× орташа → қарсы кіру. SL = экстремум +0.2 ATR, TP 1.5R
  capit_fade(c, P) {
    const v = Float64Array.from(c.map(b => b.v)), va = sma(v, 20), s = [];
    for (let i = W; i < N(c); i++) {
      if (P.hi[i] - P.lo[i] < 3 * P.A[i - 1] || v[i] < 3 * va[i - 1]) continue;
      const d = P.cl[i] < c[i].o ? 1 : -1;
      s.push(bracket(i, d, d > 0 ? P.lo[i] - 0.2 * P.A[i] : P.hi[i] + 0.2 * P.A[i], 1.5, P));
    }
    return s;
  },
  // 14. Көлем-жарылыс жалғасы: сол шарт, шам бағытымен. SL = шам ортасы, TP 2R
  vol_break(c, P) {
    const v = Float64Array.from(c.map(b => b.v)), va = sma(v, 20), s = [];
    for (let i = W; i < N(c); i++) {
      if (P.hi[i] - P.lo[i] < 3 * P.A[i - 1] || v[i] < 3 * va[i - 1]) continue;
      const d = P.cl[i] > c[i].o ? 1 : -1;
      s.push(bracket(i, d, (P.hi[i] + P.lo[i]) / 2, 2, P));
    }
    return s;
  },
};
function bracket(i, dir, sl, rr, P) { const r = (P.cl[i] - sl) * dir; return { i, dir, sl, tp: P.cl[i] + dir * rr * r, maxHold: 200, vol: P.volP[i], minRisk: 0.25 * P.A[i] }; }

// ---------- статистика ----------
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1)); };
const tstat = a => a.length > 2 ? mean(a) / (sd(a) / Math.sqrt(a.length)) : 0;
const f2 = x => (x >= 0 ? '+' : '') + x.toFixed(3);

function report() {
  const rows = [], move = [];
  for (const tf of TFS) for (const sym of SYMS) {
    const c = series(sym, tf); if (!c || c.length < 2000) continue;
    const P = prep(c), med = [...P.atrPct.slice(W)].sort((a, b) => a - b)[Math.floor((c.length - W) / 2)];
    move.push({ sym, tf, n: c.length, days: Math.round((c[c.length - 1].t - c[0].t) / 86400), atr: med, fee4: 8e-4 / med, fee10: 20e-4 / med });
    for (const [name, fn] of Object.entries(STRATS)) {
      if (name === 'orb' && TF_MIN[tf] > 15) continue;
      const tr = run(c, fn(c, P), FEES), mid = c[Math.floor((W + c.length) / 2)].t;
      rows.push({ sym, tf, name, tr, mid });
    }
  }
  console.log('# Скальп-стратегиялар бэктесті (параметрлер әдепкі, оптимизациясыз)\n');
  console.log('## Қозғалыс пен комиссия: медиана ATR(14)% және комиссияның ATR-ге қатынасы (кіру+шығу)');
  console.log('sym       tf    шам     күн   ATR%     4bps/ATR  10bps/ATR');
  for (const m of move) console.log(`${m.sym.padEnd(9)} ${m.tf.padEnd(5)} ${String(m.n).padEnd(7)} ${String(m.days).padEnd(5)} ${(m.atr * 100).toFixed(3).padEnd(8)} ${(m.fee4 * 100).toFixed(0).padStart(5)}%    ${(m.fee10 * 100).toFixed(0).padStart(5)}%`);
  console.log('\n## Стратегия × ТФ (3 монета бірге). R = тәуекел бірлігі. net@4/@10 = комиссиядан кейін. H1/H2 = бірінші/екінші жарты @4bps');
  console.log('strategy    tf    n       win%   gross   net@0   net@4   net@10  t@4    H1@4    H2@4   HV@4(vol≥0.7)  risk%  hold');
  const by = {};
  for (const r of rows) { const k = r.name + '|' + r.tf; (by[k] = by[k] || { name: r.name, tf: r.tf, tr: [], h1: [], h2: [] }); for (const t of r.tr) { by[k].tr.push(t); (t.t < r.mid ? by[k].h1 : by[k].h2).push(t); } }
  const res = [];
  for (const k of Object.keys(by)) {
    const g = by[k], tr = g.tr; if (tr.length < 30) continue;
    const n4 = tr.map(t => t.net[1]), hv = tr.filter(t => t.vol >= 0.7).map(t => t.net[1]);
    const o = { ...g, n: tr.length, win: tr.filter(t => t.net[1] > 0).length / tr.length, gross: mean(tr.map(t => t.gross)), n0: mean(tr.map(t => t.net[0])), n4: mean(n4), n10: mean(tr.map(t => t.net[2])), t4: tstat(n4), h1: mean(g.h1.map(t => t.net[1])), h2: mean(g.h2.map(t => t.net[1])), hv: mean(hv), hvn: hv.length, risk: mean(tr.map(t => t.riskPct)), hold: mean(tr.map(t => t.hold)) };
    res.push(o);
    console.log(`${o.name.padEnd(11)} ${o.tf.padEnd(5)} ${String(o.n).padEnd(7)} ${(o.win * 100).toFixed(1).padEnd(6)} ${f2(o.gross)}  ${f2(o.n0)}  ${f2(o.n4)}  ${f2(o.n10)}  ${o.t4.toFixed(1).padStart(5)}  ${f2(o.h1)}  ${f2(o.h2)}  ${f2(o.hv)} (${o.hvn})   ${(o.risk * 100).toFixed(2)}  ${o.hold.toFixed(0)}`);
  }
  console.log('\n## Монета бойынша @4bps (тек net@4 > 0 болған стратегия×ТФ)');
  for (const o of res.filter(o => o.n4 > 0)) {
    const per = SYMS.map(s => { const a = rows.find(r => r.sym === s && r.tf === o.tf && r.name === o.name); return a ? `${s.replace('USDT', '')} ${f2(mean(a.tr.map(t => t.net[1])))} (${a.tr.length})` : ''; });
    console.log(`${o.name.padEnd(11)} ${o.tf.padEnd(5)} ${per.join('  ')}`);
  }
  const ok = res.filter(o => o.n4 > 0 && o.h1 > 0 && o.h2 > 0 && o.t4 > 2);
  console.log('\n## Сүзгіден өткендер (@4bps: net>0, екі жарты да >0, t>2):', ok.length ? ok.map(o => `${o.name} ${o.tf}`).join(', ') : 'жоқ');
  return res;
}
if (require.main === module) report();
module.exports = { STRATS, run, prep, series, aggregate, atr, supertrend, utbot, vwapDaily, rsi, ema };

/* ICT Signal Lab — crt.js
   CRT (Candle Range Theory): үлкен ТФ шамы (1-шам) диапазоны → 2-шам бір шетін сыпырады → кіші ТФ шамы диапазонға қайта жабылады (синхрон) →
   келесі кіші ТФ ашылуында кіру. Стоп — сыпыру экстремумы. TP1 = диапазон ортасы (50%), TP2 = қарсы шет. TP1-де 50% жабу, қалғаны BE.
   aggregate/simulate/crt — tests/research_crt.js зерттеуінің дәл логикасы (сол файл осы модульді қолданады).
   entries() — графикке және AI-ға арналған нақты уақыттағы нұсқа: соңғы (әлі жабылмаған) үлкен ТФ шамын да қарайды. Look-ahead жоқ. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.ICTCrt = factory(root.ICTEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
function aggregate(c, step, per) {
  const out = [], n = c.length, m = per / step; let i = 0;
  while (i < n) {
    const key = Math.floor(c[i].time / per) * per; let j = i;
    while (j + 1 < n && Math.floor(c[j + 1].time / per) * per === key) j++;
    if (j - i + 1 === m && c[i].time === key && c[j].time === key + per - step) {
      let hi = -Infinity, lo = Infinity; for (let q = i; q <= j; q++) { if (c[q].high > hi) hi = c[q].high; if (c[q].low < lo) lo = c[q].low; }
      out.push({ time: key, open: c[i].open, high: hi, low: lo, close: c[j].close, i0: i, i1: j });
    }
    i = j + 1;
  }
  return out;
}

/* бір сетапты LTF бойынша жүргізу: 3 шығу саясаты (R, бастапқы тәуекел бірлігінде) */
function simulate(c, i0, end, d, entry, sl, tp1, tp2) {
  const risk = Math.abs(entry - sl), r1 = Math.abs(tp1 - entry) / risk, r2 = Math.abs(tp2 - entry) / risk;
  const stop = b => d > 0 ? b.low <= sl : b.high >= sl, hit = (b, p) => d > 0 ? b.high >= p : b.low <= p, back = b => d > 0 ? b.low <= entry : b.high >= entry;
  const lastClose = d * (c[end].close - entry) / risk;
  let A = lastClose, B = lastClose, C = null, j;
  for (j = i0; j <= end; j++) { if (stop(c[j])) { A = -1; break; } if (hit(c[j], tp1)) { A = r1; break; } }
  for (j = i0; j <= end; j++) { if (stop(c[j])) { B = -1; break; } if (hit(c[j], tp2)) { B = r2; break; } }
  let j1 = -1;
  for (j = i0; j <= end; j++) { if (stop(c[j])) { C = -1; break; } if (hit(c[j], tp1)) { j1 = j; break; } }
  if (C === null) {
    if (j1 < 0) C = lastClose;
    else {
      C = 0.5 * r1 + 0.5 * lastClose;                                              // мерзім бітті
      if (hit(c[j1], tp2)) C = back(c[j1]) ? 0.5 * r1 : 0.5 * r1 + 0.5 * r2;       // TP1 мен TP2 бір шамда: entry-ге қайтқан болуы мүмкін → консервативті BE
      else for (j = j1 + 1; j <= end; j++) { if (back(c[j])) { C = 0.5 * r1; break; } if (hit(c[j], tp2)) { C = 0.5 * r1 + 0.5 * r2; break; } }
    }
  }
  return { A: A, B: B, C: C, r1: r1, r2: r2, risk: risk };
}

function crt(c, step, per, mode, o) {
  o = o || {}; const minR = o.minR === undefined ? 1 : o.minR, minRisk = o.minRisk === undefined ? 0.25 : o.minRisk, h = aggregate(c, step, per), hc = h.map(x => ({ time: x.time, open: x.open, high: x.high, low: x.low, close: x.close }));
  const atr = E.atrSeries(hc, 14), n = c.length, m = per / step, out = [];
  for (let k = 1; k < h.length; k++) {
    const p = h[k - 1], q = h[k]; if (q.time - p.time !== per || !(atr[k - 1] > 0) || p.high - p.low < minR * atr[k - 1]) continue;
    const H1 = p.high, L1 = p.low, mid = (H1 + L1) / 2;
    let d = 0, entryIdx = -1, sl = 0, endIdx = Math.min(n - 1, q.i1 + m);
    if (mode === 'htf') {
      if (q.high > H1 && q.close < H1 && q.low > L1) { d = -1; sl = q.high; } else if (q.low < L1 && q.close > L1 && q.high < H1) { d = 1; sl = q.low; } else continue;
      entryIdx = q.i1 + 1; if (entryIdx >= n || c[entryIdx].time !== q.time + per) continue;
    } else {
      let runH = -Infinity, runL = Infinity, mH = -1, mL = -1;
      for (let j = q.i0; j < q.i1; j++) {
        const b = c[j]; if (b.high > runH) { runH = b.high; mH = j; } if (b.low < runL) { runL = b.low; mL = j; }
        const upper = runH > H1, lower = runL < L1; if (upper && lower) break;
        let dd = 0; if (upper && b.close < H1) dd = -1; else if (lower && b.close > L1) dd = 1; if (!dd) continue;
        if (mode === 'mss') {
          const mi = dd < 0 ? mH : mL; if (j <= mi) continue;
          let ref = dd < 0 ? Infinity : -Infinity; for (let z = Math.max(q.i0, mi - 4); z <= mi; z++) ref = dd < 0 ? Math.min(ref, c[z].low) : Math.max(ref, c[z].high);
          if (dd < 0 ? !(b.close < ref) : !(b.close > ref)) continue;
        }
        d = dd; entryIdx = j + 1; sl = dd < 0 ? runH : runL; break;
      }
      if (!d) continue;
    }
    const entry = c[entryIdx].open, tp1 = mid, tp2 = d < 0 ? L1 : H1;
    if (d < 0 ? !(entry < sl && entry > tp1) : !(entry > sl && entry < tp1)) continue;
    if (Math.abs(entry - sl) < minRisk * atr[k - 1]) continue;       // «шаң» стоп (комиссия R-мен өлшегенде өте үлкен) алынып тасталады
    const s = simulate(c, entryIdx, endIdx, d, entry, sl, tp1, tp2);
    out.push({ t0: c[entryIdx].time, i: entryIdx, d, entry, A: s.A, B: s.B, C: s.C, r1: s.r1, r2: s.r2, riskPct: s.risk / entry });
  }
  return out;
}

/* Нақты уақыт: соңғы толмаған HTF кезеңін де 2-шам ретінде қарайды. Нәтиже — AI кандидаттары.
   { i: сигнал (reclaim) LTF шамы, dir, entry: null (келесі ашылу), sl, tp1, tp2, zone: 1-шам диапазоны } */
function entries(c, step, per, o) {
  o = o || {};
  const minR = o.minR === undefined ? 1 : o.minR, minRisk = o.minRisk === undefined ? 0.25 : o.minRisk, n = c.length, m = per / step, groups = [];
  let i = 0;
  while (i < n) {
    const key = Math.floor(c[i].time / per) * per; let j = i;
    while (j + 1 < n && Math.floor(c[j + 1].time / per) * per === key) j++;
    let hi = -Infinity, lo = Infinity; for (let q = i; q <= j; q++) { if (c[q].high > hi) hi = c[q].high; if (c[q].low < lo) lo = c[q].low; }
    groups.push({ time: key, open: c[i].open, high: hi, low: lo, close: c[j].close, i0: i, i1: j, full: j - i + 1 === m && c[i].time === key });
    i = j + 1;
  }
  const atr = E.atrSeries(groups, 14), out = [];
  for (let k = 1; k < groups.length; k++) {
    const p = groups[k - 1], q = groups[k];
    if (!p.full || q.time - p.time !== per || !(atr[k - 1] > 0) || p.high - p.low < minR * atr[k - 1]) continue;
    const H1 = p.high, L1 = p.low, mid = (H1 + L1) / 2;
    let runH = -Infinity, runL = Infinity;
    for (let j = q.i0; j <= q.i1; j++) {
      const b = c[j]; if (b.high > runH) runH = b.high; if (b.low < runL) runL = b.low;
      const upper = runH > H1, lower = runL < L1; if (upper && lower) break;
      let d = 0; if (upper && b.close < H1) d = -1; else if (lower && b.close > L1) d = 1; if (!d) continue;
      if (j === q.i1 && q.full) break;                         // 2-шамның соңғы шамы: кіру 3-шамға түседі (зерттеудегідей өткізіледі)
      const sl = d < 0 ? runH : runL, ref = b.close;
      if (d < 0 ? !(ref < sl && ref > mid) : !(ref > sl && ref < mid)) break;
      if (Math.abs(ref - sl) < minRisk * atr[k - 1]) break;
      out.push({ i: j, dir: d, entry: null, sl: sl, tp1: mid, tp2: d < 0 ? L1 : H1, valid: 1, model: 'crt', level: d < 0 ? H1 : L1, swingIdx: p.i0,
        zone: { i0: p.i0, lo: L1, hi: H1 }, crt: { H1: H1, L1: L1, mid: mid, t1: p.time, per: per } });
      break;
    }
  }
  return out;
}

return { aggregate: aggregate, simulate: simulate, crt: crt, entries: entries };
});

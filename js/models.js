/* ICT Signal Lab — models.js
   Қосымша кіру модельдері: IFVG (инверсия), Order block, Turtle soup (EQH/EQL).
   ml/models.py-дың дәл көшірмесі (parity-тест: tests/test_models_parity.py). Look-ahead жоқ.
   Нәтиже форматы detectSignals-пен бірдей: { trades, pending, opts }. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.ICTModels = factory(root.ICTEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  var RMIN = 0.35, RMAX = 4.0;

  function swings(c, k) {
    var out = {}, n = c.length;
    for (var i = 2 * k; i < n; i++) {
      var m = i - k, isH = true, isL = true;
      for (var j = 1; j <= k; j++) {
        if (!(c[m].high > c[m - j].high && c[m].high >= c[m + j].high)) isH = false;
        if (!(c[m].low < c[m - j].low && c[m].low <= c[m + j].low)) isL = false;
      }
      if (isH) (out[i] = out[i] || []).push(['H', m, c[m].high]);
      if (isL) (out[i] = out[i] || []).push(['L', m, c[m].low]);
    }
    return out;
  }
  function ok(a) { return a === a && a > 0; }

  function entriesIfvg(c, atr) {
    var cl = function (i) { return c[i].close; }, res = [], act = [];
    for (var i = 2; i < c.length; i++) {
      var a = atr[i];
      if (!ok(a)) continue;
      if (c[i].low > c[i - 2].high && c[i].low - c[i - 2].high >= 0.15 * a) act.push({ d: 1, lo: c[i - 2].high, hi: c[i].low, born: i });
      else if (c[i].high < c[i - 2].low && c[i - 2].low - c[i].high >= 0.15 * a) act.push({ d: -1, lo: c[i].high, hi: c[i - 2].low, born: i });
      var keep = [];
      for (var q = 0; q < act.length; q++) {
        var z = act[q];
        if (i - z.born > 200) continue;
        var mid = (z.lo + z.hi) / 2, risk;
        if (z.born !== i && z.d === 1 && cl(i) < z.lo) {
          risk = z.hi + 0.1 * a - mid;
          if (RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: -1, entry: mid, sl: z.hi + 0.1 * a, valid: 48, zone: { i0: z.born, lo: z.lo, hi: z.hi }, level: null });
          continue;
        }
        if (z.born !== i && z.d === -1 && cl(i) > z.hi) {
          risk = mid - (z.lo - 0.1 * a);
          if (RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: 1, entry: mid, sl: z.lo - 0.1 * a, valid: 48, zone: { i0: z.born, lo: z.lo, hi: z.hi }, level: null });
          continue;
        }
        keep.push(z);
      }
      act = keep.slice(-30);
    }
    return res;
  }

  function entriesTurtle(c, atr) {
    var sw = swings(c, 2), highs = [], lows = [], res = [], n = c.length, tol = 0.1, look = 80;
    for (var i = 0; i < n; i++) {
      (sw[i] || []).forEach(function (s) { (s[0] === 'H' ? highs : lows).push([s[1], s[2]]); });
      var a = atr[i];
      if (!ok(a) || i + 1 >= n) continue;
      highs = highs.filter(function (x) { return i - x[0] <= look; });
      lows = lows.filter(function (x) { return i - x[0] <= look; });
      var cfg = [[-1, highs], [1, lows]];
      for (var t = 0; t < 2; t++) {
        var dr = cfg[t][0], pool = cfg[t][1], lv = pool.map(function (x) { return x[1]; });
        var eq = lv.filter(function (p, j) { return lv.some(function (q, k) { return k !== j && Math.abs(p - q) <= tol * a; }); });
        if (!eq.length) continue;
        var level = dr < 0 ? Math.max.apply(null, eq) : Math.min.apply(null, eq);
        var hit = dr < 0 ? (c[i].high > level && c[i].close < level) : (c[i].low < level && c[i].close > level);
        if (!hit) continue;
        var sl = dr < 0 ? c[i].high + 0.1 * a : c[i].low - 0.1 * a, risk = Math.abs(c[i].close - sl);
        if (RMIN * a <= risk && risk <= RMAX * a) {
          var first = pool.filter(function (x) { return Math.abs(x[1] - level) <= tol * a; })[0];
          res.push({ i: i, dir: dr, entry: null, sl: sl, valid: 1, zone: null, level: level, swingIdx: first ? first[0] : i });
          if (dr < 0) highs = highs.filter(function (x) { return x[1] < level - tol * a; });
          else lows = lows.filter(function (x) { return x[1] > level + tol * a; });
          break;
        }
      }
    }
    return res;
  }

  function entriesOb(c, atr) {
    var sw = swings(c, 2), hi = [], lo = [], res = [];
    for (var i = 0; i < c.length; i++) {
      (sw[i] || []).forEach(function (s) { (s[0] === 'H' ? hi : lo).push(s[2]); });
      hi = hi.slice(-3); lo = lo.slice(-3);
      var a = atr[i];
      if (!ok(a) || i < 6) continue;
      var body = c[i].close - c[i].open, j, mid, sl, zl, zh;
      if (body >= a && hi.length && c[i].close > Math.max.apply(null, hi)) {
        for (j = i - 1; j > Math.max(i - 6, 0); j--) if (c[j].close < c[j].open) break;
        if (j > Math.max(i - 6, 0)) {
          zl = c[j].low; zh = c[j].high; mid = (zl + zh) / 2; sl = zl - 0.1 * a;
          if (RMIN * a <= mid - sl && mid - sl <= RMAX * a && c[i].close > mid) res.push({ i: i, dir: 1, entry: mid, sl: sl, valid: 48, zone: { i0: j, lo: zl, hi: zh }, level: null });
        }
        hi = [];
      } else if (-body >= a && lo.length && c[i].close < Math.min.apply(null, lo)) {
        for (j = i - 1; j > Math.max(i - 6, 0); j--) if (c[j].close > c[j].open) break;
        if (j > Math.max(i - 6, 0)) {
          zl = c[j].low; zh = c[j].high; mid = (zl + zh) / 2; sl = zh + 0.1 * a;
          if (RMIN * a <= sl - mid && sl - mid <= RMAX * a && c[i].close < mid) res.push({ i: i, dir: -1, entry: mid, sl: sl, valid: 48, zone: { i0: j, lo: zl, hi: zh }, level: null });
        }
        lo = [];
      }
    }
    return res;
  }


  /* BPR (Balanced Price Range): қарама-қарсы екі FVG-дің қиылысы. Аймақ = тек қиылысу, кіру — оның ортасы (лимит). */
  function entriesBpr(c, atr) {
    var res = [], act = [];
    for (var i = 2; i < c.length; i++) {
      var a = atr[i]; if (!ok(a)) continue;
      var nf = null;
      if (c[i].low > c[i - 2].high && c[i].low - c[i - 2].high >= 0.15 * a) nf = { d: 1, lo: c[i - 2].high, hi: c[i].low, born: i };
      else if (c[i].high < c[i - 2].low && c[i - 2].low - c[i].high >= 0.15 * a) nf = { d: -1, lo: c[i].high, hi: c[i - 2].low, born: i };
      if (nf) {
        for (var q = act.length - 1; q >= 0; q--) {
          var z = act[q];
          if (z.d !== -nf.d || i - z.born > 40) continue;
          var lo = Math.max(z.lo, nf.lo), hi = Math.min(z.hi, nf.hi);
          if (hi - lo < 0.1 * a) continue;
          var mid = (lo + hi) / 2, sl = nf.d > 0 ? Math.min(z.lo, nf.lo) - 0.1 * a : Math.max(z.hi, nf.hi) + 0.1 * a, risk = Math.abs(mid - sl);
          if (RMIN * a <= risk && risk <= RMAX * a) {
            res.push({ i: i, dir: nf.d, entry: mid, sl: sl, valid: 48, zone: { i0: z.born - 2, lo: lo, hi: hi }, level: null });
            act.splice(q, 1);
            break;
          }
        }
        act.push(nf);
      }
      act = act.filter(function (z) { return i - z.born <= 60; }).slice(-30);
    }
    return res;
  }

  /* Нью-Йорк уақытындағы сағат (жазғы/қысқы уақытты ескереді) */
  function nyHour(t) {
    var y = new Date(t * 1000).getUTCFullYear();
    function nthSun(m, n) { var f = new Date(Date.UTC(y, m, 1)).getUTCDay(); return 1 + ((7 - f) % 7) + 7 * (n - 1); }
    var s = Date.UTC(y, 2, nthSun(2, 2), 7) / 1000, e = Date.UTC(y, 10, nthSun(10, 1), 6) / 1000;
    var off = t >= s && t < e ? -4 : -5;
    return Math.floor((((t + off * 3600) % 86400) + 86400) % 86400 / 3600);
  }

  /* Silver Bullet: NY 03–04, 10–11, 14–15 терезесінде ликвидтік sweep-тен кейінгі displacement FVG-сі; кіру — FVG ортасы, стоп — sweep артында */
  function entriesSb(c, atr) {
    var sw = swings(c, 2), highs = [], lows = [], res = [], n = c.length;
    if (n < 3 || c[2].time - c[1].time > 3600) return res;          // тек ≤1h
    for (var i = 0; i < n; i++) {
      (sw[i] || []).forEach(function (s) { (s[0] === 'H' ? highs : lows).push([s[1], s[2]]); });
      highs = highs.filter(function (x) { return i - x[0] <= 40; }); lows = lows.filter(function (x) { return i - x[0] <= 40; });
      var a = atr[i]; if (i < 3 || !ok(a)) continue;
      var h = nyHour(c[i].time); if (h !== 3 && h !== 10 && h !== 14) continue;
      var up = c[i].low > c[i - 2].high && c[i].low - c[i - 2].high >= 0.15 * a, dn = c[i].high < c[i - 2].low && c[i - 2].low - c[i].high >= 0.15 * a;
      if (!up && !dn) continue;
      if (Math.abs(c[i - 1].close - c[i - 1].open) < 0.8 * a) continue;            // displacement
      var d = up ? 1 : -1, pool = d > 0 ? lows : highs, best = null, j, m;
      for (var q = pool.length - 1; q >= 0 && !best; q--) {
        var L = pool[q];
        for (j = L[0] + 1; j < i; j++) if (d > 0 ? c[j].low < L[1] : c[j].high > L[1]) { best = { sweep: j, level: L[1], idx: L[0] }; break; }
      }
      if (!best) continue;
      var ext = d > 0 ? Infinity : -Infinity;
      for (m = best.sweep; m <= i; m++) ext = d > 0 ? Math.min(ext, c[m].low) : Math.max(ext, c[m].high);
      var lo = up ? c[i - 2].high : c[i].high, hi = up ? c[i].low : c[i - 2].low, mid = (lo + hi) / 2;
      var sl = d > 0 ? ext - 0.1 * a : ext + 0.1 * a, risk = Math.abs(mid - sl);
      if (RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: d, entry: mid, sl: sl, valid: 24, zone: { i0: i - 2, lo: lo, hi: hi }, level: best.level, swingIdx: best.idx, sweepIdx: best.sweep });
    }
    return res;
  }

  /* Malaysian SnR: A-level (жабылу бағасының шыңы) / V-level (аңғары). Level — сызықтық (close) графиктің бұрылысы, фитильсіз.
     Fresh: түзілгеннен кейін ешбір фитиль тиген жоқ. Дене деңгейді кессе — қайта fresh. Деңгей шам жабылғанда (m+1) ғана белгілі. */
  var SNR_AGE = 600, SNR_K = 3;
  function snrLevels(c) {
    var n = c.length, all = [], act = [], i, q;
    for (i = 1; i < n; i++) {
      for (q = 0; q < act.length; q++) {            // i шамы бұрынғы деңгейлерге тиді ме
        var L = act[q];
        if (i <= L.born) continue;
        var bodyCross = Math.min(c[i].open, c[i].close) < L.p && L.p < Math.max(c[i].open, c[i].close);
        var touch = c[i].low <= L.p && L.p <= c[i].high;
        if (bodyCross) { if (!L.state) { L.ev.push([i, true]); L.state = true; } }
        else if (touch && L.state) { L.ev.push([i, false]); L.state = false; }
      }
      act = act.filter(function (x) { return i - x.born <= SNR_AGE; });
      var m = i - SNR_K;
      if (m >= SNR_K) {                              // m — жабылу бойынша ±SNR_K шамдағы шың/аңғар
        var isA = true, isV = true, j;
        for (j = 1; j <= SNR_K; j++) {
          if (!(c[m].close > c[m - j].close && c[m].close >= c[m + j].close)) isA = false;
          if (!(c[m].close < c[m - j].close && c[m].close <= c[m + j].close)) isV = false;
        }
        if (isA) { var a = { kind: 'A', p: c[m].close, at: m, born: i, ev: [], state: true }; all.push(a); act.push(a); }
        if (isV) { var v = { kind: 'V', p: c[m].close, at: m, born: i, ev: [], state: true }; all.push(v); act.push(v); }
      }
    }
    return all;
  }
  /* i шамы ашылғанда (i-1 дейінгі мәлімет) деңгей fresh па */
  function snrFresh(L, i) {
    if (i <= L.born) return false;
    var st = true;
    for (var k = 0; k < L.ev.length && L.ev[k][0] < i; k++) st = L.ev[k][1];
    return st;
  }
  /* Реакция: fresh V-ға фитильмен тиіп, үстінде жабылды → long; fresh A-ға тиіп, астында жабылды → short. Кіру — келесі шам ашылуында. */
  function entriesSnr(c, atr) {
    var lv = snrLevels(c), res = [], n = c.length, byBorn = {};
    lv.forEach(function (L) { (byBorn[L.born] = byBorn[L.born] || []).push(L); });
    var act = [];
    for (var i = 0; i < n; i++) {
      var a = atr[i];
      act = act.filter(function (x) { return i - x.born <= SNR_AGE; });
      if (ok(a) && i + 1 < n) {
        for (var q = 0; q < act.length; q++) {
          var L = act[q];
          if (!snrFresh(L, i)) continue;
          var d = 0;
          if (L.kind === 'V' && c[i].low <= L.p && c[i].close > L.p) d = 1;
          else if (L.kind === 'A' && c[i].high >= L.p && c[i].close < L.p) d = -1;
          if (!d) continue;
          var sl = d > 0 ? Math.min(c[i].low, L.p) - 0.1 * a : Math.max(c[i].high, L.p) + 0.1 * a, risk = Math.abs(c[i].close - sl);
          if (RMIN * a <= risk && risk <= RMAX * a) { res.push({ i: i, dir: d, entry: null, sl: sl, valid: 1, zone: null, level: L.p, swingIdx: L.at }); break; }
        }
      }
      (byBorn[i] || []).forEach(function (L) { act.push(L); });
    }
    return res;
  }

  /* ---- Құрылым: BOS / CHoCH (swing k, шам ЖАБЫЛУЫ бойынша) ---- */
  function structure(c, k) {
    k = k || 2;
    var sw = swings(c, k), n = c.length, lastH = null, lastL = null, trend = 0, ev = [];
    for (var i = 0; i < n; i++) {
      (sw[i] || []).forEach(function (q) { if (q[0] === 'H') lastH = { idx: q[1], p: q[2], broken: false }; else lastL = { idx: q[1], p: q[2], broken: false }; });
      if (lastH && !lastH.broken && c[i].close > lastH.p) { ev.push({ i: i, type: trend >= 0 ? 'BOS' : 'CHOCH', dir: 1, ref: lastH, other: lastL }); lastH.broken = true; trend = 1; }
      else if (lastL && !lastL.broken && c[i].close < lastL.p) { ev.push({ i: i, type: trend <= 0 ? 'BOS' : 'CHOCH', dir: -1, ref: lastL, other: lastH }); lastL.broken = true; trend = -1; }
    }
    return ev;
  }
  function extreme(c, a, b, hi) { var v = hi ? -Infinity : Infinity; for (var j = a; j <= b; j++) v = hi ? Math.max(v, c[j].high) : Math.min(v, c[j].low); return v; }

  /* CHoCH: бағыт ауысуы. Кіру — бұзушы аяқтың 0.618 қайта қайтуы, стоп — аяқтың бастауы артында */
  function entriesChoch(c, atr) {
    var ev = structure(c, 2), res = [];
    ev.forEach(function (e) {
      if (e.type !== 'CHOCH' || !e.other) return;
      var i = e.i, a = atr[i]; if (!ok(a)) return;
      var d = e.dir, entry, sl, lo, hi, zl, zh;
      if (d < 0) { hi = Math.max(e.other.p, extreme(c, e.other.idx, i, true)); lo = extreme(c, e.ref.idx, i, false); entry = lo + 0.618 * (hi - lo); sl = hi + 0.1 * a; zl = lo + 0.5 * (hi - lo); zh = lo + 0.79 * (hi - lo); if (!(entry > c[i].close)) return; }
      else { lo = Math.min(e.other.p, extreme(c, e.other.idx, i, false)); hi = extreme(c, e.ref.idx, i, true); entry = hi - 0.618 * (hi - lo); sl = lo - 0.1 * a; zl = hi - 0.79 * (hi - lo); zh = hi - 0.5 * (hi - lo); if (!(entry < c[i].close)) return; }
      var risk = Math.abs(entry - sl);
      if (RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: d, entry: entry, sl: sl, valid: 36, zone: { i0: e.ref.idx, lo: zl, hi: zh }, level: e.ref.p, swingIdx: e.other.idx, sweepIdx: i });
    });
    return res;
  }
  /* BOS: тренд жалғасы. Кіру — импульстің 0.5 қайта қайтуы, стоп — импульс бастауы артында */
  function entriesBos(c, atr) {
    var ev = structure(c, 2), res = [];
    ev.forEach(function (e) {
      if (e.type !== 'BOS' || !e.other) return;
      var i = e.i, a = atr[i]; if (!ok(a)) return;
      var d = e.dir, entry, sl, lo, hi, zl, zh;
      if (d > 0) { lo = e.other.p; hi = extreme(c, e.other.idx, i, true); if (!(hi > lo)) return; entry = hi - 0.5 * (hi - lo); sl = lo - 0.1 * a; zl = hi - 0.62 * (hi - lo); zh = hi - 0.38 * (hi - lo); if (!(entry < c[i].close)) return; }
      else { hi = e.other.p; lo = extreme(c, e.other.idx, i, false); if (!(hi > lo)) return; entry = lo + 0.5 * (hi - lo); sl = hi + 0.1 * a; zl = lo + 0.38 * (hi - lo); zh = lo + 0.62 * (hi - lo); if (!(entry > c[i].close)) return; }
      var risk = Math.abs(entry - sl);
      if (RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: d, entry: entry, sl: sl, valid: 36, zone: { i0: e.other.idx, lo: zl, hi: zh }, level: e.ref.p, swingIdx: e.other.idx, sweepIdx: i });
    });
    return res;
  }

  /* Fib 141–161 бұрылыс аймағы: A→B импульс, C — қайта қайту (38–79%), D аймағы = C-дан 1.414–1.618·AB (AB=CD кеңеюі).
     Аймаққа тиіп, одан жоғары/төмен жабылса — бұрылыс (келесі шам ашылуында кіру), стоп — аймақ артында. */
  function entriesFz(c, atr, ka, kb) {
    ka = ka || 1.414; kb = kb || 1.618;
    var sw = swings(c, 3), piv = [], res = [], n = c.length, act = null, i, i2;
    function push(t, idx, p) {
      var l = piv[piv.length - 1];
      if (l && l.t === t) { if ((t === 'H' && p > l.p) || (t === 'L' && p < l.p)) piv[piv.length - 1] = { t: t, idx: idx, p: p }; return; }
      piv.push({ t: t, idx: idx, p: p });
    }
    for (i = 0; i < n; i++) {
      var changed = false;
      (sw[i] || []).forEach(function (q) { push(q[0], q[1], q[2]); changed = true; });
      if (changed && piv.length >= 3) {
        var A = piv[piv.length - 3], B = piv[piv.length - 2], C = piv[piv.length - 1], ab, r;
        act = null;
        if (A.t === 'H' && C.t === 'H') { ab = A.p - B.p; r = (C.p - B.p) / ab; if (ab > 0 && r >= 0.382 && r <= 0.786) act = { d: 1, zh: C.p - ka * ab, zl: C.p - kb * ab, born: i }; }
        else if (A.t === 'L' && C.t === 'L') { ab = B.p - A.p; r = (B.p - C.p) / ab; if (ab > 0 && r >= 0.382 && r <= 0.786) act = { d: -1, zl: C.p + ka * ab, zh: C.p + kb * ab, born: i }; }
      }
      var a = atr[i];
      if (act && ok(a) && i + 1 < n && i > act.born) {
        if (i - act.born > 80) act = null;
        else if (act.d > 0) {
          if (c[i].close < act.zl) act = null;
          else if (c[i].low <= act.zh && c[i].close > act.zh) {
            var sl = Math.min(c[i].low, act.zl) - 0.1 * a, risk = Math.abs(c[i].close - sl);
            if (RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: 1, entry: null, sl: sl, valid: 1, zone: null, level: act.zh, swingIdx: act.born });
            act = null;
          }
        } else {
          if (c[i].close > act.zh) act = null;
          else if (c[i].high >= act.zl && c[i].close < act.zl) {
            var sl2 = Math.max(c[i].high, act.zh) + 0.1 * a, risk2 = Math.abs(c[i].close - sl2);
            if (RMIN * a <= risk2 && risk2 <= RMAX * a) res.push({ i: i, dir: -1, entry: null, sl: sl2, valid: 1, zone: null, level: act.zl, swingIdx: act.born });
            act = null;
          }
        }
      }
    }
    return res;
  }


  /* ---- Displacement: күшті импульс шамы (дене ≥1.5 ATR, ≥65% диапазон) алдыңғы 10 шамның экстремумын бұзып, FVG қалдырады.
     Кіру: FVG ортасына (CE) лимит, стоп импульс басталған шамның арғы жағында. Сигнал i шамы жабылғанда белгілі. */
  function entriesDisp(c, atr) {
    var res = [], n = c.length, i, j;
    for (i = 12; i < n; i++) {
      var m = i - 1, a = atr[i - 2];
      if (!ok(a)) continue;
      var body = Math.abs(c[m].close - c[m].open), rng = c[m].high - c[m].low;
      if (!(rng > 0) || body < 1.5 * a || body / rng < 0.65) continue;
      var up = c[m].close > c[m].open, ext, lo, hi, mid, sl, risk;
      if (up && c[i].low > c[i - 2].high) {
        ext = -Infinity; for (j = m - 10; j < m; j++) if (c[j].high > ext) ext = c[j].high;
        if (c[m].close <= ext) continue;
        lo = c[i - 2].high; hi = c[i].low; mid = (lo + hi) / 2; sl = c[i - 2].low - 0.1 * a; risk = mid - sl;
        if (hi - lo >= 0.1 * a && RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: 1, entry: mid, sl: sl, valid: 24, zone: { i0: i - 2, lo: lo, hi: hi }, level: null });
      } else if (!up && c[i].high < c[i - 2].low) {
        ext = Infinity; for (j = m - 10; j < m; j++) if (c[j].low < ext) ext = c[j].low;
        if (c[m].close >= ext) continue;
        lo = c[i].high; hi = c[i - 2].low; mid = (lo + hi) / 2; sl = c[i - 2].high + 0.1 * a; risk = sl - mid;
        if (hi - lo >= 0.1 * a && RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: -1, entry: mid, sl: sl, valid: 24, zone: { i0: i - 2, lo: lo, hi: hi }, level: null });
      }
    }
    return res;
  }

  /* ---- Engulfing (жұтып қою): дене ≥0.8 ATR, алдыңғы шамның денесін жауып, соңғы 20 шамның экстремумын sweep жасаған (ликвидтіктен кейінгі бұрылыс).
     Кіру: келесі шам ашылуында (market), стоп engulfing экстремумының арғы жағында. */
  function engulfDir(c, atr, i) {
    var a = atr[i]; if (i < 1 || !ok(a)) return 0;
    var p = c[i - 1], q = c[i];
    if (Math.abs(q.close - q.open) < 0.8 * a) return 0;
    if (p.close < p.open && q.close > q.open && q.close >= p.open && q.open <= p.close) return 1;
    if (p.close > p.open && q.close < q.open && q.close <= p.open && q.open >= p.close) return -1;
    return 0;
  }
  function entriesEngulf(c, atr) {
    var res = [], n = c.length, i, j;
    for (i = 22; i < n - 1; i++) {
      var d = engulfDir(c, atr, i), a = atr[i];
      if (!d) continue;
      var q = c[i], p = c[i - 1], ext, sl, risk;
      if (d > 0) {
        ext = Infinity; for (j = i - 21; j <= i - 2; j++) if (c[j].low < ext) ext = c[j].low;
        var lo = Math.min(q.low, p.low); if (lo >= ext) continue;
        sl = lo - 0.1 * a; risk = q.close - sl;
        if (RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: 1, entry: null, sl: sl, valid: 1, zone: null, level: ext, sweepIdx: i });
      } else {
        ext = -Infinity; for (j = i - 21; j <= i - 2; j++) if (c[j].high > ext) ext = c[j].high;
        var hi = Math.max(q.high, p.high); if (hi <= ext) continue;
        sl = hi + 0.1 * a; risk = sl - q.close;
        if (RMIN * a <= risk && risk <= RMAX * a) res.push({ i: i, dir: -1, entry: null, sl: sl, valid: 1, zone: null, level: ext, sweepIdx: i });
      }
    }
    return res;
  }

  /* ---- Белгілер (тегтер) үшін: displacement / engulfing бағыты әр шамда ---- */
  function dispDirs(c, atr) {
    var out = new Array(c.length), i;
    for (i = 0; i < c.length; i++) {
      var a = atr[i > 0 ? i - 1 : 0], b = c[i], body = Math.abs(b.close - b.open), rng = b.high - b.low;
      out[i] = (i > 0 && ok(a) && rng > 0 && body >= 1.5 * a && body / rng >= 0.65) ? (b.close > b.open ? 1 : -1) : 0;
    }
    return out;
  }
  function engulfDirs(c, atr) { var out = new Array(c.length), i; for (i = 0; i < c.length; i++) out[i] = engulfDir(c, atr, i); return out; }

  /* ---- Imbalance аймақтары: FVG (3 шам, ≥0.15 ATR) және Volume Imbalance (дене-дене саңылау, қабықтар жабысқан).
     dead — аймақ алғаш рет жабылу бағасымен толық «өтілген» шам индексі (null = әлі тірі). Қолданғанда тек dead>i тексеріледі, болашақ ақпарат жоқ. */
  function imbZones(c, atr) {
    var zs = [], n = c.length, i, k;
    for (i = 2; i < n; i++) {
      var a = atr[i]; if (!ok(a)) continue;
      if (c[i].low > c[i - 2].high && c[i].low - c[i - 2].high >= 0.15 * a) zs.push({ d: 1, lo: c[i - 2].high, hi: c[i].low, born: i, kind: 'fvg' });
      else if (c[i].high < c[i - 2].low && c[i - 2].low - c[i].high >= 0.15 * a) zs.push({ d: -1, lo: c[i].high, hi: c[i - 2].low, born: i, kind: 'fvg' });
      var pb = Math.max(c[i - 1].open, c[i - 1].close), pt = Math.min(c[i - 1].open, c[i - 1].close), qb = Math.max(c[i].open, c[i].close), qt = Math.min(c[i].open, c[i].close);
      if (qt > pb && c[i].low <= c[i - 1].high && qt - pb >= 0.1 * a) zs.push({ d: 1, lo: pb, hi: qt, born: i, kind: 'vi' });
      else if (qb < pt && c[i].high >= c[i - 1].low && pt - qb >= 0.1 * a) zs.push({ d: -1, lo: qb, hi: pt, born: i, kind: 'vi' });
    }
    zs.forEach(function (z) {
      z.dead = null;
      for (k = z.born + 1; k < n; k++) { if ((z.d > 0 && c[k].close < z.lo) || (z.d < 0 && c[k].close > z.hi)) { z.dead = k; break; } }
    });
    return zs;
  }

  /* ---- Алдыңғы күн профилі: TPO (уақыт×баға) немесе көлем профилі → POC, VAH, VAL (70% құнды аймақ). Тек жабылған алдыңғы күн. ---- */
  function profileLevels(c, mode) {
    var n = c.length, days = [], map = {}, i, b;
    for (i = 0; i < n; i++) { var d = Math.floor(c[i].time / 86400); if (map[d] === undefined) { map[d] = days.length; days.push({ d: d, idx: [] }); } days[map[d]].idx.push(i); }
    var prof = days.map(function (D) {
      var hi = -Infinity, lo = Infinity, j;
      D.idx.forEach(function (k) { if (c[k].high > hi) hi = c[k].high; if (c[k].low < lo) lo = c[k].low; });
      if (!(hi > lo)) return null;
      var NB = 48, st = (hi - lo) / NB, w = new Array(NB).fill(0);
      D.idx.forEach(function (k) {
        var b0 = Math.max(0, Math.floor((c[k].low - lo) / st)), b1 = Math.min(NB - 1, Math.floor((c[k].high - lo) / st)), cntb = b1 - b0 + 1;
        for (j = b0; j <= b1; j++) w[j] += mode === 'tpo' ? 1 : (c[k].volume || 0) / cntb;
      });
      var tot = w.reduce(function (x, y) { return x + y; }, 0); if (!(tot > 0)) return null;
      var poc = 0; for (j = 1; j < NB; j++) if (w[j] > w[poc]) poc = j;
      var l = poc, h = poc, acc = w[poc];
      while (acc < 0.7 * tot && (l > 0 || h < NB - 1)) {
        var up = h < NB - 1 ? w[h + 1] : -1, dn = l > 0 ? w[l - 1] : -1;
        if (up >= dn) { h++; acc += w[h]; } else { l--; acc += w[l]; }
      }
      return { poc: lo + (poc + 0.5) * st, vah: lo + (h + 1) * st, val: lo + l * st };
    });
    var out = new Array(n);
    for (i = 0; i < n; i++) {
      var di = map[Math.floor(c[i].time / 86400)], pj = di - 1;
      out[i] = pj >= 0 && prof[pj] ? prof[pj] : null;
    }
    return out;
  }

  /* ---- Мультитаймфрейм құрылымы: жоғары ТФ шамдары (тек ЖАБЫЛҒАН) бойынша тренд: 2 соңғы биіктік пен төмендік бірге өседі/түседі ---- */
  function htfTrend(c, sec) {
    var n = c.length, out = new Array(n), h = [], closedAt = new Array(n), i, bs = 3600;
    var d = []; for (i = 1; i < Math.min(n, 200); i++) d.push(c[i].time - c[i - 1].time); d.sort(function (x, y) { return x - y; }); if (d.length) bs = d[d.length >> 1];
    var cur = -1;
    for (i = 0; i < n; i++) {
      var b = Math.floor(c[i].time / sec) * sec;
      if (!h.length || h[h.length - 1].b !== b) h.push({ b: b, time: b, open: c[i].open, high: c[i].high, low: c[i].low, close: c[i].close, volume: 0 });
      else { var x = h[h.length - 1]; x.high = Math.max(x.high, c[i].high); x.low = Math.min(x.low, c[i].low); x.close = c[i].close; }
      closedAt[i] = c[i].time + bs >= b + sec ? h.length - 1 : h.length - 2;
    }
    var sw = swings(h, 2), highs = [], lows = [], tr = new Array(h.length);
    for (i = 0; i < h.length; i++) {
      (sw[i] || []).forEach(function (q) { (q[0] === 'H' ? highs : lows).push(q[2]); });
      var H = highs.length, L = lows.length;
      tr[i] = H >= 2 && L >= 2 ? (highs[H - 1] > highs[H - 2] && lows[L - 1] > lows[L - 2] ? 1 : highs[H - 1] < highs[H - 2] && lows[L - 1] < lows[L - 2] ? -1 : 0) : 0;
    }
    for (i = 0; i < n; i++) out[i] = closedAt[i] >= 0 ? tr[closedAt[i]] : 0;
    return out;
  }

  /* ---- SMT: екі корреляцияланған актив (BTC/ETH). Соңғы N шамда тек біреуі жаңа экстремум жасады → дивергенция ---- */
  function smtFlags(c, ref, N) {
    N = N || 24;
    var n = c.length, bull = new Array(n), bear = new Array(n), idx = {}, i, j;
    for (j = 0; j < ref.length; j++) idx[ref[j].time] = j;
    for (i = 0; i < n; i++) {
      bull[i] = bear[i] = false;
      j = idx[c[i].time];
      if (j === undefined || i < 2 * N || j < 2 * N) continue;
      if (ref[j - 2 * N + 1].time !== c[i - 2 * N + 1].time) continue;
      var cl = extreme(c, i - N + 1, i, false), cp = extreme(c, i - 2 * N + 1, i - N, false), rl = extreme(ref, j - N + 1, j, false), rp = extreme(ref, j - 2 * N + 1, j - N, false);
      var ch = extreme(c, i - N + 1, i, true), chp = extreme(c, i - 2 * N + 1, i - N, true), rh = extreme(ref, j - N + 1, j, true), rhp = extreme(ref, j - 2 * N + 1, j - N, true);
      bull[i] = (cl < cp) !== (rl < rp);
      bear[i] = (ch > chp) !== (rh > rhp);
    }
    return { bull: bull, bear: bear };
  }

  /* ---- AMD / PO3: Азия диапазоны (00–07 UTC) sweep болып, қайта ішке жабылды (07–16 UTC) ---- */
  function amdFlags(c) {
    var n = c.length, bull = new Array(n), bear = new Array(n), day = -1, aH = -Infinity, aL = Infinity, cnt = 0, i, j;
    for (i = 0; i < n; i++) {
      bull[i] = bear[i] = false;
      var d = Math.floor(c[i].time / 86400), h = Math.floor((c[i].time % 86400) / 3600);
      if (d !== day) { day = d; aH = -Infinity; aL = Infinity; cnt = 0; }
      if (h < 7) { aH = Math.max(aH, c[i].high); aL = Math.min(aL, c[i].low); cnt++; continue; }
      if (h >= 16 || cnt < 4) continue;
      for (j = Math.max(0, i - 16); j <= i; j++) {
        if (Math.floor(c[j].time / 86400) !== d || Math.floor((c[j].time % 86400) / 3600) < 7) continue;
        if (c[j].low < aL && c[i].close > aL) bull[i] = true;
        if (c[j].high > aH && c[i].close < aH) bear[i] = true;
      }
    }
    return { bull: bull, bear: bear };
  }

  var NAMES = { ifvg: 'IFVG', ob: 'OB', turtle: 'Turtle', ict: 'ICT', bpr: 'BPR', sb: 'SilverBullet', snr: 'MSNR', choch: 'CHoCH', bos: 'BOS', fz: 'Fib141-161', disp: 'Displacement', engulf: 'Engulfing' };

  function simulate(c, ents, atr, rr, model) {
    var n = c.length, free = -1, trades = [], pending = [], maxHold = 96, id = 1;
    ents.sort(function (x, y) { return x.i - y.i; });
    ents.forEach(function (e) {
      var i = e.i;
      if (i <= free) return;
      var d = e.dir, sl = e.sl, fill = null, entry, risk, tp, j, rrE = e.rr || rr;
      if (e.entry === null) {
        if (i + 1 >= n) return;
        fill = i + 1; entry = c[fill].open;
        if ((d > 0 && entry <= sl) || (d < 0 && entry >= sl)) return;
      } else {
        entry = e.entry; risk = Math.abs(entry - sl); tp = entry + d * rrE * risk;
        var cancelled = false;
        for (j = i + 1; j < Math.min(i + 1 + e.valid, n); j++) {
          if ((d > 0 && c[j].low <= entry) || (d < 0 && c[j].high >= entry)) { fill = j; break; }
          if ((d > 0 && c[j].high >= tp) || (d < 0 && c[j].low <= tp)) { cancelled = true; break; }
        }
        if (fill === null) {
          if (!cancelled && i + 1 + e.valid > n) pending.push(build(e, atr, rrE, e.model || model, id++, entry, sl, tp, risk, null, null, null, 'pending', null));
          return;
        }
      }
      risk = Math.abs(entry - sl); tp = entry + d * rrE * risk;
      var r = null, ex = null, px = null, status = null, last = Math.min(fill + maxHold, n);
      for (j = fill; j < last; j++) {
        var hitSl = d > 0 ? c[j].low <= sl : c[j].high >= sl;
        var hitTp = d > 0 ? c[j].high >= tp : c[j].low <= tp;
        if (hitSl) { r = -1; ex = j; px = sl; status = 'loss'; break; }
        if (hitTp && !(j === fill && e.entry !== null)) { r = rrE; ex = j; px = tp; status = 'win'; break; }
      }
      if (ex === null) {
        if (fill + maxHold > n) { status = 'open'; ex = null; free = n; }
        else { j = last - 1; ex = j; px = c[j].close; r = d * (px - entry) / risk; status = 'timeout'; }
      }
      if (ex !== null) free = ex;
      trades.push(build(e, atr, rrE, e.model || model, id++, entry, sl, tp, risk, fill, ex, px, status, r));
    });
    return { trades: trades, pending: pending };
  }

  function build(e, atr, rr, model, id, entry, sl, tp, risk, fill, ex, px, status, r) {
    var a = atr[e.i], z = e.zone;
    return {
      id: id, model: model, modelName: NAMES[model] || model, dir: e.dir > 0 ? 'long' : 'short', status: status,
      createdIdx: e.i, fillIdx: fill, exitIdx: ex, exitPrice: px, entry: entry, sl: sl, tp: tp, rr: rr, risk: risk, atrAt: a, r: r,
      swingIdx: z ? z.i0 : (e.swingIdx !== undefined ? e.swingIdx : e.i), sweepIdx: e.sweepIdx !== undefined ? e.sweepIdx : e.i, level: e.level,
      fvg: z ? { i0: z.i0, i1: e.i, lo: z.lo, hi: z.hi, size: z.hi - z.lo } : null,
      score: null, feats: { fvgAtr: z ? (z.hi - z.lo) / a : 0, depthAtr: 0, trend: 0.5 }
    };
  }

  function detect(candles, model, opts) {
    var rr = (opts && opts.rr) || 2, atr = E.atrSeries(candles, 14);
    var fn = model === 'ifvg' ? entriesIfvg : model === 'ob' ? entriesOb : model === 'bpr' ? entriesBpr : model === 'sb' ? entriesSb : model === 'snr' ? entriesSnr : model === 'choch' ? entriesChoch : model === 'bos' ? entriesBos : model === 'fz' ? entriesFz : model === 'disp' ? entriesDisp : model === 'engulf' ? entriesEngulf : entriesTurtle;
    var out = simulate(candles, fn(candles, atr), atr, rr, model);
    out.opts = { retraceWindow: 48, rr: rr };
    return out;
  }

  return { simulate: simulate, swings: swings, detect: detect, entriesIfvg: entriesIfvg, entriesTurtle: entriesTurtle, entriesOb: entriesOb, entriesBpr: entriesBpr, entriesSb: entriesSb, entriesSnr: entriesSnr, snrLevels: snrLevels, snrFresh: snrFresh, nyHour: nyHour, structure: structure, entriesChoch: entriesChoch, entriesBos: entriesBos, entriesFz: entriesFz, entriesDisp: entriesDisp, entriesEngulf: entriesEngulf, dispDirs: dispDirs, engulfDirs: engulfDirs, imbZones: imbZones, profileLevels: profileLevels, htfTrend: htfTrend, smtFlags: smtFlags, amdFlags: amdFlags, NAMES: NAMES };
});

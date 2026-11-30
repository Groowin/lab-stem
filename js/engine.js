/* ICT Signal Lab — engine.js
   Таза функциялар: дерек оқу, демо шам жасау, сигнал іздеу, статистика.
   Браузерде window.ICTEngine, Node-та require() арқылы жұмыс істейді.

   Сигнал логикасы (ережеге негізделген, ML жоқ):
     1. Swing high/low табу (k шамнан кейін расталады).
     2. Liquidity sweep: баға swing деңгейін фитилімен бұзып, денесімен қайта кіреді.
     3. MSS: sweep-тен кейін қарсы swing денемен бұзылады.
     4. Displacement ішіндегі ең үлкен FVG табылады.
     5. Лимит ордер FVG ортасына (CE) қойылады, SL sweep экстремумынан тыс.
   Барлық шешім тек сол сәтке дейінгі шамдарға сүйенеді (look-ahead жоқ). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ICTEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var clamp = function (x, a, b) { return Math.min(b, Math.max(a, x)); };

  /* ---------- кездейсоқ сан (демо үшін, seed тұрақты) ---------- */
  function mulberry32(seed) {
    var a = seed | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function randn(rnd) {
    var u = 0, v = 0;
    while (u === 0) u = rnd();
    while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /* ---------- демо шамдар ---------- */
  function makeDemoCandles(opts) {
    var o = Object.assign({ seed: 7, n: 2600, step: 900, start: Date.UTC(2026, 8, 1) / 1000, price: 92000, drift: 0.00008 }, opts || {});
    var rnd = mulberry32(o.seed);
    var out = [];
    var p = o.price, drift = 0, left = 0, volMul = 1;
    var r1 = function (x) { return Math.round(x * 10) / 10; };
    for (var i = 0; i < o.n; i++) {
      if (left <= 0) {
        left = 50 + Math.floor(rnd() * 160);
        var r = rnd();
        drift = r < 0.35 ? o.drift : r < 0.7 ? -o.drift : 0; // өсу, құлау, диапазон
        volMul = 0.7 + rnd() * 0.9;
      }
      left--;
      var t = o.start + i * o.step;
      var hour = new Date(t * 1000).getUTCHours();
      var sess = (hour >= 7 && hour < 11) || (hour >= 13 && hour < 17) ? 1.5 : 0.8;
      var sigma = 0.0011 * volMul * sess;
      var open = p;
      var ret = drift + sigma * randn(rnd);
      var close = open * Math.exp(ret);
      var wu = Math.abs(randn(rnd)) * sigma * 0.55 * open;
      var wd = Math.abs(randn(rnd)) * sigma * 0.55 * open;
      if (rnd() < 0.05) wu *= 2.8; // stop-hunt фитильдер
      if (rnd() < 0.05) wd *= 2.8;
      var high = Math.max(open, close) + wu;
      var low = Math.min(open, close) - wd;
      out.push({
        time: t, open: r1(open), high: r1(high), low: r1(low), close: r1(close),
        volume: Math.round(40 + rnd() * 300 + (Math.abs(ret) / sigma) * 60)
      });
      p = close;
    }
    return out;
  }

  /* ---------- дерек оқу (JSON немесе CSV) ---------- */
  var FORMAT_MSG = 'Файл оқылмады. JSON не CSV форматында болып, time, open, high, low, close бағандары болуы керек.';

  function parseCsv(text) {
    var lines = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ''; });
    if (lines.length < 2) throw new Error(FORMAT_MSG);
    var delim = [',', ';', '\t'].reduce(function (best, d) {
      return lines[0].split(d).length > lines[0].split(best).length ? d : best;
    }, ',');
    var first = lines[0].split(delim).map(function (s) { return s.trim().toLowerCase().replace(/^"|"$/g, ''); });
    var hasHeader = isNaN(Number(first[0])) && isNaN(Date.parse(first[0]));
    var names = hasHeader ? first : ['time', 'open', 'high', 'low', 'close', 'volume'];
    var alias = { time: 'time', timestamp: 'time', date: 'time', datetime: 'time', open_time: 'time', 'open time': 'time', t: 'time',
      open: 'open', o: 'open', high: 'high', h: 'high', low: 'low', l: 'low', close: 'close', c: 'close', volume: 'volume', v: 'volume' };
    var idx = {};
    names.forEach(function (nm, i) { if (alias[nm] && idx[alias[nm]] === undefined) idx[alias[nm]] = i; });
    ['time', 'open', 'high', 'low', 'close'].forEach(function (k) { if (idx[k] === undefined) throw new Error(FORMAT_MSG); });
    var rows = [];
    for (var i = hasHeader ? 1 : 0; i < lines.length; i++) {
      var cells = lines[i].split(delim).map(function (s) { return s.trim().replace(/^"|"$/g, ''); });
      rows.push({ time: cells[idx.time], open: cells[idx.open], high: cells[idx.high], low: cells[idx.low], close: cells[idx.close], volume: idx.volume !== undefined ? cells[idx.volume] : 0 });
    }
    return rows;
  }

  function parseCandles(input) {
    var rows = input;
    if (typeof input === 'string') {
      var txt = input.trim();
      try {
        rows = (txt[0] === '[' || txt[0] === '{') ? JSON.parse(txt) : parseCsv(txt);
      } catch (e) { throw new Error(FORMAT_MSG); }
    }
    if (rows && !Array.isArray(rows) && Array.isArray(rows.candles)) rows = rows.candles;
    if (!Array.isArray(rows)) throw new Error(FORMAT_MSG);

    var out = [];
    rows.forEach(function (r) {
      var t, o, h, l, c, v;
      if (Array.isArray(r)) { t = r[0]; o = r[1]; h = r[2]; l = r[3]; c = r[4]; v = r[5]; }
      else {
        t = r.time !== undefined ? r.time : r.t !== undefined ? r.t : r.timestamp;
        o = r.open !== undefined ? r.open : r.o; h = r.high !== undefined ? r.high : r.h;
        l = r.low !== undefined ? r.low : r.l; c = r.close !== undefined ? r.close : r.c;
        v = r.volume !== undefined ? r.volume : r.v;
      }
      if (typeof t === 'string' && isNaN(Number(t))) t = Date.parse(t);
      t = Number(t); o = Number(o); h = Number(h); l = Number(l); c = Number(c); v = Number(v) || 0;
      if (![t, o, h, l, c].every(isFinite)) return;
      if (t > 1e11) t = Math.floor(t / 1000); // миллисекунд → секунд
      out.push({ time: t, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: v });
    });
    out.sort(function (a, b) { return a.time - b.time; });
    var uniq = [];
    out.forEach(function (b) {
      if (uniq.length && uniq[uniq.length - 1].time === b.time) uniq[uniq.length - 1] = b;
      else uniq.push(b);
    });
    if (uniq.length < 60) throw new Error('Шам саны аз: кемінде 60 шам керек, файлда ' + uniq.length + ' шам бар.');
    return uniq;
  }

  /* ---------- индикаторлар (тек өткенге қарайды) ---------- */
  function atrSeries(c, n) {
    var out = new Array(c.length).fill(NaN), sum = 0;
    for (var i = 0; i < c.length; i++) {
      var pc = i ? c[i - 1].close : c[i].open;
      var tr = Math.max(c[i].high - c[i].low, Math.abs(c[i].high - pc), Math.abs(c[i].low - pc));
      if (i < n) { sum += tr; if (i === n - 1) out[i] = sum / n; }
      else out[i] = (out[i - 1] * (n - 1) + tr) / n;
    }
    return out;
  }
  function emaSeries(v, n) {
    var k = 2 / (n + 1), out = new Array(v.length);
    for (var i = 0; i < v.length; i++) out[i] = i === 0 ? v[0] : v[i] * k + out[i - 1] * (1 - k);
    return out;
  }

  function scoreSetup(f, o) {
    // Эвристикалық сапа балы (0–100). Кейін ML ықтималдығымен ауыстырылады.
    var s = 30 + 20 * clamp(f.fvgAtr / 0.8, 0, 1) + 15 * clamp(f.depthAtr / 0.5, 0, 1) +
      15 * clamp(f.dispAtr / 1.2, 0, 1) + 15 * f.trend + 5 * (1 - f.bars / o.mssWindow);
    return Math.round(clamp(s, 0, 100));
  }

  /* ---------- сигнал іздеу ---------- */
  function detectSignals(c, opts) {
    var o = Object.assign({
      rr: 2, k: 2, maxSweepAge: 100, mssWindow: 14, retraceWindow: 36, maxHold: 96,
      minRiskAtr: 0.35, maxRiskAtr: 4, bufferAtr: 0.1, minFvgAtr: 0.08,
      target: 'fixed',            // 'fixed' — тұрақты RR; 'liquidity' — жақын бұзылмаған қарсы swing деңгейі
      minRr: 1.5, maxRr: 6, targetAge: 300
    }, opts || {});
    var n = c.length;
    var atr = atrSeries(c, 14);
    var closes = c.map(function (b) { return b.close; });
    var e50 = emaSeries(closes, 50), e200 = emaSeries(closes, 200);

    var swH = [], swL = [], liveH = [], liveL = [], ctxs = [], pending = [], active = null;
    var trades = [], missed = [], nextId = 1;

    function closeTrade(tr, t, status, price) {
      tr.exitIdx = t; tr.status = status; tr.exitPrice = price;
      tr.r = (tr.dir === 'long' ? price - tr.entry : tr.entry - price) / tr.risk;
    }
    // Ликвидтік нысана: entry-ден алыс, бірақ әлі бұзылмаған ең жақын қарсы swing. Тек t сәтіне дейінгі деректі қолданады.
    function findTarget(lng, entry, risk, t) {
      var arr = lng ? swH : swL, best = null;
      for (var r = arr.length - 1; r >= 0; r--) {
        var z = arr[r];
        if (t - z.i > o.targetAge) break;
        var p = z.p, dist = lng ? p - entry : entry - p;
        if (dist < o.minRr * risk || dist > o.maxRr * risk) continue;
        var taken = false;
        for (var m = z.i + 1; m <= t; m++) { if (lng ? c[m].high >= p : c[m].low <= p) { taken = true; break; } }
        if (taken) continue;
        if (best === null || (lng ? p < best : p > best)) best = p;
      }
      return best;
    }
    function trendScore(dir, t) {
      if (t < 200) return 0.5;
      var px = closes[t];
      if (dir === 'long') return px > e50[t] && e50[t] > e200[t] ? 1 : px > e200[t] ? 0.5 : 0;
      return px < e50[t] && e50[t] < e200[t] ? 1 : px < e200[t] ? 0.5 : 0;
    }

    for (var t = 0; t < n; t++) {
      var b = c[t];

      // 1) расталған swing-тер: i = t-k шамы k шамнан кейін расталады
      var j = t - o.k;
      if (j >= o.k) {
        var isH = true, isL = true;
        for (var m = j - o.k; m <= j + o.k; m++) {
          if (m === j) continue;
          if (c[m].high >= c[j].high) isH = false;
          if (c[m].low <= c[j].low) isL = false;
        }
        if (isH) { var sh = { i: j, p: c[j].high, conf: t, swept: false }; swH.push(sh); liveH.push(sh); }
        if (isL) { var sl_ = { i: j, p: c[j].low, conf: t, swept: false }; swL.push(sl_); liveL.push(sl_); }
      }

      // 2) ашық мәміле: SL/TP тексеру (бір шамда екеуі де тисе — SL, консервативті)
      if (active && t > active.fillIdx) {
        var lg = active.dir === 'long';
        var hitSl = lg ? b.low <= active.sl : b.high >= active.sl;
        var hitTp = lg ? b.high >= active.tp : b.low <= active.tp;
        if (hitSl) closeTrade(active, t, 'loss', active.sl);
        else if (hitTp) closeTrade(active, t, 'win', active.tp);
        else if (t - active.fillIdx >= o.maxHold) closeTrade(active, t, 'timeout', b.close);
        if (active.status !== 'open') active = null;
      }

      // 3) күтіп тұрған лимит ордерлер
      for (var q = pending.length - 1; q >= 0; q--) {
        var od = pending[q];
        if (t <= od.createdIdx) continue;
        var long = od.dir === 'long';
        var filled = long ? b.low <= od.entry : b.high >= od.entry;
        if (filled) {
          pending.splice(q, 1);
          od.fillIdx = t; od.status = 'open';
          trades.push(od); active = od;
          if (long ? b.low <= od.sl : b.high >= od.sl) { closeTrade(od, t, 'loss', od.sl); active = null; }
        } else if ((long ? b.close < od.sl : b.close > od.sl) ||
                   (long ? b.high >= od.tp : b.low <= od.tp) ||   // баға кіруге түспей тейкке жетті: сетап жарамсыз
                   t >= od.createdIdx + o.retraceWindow) {
          pending.splice(q, 1);
          od.status = 'unfilled';
          missed.push(od);
        }
      }

      if (isNaN(atr[t])) continue;

      // 4) liquidity sweep
      // тек «тірі» swing-тер қаралады (бұзылмаған және maxSweepAge ішіндегі): әйтпесе ұзақ деректе баяу болады
      var bestH = null, bestL = null, s;
      liveH = liveH.filter(function (z) { return !z.swept && t - z.i <= o.maxSweepAge; });
      liveL = liveL.filter(function (z) { return !z.swept && t - z.i <= o.maxSweepAge; });
      for (var a = 0; a < liveH.length; a++) {
        s = liveH[a];
        if (s.conf >= t) continue;
        if (b.high > s.p) { s.swept = true; if (b.close < s.p && (!bestH || s.p > bestH.p)) bestH = s; }
      }
      for (var d = 0; d < liveL.length; d++) {
        s = liveL[d];
        if (s.conf >= t) continue;
        if (b.low < s.p) { s.swept = true; if (b.close > s.p && (!bestL || s.p < bestL.p)) bestL = s; }
      }
      if (bestH) ctxs.push({ dir: 'short', sweepIdx: t, swingIdx: bestH.i, level: bestH.p, extreme: b.high, depth: (b.high - bestH.p) / atr[t] });
      if (bestL) ctxs.push({ dir: 'long', sweepIdx: t, swingIdx: bestL.i, level: bestL.p, extreme: b.low, depth: (bestL.p - b.low) / atr[t] });

      // 5) MSS + FVG → лимит ордер
      var keep = [];
      for (var x = 0; x < ctxs.length; x++) {
        var cx = ctxs[x];
        if (cx.sweepIdx === t) { keep.push(cx); continue; }
        var lng = cx.dir === 'long';
        if (t - cx.sweepIdx > o.mssWindow || (lng ? b.close < cx.extreme : b.close > cx.extreme)) continue;
        cx.extreme = lng ? Math.min(cx.extreme, b.low) : Math.max(cx.extreme, b.high);

        var arr = lng ? swH : swL, ref = null;
        for (var r = arr.length - 1; r >= 0; r--) {
          if (arr[r].i < cx.sweepIdx) { ref = arr[r]; break; }
        }
        if (!ref) continue;
        var mss = lng ? b.close > ref.p : b.close < ref.p;
        if (!mss) { keep.push(cx); continue; }

        var fvg = null;
        for (var jj = Math.max(cx.sweepIdx + 1, 2); jj <= t; jj++) {
          var A = c[jj - 2], M = c[jj], lo, hi;
          if (lng) { if (M.low > A.high) { lo = A.high; hi = M.low; } else continue; }
          else { if (M.high < A.low) { lo = M.high; hi = A.low; } else continue; }
          var size = hi - lo;
          if (size < o.minFvgAtr * atr[t]) continue;
          if (!fvg || size > fvg.size) fvg = { i0: jj - 2, i1: jj, lo: lo, hi: hi, size: size };
        }
        if (!fvg) continue;

        var entry = (fvg.lo + fvg.hi) / 2;
        var sl = lng ? cx.extreme - o.bufferAtr * atr[t] : cx.extreme + o.bufferAtr * atr[t];
        var risk = Math.abs(entry - sl);
        if (lng ? entry >= b.close : entry <= b.close) continue;
        if (risk < o.minRiskAtr * atr[t] || risk > o.maxRiskAtr * atr[t]) continue;
        if (active || pending.length) continue;

        var tpPrice, rrUsed = o.rr;
        if (o.target === 'liquidity') {
          tpPrice = findTarget(lng, entry, risk, t);
          if (tpPrice === null) continue;
          rrUsed = Math.abs(tpPrice - entry) / risk;
        } else tpPrice = lng ? entry + o.rr * risk : entry - o.rr * risk;

        var feats = {
          fvgAtr: fvg.size / atr[t], depthAtr: cx.depth,
          dispAtr: Math.abs(b.close - b.open) / atr[t], bars: t - cx.sweepIdx, trend: trendScore(cx.dir, t)
        };
        pending.push({
          id: nextId++, dir: cx.dir, sweepIdx: cx.sweepIdx, swingIdx: cx.swingIdx, level: cx.level,
          extreme: cx.extreme, mssIdx: t, createdIdx: t, fvg: fvg, entry: entry, sl: sl,
          tp: tpPrice, rr: rrUsed, risk: risk, atrAt: atr[t],
          feats: feats, score: scoreSetup(feats, o),
          fillIdx: null, exitIdx: null, exitPrice: null, status: 'pending', r: null
        });
      }
      ctxs = keep;
    }

    return { trades: trades, missed: missed, pending: pending.slice(), atr: atr, opts: o };
  }

  /* ---------- статистика (R бірлікпен) ---------- */
  function computeStats(trades) {
    var closed = trades.filter(function (t) { return t.status === 'win' || t.status === 'loss' || t.status === 'timeout'; });
    var wins = 0, sum = 0, gp = 0, gl = 0, eq = 0, peak = 0, maxDD = 0, curve = [0];
    closed.forEach(function (t) {
      sum += t.r;
      if (t.r > 0) { wins++; gp += t.r; } else gl += -t.r;
      eq += t.r; peak = Math.max(peak, eq); maxDD = Math.max(maxDD, peak - eq);
      curve.push(eq);
    });
    var n = closed.length;
    return {
      n: n, wins: wins, winrate: n ? wins / n : null, expectancy: n ? sum / n : null,
      profitFactor: gl > 0 ? gp / gl : (gp > 0 ? Infinity : null),
      maxDD: maxDD, total: sum, curve: curve,
      open: trades.filter(function (t) { return t.status === 'open'; }).length
    };
  }

  return { makeDemoCandles: makeDemoCandles, parseCandles: parseCandles, detectSignals: detectSignals, computeStats: computeStats, atrSeries: atrSeries };
});

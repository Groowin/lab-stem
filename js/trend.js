/* ICT Signal Lab — trend.js
   10 монеталық тренд портфелі (ml/backtest.py raw_trend3 + positions + ml/portfolio.py port_vol_target-тің JS көшірмесі).
   Сигнал: тренд ансамблі (3) = [Donchian 20/10, TSMOM 20/50/100/200, EMA 10/30·20/60·50/150] орташасы, 0..1, long-only.
   Өлшем: әр монета өз 90 күндік волатильдігі бойынша (мақсат 30%, ең көбі 1.5×), содан соң портфель 60 күндік вол. бойынша (мақсат 20%, ең көбі 2×).
   Шешім t күні жабылғанда, қайтарым t+1 күні — look-ahead жоқ. Тест: tests/test_trend.js. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ICTTrend = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var PPY = 365, CFG = { targetVol: 0.30, cap: 1.5, thr: 0.20, pvol: 0.20, pcap: 2.0, plb: 60, bps: 10 };

  function ewm(a, span) { var k = 2 / (span + 1), out = new Array(a.length), p = null; for (var i = 0; i < a.length; i++) { p = p === null ? a[i] : a[i] * k + p * (1 - k); out[i] = p; } return out; }

  /* тренд ансамблі (3), әр күн үшін 0..1 */
  function raw3(c) {
    var n = c.length, cl = c.map(function (b) { return b.close; }), don = new Array(n), st = 0, i, j;
    for (i = 0; i < n; i++) {
      if (i >= 20) {
        var hh = -Infinity; for (j = i - 20; j < i; j++) hh = Math.max(hh, c[j].high);
        var ll = Infinity; for (j = i - 10; j < i; j++) ll = Math.min(ll, c[j].low);
        if (st === 0 && cl[i] > hh) st = 1; else if (st === 1 && cl[i] < ll) st = 0;
      }
      don[i] = st;
    }
    var pairs = [[10, 30], [20, 60], [50, 150]].map(function (p) { return [ewm(cl, p[0]), ewm(cl, p[1])]; }), out = new Array(n);
    for (i = 0; i < n; i++) {
      var ts = 0; [20, 50, 100, 200].forEach(function (L) { if (i >= L && cl[i] > cl[i - L]) ts++; });
      var em = 0; pairs.forEach(function (p) { if (p[0][i] > p[1][i]) em++; });
      out[i] = (don[i] + ts / 4 + em / 3) / 3;
    }
    return out;
  }

  function stdev(a) { var n = a.length, m = 0, v = 0, i; if (n < 2) return NaN; for (i = 0; i < n; i++) m += a[i]; m /= n; for (i = 0; i < n; i++) v += (a[i] - m) * (a[i] - m); return Math.sqrt(v / (n - 1)); }

  /* монета позициясы (vol-targeting, гистерезис thr) */
  function positions(c, raw, o) {
    o = Object.assign({}, CFG, o || {});
    var n = c.length, pos = new Array(n), ret = [NaN], prev = 0, i;
    for (i = 1; i < n; i++) ret.push(c[i].close / c[i - 1].close - 1);
    for (i = 0; i < n; i++) {
      var v = i >= 90 ? stdev(ret.slice(i - 89, i + 1)) * Math.sqrt(PPY) : NaN;
      var tgt = v > 0 ? raw[i] * Math.min(o.cap, o.targetVol / v) : 0, last = i ? pos[i - 1] : 0;
      if (raw[i] !== prev) pos[i] = tgt;
      else if (last > 0 && Math.abs(tgt - last) > o.thr * last) pos[i] = tgt;
      else pos[i] = last;
      prev = raw[i];
    }
    return pos;
  }

  /* портфель: series = { SYM: daily candles }. Нәтиже: күндер, таза қайтарым, ағымдағы салмақтар. */
  function portfolio(series, o) {
    o = Object.assign({}, CFG, o || {});
    var syms = Object.keys(series), byDay = {}, days;
    syms.forEach(function (s) {
      var c = series[s]; if (!c || c.length < 250) return;
      var raw = raw3(c), pos = positions(c, raw, o);
      for (var i = 1; i < c.length; i++) {
        var d = c[i].time, held = pos[i - 1], turn = Math.abs(pos[i - 1] - (i >= 2 ? pos[i - 2] : 0));
        var r = held * (c[i].close / c[i - 1].close - 1) - turn * o.bps / 1e4;
        (byDay[d] = byDay[d] || {})[s] = { r: r, held: held };
      }
      byDay.__last = byDay.__last || {}; byDay.__last[s] = { pos: pos[c.length - 1], raw: raw[c.length - 1], t: c[c.length - 1].time };
    });
    var last = byDay.__last || {}; delete byDay.__last;
    days = Object.keys(byDay).map(Number).sort(function (a, b) { return a - b; });
    var net = days.map(function (d) { var v = byDay[d], k = Object.keys(v), s = 0; k.forEach(function (x) { s += v[x].r; }); return k.length ? s / k.length : 0; });
    var held = days.map(function (d) { var v = byDay[d], k = Object.keys(v), s = 0; k.forEach(function (x) { s += v[x].held; }); return k.length ? s / k.length : 0; });
    // портфель деңгейіндегі vol-targeting
    var sc = new Array(days.length), lastS = 0, out = new Array(days.length), i;
    for (i = 0; i < days.length; i++) {
      var v = i > o.plb ? stdev(net.slice(i - o.plb, i)) * Math.sqrt(PPY) : NaN, t = v > 0 ? Math.min(o.pcap, o.pvol / v) : 0;
      if (lastS === 0 || Math.abs(t - lastS) > o.thr * lastS) lastS = t;
      sc[i] = lastS;
      var ds = Math.abs(sc[i] - (i ? sc[i - 1] : 0));
      out[i] = net[i] * sc[i] - ds * Math.abs(held[i]) * o.bps / 1e4;
    }
    var nextScale = (function () { var v = stdev(net.slice(-o.plb)) * Math.sqrt(PPY), t = v > 0 ? Math.min(o.pcap, o.pvol / v) : 0; return (lastS === 0 || Math.abs(t - lastS) > o.thr * lastS) ? t : lastS; })();
    var active = Object.keys(last).length, weights = {};
    Object.keys(last).forEach(function (s) { weights[s] = { w: last[s].pos * nextScale / active, signal: last[s].raw }; });
    return { days: days, ret: out, scale: nextScale, weights: weights, metrics: metrics(out) };
  }

  function metrics(r) {
    var n = r.length; if (n < 30) return null;
    var m = 0, i; for (i = 0; i < n; i++) m += r[i]; m /= n;
    var sd = stdev(r), eq = 1, peak = 1, dd = 0; for (i = 0; i < n; i++) { eq *= 1 + r[i]; peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); }
    return { cagr: Math.pow(eq, PPY / n) - 1, vol: sd * Math.sqrt(PPY), sharpe: sd > 0 ? m / sd * Math.sqrt(PPY) : 0, maxDD: dd, n: n };
  }

  return { raw3: raw3, positions: positions, portfolio: portfolio, metrics: metrics, CFG: CFG };
});

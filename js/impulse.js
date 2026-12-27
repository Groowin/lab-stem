/* ICT Signal Lab — impulse.js  (негізгі сетап: «импульс + закрепление + күндік тренд», 4h)
   Аяқ A→B (zigzag, fxc.js legs): 0 = импульс басы, 1 = соңы. Шам B-дан асып, импульстің 0.204 бөлігінен тыс ЖАБЫЛСА (u ≥ 1.204) — закрепление.
   Күндік тренд (EMA50/200) сол бағытта болса → келесі шам ашылуында кіру. Стоп — сигнал шамының жабылуынан 2·ATR(14). Тейк жоқ: 48 шамнан кейін (8 күн) жабу.
   Бір монетада бір позиция. Ережені таңдау және тексеру: tests/research_impulse.js, reports/impulse_2026-12-27.txt; look-ahead тесті: tests/test_impulse.js. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./fxc.js'));
  else root.ICTImpulse = factory(root.ICTFxc);
})(typeof self !== 'undefined' ? self : this, function (FX) {
  'use strict';
  var CFG = { tf: 14400, k: 1.0, sl: 2, hold: 48, wait: 120, typWin: 2.8 };   // typWin — зерттеудегі орташа ұтыс (R), тек ақпарат үшін

  function accept(g, k) { return g.A + g.d * (k + FX.WZ) * g.L; }             // закрепление деңгейі

  /* барлық сигнал (қабаттасуымен). trend(ts) → −1/0/1; trend = null — тренд сүзгісіз. Тек жабылған шамдар қолданылады. */
  function signals(c, atr, trend, o) {
    o = Object.assign({}, CFG, o || {});
    var out = [], seen = {}, n = c.length, bs = o.tf;
    (o.legs || FX.legs(c, atr, 3, 4)).forEach(function (g) {
      var lv = accept(g, o.k);
      for (var j = g.ci + 1; j < Math.min(n, g.ci + 1 + o.wait); j++) {
        if (g.d > 0 ? c[j].low <= g.A : c[j].high >= g.A) return;              // импульс жойылды
        if ((c[j].close - lv) * g.d < 0) continue;
        var key = j + '|' + g.d;
        if (!seen[key] && atr[j] > 0 && (!trend || trend(c[j].time + bs) === g.d)) {
          seen[key] = 1;
          out.push({ i: j, d: g.d, g: g, level: lv, sl: c[j].close - g.d * o.sl * atr[j], ref: c[j].close });
        }
        return;
      }
    });
    return out.sort(function (a, b) { return a.i - b.i || a.d - b.d; });
  }

  /* бекітілген стоппен бағалау: pending / cancelled / open / loss (стоп) / timeout (мерзімімен жабылды) */
  function resolve(c, i, d, sl, hold) {
    var n = c.length, e = i + 1, j; hold = hold || CFG.hold;
    if (e >= n) return { status: 'pending', fill: null, ex: null, r: null };
    var en = c[e].open, risk = (en - sl) * d;
    if (!(risk > 0)) return { status: 'cancelled', fill: null, ex: null, r: null };
    for (j = e; j < Math.min(n, e + hold); j++) {
      if (d > 0 ? c[j].low <= sl : c[j].high >= sl) {
        var px = j > e ? (d > 0 ? Math.min(sl, c[j].open) : Math.max(sl, c[j].open)) : sl;   // гэп болса — ашылу бағасы
        return { status: 'loss', fill: e, ex: j, entry: en, price: px, r: (px - en) * d / risk };
      }
    }
    if (e + hold > n) return { status: 'open', fill: e, ex: null, entry: en, r: null };
    j = e + hold - 1;
    return { status: 'timeout', fill: e, ex: j, entry: en, price: c[j].close, r: (c[j].close - en) * d / risk };
  }

  /* бір монетада бір позиция: алдыңғысы жабылғанша жаңа сигнал алынбайды */
  function find(c, atr, trend, o) {
    var out = [], busy = -1;
    signals(c, atr, trend, o).forEach(function (s) {
      if (s.i <= busy) return;
      var r = resolve(c, s.i, s.d, s.sl); if (r.status === 'cancelled') return;
      busy = r.ex === null ? Infinity : r.ex; s.res = r; out.push(s);
    });
    return out;
  }

  /* funding шығыны (R): long үшін 1 bp / 8 сағ, short-қа пайда есептелмейді */
  function fundR(d, bars, riskPct) { return d > 0 ? bars / 2 / 1e4 / riskPct : 0; }

  /* алдағы триггерлер: тренд бағытындағы, әлі закрепление болмаған тірі импульстер (ең жақын деңгей) */
  function watch(c, legs, dir) {
    var n = c.length, best = null; if (!dir) return null;
    legs.forEach(function (g) {
      if (g.d !== dir || n - 1 - g.ci >= CFG.wait) return;
      var lv = accept(g, CFG.k);
      for (var j = g.ci + 1; j < n; j++) if ((g.d > 0 ? c[j].low <= g.A : c[j].high >= g.A) || (c[j].close - lv) * g.d >= 0) return;
      if (best === null || (lv - best.level) * g.d < 0) best = { d: g.d, level: lv, A: g.A, B: g.B };
    });
    return best;
  }

  return { CFG: CFG, signals: signals, resolve: resolve, find: find, fundR: fundR, watch: watch };
});

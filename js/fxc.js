/* ICT Signal Lab — fxc.js
   FXC: импульс-экстенш зонасынан тыс «закрепление» (шам арғы шектен тыс жабылды) кейін жалғасуға кіру, күндік тренд бағытымен.
   Аяқ A→B (zigzag, нақты уақытта белгілі); u = (баға − A)/(B − A) — аяқ бірлігіндегі координата; зона u ∈ [k, k+0.204] (k=1.414 → 141–161).
   Зонаға тиді → шам u ≥ k+0.204 деңгейінен тыс жабылды (закрепление) → келесі шам ашылуында аяқ бағытымен кіру.
   Стоп: u = k − 0.15·ATR/L (зонаның жақын шеті артында), тейк: u = k + 1.0 (k=1.414 үшін 2.414). 100 шамнан кейін — мерзімі бітті.
   tests/research_fx.js (зерттеу) логикасының дәл көшірмесі; tests/test_fxc.js паритет пен look-ahead жоқтығын тексереді. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./models.js'));
  else root.ICTFxc = factory(root.ICTModels);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';
  var WZ = 0.204, FADE_T = 0.414, CONT_T = 1.0, BUF = 0.15, W = 120, H = 100;

  function legs(c, atr, K, minAtr) {
    var sw = M.swings(c, K), piv = [], out = [];
    function emit(A, B, ci) {
      var L = Math.abs(B.p - A.p), a = atr[ci];
      if (a > 0 && L >= minAtr * a) out.push({ A: A.p, B: B.p, aIdx: A.idx, bIdx: B.idx, ci: ci, d: B.p > A.p ? 1 : -1, L: L });
    }
    for (var ci = 0; ci < c.length; ci++) {
      var lst = sw[ci] || [];
      for (var q = 0; q < lst.length; q++) {
        var s = lst[q], cur = { kind: s[0], idx: s[1], p: s[2], ci: ci }, last = piv[piv.length - 1];
        if (!last) { piv.push(cur); continue; }
        if (last.kind !== cur.kind) { piv.push(cur); emit(last, cur, ci); }
        else if (cur.kind === 'H' ? cur.p > last.p : cur.p < last.p) { piv[piv.length - 1] = cur; if (piv.length >= 2) emit(piv[piv.length - 2], cur, ci); }
      }
    }
    return out;
  }
  function U(g) {
    return {
      f: function (b) { return g.d > 0 ? (b.high - g.A) / g.L : (g.A - b.low) / g.L; },
      b: function (b) { return g.d > 0 ? (b.low - g.A) / g.L : (g.A - b.high) / g.L; },
      c: function (b) { return g.d > 0 ? (b.close - g.A) / g.L : (g.A - b.close) / g.L; },
      o: function (b) { return g.d > 0 ? (b.open - g.A) / g.L : (g.A - b.open) / g.L; },
      p: function (u) { return g.A + g.d * u * g.L; }
    };
  }

  /* бір аяқ + k → сигнал (немесе null). Тек c[0..n-1] қолданады; жабылған шамдар. */
  function evalLeg(c, atr, g, k) {
    var n = c.length, u = U(g), t = -1, j;
    for (j = g.ci + 1; j < Math.min(n, g.ci + 1 + W); j++) {
      if (u.b(c[j]) <= 0) return null;
      if (u.f(c[j]) >= k) { t = j; break; }
    }
    if (t < 0) return null;
    var a = atr[t], far = k + WZ, tpF = k - FADE_T, last = Math.min(n - 1, t + H), jA = -1;
    for (j = t; j <= last; j++) {
      if (u.c(c[j]) >= far) { jA = j; break; }
      if (u.b(c[j]) <= tpF) break;
    }
    if (jA < 0) return null;
    var sl = k - BUF * a / g.L, tp = k + CONT_T, sig = { d: g.d, k: k, A: g.A, B: g.B, L: g.L, tTouch: c[t].time, jA: jA, tAcc: c[jA].time, sl: u.p(sl), tp: u.p(tp), entryIdx: null, entry: null, exitIdx: null, r: null, status: 'pending' };
    if (jA + 1 >= n) { var uref = u.c(c[jA]); sig.rr = (tp - uref) / (uref - sl); return sig; }
    var u0 = u.o(c[jA + 1]);
    if (!(u0 < tp && u0 > sl)) { sig.status = 'cancelled'; return sig; }
    var risk = u0 - sl, rr = (tp - u0) / risk, l2 = Math.min(n - 1, jA + H), r = null, xj = null;
    for (j = jA + 1; j <= l2; j++) {
      if (u.b(c[j]) <= sl) { r = -1; xj = j; break; }
      if (u.f(c[j]) >= tp) { r = rr; xj = j; break; }
    }
    sig.entryIdx = jA + 1; sig.entry = u.p(u0); sig.rr = rr;
    if (r !== null) { sig.status = r > 0 ? 'win' : 'loss'; sig.r = r; sig.exitIdx = xj; }
    else if (jA + H <= n - 1) { sig.status = 'timeout'; sig.r = (u.c(c[l2]) - u0) / risk; sig.exitIdx = l2; }
    else sig.status = 'open';
    return sig;
  }

  /* trend(time) → −1/0/1 (күндік EMA50/200, жабылған күндер). Тек тренд бағытымен жалғасу сақталады.
     Бір монета/ТФ-те бір позиция; бірдей кіру-дубликаттар (zigzag ауыстыруы) алынып тасталады. */
  function find(c, atr, trend, o) {
    o = o || {};
    var K = o.K || 3, minAtr = o.minAtr || 4, k = o.k || 1.414, all = [], seen = {};
    legs(c, atr, K, minAtr).forEach(function (g) {
      var s = evalLeg(c, atr, g, k);
      if (!s || s.status === 'cancelled') return;
      if (trend(s.tTouch) !== s.d) return;
      all.push(s);
    });
    all.sort(function (x, y) { return (x.entryIdx === null ? 1e12 : x.entryIdx) - (y.entryIdx === null ? 1e12 : y.entryIdx) || x.jA - y.jA; });
    var out = [], busy = -1;
    all.forEach(function (s) {
      var key = s.jA + '|' + s.d, start = s.entryIdx === null ? s.jA + 1 : s.entryIdx;
      if (seen[key] || start <= busy) return;
      seen[key] = 1; out.push(s);
      busy = s.exitIdx !== null ? s.exitIdx : 1e12;
    });
    return out;
  }

  /* Журналдағы сетапты бекітілген деңгейлермен қайта бағалау (аяқтар өзгерсе де деңгейлер өзгермейді).
     it: { d (1/-1), created (закрепление шамының уақыты), sl, tp } */
  function resolve(c, it) {
    var n = c.length, lo = 0, hi = n - 1, jA = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (c[m].time === it.created) { jA = m; break; } if (c[m].time < it.created) lo = m + 1; else hi = m - 1; }
    if (jA < 0) return { status: 'pending', entry: null, r: null, exitIdx: null, entryIdx: null };
    if (jA + 1 >= n) return { status: 'pending', entry: null, r: null, exitIdx: null, entryIdx: null };
    var d = it.d, entry = c[jA + 1].open;
    if (d > 0 ? !(entry < it.tp && entry > it.sl) : !(entry > it.tp && entry < it.sl)) return { status: 'cancelled', entry: null, r: null, exitIdx: null, entryIdx: null };
    var risk = Math.abs(entry - it.sl), rr = Math.abs(it.tp - entry) / risk, l2 = Math.min(n - 1, jA + H);
    for (var j = jA + 1; j <= l2; j++) {
      var hitSl = d > 0 ? c[j].low <= it.sl : c[j].high >= it.sl, hitTp = d > 0 ? c[j].high >= it.tp : c[j].low <= it.tp;
      if (hitSl) return { status: 'loss', entry: entry, r: -1, exitIdx: j, entryIdx: jA + 1, rr: rr };
      if (hitTp) return { status: 'win', entry: entry, r: rr, exitIdx: j, entryIdx: jA + 1, rr: rr };
    }
    if (jA + H <= n - 1) return { status: 'timeout', entry: entry, r: d * (c[l2].close - entry) / risk, exitIdx: l2, entryIdx: jA + 1, rr: rr };
    return { status: 'open', entry: entry, r: null, exitIdx: null, entryIdx: jA + 1, rr: rr };
  }

  /* күндік тренд функциясы (confluence/research_fx-пен бірдей: жабылған күннің EMA50/EMA200) */
  function dailyTrend(daily) {
    var cl = daily.map(function (b) { return b.close; }), e50 = [], e200 = [], p50 = null, p200 = null, tr = [], i;
    for (i = 0; i < cl.length; i++) {
      p50 = p50 === null ? cl[i] : cl[i] * (2 / 51) + p50 * (1 - 2 / 51);
      p200 = p200 === null ? cl[i] : cl[i] * (2 / 201) + p200 * (1 - 2 / 201);
      e50.push(p50); e200.push(p200);
      tr.push(i < 200 ? 0 : cl[i] > p50 && p50 > p200 ? 1 : cl[i] < p50 && p50 < p200 ? -1 : 0);
    }
    return function (ts) {
      var lo = 0, hi = daily.length;
      while (lo < hi) { var m = (lo + hi) >> 1; if (daily[m].time + 86400 <= ts) lo = m + 1; else hi = m; }
      return lo > 0 ? tr[lo - 1] : 0;
    };
  }

  return { legs: legs, evalLeg: evalLeg, find: find, resolve: resolve, dailyTrend: dailyTrend, WZ: WZ, H: H };
});

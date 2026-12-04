/* ICT Signal Lab — exits.js
   «Ақылды шығу»: стоп пен тейк тұрақты 1:N емес, құрылымға және ликвидке байланған, ал таңдау тарихи ықтималдыққа негізделген.
   1) pools(): баға жеткенде «қолы жететін» ликвид пулдары — тең биіктер/төмендер (EQH/EQL), swing-тер (кіші/үлкен), алдыңғы күн/апта H/L, бүгінгі H/L.
   2) mkSetup(): өткен сетаптың жолы (ATR бірлікпен ең үлкен қолайлы/қолайсыз қозғалыс, 96 шам) — тарихи «дерек».
   3) Table: (стоп s ATR, тейк t ATR) торындағы орташа R мен win-ықтималдық; тек шешім сәтіне дейін ТОЛЫҚ аяқталған сетаптардан (walk-forward).
   4) chooseExit(): құрылымдық стоптан кем емес стоп-кандидаттар × пулдарға дейінгі тейк-кандидаттар ішінен таза EV-нің төменгі шегі (орташа − z·se − комиссия) ең жоғарысын таңдайды.
   Look-ahead жоқ: pools(i) тек i және одан бұрынғы шамдарды, Table тек res ≤ i сетаптарды пайдаланады. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'), require('./models.js'));
  else root.ICTExits = factory(root.ICTEngine, root.ICTModels);
})(typeof self !== 'undefined' ? self : this, function (E, M) {
  'use strict';
  var HOLD = 96, S0 = 4, S1 = 30, T0 = 4, T1 = 100, NS = S1 - S0 + 1, NT = T1 - T0 + 1, WEEK_OFF = 345600, NEVER = 999;
  var MODELS = ['ict', 'ifvg', 'ob', 'turtle', 'bpr', 'sb', 'snr', 'choch', 'bos', 'fz', 'disp', 'engulf'];
  var PRI = { EQ: 5, PD: 4, PW: 4, sw6: 3, DAY: 2, WK: 2, sw2: 1 };

  /* ---- барлық модельдердің кіру ордерлері (confluence.detect-тегідей) ---- */
  function allEntries(c, atr, models) {
    var ents = [];
    (models || MODELS).forEach(function (m) {
      if (m === 'ict') {
        E.detectSignals(c, { rr: 2 }).trades.forEach(function (t) {
          ents.push({ i: t.createdIdx, dir: t.dir === 'long' ? 1 : -1, entry: t.entry, sl: t.sl, valid: 36, model: 'ict', level: t.level, swingIdx: t.swingIdx, sweepIdx: t.sweepIdx,
            zone: t.fvg ? { i0: t.fvg.i0, lo: t.fvg.lo, hi: t.fvg.hi } : null });
        });
        return;
      }
      var fn = { ifvg: M.entriesIfvg, ob: M.entriesOb, turtle: M.entriesTurtle, bpr: M.entriesBpr, sb: M.entriesSb, snr: M.entriesSnr, choch: M.entriesChoch, bos: M.entriesBos, fz: M.entriesFz, disp: M.entriesDisp, engulf: M.entriesEngulf }[m];
      fn(c, atr).forEach(function (e) { e.model = m; ents.push(e); });
    });
    ents.sort(function (x, y) { return x.i - y.i; });
    return ents;
  }

  /* ---- контекст: swing-тер (бұзылу уақытымен) + күн/апта H/L ---- */
  function swingList(c, k) {
    var n = c.length, sw = M.swings(c, k), list = [], cnt = new Array(n), i, j, s, p, idx, isH;
    for (i = 0; i < n; i++) {
      (sw[i] || []).forEach(function (q) { list.push({ ci: i, kind: q[0], idx: q[1], p: q[2], broken: NEVER * 1e6 }); });
      cnt[i] = list.length;
    }
    for (j = 0; j < list.length; j++) {
      s = list[j]; p = s.p; idx = s.idx; isH = s.kind === 'H';
      for (var t = idx + 1; t < n && t <= idx + 400; t++) { if (isH ? c[t].high > p : c[t].low < p) { s.broken = t; break; } }
    }
    return { list: list, cnt: cnt };
  }
  function prep(c) {
    var n = c.length, i, ctx = { n: n, s2: swingList(c, 2), s6: swingList(c, 6) };
    var pdh = new Array(n), pdl = new Array(n), pwh = new Array(n), pwl = new Array(n), dh = new Array(n), dl = new Array(n), wh = new Array(n), wl = new Array(n);
    var day = null, week = null, cdh = 0, cdl = 0, cwh = 0, cwl = 0, pdH = NaN, pdL = NaN, pwH = NaN, pwL = NaN;
    for (i = 0; i < n; i++) {
      var d = Math.floor(c[i].time / 86400), w = Math.floor((c[i].time + WEEK_OFF) / 604800);
      if (d !== day) { if (day !== null) { pdH = cdh; pdL = cdl; } day = d; cdh = -Infinity; cdl = Infinity; }
      if (w !== week) { if (week !== null) { pwH = cwh; pwL = cwl; } week = w; cwh = -Infinity; cwl = Infinity; }
      if (c[i].high > cdh) cdh = c[i].high; if (c[i].low < cdl) cdl = c[i].low;
      if (c[i].high > cwh) cwh = c[i].high; if (c[i].low < cwl) cwl = c[i].low;
      pdh[i] = pdH; pdl[i] = pdL; pwh[i] = pwH; pwl[i] = pwL; dh[i] = cdh; dl[i] = cdl; wh[i] = cwh; wl[i] = cwl;
    }
    ctx.pdh = pdh; ctx.pdl = pdl; ctx.pwh = pwh; ctx.pwl = pwl; ctx.dh = dh; ctx.dl = dl; ctx.wh = wh; ctx.wl = wl;
    return ctx;
  }

  /* ---- ликвид пулдары: d>0 — px үстіндегі (long тейк / short стоп-ликвид), d<0 — px астындағы ---- */
  function pools(ctx, i, d, px, a, minD) {
    var out = [], up = d > 0, kind = up ? 'H' : 'L', minDist = (minD === undefined ? 0.4 : minD) * a, jj, s, near = [];
    function ok(p) { return up ? p - px >= minDist : px - p >= minDist; }
    [[ctx.s2, 'sw2', 120], [ctx.s6, 'sw6', 120]].forEach(function (g) {
      var L = g[0].list, cn = g[0].cnt[i], lim = Math.max(0, cn - g[2]);
      for (jj = cn - 1; jj >= lim; jj--) {
        s = L[jj];
        if (i - s.idx > 300) break;
        if (s.kind !== kind || s.broken <= i || !ok(s.p)) continue;
        out.push({ p: s.p, kind: g[1], w: 1 });
        if (g[1] === 'sw2') near.push(s.p);
      }
    });
    // тең биіктер/төмендер: 0.12 ATR ішіндегі ≥2 тірі swing
    near.sort(function (x, y) { return x - y; });
    for (var q = 0; q < near.length; q++) {
      var cl = [near[q]];
      while (q + 1 < near.length && near[q + 1] - cl[cl.length - 1] <= 0.12 * a) { cl.push(near[++q]); }
      if (cl.length >= 2) out.push({ p: up ? cl[cl.length - 1] : cl[0], kind: 'EQ', w: cl.length });
    }
    var pd = up ? ctx.pdh[i] : ctx.pdl[i], pw = up ? ctx.pwh[i] : ctx.pwl[i], dd = up ? ctx.dh[i] : ctx.dl[i], ww = up ? ctx.wh[i] : ctx.wl[i];
    if (pd === pd && ok(pd) && (up ? dd <= pd : dd >= pd)) out.push({ p: pd, kind: 'PD', w: 1 });
    if (pw === pw && ok(pw) && (up ? ww <= pw : ww >= pw)) out.push({ p: pw, kind: 'PW', w: 1 });
    if (ok(dd)) out.push({ p: dd, kind: 'DAY', w: 1 });
    if (ok(ww)) out.push({ p: ww, kind: 'WK', w: 1 });
    // жақыннан алысқа; 0.1 ATR ішіндегілерді біріктіреді (басымдығы жоғары қалады)
    out.sort(function (x, y) { return up ? x.p - y.p : y.p - x.p; });
    var res = [];
    out.forEach(function (o) {
      var last = res[res.length - 1];
      if (last && Math.abs(last.p - o.p) <= 0.1 * a) { if (PRI[o.kind] > PRI[last.kind]) res[res.length - 1] = o; return; }
      res.push(o);
    });
    return res;
  }

  /* ---- тарихи сетап жолы (ATR бірлікпен): тек толық 96 шам өткен сетаптар ---- */
  function mkSetup(c, atr, e) {
    var n = c.length, i = e.i, d = e.dir, a = atr[i], fill = null, entry, j, k;
    if (!(a > 0)) return null;
    if (e.entry === null) {
      if (i + 1 >= n) return null;
      fill = i + 1; entry = c[fill].open;
      if ((d > 0 && entry <= e.sl) || (d < 0 && entry >= e.sl)) return null;
    } else {
      entry = e.entry;
      for (j = i + 1; j < Math.min(i + 1 + e.valid, n); j++) if ((d > 0 && c[j].low <= entry) || (d < 0 && c[j].high >= entry)) { fill = j; break; }
      if (fill === null) return null;
    }
    if (fill + HOLD > n) return null;
    var fav = new Float32Array(HOLD), adv = new Float32Array(HOLD), mf = 0, ma = 0, hi, lo;
    for (k = 0; k < HOLD; k++) {
      var b = c[fill + k];
      hi = d > 0 ? (b.high - entry) / a : (entry - b.low) / a;
      lo = d > 0 ? (entry - b.low) / a : (b.high - entry) / a;
      if (k === 0 && e.entry !== null) hi = 0;        // лимитпен толған шамда пайда жағы белгісіз → есепке алынбайды
      if (hi > mf) mf = hi; if (lo > ma) ma = lo;
      fav[k] = mf; adv[k] = ma;
    }
    return { i: i, fill: fill, res: fill + HOLD - 1, entry: entry, a: a, d: d, model: e.model, fav: fav, adv: adv, closeEx: d * (c[fill + HOLD - 1].close - entry) / a };
  }
  function first(arr, x) {             // өспейтін емес массивте x-ке жеткен бірінші индекс
    if (!(arr[arr.length - 1] >= x - 1e-9)) return NEVER;
    var lo = 0, hi = arr.length - 1;
    while (lo < hi) { var m = (lo + hi) >> 1; if (arr[m] >= x - 1e-9) hi = m; else lo = m + 1; }
    return lo;
  }
  /* (s, t) үшін нәтиже R (gross): стоп бірінші/бір шамда → −1; тейк бірінші → t/s; екеуі де емес → мерзімі бітті */
  function outcome(su, s, t) {
    var ta = first(su.adv, s), tf = first(su.fav, t);
    if (ta < NEVER && ta <= tf) return -1;
    if (tf < NEVER) return t / s;
    return su.closeEx / s;
  }

  /* ---- (s,t) торы бойынша жинақталған статистика; walk-forward: advance(i) тек res ≤ i сетаптарды қосады ---- */
  function Table() { this.q = []; this.p = 0; this.n = 0; this.sum = new Float64Array(NS * NT); this.sq = new Float64Array(NS * NT); this.win = new Int32Array(NS * NT); this.sorted = false; }
  Table.prototype.add = function (su) { if (su) { this.q.push(su); this.sorted = false; } };
  Table.prototype.advance = function (i) {
    if (!this.sorted) { this.q.sort(function (x, y) { return x.res - y.res; }); this.sorted = true; }
    while (this.p < this.q.length && this.q[this.p].res <= i) this._acc(this.q[this.p++]);
  };
  Table.prototype._acc = function (su) {
    var ta = new Array(NS), tf = new Array(NT), si, ti, k;
    for (si = 0; si < NS; si++) ta[si] = first(su.adv, (S0 + si) / 10);
    for (ti = 0; ti < NT; ti++) tf[ti] = first(su.fav, (T0 + ti) / 10);
    for (si = 0; si < NS; si++) {
      var s = (S0 + si) / 10;
      for (ti = 0; ti < NT; ti++) {
        var t = (T0 + ti) / 10, r, w = 0;
        if (ta[si] < NEVER && ta[si] <= tf[ti]) r = -1;
        else if (tf[ti] < NEVER) { r = t / s; w = 1; }
        else r = su.closeEx / s;
        k = si * NT + ti; this.sum[k] += r; this.sq[k] += r * r; this.win[k] += w;
      }
    }
    this.n++;
  };
  Table.prototype.cell = function (si, ti) {          // si,ti — 0.1 ATR торының индекстері (4..30 / 4..100)
    var k = (si - S0) * NT + (ti - T0), n = this.n;
    if (n < 2) return { n: n, mean: 0, se: 1, pwin: 0 };
    var m = this.sum[k] / n, v = Math.max(0, (this.sq[k] - n * m * m) / (n - 1));
    return { n: n, mean: m, se: Math.sqrt(v / n), pwin: this.win[k] / n };
  };

  /* ---- ең жақсы (стоп, тейк) таңдау ---- */
  function chooseExit(tbl, ctx, c, atr, e, o) {
    o = o || {};
    var i = e.i, d = e.dir, a = atr[i], bps = o.bps === undefined ? 6 : o.bps, z = o.z === undefined ? 1 : o.z, minRr = o.minRr === undefined ? 0.7 : o.minRr;
    if (!(a > 0)) return null;
    var px = e.entry === null ? c[i].close : e.entry;
    if (d > 0 ? e.sl >= px : e.sl <= px) return null;
    var sBase = Math.ceil(Math.abs(px - e.sl) / a * 10 - 1e-9), sSet = {}, k;
    [0, 3, 6, 10].forEach(function (off) { sSet[sBase + off] = 'құрылым' + (off ? '+' + off / 10 : ''); });
    var behind = pools(ctx, i, -d, px, a, 0.0);
    for (k = 0; k < behind.length; k++) {                   // құрылымдық стоптың артындағы ең жақын ликвид: стопты соның ар жағына
      var bp = behind[k].p, past = d > 0 ? e.sl - bp : bp - e.sl;
      if (past > 0 && past <= 1.5 * a) { var sx = Math.ceil(Math.abs(px - (d > 0 ? bp - 0.1 * a : bp + 0.1 * a)) / a * 10 - 1e-9); if (!sSet[sx]) sSet[sx] = 'ликвид артында'; break; }
    }
    var ps = pools(ctx, i, d, px, a, 0.4), best = null, alts = [];
    Object.keys(sSet).forEach(function (sk) {
      var si = Number(sk); if (si < S0 || si > S1) return;
      var sv = si / 10, cost = 2 * bps / 1e4 * px / (sv * a);
      ps.forEach(function (pl) {
        var dist = Math.abs(pl.p - px) / a, ti = Math.floor((dist - 0.1) * 10 + 1e-9);
        if (ti < T0 || ti > T1 || ti / 10 < minRr * sv) return;
        var cell = tbl.cell(si, ti), ev = cell.mean - cost, lb = ev - z * cell.se;
        var cand = { s: sv, t: ti / 10, sl: px - d * sv * a, tp: px + d * ti / 10 * a, rr: ti / 10 / sv, pwin: cell.pwin, ev: ev, lb: lb, n: cell.n, kind: pl.kind, w: pl.w, stop: sSet[sk], pool: pl.p };
        alts.push(cand);
        if (!best || cand.lb > best.lb) best = cand;
      });
    });
    if (best) best.alts = alts.sort(function (x, y) { return y.lb - x.lb; }).slice(0, 5);
    return best;
  }

  /* ---- симуляция: бір сетапты берілген sl/tp-мен ойнату (models.simulate семантикасы) ---- */
  function play(c, e, sl, tp, maxHold) {
    var n = c.length, i = e.i, d = e.dir, fill = null, entry, j, limit = e.entry !== null;
    maxHold = maxHold || HOLD;
    if (!limit) {
      if (i + 1 >= n) return null;
      fill = i + 1; entry = c[fill].open;
      if ((d > 0 && (entry <= sl || entry >= tp)) || (d < 0 && (entry >= sl || entry <= tp))) return null;
    } else {
      entry = e.entry;
      for (j = i + 1; j < Math.min(i + 1 + e.valid, n); j++) {
        if ((d > 0 && c[j].low <= entry) || (d < 0 && c[j].high >= entry)) { fill = j; break; }
        if ((d > 0 && c[j].high >= tp) || (d < 0 && c[j].low <= tp)) return null;
      }
      if (fill === null) return null;
    }
    var risk = Math.abs(entry - sl), last = Math.min(fill + maxHold, n);
    if (!(risk > 0)) return null;
    for (j = fill; j < last; j++) {
      var hitSl = d > 0 ? c[j].low <= sl : c[j].high >= sl, hitTp = d > 0 ? c[j].high >= tp : c[j].low <= tp;
      if (hitSl) return { fill: fill, ex: j, entry: entry, risk: risk, r: -1, status: 'loss' };
      if (hitTp && !(j === fill && limit)) return { fill: fill, ex: j, entry: entry, risk: risk, r: Math.abs(tp - entry) / risk, status: 'win' };
    }
    if (fill + maxHold > n) return { fill: fill, ex: null, entry: entry, risk: risk, r: null, status: 'open' };
    j = last - 1;
    return { fill: fill, ex: j, entry: entry, risk: risk, r: d * (c[j].close - entry) / risk, status: 'timeout' };
  }

  return { HOLD: HOLD, MODELS: MODELS, allEntries: allEntries, prep: prep, pools: pools, mkSetup: mkSetup, first: first, outcome: outcome, Table: Table, chooseExit: chooseExit, play: play, grid: { S0: S0, S1: S1, T0: T0, T1: T1 } };
});

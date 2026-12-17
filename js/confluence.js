/* ICT Signal Lab — confluence.js
   Барлық кіру модельдерін (ICT sweep+MSS+FVG, IFVG, Order block, Turtle soup) бір жүйеге біріктіреді
   және әр сетапты 7 расталумен бағалайды. TP — «авто RR»: жақын бұзылмаған қарсы ликвидтік деңгей.
   Look-ahead жоқ: барлық белгілер сигнал шамы жабылғанда белгілі деректен. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'), require('./models.js'));
  else root.ICTConfluence = factory(root.ICTEngine, root.ICTModels);
})(typeof self !== 'undefined' ? self : this, function (E, M) {
  'use strict';
  var TAGS = ['HTF', 'Bias', 'MTF', 'P/D', 'Fibo', 'Liq', 'KZ', 'Vol', 'SNR', 'SMT', 'AMD', 'CHoCH', 'BOS', 'Кластер', 'Disp', 'Engulf', 'Imb', 'TPO', 'VP'];
  var TAG_HELP = {
    'HTF': 'Күндік тренд бағытымен (EMA50/EMA200)', 'Bias': 'Күн bias-ы (ертеңгі PDH/PDL жабылу логикасы) сигнал бағытымен сәйкес', 'P/D': 'Premium/Discount: long — дисконтта, short — премиумда',
    'Fibo': 'Соңғы импульстің 50–79% кері қайтуында (OTE)', 'Liq': 'Алдыңғы күн биігі/төмені (немесе тең деңгей) ликвидтігі алынды',
    'KZ': 'Killzone уақыты (Лондон/Нью-Йорк)', 'Vol': 'Соңғы шамдарда көлем өсімі', 'SNR': 'Malaysian SnR: fresh A/V деңгейінің жанында (0.3 ATR)', 'MTF': 'Екі жоғары таймфреймнің құрылымы (HH/HL немесе LH/LL) сигнал бағытымен', 'SMT': 'BTC/ETH дивергенциясы: екі активтің біреуі ғана жаңа экстремум жасады', 'AMD': 'PO3: Азия диапазоны sweep болып, қайта ішке жабылды', 'CHoCH': 'Соңғы 30 шамда сигнал бағытындағы CHoCH', 'BOS': 'Соңғы 30 шамда сигнал бағытындағы BOS', 'Кластер': 'Басқа модельдің аймағымен беттесті', 'Disp': 'Соңғы 5 шамда сигнал бағытындағы displacement (күшті импульс)', 'Engulf': 'Соңғы 3 шамда сигнал бағытындағы engulfing', 'Imb': 'Баға сол бағыттағы әлі жабылмаған FVG/Volume Imbalance аймағында', 'TPO': 'Алдыңғы күн TPO деңгейінің (POC/VAH/VAL) жанында', 'VP': 'Алдыңғы күн көлем профилінің (POC/VAH/VAL) жанында'
  };

  function ema(a, n) { var k = 2 / (n + 1), out = [], p = null; for (var i = 0; i < a.length; i++) { p = p === null ? a[i] : a[i] * k + p * (1 - k); out.push(p); } return out; }

  /* күндік контекст: алдыңғы күн биігі/төмені және тренд (тек жабылған күндер) */
  function dayContext(c) {
    var n = c.length, days = [], map = {}, i, d;
    for (i = 0; i < n; i++) {
      d = Math.floor(c[i].time / 86400);
      if (map[d] === undefined) { map[d] = days.length; days.push({ d: d, o: c[i].open, h: c[i].high, l: c[i].low, c: c[i].close }); }
      else { var x = days[map[d]]; x.h = Math.max(x.h, c[i].high); x.l = Math.min(x.l, c[i].low); x.c = c[i].close; }
    }
    var cl = days.map(function (x) { return x.c; }), e50 = ema(cl, 50), e200 = ema(cl, 200);
    function biasOf(y, p) {              // TTrades/ICT daily bias: кешегі күннің өткен күнге қатынасы
      var hs = y.h > p.h, ls = y.l < p.l;
      if (hs && ls) return y.c > p.h ? 1 : y.c < p.l ? -1 : 0;
      if (hs) return y.c > p.h ? 1 : -1;
      if (ls) return y.c < p.l ? -1 : 1;
      return p.c > p.o ? 1 : -1;         // inside bar: алдыңғы шамнан
    }
    var pdh = new Array(n), pdl = new Array(n), tr = new Array(n), bias = new Array(n);
    for (i = 0; i < n; i++) {
      var di = map[Math.floor(c[i].time / 86400)], intraday = true;
      var pj = di - 1;
      if (pj < 0) { pdh[i] = pdl[i] = NaN; tr[i] = 0; bias[i] = 0; continue; }
      bias[i] = pj >= 1 ? biasOf(days[pj], days[pj - 1]) : 0;
      pdh[i] = days[pj].h; pdl[i] = days[pj].l;
      tr[i] = pj < 200 ? 0 : (cl[pj] > e50[pj] && e50[pj] > e200[pj] ? 1 : cl[pj] < e50[pj] && e50[pj] < e200[pj] ? -1 : 0);
    }
    return { pdh: pdh, pdl: pdl, trend: tr, bias: bias };
  }

  function barSeconds(c) {
    var d = []; for (var i = 1; i < Math.min(c.length, 200); i++) d.push(c[i].time - c[i - 1].time);
    d.sort(function (a, b) { return a - b; }); return d.length ? d[Math.floor(d.length / 2)] : 3600;
  }

  function detect(c, opts) {
    opts = opts || {};
    var n = c.length, ext = opts.rr === 'ext', auto = opts.rr === 'auto' || opts.rr === undefined, fixedRr = typeof opts.rr === 'number' ? opts.rr : 2;
    var minScore = opts.minScore === undefined ? 0 : opts.minScore;
    var atr = E.atrSeries(c, 14), bs = barSeconds(c), intraday = bs < 86400;
    var sw = M.swings(c, 2), list = [], cnt = new Array(n), i, k;
    for (i = 0; i < n; i++) { (sw[i] || []).forEach(function (s) { list.push({ ci: i, kind: s[0], idx: s[1], p: s[2] }); }); cnt[i] = list.length; }
    var dc = dayContext(c);

    /* 1) барлық модельдерден кіру ордерлері */
    var ents = [];
    E.detectSignals(c, { rr: 2 }).trades.forEach(function (t) {
      ents.push({ i: t.createdIdx, dir: t.dir === 'long' ? 1 : -1, entry: t.entry, sl: t.sl, valid: 36, model: 'ict', level: t.level, swingIdx: t.swingIdx, sweepIdx: t.sweepIdx,
        zone: t.fvg ? { i0: t.fvg.i0, lo: t.fvg.lo, hi: t.fvg.hi } : null });
    });
    ['ifvg', 'ob', 'turtle', 'bpr', 'sb', 'snr', 'choch', 'bos', 'fz', 'disp', 'engulf'].forEach(function (m) {
      var fn = { ifvg: M.entriesIfvg, ob: M.entriesOb, turtle: M.entriesTurtle, bpr: M.entriesBpr, sb: M.entriesSb, snr: M.entriesSnr, choch: M.entriesChoch, bos: M.entriesBos, fz: M.entriesFz, disp: M.entriesDisp, engulf: M.entriesEngulf }[m];
      fn(c, atr).forEach(function (e) { e.model = m; ents.push(e); });
    });

    var slBuf = opts.slBuf || 0;
    if (slBuf > 0) ents.forEach(function (e) { var aa = atr[e.i]; if (aa > 0) e.sl = e.dir > 0 ? e.sl - slBuf * aa : e.sl + slBuf * aa; });
    var lv = M.snrLevels(c), lvByBorn = lv;                // born бойынша өспелі
    var stEv = M.structure(c, 2), smt = opts.ref ? M.smtFlags(c, opts.ref, 24) : null, amd = intraday && bs <= 3600 ? M.amdFlags(c) : null;
    var HS = bs <= 900 ? [3600, 14400] : bs <= 3600 ? [14400, 86400] : bs <= 14400 ? [86400, 604800] : null;
    var dispD = M.dispDirs(c, atr), engD = M.engulfDirs(c, atr), imb = M.imbZones(c, atr);
    var tpoL = intraday ? M.profileLevels(c, 'tpo') : null, vpL = intraday ? M.profileLevels(c, 'vp') : null;
    var mtf1 = HS ? M.htfTrend(c, HS[0]) : null, mtf2 = HS ? M.htfTrend(c, HS[1]) : null;
    function evNear(i, type, d) { var lo = 0, hi = stEv.length; while (lo < hi) { var m = (lo + hi) >> 1; if (stEv[m].i <= i) lo = m + 1; else hi = m; } for (var q = lo - 1; q >= 0 && stEv[q].i >= i - 30; q--) if (stEv[q].dir === d && stEv[q].type === type) return true; return false; }
    /* 2) әр ордерге расталулар */
    function volOk(i) {
      var s = 0, m = 0, j; if (i < 25) return false;
      for (j = i - 24; j < i - 4; j++) s += c[j].volume; s /= 20; if (!(s > 0)) return false;
      for (j = i - 4; j <= i; j++) m = Math.max(m, c[j].volume); return m >= 1.5 * s;
    }
    function lvLo(i) { var lo = 0, hi = lv.length; while (lo < hi) { var mid = (lo + hi) >> 1; if (lv[mid].born < i - 600) lo = mid + 1; else hi = mid; } return lo; }
    ents.forEach(function (e) {
      var i = e.i, d = e.dir, a = atr[i], px = e.entry === null ? c[i].close : e.entry, tags = [], j;
      e.px = px;
      if (!(a > 0)) { e.score = -1; return; }
      // HTF тренд
      if (dc.trend[i] === d) tags.push('HTF');
      if (intraday && dc.bias[i] === d) tags.push('Bias');
      if (mtf1 && mtf1[i] === d && mtf2[i] === d) tags.push('MTF');
      if (smt && (d > 0 ? smt.bull[i] : smt.bear[i])) tags.push('SMT');
      if (amd && (d > 0 ? amd.bull[i] : amd.bear[i])) tags.push('AMD');
      if (evNear(i, 'CHOCH', d)) tags.push('CHoCH');
      if (evNear(i, 'BOS', d)) tags.push('BOS');
      // Premium / Discount (соңғы 100 шам диапазоны)
      var hi = -Infinity, lo = Infinity;
      for (j = Math.max(0, i - 100); j <= i; j++) { if (c[j].high > hi) hi = c[j].high; if (c[j].low < lo) lo = c[j].low; }
      if (hi > lo && ((d > 0 && px < (hi + lo) / 2) || (d < 0 && px > (hi + lo) / 2))) tags.push('P/D');
      // Fibo OTE: соңғы импульс сегментінің 50–79% кері қайтуы
      var m = cnt[i], H = null, L = null;
      for (j = m - 1; j >= 0 && j >= m - 12; j--) {
        var s = list[j];
        if (d > 0) { if (!H && s.kind === 'H') H = s; else if (H && s.kind === 'L' && s.idx < H.idx) { L = s; break; } }
        else { if (!L && s.kind === 'L') L = s; else if (L && s.kind === 'H' && s.idx < L.idx) { H = s; break; } }
      }
      e.leg = H && L && H.p - L.p >= a ? { H: H.p, L: L.p } : null;
      if (H && L && H.p - L.p >= a) {
        var ret = d > 0 ? (H.p - px) / (H.p - L.p) : (px - L.p) / (H.p - L.p);
        if (ret >= 0.5 && ret <= 0.79) tags.push('Fibo');
      }
      // Ликвидтік: алдыңғы күн биігі/төмені алынды немесе turtle (тең деңгей)
      var liq = e.model === 'turtle';
      if (!liq && intraday && dc.pdl[i] === dc.pdl[i]) {
        for (j = Math.max(0, i - 20); j <= i; j++) {
          if (d > 0 && c[j].low < dc.pdl[i] && c[i].close > dc.pdl[i]) { liq = true; break; }
          if (d < 0 && c[j].high > dc.pdh[i] && c[i].close < dc.pdh[i]) { liq = true; break; }
        }
      }
      if (liq) tags.push('Liq');
      // Killzone
      if (intraday) { var h = Math.floor((c[i].time % 86400) / 3600); if ((h >= 7 && h <= 10) || (h >= 12 && h <= 15)) tags.push('KZ'); }
      // Көлем
      if (volOk(i)) tags.push('Vol');
      // Displacement / Engulfing (тек өткен шамдар)
      for (j = Math.max(0, i - 4); j <= i; j++) if (dispD[j] === d) { tags.push('Disp'); break; }
      for (j = Math.max(0, i - 2); j <= i; j++) if (engD[j] === d) { tags.push('Engulf'); break; }
      // Imbalance: баға сол бағыттағы тірі FVG/VI аймағында (аймақ i-ден бұрын туған, i-ге дейін жабылмаған)
      for (j = 0; j < imb.length; j++) {
        var Z = imb[j]; if (Z.born >= i) break;
        if (Z.d !== d || i - Z.born > 150 || (Z.dead !== null && Z.dead <= i)) continue;
        if (px >= Z.lo - 0.1 * a && px <= Z.hi + 0.1 * a) { tags.push('Imb'); break; }
      }
      // TPO / көлем профилі: алдыңғы күн POC/VAH/VAL жанында (long — төменгі жақ/POC, short — жоғарғы жақ/POC)
      [[tpoL, 'TPO'], [vpL, 'VP']].forEach(function (pr) {
        var P = pr[0] && pr[0][i]; if (!P) return;
        var near = Math.abs(P.poc - px) <= 0.3 * a || (d > 0 ? Math.abs(P.val - px) <= 0.3 * a : Math.abs(P.vah - px) <= 0.3 * a);
        if (near) tags.push(pr[1]);
      });
      // MSNR: fresh A/V деңгейі жақын (long — V төменде/жанында, short — A жоғарыда/жанында)
      for (var q = lvLo(i); q < lv.length && lv[q].born < i; q++) {
        var Lv = lv[q];
        if (i - Lv.born > 600 || Math.abs(Lv.p - px) > 0.3 * a) continue;
        if (((d > 0 && Lv.kind === 'V') || (d < 0 && Lv.kind === 'A')) && M.snrFresh(Lv, i)) { tags.push('SNR'); break; }
      }
      e.tags = tags;
    });
    // Кластер: басқа модельдің сол бағыттағы ордері ӨТКЕНДЕ немесе сол шамда болды (48 шам, 0.5 ATR); болашақты қарамайды
    ents.forEach(function (e) {
      if (e.score === -1) return;
      var a = atr[e.i];
      var hit = ents.some(function (o) { return o !== e && o.model !== e.model && o.dir === e.dir && o.i <= e.i && e.i - o.i <= 48 && Math.abs((o.entry === null ? o.px : o.entry) - e.px) <= 0.5 * a; });
      if (hit) e.tags.push('Кластер');
      e.score = e.tags.length;
    });
    if (opts.rawOnly) return { ents: ents.filter(function (e) { return e.score >= 0; }), atr: atr, dc: dc, mtf1: mtf1, mtf2: mtf2, smt: smt, amd: amd, lv: lv, stEv: stEv, imb: imb };

    /* 3) авто RR: жақын бұзылмаған қарсы ликвидтік деңгей (swing) */
    ents.forEach(function (e) {
      if (e.score < 0) return;
      var risk = Math.abs(e.px - e.sl), d = e.dir, best = null, i = e.i, jj, s, broken, t;
      if (!(risk > 0)) { e.score = -1; return; }
      if (ext) {                         // Fib extension мақсаттары: 1.272 / 1.414 / 1.618 (соңғы импульс аяғынан)
        if (!e.leg) { e.score = -1; return; }
        var rg = e.leg.H - e.leg.L, got = null;
        [1.272, 1.414, 1.618].forEach(function (k) {
          if (got !== null) return;
          var dd = d > 0 ? e.leg.L + k * rg - e.px : e.px - (e.leg.H - k * rg);
          if (dd >= 1.5 * risk && dd <= 6 * risk) got = dd;
        });
        if (got === null) e.score = -1; else e.rr = got / risk;
        return;
      }
      if (!auto) { e.rr = fixedRr; return; }
      for (jj = cnt[i] - 1; jj >= 0 && jj >= cnt[i] - 60; jj--) {
        s = list[jj];
        if ((d > 0 && s.kind !== 'H') || (d < 0 && s.kind !== 'L')) continue;
        var dist = d > 0 ? s.p - e.px : e.px - s.p;
        if (dist < 1.5 * risk || dist > 6 * risk) continue;
        broken = false;
        for (t = s.idx + 1; t <= i; t++) if ((d > 0 && c[t].high > s.p) || (d < 0 && c[t].low < s.p)) { broken = true; break; }
        if (broken) continue;
        if (!best || dist < best) best = dist;
      }
      if (best === null) e.score = -1; else e.rr = best / risk;
    });

    var kept = ents.filter(function (e) { return e.score >= minScore && e.score >= 0; });
    var out;
    if (opts.perModel) {                 // зерттеу режимі: әр модель өз алдына (бір модель көп сигналмен басқаларын «жауып» тастамасын)
      out = { trades: [], pending: [] };
      var by = {}; kept.forEach(function (e) { (by[e.model] = by[e.model] || []).push(e); });
      Object.keys(by).forEach(function (k) { var r = M.simulate(c, by[k], atr, fixedRr, 'ict'); out.trades = out.trades.concat(r.trades); out.pending = out.pending.concat(r.pending); });
      var nid = 1; out.trades.sort(function (a, b) { return a.createdIdx - b.createdIdx; }); out.trades.forEach(function (t) { t.id = nid++; }); out.pending.forEach(function (t) { t.id = nid++; });
    } else out = M.simulate(c, kept, atr, fixedRr, 'ict');
    function enrich(t) {
      var src = kept.filter(function (e) { return e.i === t.createdIdx && e.sl === t.sl && e.model === t.model; })[0];
      t.tags = src ? src.tags : []; t.conf = t.tags.length; t.score = Math.round(t.conf / TAGS.length * 100);
      return t;
    }
    out.trades.forEach(enrich); out.pending.forEach(enrich);
    out.opts = { retraceWindow: 48, rr: auto ? 'auto' : ext ? 'ext' : fixedRr, slBuf: slBuf };
    out.total = ents.length; out.eligible = kept.length;
    return out;
  }

  return { detect: detect, dayContext: dayContext, TAGS: TAGS, TAG_HELP: TAG_HELP };
});

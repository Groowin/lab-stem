/* ICT Signal Lab — brain.js  («AI миы»)
   Барлық логиканы бір жүйеге біріктіреді:
     1) Нарық контексті: күндік тренд мен bias, көп ТФ құрылымы, волатильдік режимі, сессия / PO3 / Silver Bullet терезесі, SMT (BTC↔ETH),
        premium/discount, жақын ликвид пулдары, fresh MSNR деңгейлері, тірі FVG/IFVG, белсенді 141–161 аймақтары.
     2) Кандидаттар: ICT модельдері (sweep+MSS+FVG, IFVG, OB, Turtle, BPR, Silver Bullet, MSNR, CHoCH, BOS, Displacement, Engulfing, Fib-ABCD),
        ИМПУЛЬС (негізгі сетап, 4h: импульс + закрепление + күндік тренд, impulse.js), FXC (141–161 аймағынан тыс закрепление → жалғасу),
        CRT (үлкен ТФ диапазоны + кіші ТФ синхроны, TP1-де 50%).
     3) Шығу: ICT кандидаттарында SL/TP тұрақты 1:N емес — құрылымдық стоп, артындағы ликвид, алдағы пулдар (EQH/EQL, swing, PDH/PDL, PWH/PWL) және
        тек өткен сетаптардан жиналған тарихи ықтималдық кестесі (exits.js, walk-forward). Импульс/FXC/CRT — зерттелген өз ережелерімен.
        141–161 реакциясы (аймақтан қарсы кіру) сөндірілген: 4h-та −0.34…−0.49 ATR (reports/behavior_2026-12-27.txt).
     4) ML: онлайн логистикалық регрессия (AdaGrad). Сетап нәтижесі белгілі болған сәтте ғана үйренеді (walk-forward, look-ahead жоқ).
        Модельдің бастапқы сенімі — зерттеу нәтижесі (PRIOR, комиссиядан кейінгі R), дерек көбейген сайын ML бағасына ауысады.
     5) Баға: EV = p·RR − (1−p) − комиссия (R). Волатильдік жоғары кезде басымдық жоғары. Сыныптар: A+ / A / B / өткізу.
   Барлығы шам жабылғанда белгілі деректен есептеледі. Тест: tests/test_brain.js (префикс: болашақ шамдар өткен бағаны өзгертпейді). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'), require('./models.js'), require('./confluence.js'), require('./exits.js'), require('./fxc.js'), require('./crt.js'), require('./impulse.js'));
  else root.ICTBrain = factory(root.ICTEngine, root.ICTModels, root.ICTConfluence, root.ICTExits, root.ICTFxc, root.ICTCrt, root.ICTImpulse);
})(typeof self !== 'undefined' ? self : this, function (E, M, CF, X, FX, CRT, IM) {
  'use strict';

  var NAMES = { imp: 'Импульс', ict: 'Sweep+MSS+FVG', ifvg: 'IFVG', ob: 'Order block', turtle: 'Turtle soup', bpr: 'BPR', sb: 'Silver Bullet', snr: 'MSNR', choch: 'CHoCH',
    bos: 'BOS', fz: 'Fib ABCD 141', disp: 'Displacement', engulf: 'Engulfing', fxc: 'FXC 141 закрепление', crt: 'CRT' };
  /* Зерттеу нәтижелері (комиссиядан кейінгі орташа R, research-* тармақтары). AI-дың бастапқы сенімі; дерек жиналған сайын әлсірейді. */
  var PRIOR = { ict: -0.15, ifvg: -0.2, ob: -0.15, turtle: -0.15, bpr: -0.15, sb: -0.1, snr: -0.1, choch: -0.15, bos: -0.1, fz: -0.1, disp: -0.1, engulf: -0.15,
    imp: 0.15, fxc: 0.18, crt: -0.05 };      // imp: 26 монета, 2023-07-ден кейін +0.164R (t 1.2) — төмен қарай дөңгелектелген
  var PRIOR_K = 40;                       // prior салмағы (жалған сетап саны)
  var MODELS = Object.keys(NAMES);
  var TAGS = CF.TAGS;
  var GRADE = { 'A+': 0.20, A: 0.10, B: 0.0 };   // + төменгі шек: A+ — evLo ≥ 0.10, A — evLo ≥ 0

  /* ---------- көмекшілер ---------- */
  function barSec(c) { var d = []; for (var i = 1; i < Math.min(c.length, 200); i++) d.push(c[i].time - c[i - 1].time); d.sort(function (a, b) { return a - b; }); return d.length ? d[d.length >> 1] : 3600; }
  function daily(c) {                       // тек толық жабылған UTC күндер
    var bs = barSec(c), out = [], i = 0, n = c.length;
    if (bs >= 86400) return c.slice();
    while (i < n) {
      var d = Math.floor(c[i].time / 86400) * 86400, j = i, hi = -Infinity, lo = Infinity, v = 0;
      while (j < n && Math.floor(c[j].time / 86400) * 86400 === d) { hi = Math.max(hi, c[j].high); lo = Math.min(lo, c[j].low); v += c[j].volume || 0; j++; }
      if (c[j - 1].time + bs >= d + 86400) out.push({ time: d, open: c[i].open, high: hi, low: lo, close: c[j - 1].close, volume: v });
      i = j;
    }
    return out;
  }
  function pctRank(arr, i, look) {         // arr[i]-дің соңғы look мәндер ішіндегі перцентилі (тек өткен)
    var lo = Math.max(0, i - look), cnt = 0, tot = 0, v = arr[i];
    for (var j = lo; j < i; j++) { if (arr[j] === arr[j]) { tot++; if (arr[j] <= v) cnt++; } }
    return tot >= 50 ? cnt / tot : 0.5;
  }
  function hourUTC(t) { return Math.floor((t % 86400) / 3600); }
  function session(t) { var h = hourUTC(t); return h < 7 ? 'asia' : h < 12 ? 'london' : h < 17 ? 'ny' : 'late'; }

  /* ---------- ТЕК ЗЕРТТЕУ ҮШІН (AI қолданбайды, tests/research_behavior.js) — 141–161 реакциясы (fade): аймаққа тиді → k-дан төмен қайта жабылды (закрепление болмады) → келесі ашылуда қарсы кіру ----------
     u-координата: 0 = импульс басы (A), 1 = соңы (B), аймақ [k, k+0.204]. Стоп — аймақтың арғы шеті + 0.15 ATR, тейк — k − 0.414 (зерттеу ережесі). */
  function fadeEntries(c, atr, k, legsCache) {
    var out = [], seen = {}, n = c.length, WZ = FX.WZ;
    legsCache.forEach(function (g) {
      var u = function (p) { return g.d > 0 ? (p - g.A) / g.L : (g.A - p) / g.L; }, P = function (x) { return g.A + g.d * x * g.L; };
      var t = -1, j;
      for (j = g.ci + 1; j < Math.min(n, g.ci + 121); j++) {
        var b = c[j], lo = g.d > 0 ? u(b.low) : u(b.high), hi = g.d > 0 ? u(b.high) : u(b.low);
        if (lo <= 0) return;
        if (hi >= k) { t = j; break; }
      }
      if (t < 0) return;
      for (j = t; j < Math.min(n, t + 6); j++) {
        var cl = u(c[j].close), far = g.d > 0 ? u(c[j].high) : u(c[j].low);
        if (far >= k + WZ + 0.1 || cl >= k + WZ) return;                // аймақтан тыс кетті / закрепление → реакция емес
        if (cl < k && j > t - 1) {
          var a = atr[j]; if (!(a > 0)) return;
          var key = j + '|' + g.d; if (seen[key]) return; seen[key] = 1;
          var slU = k + WZ + 0.15 * a / g.L, tpU = k - 0.414;
          out.push({ i: j, dir: -g.d, entry: null, sl: P(slU), tpFixed: P(tpU), valid: 1, model: k > 2 ? 'f241' : 'f141', level: P(k), swingIdx: g.aIdx,
            zone: { i0: g.bIdx, lo: Math.min(P(k), P(k + WZ)), hi: Math.max(P(k), P(k + WZ)) }, leg: { A: g.A, B: g.B, aIdx: g.aIdx, bIdx: g.bIdx, k: k } });
          return;
        }
      }
    });
    return out;
  }

  /* ---------- бір сетапты ойнату (статуспен: pending / open / win / loss / timeout) ---------- */
  function playOne(c, e, sl, tp, hold) {
    var n = c.length, r = X.play(c, e, sl, tp, hold);
    if (r) return r;
    if (e.entry === null) return e.i + 1 >= n ? { status: 'pending', fill: null, ex: null, r: null } : null;
    // лимит әлі толмаған: мерзімі біткен жоқ па
    for (var j = e.i + 1; j < Math.min(e.i + 1 + e.valid, n); j++) {
      if ((e.dir > 0 && c[j].low <= e.entry) || (e.dir < 0 && c[j].high >= e.entry)) return null;
      if ((e.dir > 0 && c[j].high >= tp) || (e.dir < 0 && c[j].low <= tp)) return null;
    }
    return e.i + e.valid >= n - 1 ? { status: 'pending', fill: null, ex: null, r: null } : null;
  }

  /* ---------- ML: онлайн логистикалық регрессия ---------- */
  function Logit(dim) { this.w = new Float64Array(dim); this.g = new Float64Array(dim); this.n = 0; this.lr = 0.15; this.l2 = 1e-3; }
  Logit.prototype.p = function (x) { var z = 0; for (var k = 0; k < x.length; k++) z += this.w[k] * x[k]; return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))); };
  Logit.prototype.learn = function (x, y) {
    var e = this.p(x) - y;
    for (var k = 0; k < x.length; k++) { if (!x[k]) continue; var gr = e * x[k] + this.l2 * this.w[k]; this.g[k] += gr * gr; this.w[k] -= this.lr * gr / Math.sqrt(this.g[k] + 1e-8); }
    this.n++;
  };

  /* онлайн сызықтық регрессия (AdaGrad): тікелей таза R-ді болжайды — RR әртүрлі сетаптарды әділ салыстыру үшін */
  function Lin(dim) { this.w = new Float64Array(dim); this.g = new Float64Array(dim); this.n = 0; this.lr = 0.05; this.l2 = 1e-3; }
  Lin.prototype.f = function (x) { var z = 0; for (var k = 0; k < x.length; k++) z += this.w[k] * x[k]; return z; };
  Lin.prototype.learn = function (x, y) {
    var e = this.f(x) - y;
    for (var k = 0; k < x.length; k++) { if (!x[k]) continue; var gr = e * x[k] + this.l2 * this.w[k]; this.g[k] += gr * gr; this.w[k] -= this.lr * gr / Math.sqrt(this.g[k] + 1e-8); }
    this.n++;
  };

  /* белгілер векторы (тек сигнал сәтіндегі ақпарат) */
  var FEAT = ['bias'].concat(MODELS.map(function (m) { return 'm:' + m; }), TAGS.map(function (t) { return 't:' + t; }),
    ['trendWith', 'trendAgainst', 'mtfWith', 'biasWith', 'volHigh', 'volLow', 'volPct', 'rrLog', 'rrInv', 'stopAtr', 'costR', 'asia', 'london', 'ny', 'nTags', 'long']);
  function features(s) {
    var x = new Array(FEAT.length).fill(0), k = 0;
    x[k++] = 1;
    MODELS.forEach(function (m) { x[k++] = s.model === m ? 1 : 0; });
    TAGS.forEach(function (t) { x[k++] = s.tags.indexOf(t) >= 0 ? 1 : 0; });
    x[k++] = s.ctx.trend === s.dir ? 1 : 0; x[k++] = s.ctx.trend === -s.dir ? 1 : 0; x[k++] = s.ctx.mtf === s.dir ? 1 : 0; x[k++] = s.ctx.bias === s.dir ? 1 : 0;
    x[k++] = s.ctx.volPct >= 0.7 ? 1 : 0; x[k++] = s.ctx.volPct <= 0.3 ? 1 : 0; x[k++] = s.ctx.volPct - 0.5;
    x[k++] = Math.log(Math.max(0.3, s.rr)) / 2; x[k++] = -Math.log(Math.max(0.3, s.rrEff)); x[k++] = Math.min(4, s.stopAtr) / 4; x[k++] = Math.min(1, s.costR);
    var ss = s.ctx.sess; x[k++] = ss === 'asia' ? 1 : 0; x[k++] = ss === 'london' ? 1 : 0; x[k++] = ss === 'ny' ? 1 : 0;
    x[k++] = Math.min(10, s.tags.length) / 10; x[k++] = s.dir > 0 ? 1 : 0;
    return x;
  }

  /* ========================  НЕГІЗГІ ТАЛДАУ  ======================== */
  function analyze(c, opts) {
    opts = opts || {};
    var n = c.length, bps = opts.bps === undefined ? 6 : opts.bps, bs = barSec(c), intraday = bs < 86400;
    if (n < 300) return { setups: [], ctx: null, stats: null, error: 'Дерек аз (кемі 300 шам керек)' };
    var raw = CF.detect(c, { rawOnly: true, ref: opts.ref }), atr = raw.atr;
    var dd = opts.daily && opts.daily.length > 210 ? opts.daily : daily(c), dTrend = FX.dailyTrend(dd);
    var atrPct = c.map(function (b, i) { return atr[i] / b.close; });

    /* 1) кандидаттар */
    var cands = raw.ents.map(function (e) { return e; });
    var legs = FX.legs(c, atr, 3, 4);
    // FXC: k=1.414 (зерттеудің негізгі нұсқасы) және k=2.414 (екінші аймақ)
    [1.414, 2.414].forEach(function (k) {
      FX.find(c, atr, dTrend, { k: k }).forEach(function (s) {
        cands.push({ i: s.jA, dir: s.d, entry: null, sl: s.sl, tpFixed: s.tp, valid: 1, model: 'fxc', hold: FX.H, tags: [], level: s.A + s.d * k * s.L, swingIdx: s.jA,
          zone: (function () { var p1 = s.A + s.d * k * s.L, p2 = s.A + s.d * (k + FX.WZ) * s.L; return { i0: s.jA - 1, lo: Math.min(p1, p2), hi: Math.max(p1, p2) }; })(),
          leg: { A: s.A, B: s.B, k: k } });
      });
    });
    // Негізгі сетап: импульс + закрепление + күндік тренд. Тек 4h-та тексерілген, сондықтан басқа ТФ-те ұсынылмайды.
    if (bs === IM.CFG.tf) IM.find(c, atr, dTrend, { legs: legs }).forEach(function (q) {
      cands.push({ i: q.i, dir: q.d, entry: null, sl: q.sl, valid: 1, model: 'imp', hold: IM.CFG.hold, tags: [], level: q.level, swingIdx: q.g.bIdx, res: q.res,
        leg: { A: q.g.A, B: q.g.B, aIdx: q.g.aIdx, bIdx: q.g.bIdx, k: 1 } });
    });
    // CRT: кіші ТФ ≤ 2h; үлкен ТФ: 15m/30m → 4h, 1h/2h → 1d
    var per = bs <= 1800 ? 14400 : bs <= 7200 ? 86400 : 0;
    if (per && intraday) CRT.entries(c, bs, per).forEach(function (e) { e.tags = []; e.hold = Math.round(2 * per / bs); cands.push(e); });
    cands.sort(function (a, b) { return a.i - b.i; });

    /* 2) контекст тегтерін толтыру (ICT емес кандидаттар үшін де бірдей белгілер) */
    var tagged = {};
    raw.ents.forEach(function (e) { tagged[e.i + '|' + e.dir] = (tagged[e.i + '|' + e.dir] || []).concat(e.tags || []); });
    cands.forEach(function (e) {
      if (!e.tags || !e.tags.length) {
        var near = tagged[e.i + '|' + e.dir] || [], t = {};
        near.forEach(function (x) { if (x !== 'Кластер') t[x] = 1; });
        if (raw.dc.trend[e.i] === e.dir) t.HTF = 1;
        if (intraday && raw.dc.bias[e.i] === e.dir) t.Bias = 1;
        if (raw.mtf1 && raw.mtf1[e.i] === e.dir && raw.mtf2[e.i] === e.dir) t.MTF = 1;
        if (raw.smt && (e.dir > 0 ? raw.smt.bull[e.i] : raw.smt.bear[e.i])) t.SMT = 1;
        e.tags = Object.keys(t);
      }
    });

    /* 3) ақылды шығу кестесі (ICT модельдері үшін ортақ, walk-forward) */
    var xctx = X.prep(c), tbl = new X.Table();
    cands.forEach(function (e) { if (!e.tpFixed && e.model !== 'crt' && e.model !== 'imp') { var su = X.mkSetup(c, atr, e); if (su) tbl.add(su); } });

    /* 4) әр кандидат: шығу → нәтиже → ML бағасы (тек өткен нәтижелерден) */
    var ml = new Logit(FEAT.length), lin = new Lin(FEAT.length), sk = { n: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0 }, bk = {}, queue = [], dirty = false, setups = [], modelN = {}, modelSum = {}, id = 1;
    function learnUpTo(i) {                 // нәтижесі i шамына дейін белгілі болған сетаптардан ғана үйрену
      if (!queue.length) return;
      if (dirty) { queue.sort(function (a, b) { return a.res - b.res; }); dirty = false; }
      var k = 0;
      while (k < queue.length && queue[k].res <= i) {
        var q = queue[k++]; ml.learn(q.x, q.y); lin.learn(q.x, q.net);
        sk.n++; sk.sx += q.pred; sk.sy += q.net; sk.sxx += q.pred * q.pred; sk.syy += q.net * q.net; sk.sxy += q.pred * q.net;   // ML-дің өз болжамының OOS сапасы
        modelN[q.model] = (modelN[q.model] || 0) + 1; modelSum[q.model] = (modelSum[q.model] || 0) + q.net;
        q.keys.forEach(function (kk) { var b = bk[kk] || (bk[kk] = { n: 0, s: 0, ss: 0 }); b.n++; b.s += q.net; b.ss += q.net * q.net; });
      }
      if (k) queue.splice(0, k);
    }
    cands.forEach(function (e) {
      var i = e.i, a = atr[i]; if (!(a > 0)) return;
      var px = e.entry === null ? c[i].close : e.entry;
      if (e.dir > 0 ? e.sl >= px : e.sl <= px) return;
      var sl, tp, tp1 = null, exitInfo = null, hold = e.hold || X.HOLD;
      if (e.model === 'crt') { sl = e.sl; tp = e.tp2; tp1 = e.tp1; exitInfo = { kind: 'CRT: TP1=50% диапазон, TP2=қарсы шет', stop: 'sweep экстремумы' }; }
      else if (e.model === 'imp') { sl = e.sl; tp = null; exitInfo = { kind: 'жоқ — ' + hold + ' шамнан кейін жабу (' + Math.round(hold * bs / 86400) + ' күн)', stop: '2 ATR' }; }
      else if (e.tpFixed) { sl = e.sl; tp = e.tpFixed; exitInfo = { kind: 'u = k+1.0 (2.414 / 3.414)', stop: 'аймақ артында +0.15 ATR' }; }
      else {
        tbl.advance(i);
        if (tbl.n < 30) return;
        var ch = X.chooseExit(tbl, xctx, c, atr, e, { bps: bps, z: 1 });
        if (!ch) return;
        sl = ch.sl; tp = ch.tp; exitInfo = { kind: ch.kind, stop: ch.stop, pwin: ch.pwin, n: ch.n };
      }
      var risk = Math.abs(px - sl); if (!(risk > 0)) return;
      var rr = tp === null ? IM.CFG.typWin : Math.abs(tp - px) / risk, rrEff = tp1 !== null ? 0.5 * Math.abs(tp1 - px) / risk + 0.5 * rr : rr;
      var costR = 2 * bps / 1e4 / (risk / px);
      var ctxI = { trend: dTrend(c[i].time + bs), bias: intraday ? raw.dc.bias[i] : 0, mtf: raw.mtf1 && raw.mtf1[i] === raw.mtf2[i] ? raw.mtf1[i] : 0,
        volPct: pctRank(atrPct, i, 500), sess: intraday ? session(c[i].time) : 'day' };
      var s = { id: id++, i: i, isLimit: e.entry !== null && e.model !== 'crt', valid: e.valid || 1, hold: hold, model: e.model, name: NAMES[e.model] || e.model, main: e.model === 'imp' && opts.main !== false, dir: e.dir, entry: e.entry, px: px, sl: sl, tp: tp, tp1: tp1, rr: rr, rrEff: rrEff, costR: costR,
        stopAtr: risk / a, tags: e.tags.slice(), ctx: ctxI, zone: e.zone || null, level: e.level, swingIdx: e.swingIdx, sweepIdx: e.sweepIdx, leg: e.leg || null, crt: e.crt || null, exit: exitInfo };
      // ML бағасы — тек осы сәтке дейін нәтижесі белгілі сетаптардан
      learnUpTo(i);
      var x = features(s), p = ml.p(x), evMl = Math.max(-1.2, Math.min(3, lin.f(x)));   // EV — регрессиядан, p — тек ақпарат үшін
      // Иерархиялық тарихи баға: зерттеу prior → модель → модель×тренд → модель×тренд×волатильдік (Bayes shrink, K жалған сетап)
      var prior = PRIOR[s.model] === undefined ? -0.1 : PRIOR[s.model];
      var tk = s.ctx.trend === s.dir ? 'w' : s.ctx.trend === -s.dir ? 'a' : 'f', vk = s.ctx.volPct >= 0.7 ? 'h' : s.ctx.volPct <= 0.3 ? 'l' : 'm';
      var keys = [s.model, s.model + '|' + tk, s.model + '|' + tk + '|' + vk], est = prior, nB = 0, varB = 1.2 * 1.2;
      keys.forEach(function (kk) {
        var b = bk[kk]; if (!b || !b.n) return;
        est = (b.s + PRIOR_K * est) / (b.n + PRIOR_K); nB = b.n;
        if (b.n > 5) varB = Math.max(0.25, (b.ss - b.s * b.s / b.n) / (b.n - 1));
      });
      var nM = modelN[s.model] || 0, base = nM ? (modelSum[s.model] + PRIOR_K * prior) / (nM + PRIOR_K) : prior;
      // ML: өз болжамдары нақты нәтижемен корреляцияланса ғана (t > 2), ±0.15R шегінде түзетеді
      var cv = sk.n > 30 ? (sk.sxy - sk.sx * sk.sy / sk.n) / Math.sqrt(Math.max(1e-12, (sk.sxx - sk.sx * sk.sx / sk.n) * (sk.syy - sk.sy * sk.sy / sk.n))) : 0;
      var tSk = cv * Math.sqrt(Math.max(0, sk.n - 2)) / Math.sqrt(Math.max(1e-9, 1 - cv * cv)), skill = Math.max(0, Math.min(1, (tSk - 2) / 2));
      var ev = est + skill * Math.max(-0.15, Math.min(0.15, evMl - est));
      var evLo = ev - Math.sqrt(varB / (nB + PRIOR_K));
      s.p = p; s.ev = ev; s.evLo = evLo; s.evMl = evMl; s.base = base; s.est = est; s.nB = nB; s.mlN = ml.n; s.skill = skill; s.skillT = tSk; s.keys = keys;
      s.priority = ev * (s.ctx.volPct >= 0.7 ? 1.5 : s.ctx.volPct <= 0.3 ? 0.7 : 1);
      s.grade = ev >= GRADE['A+'] && evLo >= 0.10 ? 'A+' : ev >= GRADE.A && evLo >= 0 ? 'A' : ev >= GRADE.B ? 'B' : '—';
      // нәтиже
      var pl;
      if (s.model === 'crt') {
        var nIdx = c.length - 1;
        if (i + 1 > nIdx) pl = { status: 'pending', fill: null, ex: null, r: null };
        else {
          var end = Math.min(nIdx, i + 1 + hold), sim = CRT.simulate(c, i + 1, end, s.dir, c[i + 1].open, sl, tp1, tp);
          s.entry = c[i + 1].open; s.px = s.entry;
          var r = sim.C, done = i + 1 + hold <= nIdx, exj = null;
          for (var j = i + 1; j <= end; j++) { var b = c[j]; if (s.dir > 0 ? b.low <= sl : b.high >= sl) { exj = j; break; } if (s.dir > 0 ? b.high >= tp : b.low <= tp) { exj = j; break; } }
          if (exj !== null || done) pl = { status: r > 0.05 ? 'win' : r < -0.05 ? 'loss' : 'timeout', fill: i + 1, ex: exj !== null ? exj : end, r: r };
          else pl = { status: 'open', fill: i + 1, ex: null, r: null };
        }
      } else pl = e.model === 'imp' ? e.res : playOne(c, e, sl, tp, hold);
      if (!pl) return;
      s.status = pl.status; s.fillIdx = pl.fill; s.exitIdx = pl.ex; s.r = pl.r; if (pl.entry !== undefined) s.entry = pl.entry;
      if (s.entry === null) s.entry = px;
      s.exitPrice = pl.price !== undefined ? pl.price : pl.ex !== null && pl.ex !== undefined ? (pl.status === 'win' ? tp : pl.status === 'loss' ? sl : c[pl.ex].close) : null;
      s.net = typeof s.r === 'number' ? s.r - costR - (s.model === 'imp' ? IM.fundR(s.dir, pl.ex - pl.fill + 1, risk / px) : 0) : null;
      if (typeof s.r === 'number') { dirty = true; queue.push({ res: s.exitIdx, x: x, y: s.net > 0 ? 1 : 0, net: Math.max(-1.5, Math.min(8, s.net)), model: s.model, pred: evMl, keys: s.keys }); }
      setups.push(s);
    });

    /* 5) статистика: тек ML жаттыққаннан кейінгі (walk-forward OOS) сетаптар */
    var warm = setups.length ? setups[Math.floor(setups.length * 0.3)].i : 0;
    function st(arr) {
      var d = arr.filter(function (s) { return typeof s.net === 'number'; }), n2 = d.length; if (!n2) return { n: 0 };
      var m = 0, w = 0, sd = 0; d.forEach(function (s) { m += s.net; if (s.net > 0) w++; }); m /= n2;
      d.forEach(function (s) { sd += (s.net - m) * (s.net - m); }); sd = n2 > 1 ? Math.sqrt(sd / (n2 - 1)) : 0;
      return { n: n2, win: w / n2, exp: m, ci: n2 > 1 ? 1.96 * sd / Math.sqrt(n2) : null, sum: m * n2 };
    }
    var oos = setups.filter(function (s) { return s.i >= warm; }), byModel = {}, byGrade = {};
    oos.forEach(function (s) { (byModel[s.model] = byModel[s.model] || []).push(s); (byGrade[s.grade] = byGrade[s.grade] || []).push(s); });
    var stats = { warmIdx: warm, all: st(oos), graded: st(oos.filter(function (s) { return s.grade === 'A+' || s.grade === 'A'; })), aplus: st(byGrade['A+'] || []), byModel: {}, byGrade: {} };
    Object.keys(byModel).forEach(function (m) { stats.byModel[m] = st(byModel[m]); });
    Object.keys(byGrade).forEach(function (g) { stats.byGrade[g] = st(byGrade[g]); });

    return { setups: setups, ctx: context(c, raw, dTrend, atr, atrPct, xctx, legs, opts), stats: stats, ml: { skillT: setups.length ? setups[setups.length - 1].skillT : 0, n: ml.n, w: Array.prototype.slice.call(ml.w), feat: FEAT }, atr: atr, bs: bs };
  }

  /* ---------- соңғы шамдағы нарық контексті (AI «сөзі» осыдан құралады) ---------- */
  function context(c, raw, dTrend, atr, atrPct, xctx, legs, opts) {
    var n = c.length, i = n - 1, b = c[i], bs = barSec(c), intraday = bs < 86400, a = atr[i], px = b.close;
    var hi = -Infinity, lo = Infinity, j;
    for (j = Math.max(0, i - 100); j <= i; j++) { hi = Math.max(hi, c[j].high); lo = Math.min(lo, c[j].low); }
    var ev = raw.stEv, lastEv = ev.length ? ev[ev.length - 1] : null;
    var up = X.pools(xctx, i, 1, px, a, 0.2).slice(0, 4), dn = X.pools(xctx, i, -1, px, a, 0.2).slice(0, 4);
    var snr = raw.lv.filter(function (L) { return i - L.born <= 600 && M.snrFresh(L, i + 1) && Math.abs(L.p - px) <= 3 * a; }).slice(-6);
    var imb = raw.imb.filter(function (z) { return z.born <= i && i - z.born <= 150 && (z.dead === null || z.dead > i) && Math.abs((z.lo + z.hi) / 2 - px) <= 3 * a; }).slice(-6);
    var zones = [];
    legs.slice(-40).forEach(function (g) {
      [1.414, 2.414].forEach(function (k) {
        var p1 = g.A + g.d * k * g.L, p2 = g.A + g.d * (k + FX.WZ) * g.L, touched = false, broken = false;
        for (var q = g.ci + 1; q <= i; q++) {
          var hb = g.d > 0 ? c[q].high : c[q].low, lb = g.d > 0 ? c[q].low : c[q].high;
          if (g.d > 0 ? lb <= g.A : lb >= g.A) { broken = true; break; }
          if (g.d > 0 ? hb >= p1 : hb <= p1) touched = true;
        }
        if (!broken && i - g.ci <= 120 && Math.abs(p1 - px) <= 4 * a) zones.push({ k: k, lo: Math.min(p1, p2), hi: Math.max(p1, p2), d: g.d, touched: touched, A: g.A, B: g.B, aIdx: g.aIdx, bIdx: g.bIdx });
      });
    });
    var ny = M.nyHour(b.time + bs), sbWin = ny === 3 || ny === 10 || ny === 14;
    var dd = daily(c), dOpen = intraday && dd.length ? (function () { var d0 = Math.floor(b.time / 86400) * 86400; for (var q = i; q >= 0 && c[q].time >= d0; q--) if (c[q].time === d0) return c[q].open; return null; })() : null;
    var h = hourUTC(b.time + bs);
    var po3 = !intraday ? null : h < 7 ? 'Жинақтау (Азия диапазоны)' : h < 12 ? 'Манипуляция (Лондон: Азия шетін сыпыру күтіледі)' : h < 17 ? 'Тарату (Нью-Йорк: негізгі қозғалыс)' : 'Күн соңы (сауда әлсіз)';
    return {
      price: px, atr: a, trend: dTrend(b.time + bs), bias: intraday ? raw.dc.bias[i] : 0, pdh: raw.dc.pdh[i], pdl: raw.dc.pdl[i],
      mtf: raw.mtf1 ? [raw.mtf1[i], raw.mtf2[i]] : null, volPct: pctRank(atrPct, i, 500), atrPct: atrPct[i],
      pd: hi > lo ? (px - lo) / (hi - lo) : 0.5, range: { hi: hi, lo: lo },
      structure: lastEv ? { type: lastEv.type, dir: lastEv.dir, ago: i - lastEv.i, level: lastEv.ref.p } : null,
      smt: raw.smt ? { bull: !!raw.smt.bull[i], bear: !!raw.smt.bear[i] } : null,
      amd: raw.amd ? { bull: !!raw.amd.bull[i], bear: !!raw.amd.bear[i] } : null,
      sess: intraday ? session(b.time + bs) : 'day', sb: intraday && bs <= 3600 && sbWin, po3: po3, dayOpen: dOpen,
      liqUp: up, liqDn: dn, snr: snr, imb: imb, zones: zones, imp: bs === IM.CFG.tf ? IM.watch(c, legs, dTrend(b.time + bs)) : null
    };
  }

  /* ---------- адамға түсінікті түсіндірме ---------- */
  var DIR = function (d) { return d > 0 ? 'жоғары' : d < 0 ? 'төмен' : 'бейтарап'; };
  function explain(s) {
    var w = [];
    w.push((s.dir > 0 ? 'LONG' : 'SHORT') + ' · ' + s.name);
    if (s.ctx.trend) w.push('Күндік тренд ' + DIR(s.ctx.trend) + (s.ctx.trend === s.dir ? ' — бағытпен ✓' : ' — қарсы ✗'));
    if (s.ctx.bias) w.push('Күн bias ' + DIR(s.ctx.bias) + (s.ctx.bias === s.dir ? ' ✓' : ' ✗'));
    if (s.ctx.mtf) w.push('Үлкен ТФ құрылымы ' + DIR(s.ctx.mtf) + (s.ctx.mtf === s.dir ? ' ✓' : ' ✗'));
    w.push('Волатильдік ' + Math.round(s.ctx.volPct * 100) + '-перцентиль' + (s.ctx.volPct >= 0.7 ? ' (жоғары → басымдық)' : s.ctx.volPct <= 0.3 ? ' (төмен)' : ''));
    if (s.exit) w.push('SL: ' + s.exit.stop + ' · TP: ' + s.exit.kind + (s.exit.pwin !== undefined ? ' · тарихи win ' + Math.round(s.exit.pwin * 100) + '% (n=' + s.exit.n + ')' : ''));
    if (s.tags.length) w.push('Расталу: ' + s.tags.join(', '));
    w.push('AI: p(win) ' + Math.round(s.p * 100) + '%' + (s.tp === null ? ' · орташа ұтыс ~' : ' · RR ') + s.rrEff.toFixed(2) + (s.tp === null ? 'R' : '') + ' · EV ' + (s.ev >= 0 ? '+' : '') + s.ev.toFixed(2) + 'R (комиссиядан кейін)');
    w.push('Тарих: осы модель+контекст ' + s.nB + ' сетап → ' + (s.est >= 0 ? '+' : '') + s.est.toFixed(2) + 'R (төменгі шек ' + (s.evLo >= 0 ? '+' : '') + s.evLo.toFixed(2) + 'R) · модель жалпы ' + (s.base >= 0 ? '+' : '') + s.base.toFixed(2) + 'R');
    w.push('ML: ' + s.mlN + ' сетаптан үйренді, сенімі ' + Math.round(s.skill * 100) + '% (болжам сапасы t=' + s.skillT.toFixed(1) + ')');
    return w;
  }

  /* ---------- позиция көлемі ---------- */
  function size(o) {
    var risk$ = o.balance * o.riskPct / 100, dist = Math.abs(o.entry - o.sl);
    if (!(dist > 0) || !(risk$ > 0)) return null;
    var qty = risk$ / (dist + (o.entry + o.sl) * (o.feeBps || 0) / 1e4), notional = qty * o.entry;
    return { risk$: risk$, qty: qty, notional: notional, lev: notional / o.balance, distPct: dist / o.entry * 100,
      tp$: o.tp ? qty * Math.abs(o.tp - o.entry) : null, tp1$: o.tp1 ? qty * 0.5 * Math.abs(o.tp1 - o.entry) : null };
  }

  return { Lin: Lin, analyze: analyze, explain: explain, size: size, daily: daily, NAMES: NAMES, PRIOR: PRIOR, GRADE: GRADE, FEAT: FEAT, features: features, Logit: Logit, fadeEntries: fadeEntries };
});

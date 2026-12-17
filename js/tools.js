/* ICT Signal Lab — tools.js
   1) таза көмекшілер (UMD): таймфрейм resample, уақыт↔логикалық индекс, қолмен қойылған позицияны бағалау (backtest)
   2) браузерде: сызу құралдары (trend, ray, h-line, box, fib, long/short) және Replay (бар-бар ойнату + қолмен бэктест) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ICTTools = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- таймфреймдер ---------- */
  var SEC = { '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '8h': 28800, '1d': 86400, '1w': 604800 };
  var DERIVED = { '30m': { base: '15m', n: 2 }, '2h': { base: '1h', n: 2 }, '8h': { base: '4h', n: 2 }, '1w': { base: '1d', n: 7 } };
  var WEEK_OFF = 345600;   // Binance аптасы дүйсенбі 00:00 UTC-да ашылады, epoch бейсенбі

  // Төмен ТФ шамдарынан жоғарғы ТФ жасайды. Толық емес (бастапқы/соңғы) кесінділер тасталады,
  // сондықтан детекторға тек жабылған шамдар барады.
  function resample(c, tf) {
    var D = DERIVED[tf]; if (!D) return c;
    var secs = SEC[tf], off = tf === '1w' ? WEEK_OFF : 0, out = [], cur = null, cnt = 0, i, b, t;
    for (i = 0; i < c.length; i++) {
      b = c[i]; t = Math.floor((b.time - off) / secs) * secs + off;
      if (!cur || cur.time !== t) {
        if (cur && cnt === D.n) out.push(cur);
        cur = { time: t, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0 }; cnt = 1;
      } else {
        if (b.high > cur.high) cur.high = b.high;
        if (b.low < cur.low) cur.low = b.low;
        cur.close = b.close; cur.volume += b.volume || 0; cnt++;
      }
    }
    if (cur && cnt === D.n) out.push(cur);
    return out;
  }

  /* ---------- уақыт ↔ логикалық индекс (бөлшек, шамдардан тыс экстраполяция) ---------- */
  function stepOf(c) { var n = c.length; return n > 1 ? (c[n - 1].time - c[0].time) / (n - 1) : 3600; }
  function lastLE(c, t) {      // t-дан кіші/тең соңғы шамның индексі, жоқ болса -1
    var lo = 0, hi = c.length - 1, r = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (c[m].time <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  }
  function tToL(c, t) {
    var n = c.length; if (!n) return 0;
    if (t <= c[0].time) return (t - c[0].time) / stepOf(c);
    if (t >= c[n - 1].time) return n - 1 + (t - c[n - 1].time) / stepOf(c);
    var i = lastLE(c, t); return i + (t - c[i].time) / (c[i + 1].time - c[i].time);
  }
  function lToT(c, l) {
    var n = c.length; if (!n) return 0;
    if (l <= 0) return c[0].time + l * stepOf(c);
    if (l >= n - 1) return c[n - 1].time + (l - (n - 1)) * stepOf(c);
    var i = Math.floor(l); return c[i].time + (l - i) * (c[i + 1].time - c[i].time);
  }

  /* ---------- қолмен қойылған позицияны бағалау (look-ahead жоқ) ----------
     d: { dir:'long'|'short', t1, entry, stop, rr }, upto — көрінетін соңғы шам индексі.
     Кіру: t1-ден кейінгі бірінші шамда баға entry деңгейіне тисе (лимит). SL бірінші тексеріледі,
     кіру шамында тейк жоқ — модельдердегі simulate-пен бірдей консервативті ереже. */
  function evalPosition(d, c, upto) {
    var risk = Math.abs(d.entry - d.stop);
    if (!(risk > 0) || !(d.rr > 0)) return { status: 'bad' };
    var long = d.dir === 'long', tp = long ? d.entry + d.rr * risk : d.entry - d.rr * risk;
    if (long ? d.stop >= d.entry : d.stop <= d.entry) return { status: 'bad' };
    var i, fill = -1, i0 = lastLE(c, d.t1);
    for (i = i0 + 1; i <= upto && i < c.length; i++) if (c[i].low <= d.entry && c[i].high >= d.entry) { fill = i; break; }
    if (fill < 0) return { status: 'pending', tp: tp };
    for (i = fill; i <= upto && i < c.length; i++) {
      var hitSL = long ? c[i].low <= d.stop : c[i].high >= d.stop;
      if (hitSL) return { status: 'loss', r: -1, fillIdx: fill, exitIdx: i, tp: tp };
      if (i > fill && (long ? c[i].high >= tp : c[i].low <= tp)) return { status: 'win', r: d.rr, fillIdx: fill, exitIdx: i, tp: tp };
    }
    return { status: 'open', fillIdx: fill, tp: tp };
  }
  function netR(o, d, bps) {   // комиссия R-мен: екі жақ
    if (typeof o.r !== 'number') return o.r;
    return bps ? o.r - 2 * bps / 1e4 / (Math.abs(d.entry - d.stop) / d.entry) : o.r;
  }
  function stats(rs) {
    var n = rs.length, w = rs.filter(function (r) { return r > 0; }).length, sum = 0, peak = 0, eq = 0, dd = 0;
    rs.forEach(function (r) { sum += r; eq += r; if (eq > peak) peak = eq; if (peak - eq > dd) dd = peak - eq; });
    return { n: n, wins: w, winrate: n ? w / n : null, exp: n ? sum / n : null, total: sum, maxDD: dd };
  }
  function posLevels(d) {
    var risk = Math.abs(d.entry - d.stop), long = d.dir === 'long';
    return { risk: risk, tp: long ? d.entry + d.rr * risk : d.entry - d.rr * risk };
  }

  var api = { afterData: function () {}, SEC: SEC, DERIVED: DERIVED, resample: resample, tToL: tToL, lToT: lToT, lastLE: lastLE, evalPosition: evalPosition, netR: netR, stats: stats, posLevels: posLevels, init: null, onData: function () {} };

  /* =====================  БРАУЗЕР ЖАҒЫ  ===================== */
  if (typeof document === 'undefined') return api;

  var FIB = [0, 0.382, 0.5, 0.618, 0.705, 0.79, 1, 1.272, 1.414, 1.618];
  var ICON = {
    cursor: '<path d="M5 3l13 8-6 1.6L9 19z"/>',
    trend: '<path d="M4 18L20 6"/><circle cx="4" cy="18" r="1.8" fill="currentColor"/><circle cx="20" cy="6" r="1.8" fill="currentColor"/>',
    ray: '<path d="M4 17L21 7M17 5l4 2-2 4"/><circle cx="4" cy="17" r="1.8" fill="currentColor"/>',
    hline: '<path d="M3 12h18"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/>',
    rect: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
    fib: '<path d="M3 5h18M3 10h18M3 14h18M3 19h18" opacity=".8"/><path d="M5 19L19 5" stroke-dasharray="2 2"/>',
    long: '<rect x="4" y="4" width="16" height="7" fill="currentColor" opacity=".25"/><rect x="4" y="11" width="16" height="8" opacity=".6"/><path d="M4 11h16"/>',
    short: '<rect x="4" y="13" width="16" height="7" fill="currentColor" opacity=".25"/><rect x="4" y="5" width="16" height="8" opacity=".6"/><path d="M4 13h16"/>',
    magnet: '<path d="M6 4v8a6 6 0 0012 0V4h-4v8a2 2 0 01-4 0V4z"/><path d="M6 8h4M14 8h4"/>',
    trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
    replay: '<path d="M11 6L4 12l7 6zM20 6l-7 6 7 6z" fill="currentColor" opacity=".25"/><path d="M11 6L4 12l7 6zM20 6l-7 6 7 6z"/>'
  };
  var TOOL_TIPS = {
    cursor: 'Таңдау / жылжыту (Shift + шерту: көлденең сызық)', trend: 'Трендті сызық', ray: 'Сәуле (оңға созылады)', hline: 'Көлденең сызық',
    rect: 'Тіктөртбұрыш (зона)', fib: 'Fibo (0.618, 1.414–1.618 зонасы)', long: 'Long позиция (entry, SL, TP)', short: 'Short позиция (entry, SL, TP)',
    magnet: 'Магнит: шам OHLC-ға жабысу', trash: 'Барлық сызықтарды өшіру', replay: 'Replay: тарихты бар-бар ойнату және бэктест'
  };

  function init(L) {
    var chart = L.chart, series = L.series, state = L.state, host = document.getElementById('chart'), wrap = document.getElementById('chartWrap');
    var ts = chart.timeScale();
    var KEY = 'ictlab.draw.', uid = 0;
    var D = { sym: null, list: [], sel: null, tool: null, pend: null, drag: null, magnet: true, undo: [], hover: null, lastPt: null };
    var rp = { on: false, picking: false, idx: 0, playing: false, timer: null, speed: 1 };

    function C() { return L.colors(); }
    function rgba(h, a) { return L.rgba(h, a); }
    function cs() { return state.candles; }
    function save() { if (!D.sym || /^f\d/.test(D.sym) || D.sym === 'demo') return; try { localStorage.setItem(KEY + D.sym, JSON.stringify(D.list)); } catch (e) {} }
    function snapshot() { D.undo.push(JSON.stringify(D.list)); if (D.undo.length > 50) D.undo.shift(); }
    function loadFor(sym) {
      D.sym = sym; D.list = []; D.sel = null; D.pend = null; D.drag = null; D.undo = [];
      if (/^f\d/.test(sym) || sym === 'demo') return;
      try { var s = JSON.parse(localStorage.getItem(KEY + sym)); if (Array.isArray(s)) D.list = s.filter(function (d) { return d && d.type && d.a; }); } catch (e) {}
      D.list.forEach(function (d) { if (d.id > uid) uid = d.id; });
    }

    /* ---------- координаттар ---------- */
    function X(t) { return ts.logicalToCoordinate(tToL(cs(), t)); }
    function Y(p) { return series.priceToCoordinate(p); }
    function axisSize() {
      var w = 60, h = 28;
      try { w = chart.priceScale('right').width() || w; } catch (e) {}
      try { h = ts.height() || h; } catch (e) {}
      return { w: w, h: h };
    }
    function paneBox() { var a = axisSize(), W = host.clientWidth, H = host.clientHeight; return { w: W - a.w, h: H - a.h }; }
    function revealed() { return rp.on ? rp.idx : cs().length - 1; }
    function px2pt(x, y, opts) {
      opts = opts || {};
      var l = ts.coordinateToLogical(x), p = series.coordinateToPrice(y), c = cs();
      if (l === null || l === undefined || p === null || p === undefined || !c.length) return null;
      if (opts.snap !== false) l = Math.round(l);
      if (opts.snap !== false && D.magnet) {
        var i = Math.round(l);
        if (i >= 0 && i <= revealed() && i < c.length) {
          var b = c[i], best = null, bd = 14;
          [b.open, b.high, b.low, b.close].forEach(function (v) { var yy = Y(v); if (yy !== null && Math.abs(yy - y) < bd) { bd = Math.abs(yy - y); best = v; } });
          if (best !== null) p = best;
        }
      }
      return { t: lToT(c, l), p: p, l: l };
    }
    function evt(e) { var r = host.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function inPane(x, y) { var b = paneBox(); return x >= 0 && y >= 0 && x <= b.w && y <= b.h; }
    function mkId() { return ++uid; }

    /* ---------- геометрия: экрандық нүктелер ---------- */
    function pts(d) {
      var o = { x1: X(d.a.t), y1: Y(d.a.p) };
      if (d.b) { o.x2 = X(d.b.t); o.y2 = Y(d.b.p); }
      if (d.type === 'long' || d.type === 'short') {
        var lv = posLevels(posOf(d)); o.yTp = Y(lv.tp);
        if (o.x1 !== null && (o.x2 === null || o.x2 < o.x1 + 12)) o.x2 = o.x1 + 12;
      }
      return o;
    }
    function posOf(d) { return { dir: d.type, t1: d.a.t, entry: d.a.p, stop: d.b.p, rr: d.rr || (typeof state.rr === 'number' ? state.rr : 2) }; }
    var memo = {};
    function outcome(d) {
      var u = revealed(), k = d.id + '|' + u + '|' + cs().length + '|' + d.a.t + '|' + d.a.p + '|' + d.b.p + '|' + d.rr;
      if (memo[k]) return memo[k];
      if (Object.keys(memo).length > 400) memo = {};
      return (memo[k] = evalPosition(posOf(d), cs(), u));
    }

    /* ---------- сызу ---------- */
    function dist2seg(px, py, x1, y1, x2, y2, ray) {
      var dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
      if (!len2) return Math.hypot(px - x1, py - y1);
      var t = ((px - x1) * dx + (py - y1) * dy) / len2;
      t = ray ? Math.max(0, t) : Math.max(0, Math.min(1, t));
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }
    function fmtP(p) { return L.fp(p); }
    function pct(a, b) { return ((b - a) / a * 100); }

    function drawAll(target) {
      target.useMediaCoordinateSpace(function (scope) {
        var ctx = scope.context, W = scope.mediaSize.width, H = scope.mediaSize.height, col = C();
        ctx.save(); ctx.font = '600 11px ' + L.font; ctx.textBaseline = 'middle';
        var list = D.list.slice(); if (D.pend) list.push(Object.assign({ id: -1, pending: true }, D.pend));
        list.forEach(function (d) { drawOne(ctx, d, W, H, col, d.id === D.sel); });
        ctx.restore();
      });
    }
    function tag(ctx, txt, x, y, bg, fg, align) {
      var w = ctx.measureText(txt).width + 10;
      var xx = align === 'right' ? x - w : x;
      ctx.fillStyle = bg; ctx.fillRect(xx, y - 9, w, 18);
      ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.fillText(txt, xx + 5, y);
    }
    function handle(ctx, x, y, col) {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 6.2832); ctx.fill(); ctx.stroke();
    }
    function drawOne(ctx, d, W, H, col, sel) {
      var P = pts(d), ac = d.col || col.accent, lw = (d.w || 1.6) + (sel ? 0.8 : 0);
      if (P.x1 === null || P.y1 === null) return;
      ctx.lineWidth = lw; ctx.strokeStyle = ac; ctx.setLineDash(d.pending ? [5, 4] : []);
      if (d.type === 'hline') {
        ctx.beginPath(); ctx.moveTo(0, P.y1); ctx.lineTo(W, P.y1); ctx.stroke();
        tag(ctx, fmtP(d.a.p), W - 4, P.y1, ac, '#fff', 'right');
        if (sel) handle(ctx, P.x1, P.y1, ac);
        return;
      }
      if (P.x2 === null || P.y2 === null) return;
      if (d.type === 'trend' || d.type === 'ray') {
        var x2 = P.x2, y2 = P.y2;
        if (d.type === 'ray' && P.x2 !== P.x1) { var k = (W + 50 - P.x1) / (P.x2 - P.x1); if (k > 0) { x2 = P.x1 + (P.x2 - P.x1) * k; y2 = P.y1 + (P.y2 - P.y1) * k; } }
        ctx.beginPath(); ctx.moveTo(P.x1, P.y1); ctx.lineTo(x2, y2); ctx.stroke();
        if (sel || d.pending) { handle(ctx, P.x1, P.y1, ac); handle(ctx, P.x2, P.y2, ac); }
      } else if (d.type === 'rect') {
        var rx = Math.min(P.x1, P.x2), ry = Math.min(P.y1, P.y2), rw = Math.abs(P.x2 - P.x1), rh = Math.abs(P.y2 - P.y1);
        ctx.fillStyle = rgba(ac, sel ? 0.2 : 0.12); ctx.fillRect(rx, ry, rw, rh); ctx.strokeRect(rx + .5, ry + .5, rw, rh);
        if (sel || d.pending) { handle(ctx, P.x1, P.y1, ac); handle(ctx, P.x2, P.y2, ac); }
      } else if (d.type === 'fib') {
        var fx1 = Math.min(P.x1, P.x2), fx2 = Math.max(P.x1, P.x2) + 0, span = d.a.p - d.b.p, ys = {};
        FIB.forEach(function (f) { ys[f] = Y(d.b.p + span * f); });
        if (ys[1.414] !== null && ys[1.618] !== null) { ctx.fillStyle = rgba(ac, 0.12); ctx.fillRect(fx1, Math.min(ys[1.414], ys[1.618]), Math.max(fx2 - fx1, 40), Math.abs(ys[1.618] - ys[1.414])); }
        if (ys[0.618] !== null && ys[0.79] !== null) { ctx.fillStyle = rgba(ac, 0.08); ctx.fillRect(fx1, Math.min(ys[0.618], ys[0.79]), Math.max(fx2 - fx1, 40), Math.abs(ys[0.79] - ys[0.618])); }
        FIB.forEach(function (f) {
          if (ys[f] === null) return;
          ctx.lineWidth = f === 0.5 || f === 1 || f === 0 ? 1.4 : 1; ctx.setLineDash(f === 0 || f === 1 ? [] : [4, 3]);
          ctx.beginPath(); ctx.moveTo(fx1, ys[f]); ctx.lineTo(Math.max(fx2, fx1 + 40), ys[f]); ctx.stroke();
          ctx.fillStyle = ac; ctx.textAlign = 'left'; ctx.fillText((f * 100).toFixed(f % 1 ? 1 : 0).replace(/\.0$/, '') + '  ' + fmtP(d.b.p + span * f), fx1 + 4, ys[f] - 7);
        });
        ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(P.x1, P.y1); ctx.lineTo(P.x2, P.y2); ctx.stroke(); ctx.setLineDash([]);
        if (sel || d.pending) { handle(ctx, P.x1, P.y1, ac); handle(ctx, P.x2, P.y2, ac); }
      } else if (d.type === 'long' || d.type === 'short') {
        var long = d.type === 'long', up = col.up, dn = col.down, x1 = P.x1, xb = P.x2, w = xb - x1;
        if (P.y2 === null || P.yTp === null) return;
        ctx.fillStyle = rgba(long ? up : dn, sel ? 0.28 : 0.2); ctx.fillRect(x1, Math.min(P.y1, P.yTp), w, Math.abs(P.yTp - P.y1));
        ctx.fillStyle = rgba(long ? dn : up, sel ? 0.28 : 0.2); ctx.fillRect(x1, Math.min(P.y1, P.y2), w, Math.abs(P.y2 - P.y1));
        ctx.setLineDash([]); ctx.lineWidth = 1.4; ctx.strokeStyle = long ? up : dn; ctx.strokeRect(x1 + .5, Math.min(P.y1, P.yTp) + .5, w, Math.abs(P.yTp - P.y1));
        ctx.strokeStyle = long ? dn : up; ctx.strokeRect(x1 + .5, Math.min(P.y1, P.y2) + .5, w, Math.abs(P.y2 - P.y1));
        ctx.strokeStyle = ac; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(x1, P.y1); ctx.lineTo(xb, P.y1); ctx.stroke();
        var lv = posLevels(posOf(d)), risk = lv.risk, o = d.pending ? { status: 'pending' } : outcome(d);
        var stopPct = Math.abs(pct(d.a.p, d.b.p)), tpPct = Math.abs(pct(d.a.p, lv.tp));
        ctx.textAlign = 'left'; ctx.fillStyle = long ? up : dn;
        ctx.fillText('TP ' + fmtP(lv.tp) + '  +' + tpPct.toFixed(2) + '%  RR ' + posOf(d).rr.toFixed(1), x1 + 6, long ? P.yTp + 11 : P.yTp - 11);
        ctx.fillStyle = long ? dn : up;
        ctx.fillText('SL ' + fmtP(d.b.p) + '  −' + stopPct.toFixed(2) + '%', x1 + 6, long ? P.y2 - 11 : P.y2 + 11);
        var sizeTxt = '';
        if (state.acct > 0 && state.riskPct > 0 && risk > 0) {
          var qty = state.acct * state.riskPct / 100 / risk; sizeTxt = '  ·  көлемі ' + qty.toPrecision(3) + ' (' + Math.round(qty * d.a.p) + ' USDT)';
        }
        var st = o.status === 'win' ? 'ТЕЙК +' + posOf(d).rr.toFixed(1) + 'R' : o.status === 'loss' ? 'СТОП −1R' : o.status === 'open' ? 'позиция ашық' : o.status === 'pending' ? 'кіруді күтуде' : '';
        var stCol = o.status === 'win' ? up : o.status === 'loss' ? dn : ac;
        if (st) tag(ctx, st + sizeTxt, x1 + 4, P.y1 + (long ? 13 : -13), rgba('#000000', 0.55), '#fff', 'left');
        if (o.fillIdx !== undefined && cs()[o.fillIdx]) {            // кіру / шығу белгілері
          var fx = ts.logicalToCoordinate(o.fillIdx); if (fx !== null) { ctx.fillStyle = ac; ctx.beginPath(); ctx.arc(fx, P.y1, 3.5, 0, 6.2832); ctx.fill(); }
          if (o.exitIdx !== undefined) { var ex = ts.logicalToCoordinate(o.exitIdx), ey = Y(o.status === 'win' ? lv.tp : d.b.p); if (ex !== null && ey !== null) { ctx.fillStyle = stCol; ctx.beginPath(); ctx.arc(ex, ey, 4, 0, 6.2832); ctx.fill(); } }
        }
        if (sel || d.pending) { handle(ctx, x1, P.y1, ac); handle(ctx, xb, P.y2, long ? dn : up); handle(ctx, xb, P.yTp, long ? up : dn); }
      }
    }
    var prim = {
      _req: null,
      attached: function (p) { this._req = p.requestUpdate; },
      detached: function () { this._req = null; },
      updateAllViews: function () {},
      paneViews: function () { return [{ zOrder: function () { return 'top'; }, renderer: function () { return { draw: drawAll }; } }]; }
    };
    series.attachPrimitive(prim);
    function redraw() { if (prim._req) prim._req(); renderBt(); if (typeof syncStyleBar === 'function') syncStyleBar(); }

    /* ---------- hit-test ---------- */
    function hit(x, y) {
      for (var i = D.list.length - 1; i >= 0; i--) {
        var d = D.list[i], P = pts(d); if (P.x1 === null || P.y1 === null) continue;
        var near = function (a, b) { return a !== null && b !== null && Math.hypot(x - a, y - b) < 9; };
        if (d.type === 'hline') { if (Math.abs(y - P.y1) < 6) return { d: d, part: 'body' }; continue; }
        if (P.x2 === null || P.y2 === null) continue;
        if (d.type === 'long' || d.type === 'short') {
          if (near(P.x2, P.y2)) return { d: d, part: 'stop' };
          if (near(P.x2, P.yTp)) return { d: d, part: 'tp' };
          if (near(P.x1, P.y1)) return { d: d, part: 'body' };
          var top = Math.min(P.y1, P.y2, P.yTp), bot = Math.max(P.y1, P.y2, P.yTp);
          if (x >= P.x1 && x <= P.x2 && y >= top && y <= bot) return { d: d, part: 'body' };
          continue;
        }
        if (near(P.x1, P.y1)) return { d: d, part: 'a' };
        if (near(P.x2, P.y2)) return { d: d, part: 'b' };
        if (d.type === 'trend' || d.type === 'ray') { if (dist2seg(x, y, P.x1, P.y1, P.x2, P.y2, d.type === 'ray') < 6) return { d: d, part: 'body' }; }
        else {
          var x0 = Math.min(P.x1, P.x2), x9 = Math.max(P.x1, P.x2), y0 = Math.min(P.y1, P.y2), y9 = Math.max(P.y1, P.y2);
          if (d.type === 'fib') { var span = d.a.p - d.b.p, yy = [Y(d.b.p), Y(d.b.p + span * 1.618)].filter(function (v) { return v !== null; }); y0 = Math.min.apply(null, yy.concat([y0])); y9 = Math.max.apply(null, yy.concat([y9])); x9 = Math.max(x9, x0 + 40); }
          if (x >= x0 && x <= x9 && y >= y0 && y <= y9) return { d: d, part: 'body' };
        }
      }
      return null;
    }

    /* ---------- құралдар ---------- */
    var SINGLE = { hline: 1 };
    function setTool(t) {
      D.tool = t; D.pend = null; if (t) D.sel = null;
      wrap.classList.toggle('tooling', !!t);
      document.querySelectorAll('#tools button[data-tool]').forEach(function (b) { b.setAttribute('aria-pressed', String((b.dataset.tool || '') === (t || 'cursor'))); });
      redraw();
    }
    function addDrawing(d) {
      snapshot(); d.id = mkId(); D.list.push(d); D.sel = d.id; save(); redraw(); return d;
    }
    function removeSel() {
      if (D.sel === null) return;
      snapshot(); D.list = D.list.filter(function (d) { return d.id !== D.sel; }); D.sel = null; save(); redraw();
    }
    function finalize() {
      var p = D.pend; if (!p) return; D.pend = null;
      var c = cs(), step = c.length > 1 ? c[1].time - c[0].time : 3600;
      if (p.type === 'long' || p.type === 'short') {
        var long = p.type === 'long';
        if (long ? p.b.p >= p.a.p : p.b.p <= p.a.p) p.b = { t: p.b.t, p: p.a.p + (long ? -1 : 1) * Math.abs(p.b.p - p.a.p) };
        if (Math.abs(p.a.p - p.b.p) < p.a.p * 0.0003) { setTool(null); return; }       // тым кішкентай — тастаймыз
        if (p.b.t <= p.a.t) p.b.t = p.a.t + step * 20;
        p.rr = typeof state.rr === 'number' ? state.rr : 2;
      } else if (Math.abs(p.a.p - p.b.p) < 1e-12 && p.b.t === p.a.t) { setTool(null); return; }
      addDrawing({ type: p.type, a: { t: p.a.t, p: p.a.p }, b: { t: p.b.t, p: p.b.p }, rr: p.rr });
      setTool(D.lock ? p.type : null);
    }
    function constrain(p, from, type) { return (type === 'trend' || type === 'ray' || type === 'rect') ? { t: p.t, p: from.p, l: p.l } : p; }

    /* ---------- тінтуір ---------- */
    var captured = false;
    function stop(e) { e.stopPropagation(); }
    ['mousedown', 'touchstart'].forEach(function (n) { wrap.addEventListener(n, function (e) { if (captured) e.stopPropagation(); }, true); });
    wrap.addEventListener('pointerdown', function (e) {
      captured = false; if (e.button !== undefined && e.button !== 0) return;
      var m = evt(e); if (!inPane(m.x, m.y)) return;
      var tgt = e.target; if (tgt && tgt.closest && tgt.closest('#tools, #replayBar, #btStats, #toLatest, #styleBar')) return;
      if (rp.picking) {
        var l = Math.round(ts.coordinateToLogical(m.x)); if (isFinite(l)) { captured = true; e.stopPropagation(); e.preventDefault(); beginReplay(l); } return;
      }
      if (D.tool) {
        var pt = px2pt(m.x, m.y); if (!pt) return; captured = true; e.stopPropagation(); e.preventDefault();
        if (SINGLE[D.tool]) { var tl = D.tool; addDrawing({ type: tl, a: { t: pt.t, p: pt.p } }); setTool(D.lock ? tl : null); return; }
        if (!D.pend) { D.pend = { type: D.tool, a: pt, b: pt, pressed: true, sx: m.x, sy: m.y }; }
        else { D.pend.b = e.shiftKey ? constrain(pt, D.pend.a, D.pend.type) : pt; finalize(); }
        redraw(); return;
      }
      if (e.shiftKey) {                                                           // Shift + шерту: бірден көлденең сызық
        var q = px2pt(m.x, m.y); if (q) { captured = true; e.stopPropagation(); e.preventDefault(); addDrawing({ type: 'hline', a: { t: q.t, p: q.p } }); }
        return;
      }
      var h = hit(m.x, m.y);
      if (h) {
        captured = true; e.stopPropagation(); e.preventDefault(); D.sel = h.d.id; snapshot();
        var p0 = px2pt(m.x, m.y, { snap: false });
        D.drag = { d: h.d, part: h.part, p0: p0, orig: JSON.parse(JSON.stringify(h.d)) }; redraw();
      } else if (D.sel !== null) { D.sel = null; redraw(); }
    }, true);
    window.addEventListener('pointermove', function (e) {
      var m = evt(e);
      if (!D.pend && !D.drag && !D.tool && !rp.picking && e.buttons === 0) {
        var hv = inPane(m.x, m.y) ? hit(m.x, m.y) : null, hid = hv ? hv.d.id : null;
        if (hid !== D.hover) { D.hover = hid; wrap.classList.toggle('overDraw', hid !== null); }
      }
      if (D.pend) {
        var pt = px2pt(m.x, m.y); if (!pt) return;
        D.pend.b = e.shiftKey ? constrain(pt, D.pend.a, D.pend.type) : pt; redraw(); return;
      }
      if (D.drag) {
        var dr = D.drag, d = dr.d, o = dr.orig, snap = dr.part !== 'body';
        var pt2 = px2pt(m.x, m.y, { snap: snap }); if (!pt2 || !dr.p0) return;
        var dl = pt2.l - dr.p0.l, dp = pt2.p - dr.p0.p, c = cs();
        if (dr.part === 'body') {
          d.a = { t: lToT(c, tToL(c, o.a.t) + dl), p: o.a.p + dp };
          if (o.b) d.b = { t: lToT(c, tToL(c, o.b.t) + dl), p: o.b.p + dp };
        } else if (d.type === 'long' || d.type === 'short') {
          var long = d.type === 'long';
          if (dr.part === 'stop') {
            var sp = long ? Math.min(pt2.p, d.a.p - d.a.p * 0.0003) : Math.max(pt2.p, d.a.p + d.a.p * 0.0003);
            d.b = { t: Math.max(pt2.t, lToT(c, tToL(c, d.a.t) + 2)), p: sp };
          } else if (dr.part === 'tp') {
            var rk = Math.abs(d.a.p - d.b.p), rr = (long ? pt2.p - d.a.p : d.a.p - pt2.p) / rk;
            d.rr = Math.max(0.2, Math.min(20, Math.round(rr * 10) / 10));
          }
        } else {
          var np = e.shiftKey ? constrain(pt2, dr.part === 'a' ? d.b : d.a, d.type) : pt2;
          d[dr.part] = { t: np.t, p: np.p };
        }
        redraw(); return;
      }
    });
    window.addEventListener('pointerup', function (e) {
      if (D.pend && D.pend.pressed) {
        var m = evt(e), moved = Math.hypot(m.x - D.pend.sx, m.y - D.pend.sy);
        if (moved > 10) { var pt = px2pt(m.x, m.y); if (pt) D.pend.b = e.shiftKey ? constrain(pt, D.pend.a, D.pend.type) : pt; finalize(); redraw(); }
        else D.pend.pressed = false;
      }
      if (D.drag) { D.drag = null; save(); redraw(); }
      captured = false;
    });
    function typing(e) { var t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable); }
    document.addEventListener('keydown', function (e) {
      if (typing(e)) return;
      if (e.key === 'Escape') { if (rp.picking) { rp.picking = false; showBar(); } else if (D.pend || D.tool) setTool(null); else if (D.sel !== null) { D.sel = null; redraw(); } return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && D.sel !== null) { e.preventDefault(); removeSel(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { var s = D.undo.pop(); if (s) { D.list = JSON.parse(s); D.sel = null; save(); redraw(); e.preventDefault(); } return; }
      if (rp.on) {
        if (e.key === ' ') { e.preventDefault(); togglePlay(); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
      }
    });

    /* ---------- құралдар панелі ---------- */
    var tools = document.createElement('div'); tools.id = 'tools'; tools.setAttribute('role', 'toolbar'); tools.setAttribute('aria-label', 'Сызу құралдары');
    function svg(n) { return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + ICON[n] + '</svg>'; }
    ['cursor', 'trend', 'ray', 'hline', 'rect', 'fib', 'long', 'short'].forEach(function (n) {
      var b = document.createElement('button'); b.type = 'button'; b.dataset.tool = n; b.title = TOOL_TIPS[n]; b.setAttribute('aria-label', TOOL_TIPS[n]); b.innerHTML = svg(n);
      b.setAttribute('aria-pressed', String(n === 'cursor'));
      b.addEventListener('click', function () { if (n === 'cursor') setTool(null); else setTool(D.tool === n ? null : n); });
      tools.appendChild(b);
    });
    var sepEl = document.createElement('i'); tools.appendChild(sepEl);
    var mg = document.createElement('button'); mg.type = 'button'; mg.title = TOOL_TIPS.magnet; mg.setAttribute('aria-label', TOOL_TIPS.magnet); mg.innerHTML = svg('magnet'); mg.setAttribute('aria-pressed', 'true');
    mg.addEventListener('click', function () { D.magnet = !D.magnet; mg.setAttribute('aria-pressed', String(D.magnet)); }); tools.appendChild(mg);
    var lk = document.createElement('button'); lk.type = 'button'; lk.title = 'Сызу режимінде қалу (бір құралмен көп сызу)'; lk.setAttribute('aria-label', lk.title); lk.setAttribute('aria-pressed', 'false');
    lk.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/></svg>';
    lk.addEventListener('click', function () { D.lock = !D.lock; lk.setAttribute('aria-pressed', String(D.lock)); }); tools.appendChild(lk);
    var tr = document.createElement('button'); tr.type = 'button'; tr.title = TOOL_TIPS.trash; tr.setAttribute('aria-label', TOOL_TIPS.trash); tr.innerHTML = svg('trash');
    tr.addEventListener('click', function () { if (!D.list.length) return; snapshot(); D.list = []; D.sel = null; save(); redraw(); }); tools.appendChild(tr);
    var rb = document.createElement('button'); rb.type = 'button'; rb.id = 'replayBtn'; rb.title = TOOL_TIPS.replay; rb.setAttribute('aria-label', TOOL_TIPS.replay); rb.innerHTML = svg('replay') + '<span>Replay</span>'; rb.setAttribute('aria-pressed', 'false');
    rb.addEventListener('click', function () { if (rp.on || rp.picking) exitReplay(); else { setTool(null); rp.picking = true; showBar(); } });
    tools.appendChild(rb);
    wrap.appendChild(tools);

    /* ---------- таңдалған сызықтың стилі: түс, қалыңдық, өшіру ---------- */
    var sb = document.createElement('div'); sb.id = 'styleBar'; sb.hidden = true;
    var COLS = [null, '#EF4444', '#22C55E', '#F59E0B', '#A855F7', '#6B7280'];
    sb.innerHTML = COLS.map(function (cc, i) { return '<button type="button" class="sw" data-i="' + i + '" aria-label="Түс ' + (i + 1) + '" style="background:' + (cc || 'var(--accent)') + '"></button>'; }).join('') +
      '<select id="sbW" aria-label="Қалыңдық"><option value="1.2">жіңішке</option><option value="1.6">орташа</option><option value="2.6">қалың</option></select><button type="button" id="sbDel" aria-label="Өшіру" title="Өшіру (Delete)">✕</button>';
    wrap.appendChild(sb);
    function selected() { return D.list.filter(function (d) { return d.id === D.sel; })[0]; }
    sb.addEventListener('click', function (e) {
      var d = selected(); if (!d) return; var b = e.target.closest('button'); if (!b) return;
      if (b.id === 'sbDel') return removeSel();
      if (b.dataset.i !== undefined) { snapshot(); d.col = COLS[Number(b.dataset.i)] || undefined; save(); redraw(); }
    });
    sb.querySelector('#sbW').addEventListener('change', function (e) { var d = selected(); if (d) { snapshot(); d.w = Number(e.target.value); save(); redraw(); } });
    function syncStyleBar() {
      var d = selected(); sb.hidden = !d || !!D.tool;
      if (d) sb.querySelector('#sbW').value = String(d.w || 1.6);
    }

    /* ---------- Replay ---------- */
    var bar = document.createElement('div'); bar.id = 'replayBar'; bar.hidden = true;
    bar.innerHTML = '<span id="rpInfo"></span><button type="button" id="rpPick" title="Басқа бастау шамын таңда">⏮</button><button type="button" id="rpBack" title="1 шам артқа (←)">◀</button>' +
      '<button type="button" id="rpPlay" title="Ойнату / тоқтату (Бос орын)">▶</button><button type="button" id="rpFwd" title="1 шам алға (→)">▶|</button>' +
      '<select id="rpSpeed" aria-label="Жылдамдық"><option value="1">1×</option><option value="3">3×</option><option value="8">8×</option><option value="20">20×</option></select><button type="button" id="rpExit">Шығу</button>';
    wrap.appendChild(bar);
    var info = bar.querySelector('#rpInfo'), playBtn = bar.querySelector('#rpPlay');
    function stamp(t) { return L.stamp(t); }
    function showBar() {
      if (rp.on && cs()[rp.idx]) rp.now = cs()[rp.idx].time + (SEC[state.tf] || 3600);
      bar.hidden = !(rp.on || rp.picking);
      info.textContent = rp.picking ? 'Бастау шамын графикте шертіп таңда (Esc — бас тарту)' : rp.on && cs()[rp.idx] ? 'Replay · ' + stamp(cs()[rp.idx].time) + ' · ' + (rp.idx + 1) + '/' + cs().length : '';
      playBtn.textContent = rp.playing ? '❚❚' : '▶';
      rb.setAttribute('aria-pressed', String(rp.on || rp.picking));
      wrap.classList.toggle('picking', rp.picking);
    }
    function show(n) { return cs().slice(0, n + 1).map(L.plot); }
    function beginReplay(idx) {
      var c = cs(); idx = Math.max(20, Math.min(c.length - 2, idx));
      rp.picking = false; rp.on = true; rp.idx = idx; state.replay = true;
      L.liveStop(); series.setMarkers([]);
      series.setData(show(idx)); chart.priceScale('right').applyOptions({ autoScale: true }); L.prim.refresh();
      ts.setVisibleLogicalRange({ from: idx - 110, to: idx + 30 });
      L.renderLegend(c[idx], c[idx - 1]); showBar(); redraw();
      if (L.onReplay) L.onReplay(idx);
    }
    function step(dir) {
      var c = cs(); if (!rp.on) return;
      if (dir > 0) {
        if (rp.idx >= c.length - 1) { pause(); return; }
        rp.idx++; series.update(L.plot(c[rp.idx]));
        var vr = ts.getVisibleLogicalRange(); if (vr && rp.idx > vr.to - 4) ts.scrollToRealTime();
      } else {
        if (rp.idx <= 20) return; rp.idx--; series.setData(show(rp.idx));
      }
      L.renderLegend(c[rp.idx], c[rp.idx - 1]); showBar(); redraw();
      if (L.onReplay) L.onReplay(rp.idx);
      if (rp.idx >= c.length - 1) pause();
    }
    function pause() { rp.playing = false; clearInterval(rp.timer); rp.timer = null; showBar(); }
    function togglePlay() {
      if (!rp.on) return;
      if (rp.playing) return pause();
      rp.playing = true; showBar();
      rp.timer = setInterval(function () { step(1); }, Math.max(40, 1000 / rp.speed));
    }
    function exitReplay() {
      pause(); rp.picking = false; var was = rp.on; rp.on = false; state.replay = false;
      if (was && cs().length) { series.setData(cs().map(L.plot)); chart.priceScale('right').applyOptions({ autoScale: true }); L.recompute(); L.liveStart(); L.renderLegend(cs()[cs().length - 1], cs()[cs().length - 2]); }
      showBar(); redraw();
    }
    bar.querySelector('#rpPlay').addEventListener('click', togglePlay);
    bar.querySelector('#rpFwd').addEventListener('click', function () { step(1); });
    bar.querySelector('#rpBack').addEventListener('click', function () { step(-1); });
    bar.querySelector('#rpPick').addEventListener('click', function () { pause(); rp.picking = true; showBar(); });
    bar.querySelector('#rpExit').addEventListener('click', exitReplay);
    bar.querySelector('#rpSpeed').addEventListener('change', function (e) { rp.speed = Number(e.target.value); if (rp.playing) { pause(); togglePlay(); } });

    /* ---------- қолмен бэктест статистикасы ---------- */
    var bt = document.createElement('div'); bt.id = 'btStats'; bt.hidden = true; wrap.appendChild(bt);
    function btRows() {
      var bps = L.feeBps(), rows = [];
      D.list.forEach(function (d) {
        if (d.type !== 'long' && d.type !== 'short') return;
        var o = outcome(d); if (o.status === 'bad') return;
        rows.push({ d: d, o: o, r: typeof o.r === 'number' ? netR(o, posOf(d), bps) : null });
      });
      return rows;
    }
    function renderBt() {
      var rows = btRows();
      if (!rows.length) { bt.hidden = true; return; }
      var done = rows.filter(function (x) { return x.r !== null; }).sort(function (a, b) { return cs()[a.o.exitIdx].time - cs()[b.o.exitIdx].time; });
      var S = stats(done.map(function (x) { return x.r; })), open = rows.filter(function (x) { return x.o.status === 'open'; }).length, pend = rows.filter(function (x) { return x.o.status === 'pending'; }).length;
      var f1 = function (v) { return v === null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + 'R'; };
      var pts = [], eq = 0; done.forEach(function (x) { eq += x.r; pts.push(eq); });
      var spark = '';
      if (pts.length > 1) {
        var mn = Math.min.apply(null, [0].concat(pts)), mx = Math.max.apply(null, [0].concat(pts)), rg = (mx - mn) || 1;
        spark = '<svg viewBox="0 0 120 28" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.6" points="' + pts.map(function (v, i) { return (i / (pts.length - 1) * 118 + 1).toFixed(1) + ',' + (26 - (v - mn) / rg * 24).toFixed(1); }).join(' ') + '"/></svg>';
      }
      bt.hidden = false;
      bt.innerHTML = '<b>Қолмен бэктест</b><span>' + S.n + ' жабық · ' + (S.n ? Math.round(S.winrate * 100) + '% win' : '–') + ' · exp ' + f1(S.exp) + ' · Σ ' + f1(S.n ? S.total : null) + '</span>' +
        (open || pend ? '<span class="m">ашық ' + open + ' · күтуде ' + pend + '</span>' : '') + spark + '<button type="button" id="btCsv">CSV</button>' +
        '<span class="m">' + (L.feeBps() ? 'комиссиядан кейін' : 'комиссиясыз') + (rp.on ? ' · Replay: болашақ көрінбейді' : '') + '</span>';
      var cb = bt.querySelector('#btCsv'); if (cb) cb.onclick = exportCsv;
    }
    function exportCsv() {
      var c = cs(), head = 'id,dir,entry_time,entry,stop,tp,rr,status,r_gross,r_net,exit_time\n';
      var out = btRows().map(function (x) {
        var d = x.d, lv = posLevels(posOf(d)), t = function (i) { return i === undefined ? '' : new Date(c[i].time * 1000).toISOString(); };
        return [d.id, d.type, new Date(d.a.t * 1000).toISOString(), d.a.p, d.b.p, lv.tp, d.rr, x.o.status, typeof x.o.r === 'number' ? x.o.r : '', x.r === null ? '' : x.r.toFixed(4), t(x.o.exitIdx)].join(',');
      }).join('\n');
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([head + out + '\n'], { type: 'text/csv' })); a.download = 'manual_backtest_' + state.sym + '.csv'; a.click();
    }

    /* ---------- дерек ауысқанда ---------- */
    api.onData = function () {
      if (rp.on) rp.carry = rp.now;                    // ТФ ауысқанда Replay сол уақытта қалады (TradingView сияқты)
      if (rp.on || rp.picking) { rp.picking = false; rp.on = false; state.replay = false; pause(); showBar(); }
      if (D.sym !== state.sym) loadFor(state.sym);
      D.pend = null; D.drag = null; memo = {}; redraw();
    };
    api.afterData = function () {
      if (rp.carry === undefined || rp.carry === null) return;
      var c = cs(), now = rp.carry, sec = SEC[state.tf] || 3600; rp.carry = null;
      var i = lastLE(c, now - sec);                      // тек «now» сәтінде ЖАБЫЛҒАН шамдар көрінеді (болашақты көрмейміз)
      if (i >= 20 && i < c.length - 1) beginReplay(i);
    };
    api.state = function () { return { D: D, rp: rp }; };
    api.api = { beginReplay: beginReplay, step: step, exitReplay: exitReplay, setTool: setTool, finalize: finalize, addDrawing: addDrawing, redraw: redraw };
    loadFor(state.sym); redraw();
    ts.subscribeVisibleLogicalRangeChange(function () { if (prim._req) prim._req(); });
  }
  api.init = init;
  return api;
});

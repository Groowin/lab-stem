/* ICT Signal Lab — app.js
   Минимал график + AI. Дерек: Binance (браузерден тікелей, кілтсіз) → data/ (GitHub Actions жинаған) → демо.
   Логиканың бәрі brain.js-те; бұл файл тек көрсетеді. */
(function () {
  'use strict';
  var E = window.ICTEngine, B = window.ICTBrain, T = window.ICTTools, LW = window.LightweightCharts;
  var $ = function (s) { return document.querySelector(s); };
  var FONT = '"Inter","Segoe UI",system-ui,sans-serif';
  var TFS = ['15m', '30m', '1h', '2h', '4h', '8h', '1d', '1w'], SEC = T.SEC;
  var SYMS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];
  var REST = ['https://data-api.binance.vision', 'https://api.binance.com'], WS = ['wss://data-stream.binance.vision/ws/', 'wss://stream.binance.com:9443/ws/'];

  /* ---------- тақырыптар: фон тек ақ не қара, шамдар жасыл/қызыл ---------- */
  var BG = {
    light: { name: 'Ақ', scheme: 'light', chart: '#FFFFFF', page: '#FFFFFF', panel: '#FFFFFF', ink: '#131722', muted: '#787B86', line: '#E6E8EC' },
    dark: { name: 'Қара', scheme: 'dark', chart: '#000000', page: '#000000', panel: '#0C0D10', ink: '#D1D4DC', muted: '#8A8F98', line: '#1F2229' }
  };
  var PAL = {
    tv: { name: 'TradingView', up: '#089981', down: '#F23645', accent: '#2962FF' },
    classic: { name: 'Классик', up: '#26A69A', down: '#EF5350', accent: '#7E57C2' },
    vivid: { name: 'Ашық', up: '#00C853', down: '#FF1744', accent: '#2979FF' },
    forest: { name: 'Орман', up: '#2E7D32', down: '#C62828', accent: '#F59E0B' },
    mint: { name: 'Жалбыз', up: '#16C784', down: '#EA3943', accent: '#00B8D9' }
  };

  var STORE = 'ictai.v1';
  var state = { bg: 'dark', pal: 'tv', sym: 'BTCUSDT', tf: '4h', panel: false, tab: 'ai', ai: true, lv: true, showAll: false, onlyGood: true, smt: true, bars: 3000,
    acct: 1000, riskPct: 1, fee: 6, rr: 2, candles: [], ref: null, daily: null, res: null, sel: null, replay: false, demo: false, src: '', live: null, ctx: null };
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE)) || {};
      ['bg', 'pal', 'sym', 'tf', 'panel', 'tab', 'ai', 'lv', 'showAll', 'onlyGood', 'smt', 'bars', 'acct', 'riskPct', 'fee'].forEach(function (k) { if (s[k] !== undefined) state[k] = s[k]; });
      if (!BG[state.bg]) state.bg = 'dark'; if (!PAL[state.pal]) state.pal = 'tv'; if (TFS.indexOf(state.tf) < 0) state.tf = '4h';
    } catch (e) {}
  }
  function save() { var o = {}; ['bg', 'pal', 'sym', 'tf', 'panel', 'tab', 'ai', 'lv', 'showAll', 'onlyGood', 'smt', 'bars', 'acct', 'riskPct', 'fee'].forEach(function (k) { o[k] = state[k]; }); try { localStorage.setItem(STORE, JSON.stringify(o)); } catch (e) {} }
  function colors() { var b = BG[state.bg], p = PAL[state.pal]; return Object.assign({}, b, p, { tp: p.up, sl: p.down, fvg: p.accent }); }
  function hexToRgb(h) { h = h.replace('#', ''); if (h.length === 3) h = h.replace(/./g, '$&$&'); var n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function rgba(h, a) { var c = hexToRgb(h); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  var MON = ['қаң', 'ақп', 'нау', 'сәу', 'мам', 'мау', 'шіл', 'там', 'қыр', 'қаз', 'қар', 'жел'];
  function hm(t) { var d = new Date(t * 1000); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function dm(t) { var d = new Date(t * 1000); return d.getDate() + ' ' + MON[d.getMonth()]; }
  function stamp(t) { return dm(t) + ' ' + new Date(t * 1000).getFullYear().toString().slice(2) + ', ' + hm(t); }
  var dec = 2;
  function fp(p) { return p === null || p === undefined || p !== p ? '–' : Number(p).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }); }
  function fr(r, d) { return r === null || r === undefined ? '–' : (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r).toFixed(d === undefined ? 2 : d) + 'R'; }
  function pct(x) { return Math.round(x * 100) + '%'; }
  function notice(msg, ms) { var n = $('#notice'); n.textContent = msg; n.hidden = false; clearTimeout(notice.t); notice.t = setTimeout(function () { n.hidden = true; }, ms || 3500); }

  /* ---------- график ---------- */
  var wrap = $('#chartWrap'), host = $('#chart');
  var chart = LW.createChart(host, {
    width: wrap.clientWidth, height: wrap.clientHeight, layout: { fontFamily: FONT, fontSize: 11 },
    grid: { vertLines: { visible: false }, horzLines: { visible: false } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
    timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 12, barSpacing: 8, minBarSpacing: 1.5 },
    crosshair: { mode: LW.CrosshairMode.Normal },
    localization: { timeFormatter: function (t) { return stamp(t); } },
    handleScale: { axisPressedMouseMove: { time: true, price: true } }
  });
  var series = chart.addCandlestickSeries({ priceLineVisible: true, priceLineStyle: LW.LineStyle.Dashed, priceLineWidth: 1, lastValueVisible: true });
  chart.timeScale().applyOptions({ tickMarkFormatter: function (t, type) { return type <= 2 ? dm(t) : hm(t); } });
  new ResizeObserver(function () { chart.applyOptions({ width: wrap.clientWidth, height: wrap.clientHeight }); }).observe(wrap);
  var ts = chart.timeScale();

  function plot(b) { return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close }; }
  function closedCandles() {           // AI тек жабылған шамдарды көреді
    var c = state.candles, n = c.length; if (!n) return c;
    var sec = SEC[state.tf] || 3600, now = Date.now() / 1000;
    return c[n - 1].time + sec > now && !state.demo ? c.slice(0, n - 1) : c;
  }

  /* ---------- overlay: AI сетаптары және деңгейлер ---------- */
  var viewBottom = { zOrder: function () { return 'bottom'; }, renderer: function () { return { draw: function (t) { draw(t, 0); } }; } };
  var viewTop = { zOrder: function () { return 'top'; }, renderer: function () { return { draw: function (t) { draw(t, 1); } }; } };
  var prim = { _req: null, attached: function (p) { this._req = p.requestUpdate; }, detached: function () { this._req = null; }, updateAllViews: function () {}, paneViews: function () { return [viewBottom, viewTop]; }, refresh: function () { if (this._req) this._req(); } };
  series.attachPrimitive(prim);

  function isTop(s) { return s.main || s.grade === 'A+' || s.grade === 'A'; }      // негізгі сетап (импульс) не A+/A
  function lastClose() { var c = state.candles, n = state.res ? state.res.n : c.length; return c[n - 1] ? c[n - 1].close : null; }
  function tpEdge(s) {                 // графиктегі «пайда» шеті: тейк, ал тейксіз сетапта — шығу бағасы / соңғы жабылу (пайдада болса)
    if (s.tp !== null) return s.tp;
    var p = s.exitPrice !== null ? s.exitPrice : s.status === 'open' ? lastClose() : null;
    return p !== null && (p - s.entry) * s.dir > 0 ? p : s.entry;
  }
  function visibleSetups() {
    var r = state.res; if (!r || !state.ai) return [];
    if (state.showAll) return r.setups;
    var good = r.setups.filter(isTop).slice(-12);   // минимал: тек соңғы 12 негізгі / A+/A
    var sel = r.setups.filter(function (s) { return s.id === state.sel; })[0];
    if (sel && good.indexOf(sel) < 0) good.push(sel);
    return good;
  }
  function draw(target, top) {
    var r = state.res; if (!r) return;
    var vr = ts.getVisibleLogicalRange(); if (!vr) return;
    target.useMediaCoordinateSpace(function (scope) {
      var ctx = scope.context, C = colors(), W = scope.mediaSize.width;
      var X = function (i) { return ts.logicalToCoordinate(i); }, Y = function (p) { return series.priceToCoordinate(p); };
      var xa = X(10), xb = X(11); if (xa === null || xb === null) return;
      var sp = xb - xa, n = (state.replay ? r.n : r.n) || 0, lastX = X(n - 1);
      ctx.font = '600 10.5px ' + FONT; ctx.textBaseline = 'alphabetic';
      function rect(i0, i1, p0, p1) { var x0 = X(i0), x1 = X(i1), y0 = Y(p0), y1 = Y(p1); if (x0 === null || x1 === null || y0 === null || y1 === null) return null; return { x: x0 - sp / 2, y: Math.min(y0, y1), w: x1 - x0 + sp, h: Math.abs(y1 - y0) }; }
      function box(R, fill, stroke, dash) { if (!R) return; ctx.fillStyle = fill; ctx.fillRect(R.x, R.y, R.w, R.h); if (stroke) { ctx.save(); ctx.setLineDash(dash || []); ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.strokeRect(R.x + .5, R.y + .5, R.w - 1, R.h - 1); ctx.restore(); } }
      function hline(p, x0, x1, col, dash, lw) { var y = Y(p); if (y === null) return null; ctx.save(); ctx.setLineDash(dash || []); ctx.strokeStyle = col; ctx.lineWidth = lw || 1; ctx.beginPath(); ctx.moveTo(x0, Math.round(y) + .5); ctx.lineTo(x1, Math.round(y) + .5); ctx.stroke(); ctx.restore(); return y; }
      function text(t, x, y, col, al) { ctx.fillStyle = col; ctx.textAlign = al || 'left'; ctx.fillText(t, x, y); ctx.textAlign = 'left'; }
      function tag(t, x, y, bg, fg) { var w = ctx.measureText(t).width + 8; ctx.fillStyle = bg; ctx.fillRect(x, y - 11, w, 15); text(t, x + 4, y, fg); return w; }

      /* --- деңгейлер (контекст) --- */
      var cx = r.ctx;
      if (state.lv && cx && lastX !== null) {
        var x0 = Math.max(0, lastX - 260), x1 = W - 4;
        if (!top) {
          (cx.zones || []).forEach(function (z) {
            var zx = X(z.bIdx); var R = { x: zx === null ? x0 : Math.max(zx, 0), y: Math.min(Y(z.lo), Y(z.hi)), w: 0, h: Math.abs(Y(z.lo) - Y(z.hi)) };
            if (Y(z.lo) === null || Y(z.hi) === null) return; R.w = x1 - R.x;
            box(R, rgba(C.accent, z.touched ? 0.10 : 0.06), rgba(C.accent, 0.45), [4, 3]);
          });
        } else {
          (cx.zones || []).forEach(function (z) { var y = Y(z.d > 0 ? z.hi : z.lo); if (y !== null) text((z.k > 2 ? '2.414–2.618' : '1.414–1.618') + (z.touched ? ' · тиді' : ''), x1 - 4, z.d > 0 ? y - 3 : y + 11, rgba(C.accent, 0.95), 'right'); });
          if (cx.pdh === cx.pdh) { var y1 = hline(cx.pdh, x0, x1, rgba(C.muted, 0.7), [2, 3]); if (y1 !== null) text('PDH', x0 + 2, y1 - 3, C.muted); }
          if (cx.pdl === cx.pdl) { var y2 = hline(cx.pdl, x0, x1, rgba(C.muted, 0.7), [2, 3]); if (y2 !== null) text('PDL', x0 + 2, y2 + 11, C.muted); }
          var KIND = { EQ: 'EQ', sw2: 'swing', sw6: 'swing', PD: 'PD', PW: 'PW', DAY: 'бүгін', WK: 'апта' };
          (cx.liqUp || []).slice(0, 3).forEach(function (l) { var y = hline(l.p, lastX + 6, x1, rgba(C.up, 0.8), [1, 3], 1); if (y !== null) text('BSL ' + (KIND[l.kind] || l.kind), lastX + 10, y - 3, rgba(C.up, 0.95)); });
          (cx.liqDn || []).slice(0, 3).forEach(function (l) { var y = hline(l.p, lastX + 6, x1, rgba(C.down, 0.8), [1, 3], 1); if (y !== null) text('SSL ' + (KIND[l.kind] || l.kind), lastX + 10, y + 11, rgba(C.down, 0.95)); });
        }
      }

      /* --- сетаптар --- */
      var lo = vr.from - 50, hi = vr.to + 50;
      var list = visibleSetups().filter(function (s) { var end = s.exitIdx !== null && s.exitIdx !== undefined ? s.exitIdx : n; return end >= lo && (s.zone ? Math.min(s.zone.i0, s.i) : s.i) <= hi; });
      list.sort(function (a, b) { return (a.id === state.sel) - (b.id === state.sel); });
      list.forEach(function (s) {
        var sel = s.id === state.sel, long = s.dir > 0, pend = s.status === 'pending';
        var start = s.fillIdx !== null && s.fillIdx !== undefined ? s.fillIdx : s.i + 1;
        var end = s.exitIdx !== null && s.exitIdx !== undefined ? s.exitIdx : Math.max(n + 4, start + 12);
        var al = sel ? 0.22 : 0.10;
        if (!top) {
          if (sel && s.zone) box(rect(s.zone.i0, s.i, s.zone.lo, s.zone.hi), rgba(C.accent, 0.12), rgba(C.accent, 0.6), [3, 3]);
          box(rect(start, end, s.entry, tpEdge(s)), rgba(C.tp, pend ? 0.06 : al), rgba(C.tp, sel ? 0.9 : 0.35), pend ? [4, 3] : null);
          box(rect(start, end, s.entry, s.sl), rgba(C.sl, pend ? 0.06 : al), rgba(C.sl, sel ? 0.9 : 0.35), pend ? [4, 3] : null);
          return;
        }
        var xs = X(start), xe = X(end); if (xs === null || xe === null) return;
        hline(s.entry, xs - sp / 2, xe + sp / 2, rgba(C.ink, sel ? 0.9 : 0.45), null, 1);
        if (s.tp1 !== null && s.tp1 !== undefined) hline(s.tp1, xs - sp / 2, xe + sp / 2, rgba(C.tp, 0.9), [4, 3], 1);
        // шығу нүктесі
        if (s.exitIdx !== null && s.exitIdx !== undefined && s.exitPrice !== null) {
          var mx = X(s.exitIdx), my = Y(s.exitPrice);
          if (mx !== null && my !== null) { ctx.beginPath(); ctx.arc(mx, my, sel ? 4.5 : 3.5, 0, 7); ctx.fillStyle = s.status === 'win' || (s.main && s.net > 0) ? C.tp : s.status === 'loss' ? C.sl : C.muted; ctx.fill(); }
        }
        var ey = Y(s.entry); if (ey === null) return;
        if (!sel) { if (xe - xs > 26) tag(s.main ? 'ИМП' : s.grade, xs - sp / 2 + 2, long ? ey - 3 : ey + 13, rgba(long ? C.up : C.down, 0.9), '#fff'); return; }
        // таңдалған: толық жазулар, фибо / CRT диапазоны
        var lab = (long ? 'LONG ' : 'SHORT ') + s.name + ' · ' + s.grade + ' · EV ' + fr(s.ev) + (pend ? ' · күтуде' : s.status === 'open' ? ' · ашық' : '');
        tag(lab, xs - sp / 2, long ? ey - 4 : ey + 15, long ? C.up : C.down, '#fff');
        var ty = s.tp === null ? null : Y(s.tp), sy = Y(s.sl), inside = xe + sp / 2 + 150 > W, lx = inside ? xe + sp / 2 - 4 : xe + sp / 2 + 4, la = inside ? 'right' : 'left';
        if (s.tp === null) text('TP жоқ: ' + s.hold + ' шамнан кейін жабу', lx, (Y(tpEdge(s)) || ey) + (long ? -6 : 14), C.muted, la);
        else if (ty !== null) text('TP ' + fp(s.tp) + '  ' + fr(s.rr, 1), lx, long ? ty + 12 : ty - 4, C.tp, la);
        if (sy !== null) text('SL ' + fp(s.sl) + '  −1R', lx, long ? sy - 4 : sy + 12, C.sl, la);
        if (s.tp1 !== null && s.tp1 !== undefined) { var t1 = Y(s.tp1); if (t1 !== null) text('TP1 50%', lx, t1 - 3, C.tp, la); }
        if (s.leg) {
          var L = s.leg, d = L.B > L.A ? 1 : -1, Ln = Math.abs(L.B - L.A), xA = L.aIdx !== undefined ? X(L.aIdx) : xs - 120;
          (s.model === 'imp' ? [0, 1, 1.204] : [0, 1, 1.414, 1.618, 2.414, 2.618]).forEach(function (k) {
            var p = L.A + d * k * Ln, y = hline(p, xA === null ? xs - 120 : xA, xe, rgba(C.accent, k === 0 || k === 1 ? 0.5 : 0.85), [2, 3]);
            if (y !== null) text(String(k), (xA === null ? xs - 120 : xA) + 2, y - 2, rgba(C.accent, 0.95));
          });
        }
        if (s.crt) { var rr2 = rect(s.zone ? s.zone.i0 : s.i - 4, s.i, s.crt.L1, s.crt.H1); if (rr2) { ctx.save(); ctx.setLineDash([2, 2]); ctx.strokeStyle = rgba(C.muted, 0.9); ctx.strokeRect(rr2.x, rr2.y, rr2.w, rr2.h); ctx.restore(); text('CRT диапазон', rr2.x + 3, rr2.y - 3, C.muted); } }
        if (s.level !== null && s.level !== undefined && s.swingIdx !== undefined) { var lx = X(s.swingIdx); if (lx !== null) hline(s.level, lx, xs, rgba(C.muted, 0.8), [4, 3]); }
      });
    });
  }

  /* ---------- тақырып ---------- */
  function applyTheme() {
    var C = colors(), root = document.documentElement;
    ['page', 'panel', 'chart', 'ink', 'muted', 'line', 'up', 'down', 'tp', 'sl', 'accent', 'fvg'].forEach(function (k) { root.style.setProperty('--' + k, C[k]); });
    root.style.colorScheme = C.scheme;
    chart.applyOptions({ layout: { background: { type: 'solid', color: C.chart }, textColor: C.muted },
      crosshair: { vertLine: { color: rgba(C.muted, 0.6), labelBackgroundColor: C.accent }, horzLine: { color: rgba(C.muted, 0.6), labelBackgroundColor: C.accent } } });
    series.applyOptions({ upColor: C.up, downColor: C.down, borderUpColor: C.up, borderDownColor: C.down, wickUpColor: C.up, wickDownColor: C.down });
    document.querySelectorAll('#bgSw .swatch').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.k === state.bg)); });
    document.querySelectorAll('#palSw .swatch').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.k === state.pal)); b.style.background = C.chart; });
    prim.refresh();
  }
  function buildSwatches() {
    Object.keys(BG).forEach(function (k) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'swatch'; b.dataset.k = k; b.title = BG[k].name; b.setAttribute('aria-label', 'Фон: ' + BG[k].name); b.style.background = BG[k].chart;
      b.onclick = function () { state.bg = k; save(); applyTheme(); }; $('#bgSw').appendChild(b);
    });
    Object.keys(PAL).forEach(function (k) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'swatch'; b.dataset.k = k; b.title = PAL[k].name; b.setAttribute('aria-label', 'Тақырып: ' + PAL[k].name);
      b.innerHTML = '<i style="left:9px;background:' + PAL[k].up + '"></i><i style="left:19px;bottom:9px;background:' + PAL[k].down + '"></i>';
      b.onclick = function () { state.pal = k; save(); applyTheme(); }; $('#palSw').appendChild(b);
    });
  }

  /* ---------- легенда, баға ---------- */
  function renderLegend(b, prev) {
    if (!b) { $('#legend').innerHTML = ''; return; }
    var ch = prev ? (b.close - prev.close) / prev.close * 100 : 0, cl = b.close >= b.open ? 'up' : 'dn';
    $('#legend').innerHTML = '<b>' + esc(state.sym) + ' · ' + state.tf + (state.demo ? ' · демо' : '') + '</b>О <span class="' + cl + '">' + fp(b.open) + '</span> Ж <span class="' + cl + '">' + fp(b.high) + '</span> Т <span class="' + cl + '">' + fp(b.low) + '</span> Ж <span class="' + cl + '">' + fp(b.close) + '</span> <span class="' + (ch >= 0 ? 'up' : 'dn') + '">' + (ch >= 0 ? '+' : '') + ch.toFixed(2) + '%</span>';
  }
  function renderPx() {
    var c = state.candles, n = state.replay ? T.state().rp.idx + 1 : c.length; if (!n) return;
    var b = c[n - 1], d0 = Math.floor(b.time / 86400) * 86400, o = null;
    for (var i = n - 1; i >= 0 && c[i].time >= d0; i--) o = c[i].open;
    var ch = o ? (b.close - o) / o * 100 : 0;
    $('#px').innerHTML = fp(b.close) + '<small class="' + (ch >= 0 ? 'up' : 'dn') + '">' + (ch >= 0 ? '+' : '') + ch.toFixed(2) + '% бүгін</small>';
    document.title = fp(b.close) + ' · ' + state.sym + ' · ICT AI';
  }
  chart.subscribeCrosshairMove(function (p) {
    var c = state.candles; if (!c.length) return;
    var i = p && p.logical !== undefined && p.logical !== null ? Math.round(p.logical) : -1;
    var lim = state.replay ? T.state().rp.idx : c.length - 1;
    if (i < 0 || i > lim) i = lim;
    renderLegend(c[i], c[i - 1]);
  });

  /* ---------- «соңғы шамға» батырмасы ---------- */
  ts.subscribeVisibleLogicalRangeChange(function (r) {
    var n = state.replay ? T.state().rp.idx + 1 : state.candles.length;
    $('#toLatest').hidden = !r || r.to >= n - 2;
    prim.refresh();
  });
  $('#toLatest').onclick = function () { ts.scrollToRealTime(); };

  /* ---------- AI талдау ---------- */
  var runT = null;
  function analyze(delay) {
    clearTimeout(runT);
    $('#busy').textContent = 'AI талдап жатыр…';
    runT = setTimeout(function () {
      var c = state.replay ? state.candles.slice(0, T.state().rp.idx + 1) : closedCandles(), t0 = performance.now();
      var ref = state.ref && state.smt ? state.ref : null;
      try {
        var res = B.analyze(c, { ref: ref, daily: state.replay ? null : state.daily, bps: Number(state.fee), main: SYMS.indexOf(state.sym) >= 0 });
        res.n = c.length; state.res = res;
        if (state.sel && !res.setups.some(function (s) { return s.id === state.sel; })) state.sel = null;
      } catch (e) { console.error(e); state.res = null; notice('AI қатесі: ' + e.message); }
      $('#busy').textContent = state.res && state.res.error ? state.res.error : '';
      if (state.res) console.log('AI: ' + state.res.setups.length + ' сетап, ' + Math.round(performance.now() - t0) + ' мс');
      renderAll();
    }, delay === undefined ? 30 : delay);
  }
  function actionable(s, n) { return (s.status === 'pending' || (s.status === 'open' && s.fillIdx >= n - 3)) && s.i >= n - 6; }
  function renderAll() { renderChip(); renderAi(); renderMkt(); renderTest(); renderCalc(); prim.refresh(); }

  function gradeCls(g) { return g === 'A+' ? 'gAp' : g === 'A' ? 'gA' : g === 'B' ? 'gB' : ''; }
  function trendWord(d) { return d > 0 ? '<span class="long">жоғары</span>' : d < 0 ? '<span class="short">төмен</span>' : 'бейтарап'; }
  function bestNow() {
    var r = state.res; if (!r || !r.setups) return null;
    var n = r.n, act = r.setups.filter(function (s) { return actionable(s, n) && isTop(s); });
    act.sort(function (a, b) { return (b.main ? 1 : 0) - (a.main ? 1 : 0) || b.priority - a.priority; });
    return act[0] || null;
  }
  function renderChip() {
    var r = state.res, chip = $('#aiChip');
    var good = r && r.setups ? r.setups.filter(isTop).length : 0;
    $('#aiN').textContent = r && r.setups ? String(good) : '…';
    if (!r || !r.ctx) { chip.hidden = true; return; }
    var b = bestNow(), cx = r.ctx;
    chip.hidden = false;
    chip.innerHTML = b ? '<span class="grade ' + gradeCls(b.grade) + '">' + b.grade + '</span><span class="bd ' + (b.dir > 0 ? 'long' : 'short') + '">' + (b.dir > 0 ? 'LONG' : 'SHORT') + '</span> ' + esc(b.name) + ' · кіру ' + fp(b.entry) + ' · SL ' + fp(b.sl) + (b.tp === null ? ' · ' + b.hold + ' шам ұстау' : ' · TP ' + fp(b.tp)) + ' · EV ' + fr(b.ev)
      : '<span class="muted">AI:</span> қазір A-деңгейлі сетап жоқ · тренд ' + trendWord(cx.trend) + (cx.bias ? ' · bias ' + trendWord(cx.bias) : '') + ' · вол. ' + pct(cx.volPct);
    chip.onclick = function () { if (b) select(b.id, true); openPanel('ai'); };
  }

  function setupLine(s) {
    var st = s.status, rTxt = typeof s.net === 'number' ? fr(s.net, 1) : st === 'pending' ? 'күтуде' : st === 'open' ? 'ашық' : '–';
    var c = state.replay ? state.candles : state.candles, t = c[s.i] ? stamp(c[s.i].time + (SEC[state.tf] || 0)) : '';
    return '<li data-id="' + s.id + '" aria-selected="' + (s.id === state.sel) + '"><span class="grade ' + gradeCls(s.grade) + '">' + s.grade + '</span>' +
      '<span><b class="' + (s.dir > 0 ? 'long' : 'short') + '">' + (s.dir > 0 ? 'L' : 'S') + '</b> ' + esc(s.name) + '<br><span class="muted small">' + t + (s.tp === null ? ' · ' + s.hold + ' шам' : ' · RR ' + s.rrEff.toFixed(1)) + ' · p ' + pct(s.p) + ' · EV ' + fr(s.ev, 2) + '</span></span>' +
      '<span class="r ' + (typeof s.net === 'number' ? (s.net > 0 ? 'win' : 'loss') : st) + '">' + rTxt + '</span></li>';
  }
  function renderAi() {
    var r = state.res, box = $('#aiNow');
    if (!r || !r.setups) { box.innerHTML = '<p class="muted">' + (r && r.error ? esc(r.error) : 'Жүктелуде…') + '</p>'; $('#setList').innerHTML = ''; return; }
    var b = bestNow(), cx = r.ctx, html = '';
    var sel = state.sel ? r.setups.filter(function (s) { return s.id === state.sel; })[0] : null, show = sel || b;
    if (show) {
      html += '<div class="card now"><div class="hd"><span class="grade ' + gradeCls(show.grade) + '">' + show.grade + '</span>' + (show === b && !sel ? 'Қазір: ' : '') +
        '<span class="' + (show.dir > 0 ? 'long' : 'short') + '">' + (show.dir > 0 ? 'LONG' : 'SHORT') + '</span> ' + esc(show.name) + '</div>' +
        '<dl class="kv" style="margin-top:8px"><dt>Кіру</dt><dd>' + fp(show.entry) + (show.status === 'pending' ? (!show.isLimit ? ' (келесі ашылу)' : ' (лимит)') : '') + '</dd><dt>Стоп</dt><dd class="short">' + fp(show.sl) + '</dd>' +
        (show.tp1 !== null ? '<dt>TP1 (50% жабу)</dt><dd class="long">' + fp(show.tp1) + '</dd>' : '') + (show.tp === null ? '<dt>Шығу</dt><dd>' + show.hold + ' шамнан кейін (' + Math.round(show.hold * r.bs / 86400) + ' күн)</dd>' : '<dt>Тейк</dt><dd class="long">' + fp(show.tp) + '</dd><dt>RR</dt><dd>' + show.rrEff.toFixed(2) + '</dd>') + '<dt>Статус</dt><dd>' + statusWord(show) + '</dd></dl>' +
        (show.model === 'imp' ? '<p class="note">Негізгі сетап. Зерттеуде: 10 негізгі монетада 2023-07-ден кейін +0.45R/мәміле, win 36%; 16 жаңа монетада сол кезеңде 0R. Мәмілелердің үштен екісі шығынмен бітеді, пайда сирек үлкен қозғалыстан. Дәлелденген емес, forward-журналда тексеріліп жатыр.</p>' : '') +
        '<ul>' + B.explain(show).slice(1).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>';
    } else {
      html += '<div class="card"><div class="hd">Қазір A-деңгейлі сетап жоқ</div><ul><li>Күндік тренд ' + trendWord(cx.trend) + (cx.bias ? ', bias ' + trendWord(cx.bias) : '') + '</li>' + waitHints(cx).map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul></div>';
    }
    box.innerHTML = html;
    var list = r.setups.filter(function (s) { return !state.onlyGood || isTop(s); }).slice(-80).reverse();
    $('#aiFilterInfo').textContent = '(' + list.length + (list.length === 80 ? '+' : '') + ')';
    $('#setList').innerHTML = list.map(setupLine).join('') || '<li class="muted">Сетап жоқ</li>';
  }
  function statusWord(s) { return { pending: 'күтуде', open: 'ашық', win: 'тейк ✓ ' + fr(s.net, 2), loss: 'стоп ✗ ' + fr(s.net, 2), timeout: 'мерзімі бітті ' + fr(s.net, 2) }[s.status] || s.status; }
  function waitHints(cx) {
    var h = [];
    if (cx.imp) h.push('Импульс триггері: 4h шам ' + fp(cx.imp.level) + (cx.imp.d > 0 ? '-тен жоғары жабылса → <span class="long">LONG</span>' : '-тен төмен жабылса → <span class="short">SHORT</span>'));
    else if (state.tf !== '4h') h.push('Негізгі сетап (Импульс) тек 4h таймфреймінде ізделеді');
    (cx.zones || []).slice(0, 2).forEach(function (z) { h.push((z.k > 2 ? '2.414–2.618' : '1.414–1.618') + ' аймағы ' + fp(z.lo) + '–' + fp(z.hi) + (z.touched ? ': тиді — аймақтан тыс закрепление күт' : ': баға жетсе закреплениеге қара')); });
    if (cx.liqUp && cx.liqUp[0]) h.push('Жоғарғы ликвид (BSL): ' + fp(cx.liqUp[0].p));
    if (cx.liqDn && cx.liqDn[0]) h.push('Төменгі ликвид (SSL): ' + fp(cx.liqDn[0].p));
    if (cx.sb) h.push('Silver Bullet терезесі ашық (NY уақыты)');
    if (cx.po3) h.push('PO3 фазасы: ' + cx.po3);
    return h;
  }
  $('#setList').addEventListener('click', function (e) { var li = e.target.closest('li[data-id]'); if (li) select(Number(li.dataset.id), true); });
  function select(id, focus) {
    state.sel = state.sel === id && !focus ? null : id;
    var s = state.res && state.res.setups.filter(function (x) { return x.id === id; })[0];
    if (s && focus) { var vr = ts.getVisibleLogicalRange(), w = vr ? vr.to - vr.from : 120; if (!vr || s.i < vr.from + 5 || s.i > vr.to - 5) ts.setVisibleLogicalRange({ from: s.i - w * 0.6, to: s.i + w * 0.4 }); }
    if (s) fillCalc(s);
    renderAi(); renderCalc(); prim.refresh();
  }

  function renderMkt() {
    var r = state.res, cx = r && r.ctx; if (!cx) { $('#mkt').innerHTML = '<p class="muted">Контекст жоқ</p>'; return; }
    var row = function (k, v) { return '<dt>' + k + '</dt><dd>' + v + '</dd>'; };
    var html = '<h3>Бағыт</h3><dl class="kv">' + row('Күндік тренд (EMA50/200)', trendWord(cx.trend)) + row('Күн bias (PDH/PDL)', trendWord(cx.bias)) +
      (cx.mtf ? row('Үлкен ТФ құрылымы', trendWord(cx.mtf[0]) + ' / ' + trendWord(cx.mtf[1])) : '') +
      (cx.structure ? row('Соңғы құрылым', (cx.structure.type === 'CHOCH' ? 'CHoCH' : cx.structure.type) + ' ' + trendWord(cx.structure.dir) + ' · ' + cx.structure.ago + ' шам бұрын') : '') +
      row('Premium / Discount', cx.pd > 0.5 ? 'premium ' + pct(cx.pd) : 'discount ' + pct(cx.pd)) + '</dl>';
    html += '<h3>Волатильдік және уақыт</h3><dl class="kv">' + row('ATR', fp(cx.atr) + ' (' + (cx.atrPct * 100).toFixed(2) + '%)') + row('Перцентиль (500 шам)', pct(cx.volPct) + (cx.volPct >= 0.7 ? ' · жоғары → сигналға басымдық' : '')) +
      (cx.po3 ? row('PO3', cx.po3) : '') + (cx.sess !== 'day' ? row('Silver Bullet', cx.sb ? 'терезе ашық' : 'жоқ') : '') +
      (cx.smt ? row('SMT (BTC↔ETH)', cx.smt.bull ? '<span class="long">bullish дивергенция</span>' : cx.smt.bear ? '<span class="short">bearish дивергенция</span>' : 'синхрон') : row('SMT', 'жұп дерек жоқ')) +
      (cx.amd ? row('Азия sweep (AMD)', cx.amd.bull ? 'төменгі шет сыпырылды' : cx.amd.bear ? 'жоғарғы шет сыпырылды' : 'жоқ') : '') + '</dl>';
    html += '<h3>Ликвидтік</h3><dl class="kv">' + (cx.liqUp || []).map(function (l) { return row('BSL ' + l.kind + (l.w > 1 ? ' ×' + l.w : ''), '<span class="long">' + fp(l.p) + '</span>'); }).join('') +
      (cx.liqDn || []).map(function (l) { return row('SSL ' + l.kind + (l.w > 1 ? ' ×' + l.w : ''), '<span class="short">' + fp(l.p) + '</span>'); }).join('') +
      (cx.pdh === cx.pdh ? row('PDH / PDL', fp(cx.pdh) + ' / ' + fp(cx.pdl)) : '') + '</dl>';
    html += '<h3>Аймақтар</h3><dl class="kv">' + (cx.zones || []).map(function (z) { return row((z.k > 2 ? '2.414–2.618' : '1.414–1.618') + ' ' + (z.d > 0 ? '↑' : '↓'), fp(z.lo) + '–' + fp(z.hi) + (z.touched ? ' · тиді' : '')); }).join('') +
      (cx.imb || []).map(function (z) { return row((z.kind === 'fvg' ? 'FVG' : 'VI') + ' ' + (z.d > 0 ? '↑' : '↓'), fp(z.lo) + '–' + fp(z.hi)); }).join('') +
      (cx.snr || []).map(function (L) { return row('MSNR ' + L.kind + ' (fresh)', fp(L.p)); }).join('') + '</dl>';
    html += '<p class="note">Funding / OI (Coinglass) кейін қосылады. Зерттеу бойынша funding тренд үстінде қосымша мәлімет бермеді (research-derivs).</p>';
    $('#mkt').innerHTML = html;
  }

  function sgn(v, d) { return v === null || v === undefined ? '–' : '<span class="' + (v > 0 ? 'pos' : v < 0 ? 'neg' : '') + '">' + (v > 0 ? '+' : '') + v.toFixed(d === undefined ? 2 : d) + '</span>'; }
  function stRow(name, s) { return '<tr><td>' + name + '</td><td>' + (s && s.n || 0) + '</td><td>' + (s && s.n ? pct(s.win) : '–') + '</td><td>' + (s && s.n ? sgn(s.exp) + 'R' : '–') + '</td><td>' + (s && s.n > 1 ? '±' + s.ci.toFixed(2) : '') + '</td></tr>'; }
  function renderTest() {
    var r = state.res, st = r && r.stats; if (!st) { $('#test').innerHTML = ''; return; }
    var c = state.candles, from = c[st.warmIdx] ? stamp(c[st.warmIdx].time) : '';
    var html = '<h3>AI walk-forward тесті (осы график)</h3><p class="small muted">Әр сетап бағаланған сәтте AI тек одан бұрын жабылған сетаптардан үйренген. Алғашқы 30% — жаттығу; кесте ' + from + ' бастап. Комиссия ' + state.fee + ' bps/жақ.</p>' +
      '<table class="t"><tr><th>Топ</th><th>n</th><th>win</th><th>орт. R</th><th>95%</th></tr>' + stRow('Барлық кандидат', st.all) + stRow('A+ және A', st.graded) + stRow('Тек A+', st.aplus) + stRow('B', st.byGrade.B) + stRow('Өткізілген', st.byGrade['—']) + '</table>';
    html += '<h3>Модельдер бойынша</h3><table class="t"><tr><th>Модель</th><th>n</th><th>win</th><th>орт. R</th><th>95%</th></tr>' +
      Object.keys(st.byModel).sort(function (a, b) { return st.byModel[b].exp - st.byModel[a].exp; }).map(function (m) { return stRow(esc(B.NAMES[m] || m), st.byModel[m]); }).join('') + '</table>';
    html += '<p class="note">«95%» — орташаның сенім аралығы. Аралық нөлді қамтыса — нәтиже кездейсоқтықтан ажыратылмайды. Жоғары winrate өзі пайда емес: RR мен комиссияға қара.</p>';
    html += '<h3>Forward-тест (сағат сайын, GitHub Actions)</h3><div id="fwd" class="small muted">Жүктелуде…</div>';
    $('#test').innerHTML = html;
    loadForward();
  }
  var fwdCache = null;
  function loadForward() {
    if (fwdCache) return renderForward(fwdCache);
    var urls = ['data/forward_log.json', 'https://raw.githubusercontent.com/groowin/lab-stem/forward-log/log.json'];
    (function next(k) {
      if (k >= urls.length) { var f = $('#fwd'); if (f) f.textContent = 'Журнал табылмады (сайт GitHub Pages-те ашылғанда көрінеді).'; return; }
      fetch(urls[k], { cache: 'no-store' }).then(function (x) { if (!x.ok) throw 0; return x.json(); }).then(function (j) { fwdCache = j; renderForward(j); }).catch(function () { next(k + 1); });
    })(0);
  }
  function renderForward(j) {
    var f = $('#fwd'); if (!f) return;
    var by = {}; (j.items || []).forEach(function (x) { var k = x.model; (by[k] = by[k] || { n: 0, w: 0, r: 0, open: 0 }); if (typeof x.r === 'number') { by[k].n++; if (x.r > 0) by[k].w++; by[k].r += x.r; } else if (x.status === 'open' || x.status === 'pending') by[k].open++; });
    var rows = Object.keys(by).sort().map(function (k) { var b = by[k]; return '<tr><td>' + esc(k) + '</td><td>' + b.n + '</td><td>' + (b.n ? pct(b.w / b.n) : '–') + '</td><td>' + (b.n ? sgn(b.r / b.n) + 'R' : '–') + '</td><td>' + b.open + '</td></tr>'; }).join('');
    var tp = j.trend && j.trend.equity ? '<p>Тренд портфелі (forward): ' + sgn((j.trend.equity - 1) * 100, 1) + '% · ' + (j.trend.days || []).length + ' күн</p>' : '';
    f.innerHTML = '<p>Басталды: ' + esc((j.started || '').slice(0, 10)) + ' · жаңартылды: ' + esc((j.updated || '').slice(0, 16).replace('T', ' ')) + '</p>' + tp +
      '<table class="t"><tr><th>Модель</th><th>жабық</th><th>win</th><th>орт. R</th><th>ашық</th></tr>' + rows + '</table><p class="note">Forward — нәтижесі алдын ала белгісіз нақты сынақ. 30–50 мәмілеге дейін қорытынды жасама.</p>';
  }

  /* ---------- калькулятор ---------- */
  function fillCalc(s) { $('#cEntry').value = +s.entry.toPrecision(8); $('#cSl').value = +s.sl.toPrecision(8); $('#cTp').value = s.tp === null ? '' : +s.tp.toPrecision(8); $('#cTp1').value = s.tp1 !== null && s.tp1 !== undefined ? +s.tp1.toPrecision(8) : ''; }
  function renderCalc() {
    var g = function (id) { var v = parseFloat($(id).value); return v === v ? v : null; };
    state.acct = g('#cBal') || 0; state.riskPct = g('#cRisk') || 0; state.fee = Number($('#cFee').value); save();
    var o = { balance: state.acct, riskPct: state.riskPct, entry: g('#cEntry'), sl: g('#cSl'), tp: g('#cTp'), tp1: g('#cTp1'), feeBps: state.fee };
    if (!o.entry || !o.sl) { $('#cOut').innerHTML = '<p class="muted small">Кіру мен стопты енгіз немесе AI сетабын таңда.</p>'; return; }
    var z = B.size(o); if (!z) { $('#cOut').innerHTML = '<p class="muted small">Дерек дұрыс емес.</p>'; return; }
    var long = o.sl < o.entry, rr = o.tp ? Math.abs(o.tp - o.entry) / Math.abs(o.entry - o.sl) : null;
    $('#cOut').innerHTML = '<dl class="kv"><dt>Бағыт</dt><dd class="' + (long ? 'long' : 'short') + '">' + (long ? 'LONG' : 'SHORT') + '</dd><dt>Тәуекел сомасы</dt><dd>' + z.risk$.toFixed(2) + ' USDT</dd>' +
      '<dt>Көлем</dt><dd><b>' + (+z.qty.toPrecision(5)) + '</b> ' + esc(state.sym.replace('USDT', '')) + '</dd><dt>Номинал</dt><dd>' + z.notional.toFixed(2) + ' USDT</dd><dt>Иінтірек (кемі)</dt><dd>' + z.lev.toFixed(2) + '×</dd>' +
      '<dt>Стоп қашықтығы</dt><dd>' + z.distPct.toFixed(2) + '%</dd>' + (rr ? '<dt>RR</dt><dd>' + rr.toFixed(2) + '</dd><dt>TP пайдасы</dt><dd class="long">+' + z.tp$.toFixed(2) + ' USDT</dd>' : '') +
      (z.tp1$ ? '<dt>TP1-де 50% жабу</dt><dd class="long">+' + z.tp1$.toFixed(2) + ' USDT, стоп → BE</dd>' : '') + '</dl>';
  }
  ['#cBal', '#cRisk', '#cEntry', '#cSl', '#cTp', '#cTp1', '#cFee'].forEach(function (id) { $(id).addEventListener('input', renderCalc); });
  $('#cFee').addEventListener('change', function () { renderCalc(); analyze(); });

  /* ---------- дерек ---------- */
  function barFrom(k) { return { time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }; }
  function getJson(path) {
    return (function tryK(k) {
      if (k >= REST.length) return Promise.reject(new Error('Binance қолжетімсіз'));
      return fetch(REST[k] + path).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).catch(function () { return tryK(k + 1); });
    })(0);
  }
  function klines(sym, tf, total) {
    var out = [];
    function page(end) {
      var lim = Math.min(1000, total - out.length);
      return getJson('/api/v3/klines?symbol=' + sym + '&interval=' + tf + '&limit=' + lim + (end ? '&endTime=' + end : '')).then(function (js) {
        if (!js.length) return out;
        out = js.map(barFrom).concat(out);
        if (js.length < lim || out.length >= total) return out;
        return page(js[0][0] - 1);
      });
    }
    return page(null);
  }
  function fromFiles(sym, tf) {
    var D = T.DERIVED[tf], base = D ? D.base : tf;
    var get = function (t) { return fetch('data/' + sym + '_' + t + '.json').then(function (r) { if (!r.ok) throw 0; return r.text(); }).then(function (x) { return E.parseCandles(x); }); };
    return get(tf).catch(function () { if (!D) throw 0; return get(base).then(function (c) { return T.resample(c, tf); }); });
  }
  function getCandles(sym, tf, total) {
    return klines(sym, tf, total).then(function (c) { return { c: c, src: 'Binance (live)' }; })
      .catch(function () { return fromFiles(sym, tf).then(function (c) { return { c: c.slice(-total), src: 'data/ (GitHub Actions)' }; }); });
  }
  function refSym(s) { return s === 'BTCUSDT' ? 'ETHUSDT' : 'BTCUSDT'; }

  var loadSeq = 0;
  function loadSelection() {
    var seq = ++loadSeq, sym = state.sym, tf = state.tf;
    liveStop(); $('#busy').textContent = 'Дерек жүктелуде…';
    var want = Number(state.bars);
    Promise.all([
      getCandles(sym, tf, want),
      state.smt ? getCandles(refSym(sym), tf, want).catch(function () { return null; }) : Promise.resolve(null),
      tf === '1d' || tf === '1w' ? Promise.resolve(null) : getCandles(sym, '1d', 1000).catch(function () { return null; })
    ]).then(function (res) {
      if (seq !== loadSeq) return;
      state.demo = false; state.src = res[0].src;
      setData(res[0].c, res[1] ? res[1].c : null, res[2] ? res[2].c : null);
    }).catch(function () {
      if (seq !== loadSeq) return;
      state.demo = true; state.src = 'демо (кездейсоқ серуен — сигналдарға сенуге болмайды)';
      notice('Нақты дерек жүктелмеді: демо деректер көрсетілді');
      setData(E.makeDemoCandles({ seed: 7, n: 3000 }).map(function (b, i, a) { return Object.assign({}, b, { time: Math.floor(Date.now() / 1000 / 3600) * 3600 - (a.length - i) * 3600 }); }), null, null);
    });
  }
  function setData(c, ref, daily) {
    T.onData();
    state.candles = c; state.ref = ref; state.daily = daily; state.res = null; state.sel = null;
    var last = c.length ? c[c.length - 1].close : 1; dec = last >= 1000 ? 2 : last >= 10 ? 3 : last >= 1 ? 4 : 6;
    series.applyOptions({ priceFormat: { type: 'price', precision: dec, minMove: Math.pow(10, -dec) } });
    series.setData(c.map(plot));
    chart.priceScale('right').applyOptions({ autoScale: true });
    ts.setVisibleLogicalRange({ from: c.length - 160, to: c.length + 10 });
    renderLegend(c[c.length - 1], c[c.length - 2]); renderPx();
    $('#srcInfo').textContent = 'Дерек көзі: ' + state.src + ' · ' + c.length + ' шам' + (ref ? ' · SMT жұбы: ' + refSym(state.sym) : '');
    T.afterData();
    if (!state.replay) analyze();
    liveStart();
  }

  /* ---------- live (WebSocket) ---------- */
  function liveStop() { if (state.live) { state.live.closed = true; try { state.live.ws.close(); } catch (e) {} state.live = null; } $('#liveDot').className = 'dot'; }
  function liveStart() {
    liveStop(); if (state.demo || state.replay) return;
    var sym = state.sym, tf = state.tf, L = { closed: false, k: 0 };
    function open() {
      if (L.closed) return;
      var ws; try { ws = new WebSocket(WS[L.k % WS.length] + sym.toLowerCase() + '@kline_' + tf); } catch (e) { return; }
      L.ws = ws;
      ws.onopen = function () { $('#liveDot').className = 'dot on'; $('#liveDot').title = 'Live: Binance'; };
      ws.onclose = function () { $('#liveDot').className = 'dot'; if (!L.closed) { L.k++; setTimeout(open, 3000); } };
      ws.onmessage = function (m) {
        if (state.replay || sym !== state.sym || tf !== state.tf) return;
        var k = JSON.parse(m.data).k; if (!k) return;
        var b = { time: Math.floor(k.t / 1000), open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v }, c = state.candles, n = c.length;
        if (!n || b.time < c[n - 1].time) return;
        if (b.time === c[n - 1].time) c[n - 1] = b; else c.push(b);
        series.update(plot(b)); renderPx();
        if (k.x) analyze(400);                                   // шам жабылды → AI қайта талдайды
      };
    }
    state.live = L; open();
  }

  /* ---------- басқару ---------- */
  function buildTop() {
    var sel = $('#symbol');
    SYMS.forEach(function (s) { var o = document.createElement('option'); o.value = s; o.textContent = s.replace('USDT', '/USDT'); sel.appendChild(o); });
    var o2 = document.createElement('option'); o2.value = '__custom'; o2.textContent = 'Басқа…'; sel.appendChild(o2);
    if (SYMS.indexOf(state.sym) < 0) { var o3 = document.createElement('option'); o3.value = state.sym; o3.textContent = state.sym; sel.insertBefore(o3, o2); }
    sel.value = state.sym;
    sel.onchange = function () {
      var v = sel.value;
      if (v === '__custom') { v = (prompt('Binance символы (мыс. ARBUSDT):', '') || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!v) { sel.value = state.sym; return; } var o = document.createElement('option'); o.value = v; o.textContent = v; sel.insertBefore(o, o2); sel.value = v; }
      state.sym = v; save(); loadSelection();
    };
    TFS.forEach(function (tf) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = tf; b.dataset.tf = tf;
      b.onclick = function () { if (state.tf === tf) return; state.tf = tf; save(); markTf(); loadSelection(); };
      $('#tfs').appendChild(b);
    });
    markTf();
  }
  function markTf() { document.querySelectorAll('#tfs button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tf === state.tf)); }); }
  function openPanel(tab) { if (tab) setTab(tab); state.panel = true; applyPanel(); }
  function applyPanel() { $('#panel').hidden = !state.panel; $('#panelBtn').setAttribute('aria-pressed', String(state.panel)); save(); }
  function setTab(t) { state.tab = t; document.querySelectorAll('.tabs button').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === t)); }); document.querySelectorAll('.pane').forEach(function (p) { p.hidden = p.id !== 'tab-' + t; }); save(); }
  $('#panelBtn').onclick = function () { state.panel = !state.panel; applyPanel(); };
  document.querySelectorAll('.tabs button').forEach(function (b) { b.onclick = function () { setTab(b.dataset.tab); }; });
  function syncBtns() { $('#aiBtn').setAttribute('aria-pressed', String(state.ai)); $('#lvBtn').setAttribute('aria-pressed', String(state.lv)); }
  $('#aiBtn').onclick = function () { state.ai = !state.ai; save(); syncBtns(); prim.refresh(); };
  $('#lvBtn').onclick = function () { state.lv = !state.lv; save(); syncBtns(); prim.refresh(); };
  $('#onlyGood').onchange = function (e) { state.onlyGood = e.target.checked; save(); renderAi(); };
  $('#showAll').onchange = function (e) { state.showAll = e.target.checked; save(); prim.refresh(); };
  $('#showSmt').onchange = function (e) { state.smt = e.target.checked; save(); loadSelection(); };
  $('#bars').onchange = function (e) { state.bars = Number(e.target.value); save(); loadSelection(); };
  document.addEventListener('keydown', function (e) {
    var t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (k === 'p') { state.panel = !state.panel; applyPanel(); } else if (k === 'a') $('#aiBtn').click(); else if (k === 'l') $('#lvBtn').click(); else if (e.key === 'End') ts.scrollToRealTime();
  });
  // графикте сетапты шерту: TP/SL аймағына түссе таңдалады
  chart.subscribeClick(function (p) {
    if (!p || !p.point || !state.res || !state.ai) return;
    var l = ts.coordinateToLogical(p.point.x), pr = series.coordinateToPrice(p.point.y); if (l === null || pr === null) return;
    var n = state.res.n, hit = visibleSetups().filter(function (s) {
      var st = s.fillIdx !== null && s.fillIdx !== undefined ? s.fillIdx : s.i + 1, en = s.exitIdx !== null && s.exitIdx !== undefined ? s.exitIdx : n + 4;
      var tg = tpEdge(s);
      return l >= st - 0.5 && l <= en + 0.5 && pr >= Math.min(s.sl, tg) && pr <= Math.max(s.sl, tg);
    }).pop();
    if (hit) { select(hit.id); openPanel('ai'); }
  });

  /* ---------- іске қосу ---------- */
  load();
  buildSwatches(); buildTop(); applyTheme(); syncBtns();
  $('#onlyGood').checked = state.onlyGood; $('#showAll').checked = state.showAll; $('#showSmt').checked = state.smt; $('#bars').value = String(state.bars);
  $('#cBal').value = state.acct; $('#cRisk').value = state.riskPct; $('#cFee').value = String(state.fee);
  setTab(state.tab); applyPanel();
  T.init({ chart: chart, series: series, state: state, colors: colors, rgba: rgba, fp: fp, stamp: stamp, plot: plot, font: FONT, prim: prim,
    liveStop: liveStop, liveStart: liveStart, renderLegend: renderLegend, recompute: function () { analyze(); }, feeBps: function () { return Number(state.fee); },
    onReplay: function () { renderPx(); analyze(250); } });
  loadSelection();
})();

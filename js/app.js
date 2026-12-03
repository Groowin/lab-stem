/* ICT Signal Lab — app.js
   График, тақырыптар, сигнал тізімі, дерек жүктеу. Сигнал логикасы engine.js ішінде. */
(function () {
  'use strict';
  var E = window.ICTEngine, M = window.ICTModels, CF = window.ICTConfluence, LW = window.LightweightCharts, T = window.ICTTools;
  var $ = function (s) { return document.querySelector(s); };
  var FONT = '"Onest","Noto Sans","Segoe UI",system-ui,sans-serif';

  /* ---------- тақырыптар ---------- */
  var THEMES = {
    light: { name: 'Ақ', scheme: 'light', page: '#F3F4F6', panel: '#FFFFFF', chart: '#FFFFFF', ink: '#131722', muted: '#6B7280', line: '#E1E4EA', up: '#16A34A', down: '#DC2626', tp: '#16A34A', sl: '#DC2626', accent: '#2962FF', fvg: '#2962FF' },
    dark:  { name: 'Қара', scheme: 'dark', page: '#0A0B0E', panel: '#111317', chart: '#000000', ink: '#E6E8EC', muted: '#8B909A', line: '#23262E', up: '#22C55E', down: '#EF4444', tp: '#22C55E', sl: '#EF4444', accent: '#4C7DFF', fvg: '#4C7DFF' }
  };
  var THEME_ORDER = ['light', 'dark'];
  var FEES = { none: { name: 'Комиссиясыз', bps: 0 }, fut: { name: 'Futures 0.06%/жақ', bps: 6 }, spot: { name: 'Spot 0.11%/жақ', bps: 11 } };
  var MODELS = { conf: 'Confluence (бәрі біріккен)', ict: 'Sweep + MSS + FVG', ifvg: 'IFVG (инверсия)', ob: 'Order block', turtle: 'Turtle soup (EQH/EQL)', bpr: 'BPR (баланстық аймақ)', sb: 'Silver Bullet (NY терезелері)', snr: 'MSNR (fresh A/V деңгей)', aplus: 'A+ үміткер (4h, тәжірибелік)', choch: 'CHoCH (құрылым ауысуы)', bos: 'BOS (тренд жалғасы)', fz: 'Fib 1.41–1.61 бұрылыс', disp: 'Displacement (импульс + FVG)', engulf: 'Engulfing (sweep-тен кейін)' };
  var APLUS = { model: 'snr', tags: ['Bias', 'Liq'], rr: 2, slBuf: 0.3, tf: '4h' };
  var TFS = ['15m', '30m', '1h', '2h', '4h', '8h', '1d', '1w'];

  /* ---------- күй ---------- */
  var state = { theme: 'light', custom: {}, rr: 'auto', fee: 'none', live: true, model: 'conf', minScore: 2, rail: false, acct: 1000, riskPct: 1, slBuf: 0, grid: false, sym: 'BTCUSDT', tf: '1h', label: '', demo: true, candles: [], res: null, stats: null, selectedId: null, files: [], manifest: [] };
  var STORE = 'ictlab.v1';
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE)); if (!s) return;
      if (THEMES[s.theme]) state.theme = s.theme; else if (s.theme) state.theme = s.theme === 'paper' ? 'light' : 'dark';
      if (s.custom) { state.custom = s.custom; delete state.custom.chart; }
      if (s.v === 2) { if ([1.5, 2, 3, 'auto', 'ext'].indexOf(s.rr) >= 0) state.rr = s.rr; if (s.minScore >= 0 && s.minScore <= 8) state.minScore = s.minScore; state.rail = !!s.rail; if (s.acct >= 0) state.acct = s.acct; if ([0, 0.15, 0.3, 0.5].indexOf(s.slBuf) >= 0) state.slBuf = s.slBuf; if (s.riskPct > 0 && s.riskPct <= 100) state.riskPct = s.riskPct; }
      if (FEES[s.fee]) state.fee = s.fee;
      state.grid = !!s.grid; if (s.live === false) state.live = false;
      if (s.v === 2 && MODELS[s.model]) state.model = s.model;
      if (typeof s.sym === 'string') state.sym = s.sym;
      if (TFS.indexOf(s.tf) >= 0) state.tf = s.tf;
    } catch (e) {}
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify({ v: 2, acct: state.acct, riskPct: state.riskPct, slBuf: state.slBuf, minScore: state.minScore, rail: state.rail, theme: state.theme, custom: state.custom, rr: state.rr, fee: state.fee, model: state.model, live: state.live, grid: state.grid, sym: state.sym, tf: state.tf })); } catch (e) {} }

  function colors() { return Object.assign({}, THEMES[state.theme], state.custom); }
  function hexToRgb(h) { h = h.replace('#', ''); if (h.length === 3) h = h.replace(/./g, '$&$&'); var n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function rgba(h, a) { var c = hexToRgb(h); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
  function luminance(h) { var c = hexToRgb(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]; }); }

  /* ---------- уақыт пен баға форматы (жергілікті уақыт) ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hm(ts) { var d = new Date(ts * 1000); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  var MONTHS = ['қаң', 'ақп', 'нау', 'сәу', 'мам', 'мау', 'шіл', 'там', 'қыр', 'қаз', 'қар', 'жел'];
  function dayMonth(ts) { var d = new Date(ts * 1000); return d.getDate() + ' ' + MONTHS[d.getMonth()]; }
  function stamp(ts) { return dayMonth(ts) + ', ' + hm(ts); }
  var decimals = 1;
  function fp(p) { return Number(p).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }); }
  function fr(r) { return (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r).toFixed(1) + 'R'; }

  /* ---------- график ---------- */
  var wrap = $('#chartWrap'), host = $('#chart');
  var chart = LW.createChart(host, {
    width: wrap.clientWidth, height: wrap.clientHeight,
    layout: { fontFamily: FONT, fontSize: 12 },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.1 } },
    timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 24, fixRightEdge: false, barSpacing: 9, minBarSpacing: 2 },
    crosshair: { mode: LW.CrosshairMode.Normal },
    localization: { timeFormatter: function (t) { return stamp(t); } },
    handleScale: { axisPressedMouseMove: { time: true, price: true } }
  });
  var series = chart.addCandlestickSeries({ borderVisible: true, priceLineVisible: true, priceLineStyle: LW.LineStyle.Dashed, priceLineWidth: 1, lastValueVisible: true });
  chart.timeScale().applyOptions({
    tickMarkFormatter: function (t, type) { return type <= 2 ? dayMonth(t) : hm(t); }
  });

  new ResizeObserver(function () { chart.applyOptions({ width: wrap.clientWidth, height: wrap.clientHeight }); }).observe(wrap);

  /* ---------- сигналдарды сызу (series primitive) ---------- */
  // Екі қабат: боксылар шамдардың астында, жазулар мен маркерлер шамдардың үстінде
  var viewBottom = { zOrder: function () { return 'bottom'; }, renderer: function () { return { draw: function (t) { drawOverlay(t, 'boxes'); } }; } };
  var viewTop = { zOrder: function () { return 'top'; }, renderer: function () { return { draw: function (t) { drawOverlay(t, 'labels'); } }; } };
  var prim = {
    _req: null,
    attached: function (p) { this._req = p.requestUpdate; },
    detached: function () { this._req = null; },
    updateAllViews: function () {},
    paneViews: function () { return [viewBottom, viewTop]; },
    refresh: function () { if (this._req) this._req(); }
  };
  series.attachPrimitive(prim);

  function drawOverlay(target, layer) {
    var res = state.res;
    if (!res || state.replay) return;
    var ts = chart.timeScale(), vr = ts.getVisibleLogicalRange();
    if (!vr) return;
    target.useMediaCoordinateSpace(function (scope) {
      var ctx = scope.context, C = colors();
      var X = function (i) { return ts.logicalToCoordinate(i); };
      var Y = function (p) { return series.priceToCoordinate(p); };
      var xa = X(100), xb = X(101);
      if (xa === null || xb === null) return;
      var sp = xb - xa, lo = vr.from - 40, hi = vr.to + 40, o = res.opts;
      ctx.font = '600 11px ' + FONT; ctx.textBaseline = 'alphabetic';

      function rect(i0, i1, p0, p1) {
        var x0 = X(i0), x1 = X(i1), y0 = Y(p0), y1 = Y(p1);
        if (x0 === null || x1 === null || y0 === null || y1 === null) return null;
        return { x: x0 - sp / 2, y: Math.min(y0, y1), w: x1 - x0 + sp, h: Math.abs(y1 - y0) };
      }
      function paint(r, fill, stroke, dash, lw) {
        if (!r) return;
        ctx.fillStyle = fill; ctx.fillRect(r.x, r.y, r.w, r.h);
        if (stroke) { ctx.save(); ctx.setLineDash(dash || []); ctx.lineWidth = lw || 1; ctx.strokeStyle = stroke; ctx.strokeRect(r.x + .5, r.y + .5, r.w - 1, r.h - 1); ctx.restore(); }
      }
      function label(txt, x, y, color) { ctx.fillStyle = color; ctx.fillText(txt, Math.max(x, 6), y); }

      var list = res.trades.concat(res.pending);
      var drawn = list.filter(function (t) {
        var end = t.exitIdx !== null && t.exitIdx !== undefined ? t.exitIdx : (t.fillIdx !== null ? t.fillIdx : t.createdIdx) + 40;
        return end >= lo && Math.min(t.fvg ? t.fvg.i0 : t.swingIdx, t.swingIdx) <= hi;
      });
      drawn.sort(function (a, b) { return (a.id === state.selectedId) - (b.id === state.selectedId); }); // таңдалған — ең үстінде

      drawn.forEach(function (t) {
        var sel = t.id === state.selectedId, long = t.dir === 'long', isPend = t.status === 'pending';
        var start = isPend ? t.createdIdx + 1 : t.fillIdx;
        var end = isPend ? t.createdIdx + o.retraceWindow : (t.exitIdx !== null ? t.exitIdx : t.fillIdx + 24);
        var a = sel ? 0.26 : 0.12, dash = isPend ? [5, 3] : null;

        // FVG
        var fEnd = isPend ? t.createdIdx + o.retraceWindow : t.fillIdx;
        var fr_ = t.fvg ? rect(t.fvg.i0, fEnd, t.fvg.lo, t.fvg.hi) : null;
        var boxes = layer === 'boxes', top = layer === 'labels';
        if (boxes) paint(fr_, rgba(C.fvg, sel ? 0.2 : 0.11), rgba(C.fvg, sel ? 0.75 : 0.4), [3, 3], 1);
        if (top && fr_ && sel && fr_.w > 30) label(t.model === 'ob' ? 'OB' : t.model === 'ifvg' ? 'IFVG' : t.model === 'bpr' ? 'BPR' : t.model === 'sb' ? 'SB' : t.model === 'snr' ? 'MSNR' : t.model === 'choch' ? 'CHoCH' : t.model === 'bos' ? 'BOS' : t.model === 'disp' ? 'DISP' : 'FVG', fr_.x + 4, fr_.y + 11, rgba(C.fvg, 1));

        // liquidity sweep сызығы
        var ly = t.level === null ? null : Y(t.level), lx0 = X(t.swingIdx), lx1 = X(t.sweepIdx);
        if (ly !== null && lx0 !== null && lx1 !== null) {
          if (boxes) {
            ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = rgba(C.muted, sel ? 0.95 : 0.55); ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(lx0, ly); ctx.lineTo(lx1 + sp, ly); ctx.stroke(); ctx.restore();
          }
          if (top && sel) label(t.model === 'turtle' ? (long ? 'EQL sweep' : 'EQH sweep') : long ? 'SSL sweep' : 'BSL sweep', lx1 - 22, long ? ly + 13 : ly - 5, C.muted);
        }

        // TP және SL аймақтары
        var tpR = rect(start, end, t.entry, t.tp), slR = rect(start, end, t.entry, t.sl);
        if (boxes) {
          paint(tpR, rgba(C.tp, isPend ? 0.07 : a), rgba(C.tp, sel ? 0.95 : 0.5), dash, sel ? 1.5 : 1);
          paint(slR, rgba(C.sl, isPend ? 0.07 : a), rgba(C.sl, sel ? 0.95 : 0.5), dash, sel ? 1.5 : 1);
        }
        if (!top) return;

        // кіру сызығы
        var ey = Y(t.entry), ex0 = X(start);
        if (ey !== null && ex0 !== null) {
          ctx.strokeStyle = rgba(C.ink, sel ? 0.9 : 0.5); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(ex0 - sp / 2, ey + .5); ctx.lineTo(X(end) + sp / 2, ey + .5); ctx.stroke();
        }

        // жазулар
        var tpTxt = 'TP ' + fr(t.rr), slTxt = 'SL −1R';
        if (sel && tpR && tpR.w > 48 && tpR.h > 16) label(tpTxt, tpR.x + 5, long ? tpR.y + 12 : tpR.y + tpR.h - 5, C.ink);
        if (sel && slR && slR.w > 48 && slR.h > 16) label(slTxt, slR.x + 5, long ? slR.y + slR.h - 5 : slR.y + 12, C.ink);
        if (ey !== null && ex0 !== null && sel) {
          var name = (long ? 'Long' : 'Short') + (t.tags ? ' · ' + t.modelName + ' ' + t.conf + '/' + CF.TAGS.length : t.score === null ? ' · ' + t.modelName : ' · ' + t.score) + (isPend ? ' · күтуде' : '');
          label(name, ex0 - sp / 2 + 5, long ? ey - 5 : ey + 13, C.ink);
        }

        // шығу маркері
        if (!isPend && t.exitIdx !== null) {
          var mx = X(t.exitIdx), my = Y(t.exitPrice);
          if (mx !== null && my !== null) {
            var mc = t.status === 'win' ? C.tp : t.status === 'loss' ? C.sl : C.muted;
            ctx.beginPath(); ctx.arc(mx, my, sel ? 5 : 4, 0, Math.PI * 2);
            ctx.fillStyle = mc; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = C.chart; ctx.stroke();
          }
        }
      });
    });
  }

  /* ---------- тақырыпты қолдану ---------- */
  function applyTheme() {
    var C = colors(), root = document.documentElement;
    ['page', 'panel', 'chart', 'ink', 'muted', 'line', 'up', 'down', 'tp', 'sl', 'accent', 'fvg'].forEach(function (k) { root.style.setProperty('--' + k, C[k]); });
    root.style.colorScheme = C.scheme;
    var gridC = C.scheme === 'dark' ? '#1B1E26' : '#EEF0F4';
    chart.applyOptions({
      layout: { background: { type: 'solid', color: C.chart }, textColor: C.ink },
      grid: { vertLines: { color: gridC, visible: state.grid }, horzLines: { color: gridC, visible: state.grid } },
      crosshair: { vertLine: { color: C.muted, labelBackgroundColor: C.accent }, horzLine: { color: C.muted, labelBackgroundColor: C.accent } },
      rightPriceScale: { borderColor: C.line }, timeScale: { borderColor: C.line }
    });
    series.applyOptions({ upColor: C.up, downColor: C.down, borderUpColor: C.up, borderDownColor: C.down, wickUpColor: C.up, wickDownColor: C.down });
    $('#themeName').textContent = Object.keys(state.custom).length ? THEMES[state.theme].name + ' +' : THEMES[state.theme].name;
    document.querySelectorAll('.sw').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.theme === state.theme)); });
    document.querySelectorAll('#colorPop input[type=color]').forEach(function (i) { i.value = C[i.dataset.key]; });
    $('#grid').checked = state.grid;
    if (state.res) { renderStats(); renderList(); }
    prim.refresh();
  }

  function buildSwatches() {
    var box = $('#swatches');
    THEME_ORDER.forEach(function (k) {
      var t = THEMES[k], b = document.createElement('button');
      b.type = 'button'; b.className = 'sw'; b.dataset.theme = k; b.title = t.name; b.setAttribute('aria-label', t.name);
      b.style.background = 'linear-gradient(90deg,' + t.chart + ' 0 50%,' + t.page + ' 50% 100%)';
      b.addEventListener('click', function () { state.theme = k; state.custom = {}; save(); applyTheme(); });
      box.appendChild(b);
    });
    document.querySelectorAll('#colorPop input[type=color]').forEach(function (i) {
      i.addEventListener('input', function () { state.custom[i.dataset.key] = i.value; save(); applyTheme(); });
    });
    $('#colorReset').addEventListener('click', function () { state.custom = {}; save(); applyTheme(); });
    var btn = $('#colorBtn'), pop = $('#colorPop');
    function toggle(open) { pop.hidden = !open; btn.setAttribute('aria-expanded', String(open)); }
    btn.addEventListener('click', function (e) { e.stopPropagation(); toggle(pop.hidden); });
    document.addEventListener('click', function (e) { if (!pop.hidden && !pop.contains(e.target)) toggle(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') toggle(false); });
  }

  /* ---------- OHLC жазуы ---------- */
  function renderLegend(bar, prev) {
    var chg = prev ? (bar.close - prev.close) / prev.close * 100 : 0;
    var cls = bar.close >= bar.open ? 'up' : 'down';
    var title = state.label;
    $('#legend').innerHTML =
      '<b>' + esc(title) + '</b>' +
      (state.demo ? '<span class="tag">Демо деректер</span>' : '') +
      '<span>O <span class="o">' + fp(bar.open) + '</span></span><span>H <span class="o">' + fp(bar.high) + '</span></span>' +
      '<span>L <span class="o">' + fp(bar.low) + '</span></span><span>C <span class="o" style="color:var(--' + cls + ')">' + fp(bar.close) + '</span></span>' +
      '<span style="color:var(--' + cls + ')">' + (chg >= 0 ? '+' : '−') + Math.abs(chg).toFixed(2) + '%</span>';
  }
  chart.subscribeCrosshairMove(function (p) {
    var c = state.candles;
    if (!c.length) return;
    var d = p && p.seriesData && p.seriesData.get(series);
    if (d && p.time) {
      var idx = state.timeIndex[p.time];
      renderLegend({ open: d.open, high: d.high, low: d.low, close: d.close }, idx > 0 ? c[idx - 1] : null);
    } else renderLegend(c[c.length - 1], c[c.length - 2]);
  });

  /* ---------- оң панель ---------- */
  function renderStats() {
    var s = state.stats;
    $('#stExpL').textContent = state.fee === 'none' ? 'Expectancy, R · комиссиясыз' : 'Expectancy, R · комиссиямен';
    $('#stN').textContent = s.n || '–';
    $('#stWin').textContent = s.winrate === null ? '–' : Math.round(s.winrate * 100) + '%';
    var ex = $('#stExp');
    ex.textContent = s.expectancy === null ? '–' : (s.expectancy > 0 ? '+' : s.expectancy < 0 ? '−' : '') + Math.abs(s.expectancy).toFixed(2);
    ex.style.color = s.expectancy === null ? '' : s.expectancy > 0 ? 'var(--tp)' : s.expectancy < 0 ? 'var(--sl)' : '';
    $('#stDD').textContent = s.n ? s.maxDD.toFixed(1) : '–';
    var svg = $('#equity'), cv = s.curve, W = 300, H = 54;
    if (cv.length < 2) { svg.innerHTML = ''; $('#eqLabel').textContent = 'Жиынтық R'; return; }
    var mn = Math.min.apply(null, cv.concat(0)), mx = Math.max.apply(null, cv.concat(0)), span = mx - mn || 1;
    var px = function (i) { return (i / (cv.length - 1)) * W; }, py = function (v) { return H - 4 - ((v - mn) / span) * (H - 8); };
    svg.innerHTML = '<line class="zero" x1="0" x2="' + W + '" y1="' + py(0) + '" y2="' + py(0) + '" vector-effect="non-scaling-stroke"/>' +
      '<polyline class="curve" points="' + cv.map(function (v, i) { return px(i).toFixed(1) + ',' + py(v).toFixed(1); }).join(' ') + '"/>';
    $('#eqLabel').textContent = 'Жиынтық R: ' + fr(s.total) + (s.open ? ' · ашық ' + s.open : '');
  }

  var RES_TXT = { win: function (t) { return fr(netR(t)); }, loss: function (t) { return fr(netR(t)); }, timeout: function (t) { return fr(netR(t)) + ' · уақыт'; }, open: function () { return 'ашық'; }, pending: function () { return 'күтуде'; } };
  function listItems() { var r = state.res; return r.pending.concat(r.trades.slice().reverse()); }

  function sizeRows(t) {
    var riskUsd = state.acct * state.riskPct / 100, units = riskUsd / t.risk, notional = units * t.entry;
    var feeUsd = notional * 2 * (FEES[state.fee].bps || 0) / 1e4;
    return '<dt>Көлем</dt><dd>' + units.toLocaleString('en-US', { maximumFractionDigits: t.entry >= 1000 ? 4 : 2 }) + '</dd>' +
      '<dt>Позиция</dt><dd>' + Math.round(notional).toLocaleString('en-US') + ' USDT' + (state.acct > 0 ? ' · ' + (notional / state.acct).toFixed(1) + '×' : '') + '</dd>' +
      '<dt>Тәуекел</dt><dd>' + riskUsd.toFixed(2) + ' USDT' + (feeUsd ? ' + ком. ' + feeUsd.toFixed(2) : '') + '</dd>' +
      (feeUsd > 0.3 * riskUsd ? '<dt>Ескерту</dt><dd class="warnTxt">Комиссия тәуекелдің ' + Math.round(feeUsd / riskUsd * 100) + '%-ы: стоп тым жақын</dd>' : '');
  }
  function renderList() {
    var items = listItems(), ul = $('#sigList'), c = state.candles;
    $('#sigCount').textContent = items.length ? '(' + items.length + ')' : '';
    $('#railN').textContent = items.length ? items.length : '';
    $('#empty').hidden = items.length > 0;
    ul.innerHTML = items.map(function (t) {
      var sel = t.id === state.selectedId, at = c[t.fillIdx !== null ? t.fillIdx : t.createdIdx].time;
      var cls = t.status;
      var html = '<li><button type="button" class="row" data-id="' + t.id + '" aria-pressed="' + sel + '">' +
        '<span class="dir ' + t.dir + '" aria-hidden="true">' + (t.dir === 'long' ? '▲' : '▼') + '</span>' +
        '<span class="when"><b>' + (t.dir === 'long' ? 'Long' : 'Short') + '</b><small>' + esc(stamp(at)) + '</small></span>' +
        '<span class="res ' + cls + '">' + RES_TXT[t.status](t) + '</span>' +
        (t.tags ? '<span class="score" title="' + esc(t.tags.join(', ')) + '">' + esc(t.modelName) + ' ' + t.conf + '/' + CF.TAGS.length + '</span>' : t.score === null ? '<span class="score">' + esc(t.modelName) + '</span>' : '<span class="score" title="Сапа балы"><i style="--s:' + t.score + '%"></i>' + t.score + '</span>') + '</button>';
      if (sel) {
        html += '<dl class="detail">' +
          '<dt>Кіру</dt><dd>' + fp(t.entry) + '</dd>' +
          '<dt>Стоп</dt><dd>' + fp(t.sl) + '</dd>' +
          '<dt>Тейк</dt><dd>' + fp(t.tp) + '</dd>' +
          '<dt>Стоп қашықтығы</dt><dd>' + (t.risk / t.entry * 100).toFixed(2) + '% · ' + (t.risk / t.atrAt).toFixed(1) + ' ATR</dd>' +
          sizeRows(t) +
          (t.tags ? '<dt>Расталу</dt><dd class="tags">' + (t.tags.length ? t.tags.map(function (g) { return '<i title="' + esc(CF.TAG_HELP[g]) + '">' + esc(g) + '</i>'; }).join('') : 'жоқ') + '</dd>' : '') +
          (t.model ? (t.fvg ? '<dt>Аймақ өлшемі</dt><dd>' + t.feats.fvgAtr.toFixed(2) + ' ATR</dd>' : '') + '</dl>' :
          '<dt>Sweep тереңдігі</dt><dd>' + t.feats.depthAtr.toFixed(2) + ' ATR</dd>' +
          '<dt>FVG өлшемі</dt><dd>' + t.feats.fvgAtr.toFixed(2) + ' ATR</dd>' +
          '<dt>Тренд сәйкестігі</dt><dd>' + (t.feats.trend === 1 ? 'толық' : t.feats.trend === 0.5 ? 'жартылай' : 'қарсы') + '</dd></dl>');
      }
      return html + '</li>';
    }).join('');
  }

  $('#sigList').addEventListener('click', function (e) {
    var b = e.target.closest('.row');
    if (!b) return;
    select(Number(b.dataset.id), true);
  });

  function findTrade(id) { return listItems().filter(function (t) { return t.id === id; })[0]; }
  function select(id, focus) {
    state.selectedId = id; renderList(); prim.refresh();
    var t = findTrade(id);
    if (t && focus) {
      var end = t.exitIdx !== null ? t.exitIdx : (t.fillIdx !== null ? t.fillIdx : t.createdIdx);
      chart.timeScale().setVisibleLogicalRange({ from: Math.min(t.swingIdx, t.fvg ? t.fvg.i0 : t.swingIdx) - 22, to: end + 36 });
    }
  }

  /* ---------- дерек пен есептеу ---------- */
  function netR(t) { var bps = FEES[state.fee].bps; return typeof t.r === 'number' && bps ? t.r - 2 * bps / 1e4 / (t.risk / t.entry) : t.r; }
  function netTrades(trades) { return trades.map(function (t) { return typeof t.r === 'number' ? Object.assign({}, t, { r: netR(t) }) : t; }); }
  function recompute() {
    var auto = state.rr === 'auto', fx = typeof state.rr === 'number' ? state.rr : 2, res;
    if (state.model === 'aplus') {                  // зерттеуде holdout-та оң шыққан үміткер: тек 4h, RR 2, стоп +0.3 ATR, MSNR + Bias + Liq
      res = state.tf === APLUS.tf ? CF.detect(state.candles, { rr: APLUS.rr, minScore: 0, slBuf: APLUS.slBuf }) : { trades: [], pending: [], opts: { retraceWindow: 48, rr: APLUS.rr } };
      var okA = function (t) { return t.model === APLUS.model && APLUS.tags.every(function (g) { return t.tags.indexOf(g) >= 0; }); };
      res = Object.assign({}, res, { trades: res.trades.filter(okA), pending: res.pending.filter(okA) });
    }
    else if (state.model === 'conf') res = CF.detect(state.candles, { rr: state.rr, minScore: state.minScore, slBuf: state.slBuf });
    else if (state.model === 'ict') res = E.detectSignals(state.candles, { rr: fx, target: auto ? 'liquidity' : 'fixed' });
    else res = M.detect(state.candles, state.model, { rr: fx });
    state.res = res; state.stats = E.computeStats(netTrades(res.trades));
    var c = state.candles;
    series.setMarkers(res.trades.map(function (t) {
      return { time: c[t.fillIdx].time, position: t.dir === 'long' ? 'belowBar' : 'aboveBar', shape: t.dir === 'long' ? 'arrowUp' : 'arrowDown', color: t.dir === 'long' ? colors().up : colors().down };
    }));
    var items = listItems();
    state.selectedId = items.length ? items[0].id : null;
    renderStats(); renderList(); prim.refresh();
  }

  function setData(label, candles, demo) {
    state.label = label; state.demo = !!demo; state.candles = candles;
    state.timeIndex = {}; candles.forEach(function (b, i) { state.timeIndex[b.time] = i; });
    T.onData();
    var last = candles[candles.length - 1].close;
    decimals = last >= 1000 ? 1 : last >= 1 ? 2 : 5;
    series.applyOptions({ priceFormat: { type: 'price', precision: decimals, minMove: 1 / Math.pow(10, decimals) } });
    series.setData(candles.map(function (b) { return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close }; }));
    renderLegend(candles[candles.length - 1], candles[candles.length - 2]);
    recompute();
    chart.timeScale().setVisibleLogicalRange({ from: candles.length - 160, to: candles.length + 24 });
    chart.priceScale('right').applyOptions({ autoScale: true });   // қолмен масштабталған баға осі жаңа деректі «жасырып» қоймасын
    T.afterData();
    liveStart();
  }

  /* ---------- «соңғы шамға өту» көрсеткісі ---------- */
  var toLatest = $('#toLatest');
  chart.timeScale().subscribeVisibleLogicalRangeChange(function (r) {
    toLatest.hidden = !r || !state.candles.length || r.to >= state.candles.length;
  });
  toLatest.addEventListener('click', function () { chart.timeScale().scrollToRealTime(); chart.priceScale('right').applyOptions({ autoScale: true }); });

  /* ---------- тікелей режим: Binance REST + WebSocket (кілт керек емес) ---------- */
  var TFSEC = T.SEC;
  var live = { ws: null, timer: null, key: '' };
  function liveActive() { return state.live && !state.replay && !state.demo && /^[A-Z0-9]+$/.test(state.sym) && state.sym !== 'demo' && !!TFSEC[state.tf]; }
  function setDot(on, msg) {
    var d = $('#liveDot'); d.hidden = !liveActive();
    d.className = 'liveDot' + (on ? ' on' : ''); d.title = on ? 'Binance-пен тікелей байланыс' : (msg || 'Тікелей байланыс жоқ');
  }
  function liveStop() {
    if (live.ws) { try { live.ws.onclose = null; live.ws.close(); } catch (e) {} live.ws = null; }
    clearTimeout(live.timer); live.key = '';
  }
  function barFrom(k) { return { time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }; }
  function plot(b) { return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close }; }
  function liveStart() {
    liveStop(); setDot(false);
    if (!liveActive() || !state.candles.length) return;
    var sym = state.sym, tf = state.tf, key = sym + tf; live.key = key;
    var last = state.candles[state.candles.length - 1];
    fetch('https://data-api.binance.vision/api/v3/klines?symbol=' + sym + '&interval=' + tf + '&startTime=' + (last.time * 1000) + '&limit=1000')
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (rows) {
        if (live.key !== key) return;
        var now = Date.now(), c = state.candles, changed = false, forming = null;
        rows.forEach(function (k) {
          var b = barFrom(k);
          if (k[6] >= now) { forming = b; return; }
          if (b.time === c[c.length - 1].time) { c[c.length - 1] = b; }
          else if (b.time > c[c.length - 1].time) { c.push(b); changed = true; }
        });
        if (changed) {
          c.forEach(function (b, i) { state.timeIndex[b.time] = i; });
          series.setData(c.map(plot)); recompute();
        }
        if (forming) series.update(plot(forming));
        renderLegend(forming || c[c.length - 1], c[c.length - 1]);
        openSocket(sym, tf, key);
      })
      .catch(function (e) { if (window.console) console.warn('live:', e); setDot(false, 'Binance қолжетімсіз — сақталған дерек көрсетілуде'); });
  }
  function openSocket(sym, tf, key) {
    var ws;
    try { ws = new WebSocket('wss://data-stream.binance.vision/ws/' + sym.toLowerCase() + '@kline_' + tf); } catch (e) { return; }
    live.ws = ws;
    ws.onopen = function () { if (live.key === key) setDot(true); };
    ws.onmessage = function (ev) {
      if (live.key !== key) return;
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (!m.k) return;
      var b = { time: Math.floor(m.k.t / 1000), open: +m.k.o, high: +m.k.h, low: +m.k.l, close: +m.k.c, volume: +m.k.v };
      var c = state.candles, lastT = c[c.length - 1].time;
      if (b.time < lastT) return;
      series.update(plot(b));
      renderLegend(b, b.time === lastT ? c[c.length - 2] : c[c.length - 1]);
      if (m.k.x) {                                    // шам жабылды: детекторға тек жабылған шамдар беріледі
        if (b.time === lastT) c[c.length - 1] = b; else c.push(b);
        state.timeIndex[b.time] = c.length - 1;
        recompute();
      }
    };
    ws.onclose = function () {
      if (live.key !== key) return;
      setDot(false, 'Байланыс үзілді, қайта қосылуда…');
      live.timer = setTimeout(function () { if (live.key === key) liveStart(); }, 5000);
    };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }
  $('#live').addEventListener('change', function (e) { state.live = e.target.checked; save(); if (state.live) liveStart(); else { liveStop(); setDot(false); } });

  function notice(msg) {
    var n = $('#notice');
    n.hidden = !msg; n.textContent = msg || '';
  }

  /* ---------- дерек көздері: символ + таймфрейм ---------- */
  var symSel = $('#symbol'), cache = {};
  function manifestEntry(sym, tf) { return state.manifest.filter(function (m) { return m.symbol === sym && m.tf === tf; })[0]; }
  function fillSymbols() {
    var syms = [], seen = {};
    state.manifest.forEach(function (m) { if (!seen[m.symbol]) { seen[m.symbol] = 1; syms.push(m.symbol); } });
    var opts = syms.map(function (x) { return [x, x]; });
    state.files.forEach(function (f, i) { opts.push(['f' + i, f.name]); });
    opts.push(['demo', 'Демо (жасанды)']);
    symSel.innerHTML = opts.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('');
    if (opts.some(function (o) { return o[0] === state.sym; })) symSel.value = state.sym; else symSel.value = syms.length ? syms[0] : 'demo';
  }
  // Таймфрейм дерек көзі: тікелей файл бар болса — соның өзі, әйтпесе төмен ТФ-тан resample (30m←15m, 2h←1h, 8h←4h, 1w←1d)
  function srcTf(sym, tf) { var D = T.DERIVED[tf]; return manifestEntry(sym, tf) ? tf : (D && manifestEntry(sym, D.base) ? D.base : null); }
  function markTfs() {
    var v = symSel.value;
    document.querySelectorAll('#tfs button').forEach(function (b) {
      var ok = v === 'demo' ? b.dataset.tf === '15m' : v[0] === 'f' ? false : !!srcTf(v, b.dataset.tf);
      b.disabled = !ok; b.setAttribute('aria-pressed', String(ok && b.dataset.tf === state.tf));
    });
  }
  function loadSelection() {
    var v = symSel.value; notice('');
    if (v === 'demo') { state.sym = v; markTfs(); return setData('BTCUSDT · 15m (демо)', E.makeDemoCandles({ seed: 7 }), true); }
    if (v[0] === 'f') { var f = state.files[Number(v.slice(1))]; state.sym = v; markTfs(); return setData(f.name, f.candles, false); }
    var tf = state.tf;
    if (!srcTf(v, tf)) { var alt = TFS.filter(function (t) { return srcTf(v, t); })[0]; if (!alt) return notice('Бұл символға дерек жоқ.'); tf = alt; }
    state.sym = v; state.tf = tf; save(); markTfs();
    var m = manifestEntry(v, srcTf(v, tf));
    var get = cache[m.file] ? Promise.resolve(cache[m.file]) : fetch('data/' + m.file, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (j) { return (cache[m.file] = E.parseCandles(j)); });
    get.then(function (c) { if (symSel.value === v && state.tf === tf) setData(m.symbol + ' · ' + tf, m.tf === tf ? c : T.resample(c, tf), false); })
      .catch(function () { notice('Дерек файлы ашылмады: data/' + m.file + '. Сайтты http арқылы аш (README-ді қара).'); });
  }
  symSel.addEventListener('change', function () { if (symSel.value[0] !== 'f' && symSel.value !== 'demo') state.sym = symSel.value; loadSelection(); });
  $('#tfs').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.disabled) return;
    state.tf = b.dataset.tf; save(); loadSelection();
  });
  $('#rr').addEventListener('change', function (e) { state.rr = (e.target.value === 'auto' || e.target.value === 'ext') ? e.target.value : Number(e.target.value); save(); recompute(); });
  $('#acct').addEventListener('input', function (e) { state.acct = Math.max(0, Number(e.target.value) || 0); save(); renderList(); });
  $('#riskPct').addEventListener('input', function (e) { var v = Number(e.target.value); if (v > 0 && v <= 100) { state.riskPct = v; save(); renderList(); } });
  $('#minScore').addEventListener('change', function (e) { state.minScore = Number(e.target.value); save(); recompute(); });
  $('#railBtn').addEventListener('click', function () { state.rail = !state.rail; save(); applyRail(); });
  function applyRail() { document.querySelector('.layout').classList.toggle('noRail', !state.rail); $('#railBtn').setAttribute('aria-pressed', String(state.rail)); }
  $('#model').addEventListener('change', function (e) { state.model = e.target.value; save(); recompute(); });
  $('#slBuf').addEventListener('change', function (e) { state.slBuf = Number(e.target.value); save(); recompute(); });
  $('#fee').addEventListener('change', function (e) { state.fee = e.target.value; save(); recompute(); });
  $('#grid').addEventListener('change', function (e) { state.grid = e.target.checked; save(); applyTheme(); });

  function readFile(file) {
    if (!file) return;
    file.text().then(function (txt) {
      var candles = E.parseCandles(txt);
      state.files.push({ name: file.name, candles: candles });
      fillSymbols(); symSel.value = 'f' + (state.files.length - 1); loadSelection();
    }).catch(function (err) { notice(err && err.message ? err.message : 'Файл оқылмады.'); });
  }
  $('#file').addEventListener('change', function (e) { readFile(e.target.files[0]); e.target.value = ''; });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) { e.preventDefault(); if (e.dataTransfer && e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });

  /* ---------- іске қосу ---------- */
  load(); $('#rr').value = String(state.rr); $('#minScore').value = String(state.minScore); $('#acct').value = state.acct; $('#riskPct').value = state.riskPct; applyRail();
  $('#fee').innerHTML = Object.keys(FEES).map(function (k) { return '<option value="' + k + '">' + FEES[k].name + '</option>'; }).join('');
  $('#fee').value = state.fee; $('#slBuf').value = String(state.slBuf); $('#live').checked = state.live;
  $('#model').innerHTML = Object.keys(MODELS).map(function (k) { return '<option value="' + k + '">' + MODELS[k] + '</option>'; }).join('');
  $('#model').value = state.model;
  buildSwatches(); fillSymbols(); applyTheme(); markTfs();
  setData('BTCUSDT · 15m (демо)', E.makeDemoCandles({ seed: 7 }), true);

  // data/manifest.json болса (fetch_data.py / GitHub Actions жасайды) — нақты Binance деректеріне көшеміз
  if (location.protocol !== 'file:') {
    fetch('data/manifest.json', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (list) {
        if (!Array.isArray(list) || !list.length) return;
        state.manifest = list; fillSymbols(); loadSelection();
      }).catch(function () {});
  }

    window.__ictlab = { colors: colors, rgba: rgba, fp: fp, font: FONT, plot: plot, recompute: recompute, liveStart: liveStart, liveStop: liveStop, prim: prim, renderLegend: renderLegend, stamp: stamp, feeBps: function () { return FEES[state.fee].bps; }, chart: chart, series: series, state: state, select: select, applyTheme: applyTheme, setData: setData, setTheme: function (k) { state.theme = k; state.custom = {}; applyTheme(); } };
  T.init(window.__ictlab);
})();

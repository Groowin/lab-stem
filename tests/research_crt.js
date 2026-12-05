// CRT (Candle Range Theory) зерттеуі: үлкен ТФ шамы (1-шам) диапазоны → келесі шам (2-шам) бір жағын сыпырады (H1/L1 жаңғыртады) → диапазонға қайта оралады →
// қарама-қарсы жаққа қозғалыс. Тейк-1 = диапазонның 50%-ы (EQ), тейк-2 = қарсы шет. Кіші ТФ (LTF) растауымен кіру = үлкен/кіші ТФ синхроны.
// Кіру режимдері:
//   htf     — 2-шам жабылғаннан кейін (қайта оралды) 3-шам ашылуында кіру (тек үлкен ТФ ақпараты);
//   reclaim — 2-шам ішінде сыпырудан кейін LTF шамы диапазонға қайта жабылса, келесі LTF ашылуында кіру;
//   mss     — reclaim + LTF құрылымы бұзылды (LTF шамы сыпыру экстремумының алдындағы 5 шам минимумынан төмен жабылды).
// Стоп: сыпыру экстремумынан тыс (кіру сәтіндегі). Шығу саясаттары: A — бәрі TP1-де; B — бәрі TP2-де; C — 50% TP1-де, қалғаны TP2-ге, стоп TP1-ден кейін BE.
// Тай-брейк: бір шамда стоп та тейк те болса — стоп (консервативті); TP1-ден кейінгі BE/TP2 келесі шамнан тексеріледі.
// Қолдану: node tests/research_crt.js [dataDir] [bps=6]   env: SYMS, PAIRS ("1d:1h,4h:1h,4h:15m,1d:15m,1h:15m"), MINR (мин. 1-шам диапазоны, HTF ATR; әдепкі 1), MINRISK (мин. стоп қашықтығы, HTF ATR; әдепкі 0.25)
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), F = require('../js/fxc.js');
const SEC = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };

function aggregate(c, step, per) {
  const out = [], n = c.length, m = per / step; let i = 0;
  while (i < n) {
    const key = Math.floor(c[i].time / per) * per; let j = i;
    while (j + 1 < n && Math.floor(c[j + 1].time / per) * per === key) j++;
    if (j - i + 1 === m && c[i].time === key && c[j].time === key + per - step) {
      let hi = -Infinity, lo = Infinity; for (let q = i; q <= j; q++) { if (c[q].high > hi) hi = c[q].high; if (c[q].low < lo) lo = c[q].low; }
      out.push({ time: key, open: c[i].open, high: hi, low: lo, close: c[j].close, i0: i, i1: j });
    }
    i = j + 1;
  }
  return out;
}

/* бір сетапты LTF бойынша жүргізу: 3 шығу саясаты (R, бастапқы тәуекел бірлігінде) */
function simulate(c, i0, end, d, entry, sl, tp1, tp2) {
  const risk = Math.abs(entry - sl), r1 = Math.abs(tp1 - entry) / risk, r2 = Math.abs(tp2 - entry) / risk;
  const stop = b => d > 0 ? b.low <= sl : b.high >= sl, hit = (b, p) => d > 0 ? b.high >= p : b.low <= p, back = b => d > 0 ? b.low <= entry : b.high >= entry;
  const lastClose = d * (c[end].close - entry) / risk;
  let A = lastClose, B = lastClose, C = null, j;
  for (j = i0; j <= end; j++) { if (stop(c[j])) { A = -1; break; } if (hit(c[j], tp1)) { A = r1; break; } }
  for (j = i0; j <= end; j++) { if (stop(c[j])) { B = -1; break; } if (hit(c[j], tp2)) { B = r2; break; } }
  let j1 = -1;
  for (j = i0; j <= end; j++) { if (stop(c[j])) { C = -1; break; } if (hit(c[j], tp1)) { j1 = j; break; } }
  if (C === null) {
    if (j1 < 0) C = lastClose;
    else {
      C = 0.5 * r1 + 0.5 * lastClose;                                              // мерзім бітті
      if (hit(c[j1], tp2)) C = back(c[j1]) ? 0.5 * r1 : 0.5 * r1 + 0.5 * r2;       // TP1 мен TP2 бір шамда: entry-ге қайтқан болуы мүмкін → консервативті BE
      else for (j = j1 + 1; j <= end; j++) { if (back(c[j])) { C = 0.5 * r1; break; } if (hit(c[j], tp2)) { C = 0.5 * r1 + 0.5 * r2; break; } }
    }
  }
  return { A: A, B: B, C: C, r1: r1, r2: r2, risk: risk };
}

function crt(c, step, per, mode, o) {
  o = o || {}; const minR = o.minR === undefined ? 1 : o.minR, minRisk = o.minRisk === undefined ? 0.25 : o.minRisk, h = aggregate(c, step, per), hc = h.map(x => ({ time: x.time, open: x.open, high: x.high, low: x.low, close: x.close }));
  const atr = E.atrSeries(hc, 14), n = c.length, m = per / step, out = [];
  for (let k = 1; k < h.length; k++) {
    const p = h[k - 1], q = h[k]; if (q.time - p.time !== per || !(atr[k - 1] > 0) || p.high - p.low < minR * atr[k - 1]) continue;
    const H1 = p.high, L1 = p.low, mid = (H1 + L1) / 2;
    let d = 0, entryIdx = -1, sl = 0, endIdx = Math.min(n - 1, q.i1 + m);
    if (mode === 'htf') {
      if (q.high > H1 && q.close < H1 && q.low > L1) { d = -1; sl = q.high; } else if (q.low < L1 && q.close > L1 && q.high < H1) { d = 1; sl = q.low; } else continue;
      entryIdx = q.i1 + 1; if (entryIdx >= n || c[entryIdx].time !== q.time + per) continue;
    } else {
      let runH = -Infinity, runL = Infinity, mH = -1, mL = -1;
      for (let j = q.i0; j < q.i1; j++) {
        const b = c[j]; if (b.high > runH) { runH = b.high; mH = j; } if (b.low < runL) { runL = b.low; mL = j; }
        const upper = runH > H1, lower = runL < L1; if (upper && lower) break;
        let dd = 0; if (upper && b.close < H1) dd = -1; else if (lower && b.close > L1) dd = 1; if (!dd) continue;
        if (mode === 'mss') {
          const mi = dd < 0 ? mH : mL; if (j <= mi) continue;
          let ref = dd < 0 ? Infinity : -Infinity; for (let z = Math.max(q.i0, mi - 4); z <= mi; z++) ref = dd < 0 ? Math.min(ref, c[z].low) : Math.max(ref, c[z].high);
          if (dd < 0 ? !(b.close < ref) : !(b.close > ref)) continue;
        }
        d = dd; entryIdx = j + 1; sl = dd < 0 ? runH : runL; break;
      }
      if (!d) continue;
    }
    const entry = c[entryIdx].open, tp1 = mid, tp2 = d < 0 ? L1 : H1;
    if (d < 0 ? !(entry < sl && entry > tp1) : !(entry > sl && entry < tp1)) continue;
    if (Math.abs(entry - sl) < minRisk * atr[k - 1]) continue;       // «шаң» стоп (комиссия R-мен өлшегенде өте үлкен) алынып тасталады
    const s = simulate(c, entryIdx, endIdx, d, entry, sl, tp1, tp2);
    out.push({ t0: c[entryIdx].time, i: entryIdx, d, entry, A: s.A, B: s.B, C: s.C, r1: s.r1, r2: s.r2, riskPct: s.risk / entry });
  }
  return out;
}
module.exports = { aggregate, simulate, crt };
if (require.main !== module) return;

const dir = process.argv[2] || 'data', bps = Number(process.argv[3] || 6);
const SYMS = (process.env.SYMS || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,LTCUSDT').split(','), MAIN = ['BTCUSDT', 'ETHUSDT'];
const PAIRS = (process.env.PAIRS || '1d:1h,4h:1h,4h:15m,1d:15m,1h:15m').split(','), MINR = Number(process.env.MINR === undefined ? 1 : process.env.MINR), MINRISK = Number(process.env.MINRISK === undefined ? 0.25 : process.env.MINRISK);
const load = (s, tf) => { const f = path.join(dir, `${s}_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };
const mean = a => a.reduce((s, x) => s + x, 0) / a.length, sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1)); };
const net = (t, pol) => t[pol] - (2 * bps / 1e4) / t.riskPct;       // комиссия: кіру+шығу, толық позицияға (R бірлігінде)
function st(trs, pol, yrs) {
  if (trs.length < 15) return `n=${trs.length} (аз)`;
  const r = trs.map(t => net(t, pol)), m = mean(r), ci = 1.96 * sd(r) / Math.sqrt(r.length);
  return `n=${String(trs.length).padEnd(4)} win ${(r.filter(x => x > 0).length / r.length * 100).toFixed(0).padStart(2)}% net ${m >= 0 ? '+' : ''}${m.toFixed(3)}±${ci.toFixed(2)}R${yrs ? ` (${(trs.length / yrs).toFixed(0)}/жыл)` : ''}`;
}
const trends = {}; for (const s of SYMS) { const d = load(s, '1d'); trends[s] = d ? F.dailyTrend(d) : () => 0; }
console.log(`CRT зерттеуі. Монеталар: ${SYMS.join(',')}; комиссия ${bps} bps/жақ; 1-шам диапазоны ≥ ${MINR}·ATR(HTF), стоп қашықтығы ≥ ${MINRISK}·ATR(HTF). Шығу: A=TP1(50%), B=TP2(қарсы шет), C=50% TP1+BE+TP2.`);
console.log('Ескерту: тек комиссия, слиппаж жоқ; бір шамда стоп+тейк = стоп; монеталар бүгін тірі (survivorship); тәуелді мәмілелер (бір нарық қозғалысында көп монета).\n');
for (const pr of PAIRS) {
  const [H, L] = pr.split(':'), per = SEC[H], step = SEC[L];
  for (const mode of ['htf', 'reclaim', 'mss']) {
    if (mode === 'htf' && L !== '1h' && pr !== '1h:15m') { /* htf режимі LTF жолымен симуляцияланады; барлық жұпта бар */ }
    const all = []; let yrs = 0;
    for (const s of SYMS) {
      const c = load(s, L); if (!c || c.length < 2000) continue;
      yrs = Math.max(yrs, (c[c.length - 1].time - c[0].time) / (365 * 86400));
      for (const t of crt(c, step, per, mode, { minR: MINR, minRisk: MINRISK })) { t.sym = s; t.tr = trends[s](t.t0); t.al = t.tr === 0 ? 'flat' : (t.tr === t.d ? 'with' : 'against'); all.push(t); }
    }
    if (!all.length) { console.log(`${H} → ${L} ${mode}: дерек/мәміле жоқ`); continue; }
    all.sort((a, b) => a.t0 - b.t0);
    const cut = all[all.length >> 1].t0, main = all.filter(t => MAIN.includes(t.sym)), rest = all.filter(t => !MAIN.includes(t.sym));
    console.log(`=== ${H} шамы, кіру ${L} (${mode}) ===  орташа жоспарлы RR: TP1 ${mean(all.map(t => t.r1)).toFixed(2)}, TP2 ${mean(all.map(t => t.r2)).toFixed(2)}`);
    for (const pol of ['A', 'B', 'C']) console.log(`  ${pol}  барлығы ${st(all, pol, yrs)}\n     BTC+ETH ${st(main, pol, yrs)}\n     қалған  ${st(rest, pol, yrs)}`);
    console.log(`  C жарты-1 ${st(all.filter(t => t.t0 < cut), 'C')}\n  C жарты-2 ${st(all.filter(t => t.t0 >= cut), 'C')}`);
    console.log(`  C тренд бағытымен ${st(all.filter(t => t.al === 'with'), 'C')}\n  C тренд қарсы     ${st(all.filter(t => t.al === 'against'), 'C')}\n  C тренд жоқ       ${st(all.filter(t => t.al === 'flat'), 'C')}\n`);
  }
}

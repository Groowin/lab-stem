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

const X = require('../js/crt.js'), { aggregate, simulate, crt } = X;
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

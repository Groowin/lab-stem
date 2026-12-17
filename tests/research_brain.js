// AI (brain.js) зерттеуі: нақты деректе walk-forward. Әр сетапқа баға тек өткен нәтижелерден берілген (look-ahead жоқ, tests/test_brain.js).
// Шығады: барлық кандидат vs A+/A vs тек A+, модельдер бойынша, екі жарты бойынша; комиссия bps/жақ.
// Қолдану: node tests/research_brain.js [dataDir] [bps=6] [tfs=15m,1h,4h]   env: SYMS (BTCUSDT,ETHUSDT)
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), B = require('../js/brain.js');
const dir = process.argv[2] || 'data', bps = Number(process.argv[3] || 6), TFS = (process.argv[4] || '15m,1h,4h').split(',');
const SYMS = (process.env.SYMS || 'BTCUSDT,ETHUSDT').split(',');
const load = (s, tf) => { const f = path.join(dir, `${s}_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };
function st(a) {
  const d = a.filter(s => typeof s.net === 'number'), n = d.length; if (n < 2) return `n=${n}`;
  const m = d.reduce((x, s) => x + s.net, 0) / n, sd = Math.sqrt(d.reduce((x, s) => x + (s.net - m) ** 2, 0) / (n - 1)), w = d.filter(s => s.net > 0).length / n;
  return `n=${String(n).padEnd(5)} win ${(w * 100).toFixed(0).padStart(2)}% RR~${(d.reduce((x, s) => x + s.rrEff, 0) / n).toFixed(1)} net ${m >= 0 ? '+' : ''}${m.toFixed(3)}±${(1.96 * sd / Math.sqrt(n)).toFixed(3)}R`;
}
const ALL = { all: [], good: [], ap: [] };
console.log(`AI walk-forward. Монеталар: ${SYMS.join(',')}; ТФ: ${TFS.join(',')}; комиссия ${bps} bps/жақ. Алғашқы 30% — жаттығу (есепке кірмейді).`);
console.log('A+/A сыныбы алдын ала белгіленген шекпен: EV ≥ 0.25R (A+, тренд бағытымен) / ≥ 0.10R (A). Шектер тарихқа қарап таңдалмаған.\n');
for (const tf of TFS) for (const sym of SYMS) {
  const c = load(sym, tf); if (!c || c.length < 600) continue;
  const other = sym === 'BTCUSDT' ? 'ETHUSDT' : 'BTCUSDT', ref = load(other, tf), daily = load(sym, '1d');
  const t0 = Date.now(), r = B.analyze(c, { ref, daily, bps });
  const oos = r.setups.filter(s => s.i >= r.stats.warmIdx), mid = oos.length ? oos[oos.length >> 1].i : 0;
  const good = oos.filter(s => s.grade === 'A+' || s.grade === 'A'), ap = oos.filter(s => s.grade === 'A+');
  ALL.all.push(...oos); ALL.good.push(...good); ALL.ap.push(...ap);
  console.log(`=== ${sym} ${tf}: ${c.length} шам (${new Date(c[0].time * 1000).toISOString().slice(0, 10)} → ${new Date(c[c.length - 1].time * 1000).toISOString().slice(0, 10)}), ${((Date.now() - t0) / 1000).toFixed(1)} с; ML соңғы сенім t=${r.ml.skillT.toFixed(2)} ===`);
  console.log(`  барлық кандидат  ${st(oos)}`);
  console.log(`  A+ және A        ${st(good)}   | 1-жарты ${st(good.filter(s => s.i < mid))} | 2-жарты ${st(good.filter(s => s.i >= mid))}`);
  console.log(`  тек A+           ${st(ap)}`);
  const by = {}; oos.forEach(s => (by[s.model] = by[s.model] || []).push(s));
  Object.keys(by).sort().forEach(m => { const g = by[m].filter(s => s.grade === 'A+' || s.grade === 'A'); console.log(`    ${(B.NAMES[m] || m).padEnd(22)} бәрі ${st(by[m])}  | A+/A ${st(g)}`); });
  console.log('');
}
console.log('=== ЖИЫНТЫҚ (барлық серия) ===');
console.log(`  барлық кандидат  ${st(ALL.all)}\n  A+ және A        ${st(ALL.good)}\n  тек A+           ${st(ALL.ap)}`);
console.log('\nЕскерту: бір нарық қозғалысында BTC пен ETH сетаптары тәуелді; ±— 95% сенім аралығы (тәуелсіздік болжамымен, шын мәнінде кеңірек).');

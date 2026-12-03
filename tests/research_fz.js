// 141–161 зонасының оқиға-зерттеуі: AB=CD проекциясы [ka, kb]·AB аймағына қайта оралғанда бұрылыс бар ма?
// Бақылау тобы: сол ені (0.204·AB) бар басқа проекция аймақтары (0.8…2.4). Егер 1.414–1.618 көршілерінен статистикалық жақсы болмаса — «ерекше зона» жоқ.
// Қолдану: node tests/research_fz.js [dataDir] [tfs=1h,4h]
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), M = require('../js/models.js');
const dir = process.argv[2] || 'data', TFS = (process.argv[3] || '1h,4h').split(',');
const SA = ['BTCUSDT', 'ETHUSDT'], SB = ['SOLUSDT', 'BNBUSDT'];
const load = (s, tf) => { const f = path.join(dir, `${s}_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };
const W = 0.204, STARTS = [0.8, 1.0, 1.2, 1.414, 1.6, 1.8, 2.0, 2.2, 2.4];
function trades(c, ka, rr) {
  const atr = E.atrSeries(c, 14);
  return M.simulate(c, M.entriesFz(c, atr, ka, ka + W), atr, rr, 'fz').trades.filter(t => t.status !== 'open' && typeof t.r === 'number');
}
function st(tr) {
  const n = tr.length; if (n < 5) return { n, txt: `n=${n} (аз)` };
  const x = tr.map(t => t.r), m = x.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)), ci = 1.96 * sd / Math.sqrt(n);
  const w = tr.filter(t => t.r > 0).length / n;
  return { n, m, ci, txt: `n=${String(n).padEnd(5)} win=${(w * 100).toFixed(0).padStart(3)}% gross=${m >= 0 ? '+' : ''}${m.toFixed(3)}±${ci.toFixed(3)}` };
}
for (const rr of [1, 2]) {
  console.log(`\n######## RR ${rr} (gross, комиссиясыз; break-even winrate ${(100 / (1 + rr)).toFixed(0)}%) ########`);
  const all = {};
  for (const ka of STARTS) {
    let A = [], B = [];
    for (const tf of TFS) {
      for (const s of SA) { const c = load(s, tf); if (c) A = A.concat(trades(c, ka, rr).map(t => Object.assign({ time: c[t.fillIdx].time }, t))); }
      for (const s of SB) { const c = load(s, tf); if (c) B = B.concat(trades(c, ka, rr)); }
    }
    A.sort((a, b) => a.time - b.time);
    const cut = A.length ? A[A.length >> 1].time : 0;
    all[ka] = { D: A.filter(t => t.time < cut), H: A.filter(t => t.time >= cut), B };
  }
  console.log('зона (·AB)      | discovery BTC/ETH 1-жарты        | holdout BTC/ETH 2-жарты          | holdout SOL/BNB');
  for (const ka of STARTS) {
    const z = all[ka], mark = ka === 1.414 ? ' ◀ 141–161' : '';
    console.log(`${ka.toFixed(3)}–${(ka + W).toFixed(3)} | ${st(z.D).txt.padEnd(32)} | ${st(z.H).txt.padEnd(32)} | ${st(z.B).txt}${mark}`);
  }
  // Барлық (бүкіл) жиынтық: 141–161 vs қалған аймақтардың орташасы
  const mean = f => { const xs = STARTS.filter(k => k !== 1.414).map(k => f(all[k])).filter(v => v !== null); return xs.reduce((a, b) => a + b, 0) / xs.length; };
  const m = a => a.length >= 5 ? a.reduce((s, t) => s + t.r, 0) / a.length : null;
  console.log(`141–161 орташа R: disc ${(m(all[1.414].D) ?? NaN).toFixed(3)}, holdA ${(m(all[1.414].H) ?? NaN).toFixed(3)}, holdB ${(m(all[1.414].B) ?? NaN).toFixed(3)}  |  басқа аймақтардың орташасы: disc ${mean(z => m(z.D)).toFixed(3)}, holdA ${mean(z => m(z.H)).toFixed(3)}, holdB ${mean(z => m(z.B)).toFixed(3)}`);
}

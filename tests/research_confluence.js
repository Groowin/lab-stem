// Confluence жүйесін нақты деректе тексеру: балл бойынша, расталу бойынша, жарты-кезең бойынша.
// Қолдану: node tests/research_confluence.js [dataDir] [bps=6]
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), C = require('../js/confluence.js');
const dir = process.argv[2] || 'data', bps = Number(process.argv[3] || 6);
const TFS = ['15m', '1h', '4h'];
const syms = [...new Set(fs.readdirSync(dir).filter(f => /_1h\.json$/.test(f)).map(f => f.split('_')[0]))].sort();

function fmt(tr) {
  const n = tr.length; if (n < 8) return `n=${String(n).padEnd(5)}(аз)`;
  const x = tr.map(t => t.net), m = x.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)), ci = 1.96 * sd / Math.sqrt(n);
  const win = tr.filter(t => t.r > 0).length / n, g = tr.reduce((a, t) => a + t.r, 0) / n;
  const rr = tr.reduce((a, t) => a + t.rr, 0) / n;
  return `n=${String(n).padEnd(5)} win=${(win * 100).toFixed(0).padStart(3)}%  орт.RR=${rr.toFixed(1)}  брутто=${g >= 0 ? '+' : ''}${g.toFixed(3)}R  нетто=${m >= 0 ? '+' : ''}${m.toFixed(3)}R ±${ci.toFixed(3)} ${m - ci > 0 ? '*' : ''}`;
}

for (const mode of ['auto', 'ext', 2]) {
  const all = [];
  for (const tf of TFS) for (const s of syms) {
    const f = path.join(dir, `${s}_${tf}.json`); if (!fs.existsSync(f)) continue;
    const c = E.parseCandles(fs.readFileSync(f, 'utf8'));
    const res = C.detect(c, { rr: mode, minScore: 0 });
    for (const t of res.trades) {
      if (t.status === 'open' || typeof t.r !== 'number') continue;
      all.push({ tf, s, time: c[t.fillIdx].time, r: t.r, rr: t.rr, score: t.conf, tags: t.tags, model: t.model,
        cost: 2 * bps / 1e4 / (t.risk / t.entry), net: t.r - 2 * bps / 1e4 / (t.risk / t.entry) });
    }
  }
  all.sort((a, b) => a.time - b.time);
  const mid = all.length ? all[Math.floor(all.length * 0.5)].time : 0;
  console.log(`\n################ TP режимі: ${mode === 'auto' ? 'АВТО RR (ликвидтікке)' : mode === 'ext' ? 'Fib extension 1.27/1.41/1.62' : 'тұрақты RR ' + mode}, комиссия ${bps} bps/жақ ################`);
  console.log('Барлығы: ' + fmt(all));
  console.log('\n-- Балл бойынша (расталу саны)');
  for (let k = 0; k <= 8; k++) { const sub = all.filter(t => t.score === k); if (sub.length) console.log(`  балл ${k}:   ${fmt(sub)}`); }
  console.log('\n-- Балл ≥ k (A+ сүзгі)');
  for (let k = 2; k <= 7; k++) {
    const sub = all.filter(t => t.score >= k);
    if (sub.length < 8) continue;
    console.log(`  ≥${k}:        ${fmt(sub)}\n     1-жарты ${fmt(sub.filter(t => t.time < mid))}\n     2-жарты ${fmt(sub.filter(t => t.time >= mid))}`);
  }
  const lowFee = all.filter(t => t.cost <= 0.25);
  console.log(`\n-- Комиссия ≤ 0.25R ғана (стоп кең, ≈ ≥${(2 * bps / 0.25 / 100).toFixed(2)}%): ${fmt(lowFee)}`);
  for (let k = 0; k <= 6; k += 1) { const sub = lowFee.filter(t => t.score >= k); if (sub.length >= 8 && [0, 2, 3, 4, 5].includes(k)) console.log(`  балл ≥${k}: ${fmt(sub)}\n     1-жарты ${fmt(sub.filter(t => t.time < mid))}\n     2-жарты ${fmt(sub.filter(t => t.time >= mid))}`); }
  console.log('\n-- Әр расталу: бар болса / жоқ болса');
  for (const tag of C.TAGS) {
    console.log(`  ${tag.padEnd(8)} бар: ${fmt(all.filter(t => t.tags.includes(tag)))}\n  ${''.padEnd(8)} жоқ: ${fmt(all.filter(t => !t.tags.includes(tag)))}`);
  }
  console.log('\n-- Модель бойынша');
  for (const m of ['ict', 'ifvg', 'ob', 'turtle', 'bpr', 'sb']) console.log(`  ${m.padEnd(8)} ${fmt(all.filter(t => t.model === m))}`);
  console.log('\n-- Таймфрейм бойынша');
  for (const tf of TFS) console.log(`  ${tf.padEnd(8)} ${fmt(all.filter(t => t.tf === tf))}`);
}

// Үміткер комбинацияларды беріктікке тексеру: параметр торы (RR × стоп буфері), актив, бағыт, жыл. Discovery/holdout бөлінісімен.
// Қолдану: node tests/research_candidate.js [dataDir] [bps=6]
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), C = require('../js/confluence.js');
const dir = process.argv[2] || 'data', bps = Number(process.argv[3] || 6), TF = '4h';
const syms = [...new Set(fs.readdirSync(dir).filter(f => /_1h\.json$/.test(f)).map(f => f.split('_')[0]))].sort();
const CANDS = [
  { name: 'MSNR 4h Bias+Liq', model: 'snr', tags: ['Bias', 'Liq'] },
  { name: 'Бәрі 4h Bias+Liq+Vol', model: null, tags: ['Bias', 'Liq', 'Vol'] },
  { name: 'MSNR 4h Liq+Vol', model: 'snr', tags: ['Liq', 'Vol'] },
  { name: 'Бәрі 4h Bias+Liq', model: null, tags: ['Bias', 'Liq'] },
  { name: 'Бәрі 4h Bias+Vol', model: null, tags: ['Bias', 'Vol'] },
  { name: 'Бәрі 4h (сүзгісіз)', model: null, tags: [] }
];
const candles = {}; syms.forEach(s => { const f = path.join(dir, `${s}_${TF}.json`); if (fs.existsSync(f)) candles[s] = E.parseCandles(fs.readFileSync(f, 'utf8')); });
function stats(tr) {
  const n = tr.length; if (n < 5) return `n=${String(n).padEnd(4)}  –`;
  const x = tr.map(t => t.net), m = x.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)), ci = 1.96 * sd / Math.sqrt(n);
  return `n=${String(n).padEnd(4)} win=${(tr.filter(t => t.r > 0).length / n * 100).toFixed(0).padStart(3)}% net=${m >= 0 ? '+' : ''}${m.toFixed(3)}±${ci.toFixed(3)}`;
}
function run(mode, slBuf) {
  const all = [];
  for (const s of Object.keys(candles)) {
    const c = candles[s];
    for (const t of C.detect(c, { rr: mode, minScore: 0, slBuf }).trades) {
      if (t.status === 'open' || typeof t.r !== 'number') continue;
      all.push({ s, dir: t.dir, model: t.model, tags: t.tags, time: c[t.fillIdx].time, r: t.r, net: t.r - 2 * bps / 1e4 / (t.risk / t.entry) });
    }
  }
  return all.sort((a, b) => a.time - b.time);
}
const GRID = [];
for (const mode of [1.5, 2, 3, 'auto']) for (const sb of [0, 0.15, 0.3, 0.5]) GRID.push({ mode, sb, all: run(mode, sb) });
const base = GRID.find(g => g.mode === 2 && g.sb === 0.3).all, cut = base[Math.floor(base.length / 2)].time;
const pickOf = cd => t => (cd.model === null || t.model === cd.model) && cd.tags.every(g => t.tags.includes(g));
console.log(`Бөліну уақыты (holdout басы): ${new Date(cut * 1000).toISOString().slice(0, 10)}, комиссия ${bps} bps/жақ, таймфрейм ${TF}, активтер ${Object.keys(candles).join(',')}`);
for (const cd of CANDS) {
  const pick = pickOf(cd), g0 = GRID.find(g => g.mode === 2 && g.sb === 0.3).all.filter(pick);
  console.log(`\n=== ${cd.name} ===`);
  console.log('Параметр торы (RR / стоп буфері ATR): discovery | HOLDOUT');
  for (const g of GRID) { const a = g.all.filter(pick); console.log(`  RR ${String(g.mode).padEnd(4)} +${String(g.sb).padEnd(4)}  ${stats(a.filter(t => t.time < cut))} | ${stats(a.filter(t => t.time >= cut))}`); }
  console.log('RR2 +0.3 бөлінісі (holdout):');
  const h = g0.filter(t => t.time >= cut);
  for (const s of Object.keys(candles)) console.log(`  ${s.padEnd(9)} ${stats(h.filter(t => t.s === s))}`);
  for (const d of ['long', 'short']) console.log(`  ${d.padEnd(9)} ${stats(h.filter(t => t.dir === d))}`);
  console.log('RR2 +0.3, жыл бойынша (барлығы):');
  const yrs = [...new Set(g0.map(t => new Date(t.time * 1000).getUTCFullYear()))].sort();
  for (const y of yrs) console.log(`  ${y}      ${stats(g0.filter(t => new Date(t.time * 1000).getUTCFullYear() === y))}`);
}

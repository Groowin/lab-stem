// Комбинация іздеу: модель × таймфрейм × расталу жиынтығы. Бірінші жарты (discovery) бойынша таңдап, екінші жартыда (holdout) тексереді.
// Қолдану: node tests/research_combo.js [dataDir] [bps=6] [tfs=1h,4h]
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), C = require('../js/confluence.js');
const dir = process.argv[2] || 'data', bps = Number(process.argv[3] || 6), TFS = (process.argv[4] || '1h,4h').split(',');
const syms = [...new Set(fs.readdirSync(dir).filter(f => /_1h\.json$/.test(f)).map(f => f.split('_')[0]))].sort();
const TAGS = C.TAGS, MODELS = ['ict', 'ifvg', 'ob', 'turtle', 'bpr', 'sb', 'snr'];

function stats(tr) {
  const n = tr.length; if (!n) return null;
  const x = tr.map(t => t.net), m = x.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)) : 0, ci = 1.96 * sd / Math.sqrt(n);
  return { n, win: tr.filter(t => t.r > 0).length / n, gross: tr.reduce((a, t) => a + t.r, 0) / n, net: m, ci, rr: tr.reduce((a, t) => a + t.rr, 0) / n };
}
const f = s => s ? `n=${String(s.n).padEnd(5)} win=${(s.win * 100).toFixed(0).padStart(3)}% RR=${s.rr.toFixed(1)} gross=${s.gross >= 0 ? '+' : ''}${s.gross.toFixed(3)} net=${s.net >= 0 ? '+' : ''}${s.net.toFixed(3)}±${s.ci.toFixed(3)}` : 'n=0';

function subsets(k, max) { const out = [[]]; (function rec(start, cur) { if (cur.length === max) return; for (let i = start; i < k; i++) { const nx = cur.concat(i); out.push(nx); rec(i + 1, nx); } })(0, []); return out; }
const SUBS = subsets(TAGS.length, 3).map(a => ({ idx: a, mask: a.reduce((m, i) => m | (1 << i), 0) }));

for (const [mode, slBuf] of [['auto', 0], ['auto', 0.3], [2, 0], [2, 0.3]]) {
  const all = [];
  for (const tf of TFS) for (const s of syms) {
    const fl = path.join(dir, `${s}_${tf}.json`); if (!fs.existsSync(fl)) continue;
    const c = E.parseCandles(fs.readFileSync(fl, 'utf8'));
    for (const t of C.detect(c, { rr: mode, minScore: 0, slBuf }).trades) {
      if (t.status === 'open' || typeof t.r !== 'number') continue;
      const cost = 2 * bps / 1e4 / (t.risk / t.entry);
      all.push({ tf, time: c[t.fillIdx].time, r: t.r, rr: t.rr, model: t.model, mask: t.tags.reduce((m, g) => m | (1 << TAGS.indexOf(g)), 0), net: t.r - cost });
    }
  }
  all.sort((a, b) => a.time - b.time);
  const cut = all.length ? all[Math.floor(all.length / 2)].time : 0;
  const disc = all.filter(t => t.time < cut), hold = all.filter(t => t.time >= cut);
  console.log(`\n################ TP: ${mode === 'auto' ? 'авто RR' : 'RR ' + mode}, стоп буфері +${slBuf} ATR, комиссия ${bps} bps/жақ ################`);
  console.log('Барлығы        ' + f(stats(all)) + `\n  discovery    ${f(stats(disc))}\n  holdout      ${f(stats(hold))}`);
  const res = [];
  for (const m of [null].concat(MODELS)) for (const tf of [null].concat(TFS)) for (const sb of SUBS) {
    const pick = t => (m === null || t.model === m) && (tf === null || t.tf === tf) && (t.mask & sb.mask) === sb.mask;
    const d = disc.filter(pick); if (d.length < 150) continue;
    res.push({ m, tf, tags: sb.idx.map(i => TAGS[i]), d: stats(d), pick });
  }
  console.log(`\nТексерілген комбинация (n≥150 discovery): ${res.length}`);
  const pos = res.filter(r => r.d.net > 0);
  const hs = r => stats(hold.filter(r.pick));
  let persist = 0, evalN = 0, sum = 0;
  pos.forEach(r => { const h = hs(r); if (h && h.n >= 100) { evalN++; sum += h.net; if (h.net > 0) persist++; } });
  console.log(`Discovery-де net>0: ${pos.length}; олардың holdout-та (n≥100) net>0: ${persist}/${evalN}, holdout орташа net ${evalN ? (sum / evalN).toFixed(3) : '–'}R`);
  const top = res.slice().sort((a, b) => b.d.net - a.d.net).slice(0, 10);
  console.log('\n-- Discovery бойынша ТОП-10 (net R) → holdout');
  top.forEach(r => console.log(` ${(r.m || 'бәрі').padEnd(7)} ${(r.tf || 'бәрі').padEnd(4)} [${r.tags.join('+') || '–'}]\n    disc ${f(r.d)}\n    HOLD ${f(hs(r))}`));
  const topW = res.filter(r => r.d.net > -0.1).sort((a, b) => b.d.win - a.d.win).slice(0, 5);
  console.log('\n-- Winrate жоғары (net>-0.1R) → holdout');
  topW.forEach(r => console.log(` ${(r.m || 'бәрі').padEnd(7)} ${(r.tf || 'бәрі').padEnd(4)} [${r.tags.join('+') || '–'}]\n    disc ${f(r.d)}\n    HOLD ${f(hs(r))}`));
}

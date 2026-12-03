// BPR / Silver Bullet / Bias / Fib ext: look-ahead жоқ екенін (префикс-қайталау) және кездейсоқ серуендегі gross ≈ 0 екенін тексереді.
const E = require('../js/engine.js'), M = require('../js/models.js'), C = require('../js/confluence.js');
const c = E.makeDemoCandles({ seed: 11, n: 6000 });
const atrFull = E.atrSeries(c, 14);
let bad = 0;
for (const [name, fn] of [['bpr', M.entriesBpr], ['sb', M.entriesSb], ['snr', M.entriesSnr], ['choch', M.entriesChoch], ['bos', M.entriesBos], ['fz', M.entriesFz], ['disp', M.entriesDisp], ['engulf', M.entriesEngulf]]) {
  const full = fn(c, atrFull), key = e => `${e.i}|${e.dir}|${(e.entry === null ? 0 : e.entry).toFixed(6)}|${e.sl.toFixed(6)}`;
  const fullSet = new Set(full.map(key));
  let cmp = 0;
  for (let m = 800; m < c.length; m += 397) {
    const sub = c.slice(0, m), part = fn(sub, E.atrSeries(sub, 14));
    for (const e of part) { cmp++; if (!fullSet.has(key(e))) bad++; }
    const exp = full.filter(e => e.i < (e.entry === null ? m - 1 : m)).map(key), got = new Set(part.map(key));
    for (const k of exp) if (!got.has(k)) bad++;
  }
  console.log(`${name}: толық ${full.length} кіру, префикс салыстыру ${cmp}`);
}
// NY сағаты: 2026-07-01 14:00 UTC = 10:00 EDT; 2026-01-15 15:00 UTC = 10:00 EST
const h1 = M.nyHour(Date.UTC(2026, 6, 1, 14) / 1000), h2 = M.nyHour(Date.UTC(2026, 0, 15, 15) / 1000);
if (h1 !== 10 || h2 !== 10) { console.log('nyHour қате', h1, h2); bad++; }
// confluence префикс-тесті (Bias тегі)
const ref = E.makeDemoCandles({ seed: 12, n: 6000 });
console.log('ref уақыттары сәйкес:', ref[100].time === c[100].time && ref[5999].time === c[5999].time);
const cc = c.slice(0, 5000), r1 = C.detect(cc, { rr: 'auto', ref: ref.slice(0, 5000) }), key2 = t => `${t.createdIdx}|${t.model}|${t.dir}`;
const r2 = C.detect(c.slice(0, 4000), { rr: 'auto', ref: ref.slice(0, 4000) });
const s1 = new Map(r1.trades.map(t => [key2(t), t.tags.join()]));
let tagBad = 0, tagCmp = 0;
for (const t of r2.trades) { if (t.createdIdx >= 3998) continue; const k = key2(t); if (s1.has(k)) { tagCmp++; if (s1.get(k) !== t.tags.join()) tagBad++; } }
console.log(`confluence теги: салыстырылды ${tagCmp}, сәйкессіз ${tagBad}`); bad += tagBad;
const tagCount = {}; r1.trades.forEach(t => t.tags.forEach(g => tagCount[g] = (tagCount[g] || 0) + 1)); console.log('тег жиілігі', JSON.stringify(tagCount));
// кездейсоқ серуен: брутто орта R ~ 0
for (const mode of ['auto', 'ext', 2]) {
  const rs = []; for (const seed of [21, 22, 23]) { const d = E.makeDemoCandles({ seed, n: 6000 }); C.detect(d, { rr: mode, ref: ref }).trades.forEach(t => { if (typeof t.r === 'number' && t.status !== 'open') rs.push(t.r); }); }
  const m = rs.reduce((a, b) => a + b, 0) / rs.length; console.log(`кездейсоқ серуен, rr=${mode}: n=${rs.length}, орт. gross ${m.toFixed(3)}R`);
  if (rs.length > 50 && Math.abs(m) > 0.25) bad++;
}
console.log(bad ? 'ҚАТЕ ' + bad : 'барлығы жақсы'); process.exit(bad ? 1 : 0);

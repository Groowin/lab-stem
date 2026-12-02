// Forward журналы: шамдарды бір-бірден «өсіріп» беріп, журнал look-ahead-сыз және толық тарих нәтижесімен сәйкес екенін тексереді.
const E = require('../js/engine.js'), C = require('../js/confluence.js'), F = require('../tools/forward.js');
const M = require('../js/models.js');
const full = E.makeDemoCandles({ seed: 3, n: 4200 }).filter((_, i) => true);
const start = 3000, log = { items: [] };
for (let n = start; n <= full.length; n++) F.step(log, 'TST', '1h', full.slice(0, n), 'x');
const ref = C.detect(full, { rr: 'auto', minScore: 0 });
const refByKey = new Map(ref.trades.map(t => [`TST|1h|${full[t.createdIdx].time}|${t.dir}|${t.model}`, t]));
let bad = 0, cmp = 0, resolved = 0;
for (const it of log.items) {
  const t = refByKey.get(it.key);
  if (!t) continue;                                   // толық тарихта кейін басқа мәміле басып кеткен болуы мүмкін
  cmp++;
  if (Math.abs(t.entry - it.entry) > 1e-9 || Math.abs(t.sl - it.sl) > 1e-9) bad++;      // кіру/SL өзгермейді
  if (['win', 'loss', 'timeout'].includes(it.status)) { resolved++; if (t.status !== it.status || Math.abs(t.r - it.r) > 1e-3) bad++; }
}
console.log(`журнал ${log.items.length}, салыстырылды ${cmp}, шешілген ${resolved}, сәйкессіздік ${bad}`);
const ok = log.items.length > 5 && cmp > 3 && bad === 0;
console.log(ok ? 'барлығы жақсы' : 'ҚАТЕ');
process.exit(ok ? 0 : 1);

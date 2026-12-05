// forward.js stepFxc: шам-шамдап жүргізгенде журнал (1) look-ahead-сыз, (2) бекітілген SL/TP өзгермейді,
// (3) толық қатардағы F.find нәтижесімен (кілт, деңгей, күй, r) сәйкес, (4) қайталанбайды.
const E = require('../js/engine.js'), F = require('../js/fxc.js'), W = require('../tools/forward.js');
let bad = 0; const ok = (c, m) => { if (!c) { bad++; if (bad < 15) console.log('ҚАТЕ:', m); } };

for (const [seed, N] of [41, 42, 43, 44, 45, 46, 47, 48].map(s => [s, 5200])) {
  const c = E.makeDemoCandles({ seed, n: N }), atr = E.atrSeries(c, 14);
  const tr = t => (Math.floor(t / (20 * 86400)) % 3) - 1;   // анық, look-ahead-сыз «тренд» (сигнал көп болуы үшін); нақты dailyTrend test_fxc.js-те тексерілген
  const log = { version: 1, items: [] }, first = {}, n0 = 1500;
  for (let n = n0; n <= N; n++) {
    W.stepFxc(log, 'TST', '4h', c.slice(0, n), tr, 'x');
    for (const it of log.items) { if (!first[it.key]) first[it.key] = { sl: it.sl, tp: it.tp, dir: it.dir, created: it.created }; else ok(first[it.key].sl === it.sl && first[it.key].tp === it.tp, 'SL/TP өзгерді ' + it.key); }
  }
  const keys = log.items.map(x => x.key); ok(new Set(keys).size === keys.length, 'қайталанған кілт');
  const full = F.find(c, atr, tr), byKey = new Map(full.map(s => [`TST|4h|${s.tAcc}|${s.d > 0 ? 'long' : 'short'}|FXC`, s]));
  let cmp = 0, closed = 0;
  for (const it of log.items) {
    ok(it.created >= c[n0 - 2].time, 'ескі сетап журналға түсті');
    const s = byKey.get(it.key); ok(!!s, 'журнал сетабы толық қатарда жоқ ' + it.key); if (!s) continue;
    cmp++; ok(Math.abs(s.sl - it.sl) < 1e-9 && Math.abs(s.tp - it.tp) < 1e-9, 'деңгей сәйкес емес');
    ok(it.status === s.status, `күй ${it.status} vs ${s.status}`);
    if (['win', 'loss', 'timeout'].includes(it.status)) { closed++; ok(it.r !== null && it.closed !== null && it.filled !== null, 'жабық, бірақ r/уақыт жоқ'); ok(Math.abs(it.r - s.r) < 1e-3, `r ${it.r} vs ${s.r}`); }
    if (it.status === 'open') ok(it.entry !== null && it.filled !== null, 'ашық, бірақ кіру жоқ');
    ok(it.risk_pct > 0 && it.rr > 0, 'risk/rr дұрыс емес');
  }
  // толық қатардағы жаңа сетаптар (n0-тен кейін, соңғы 2 шамнан бұрын) журналда болуы керек
  let miss = 0, exp = 0;
  for (const s of full) if (s.jA >= n0 - 1 && s.jA < N - 3) { exp++; if (!byKey.has(`TST|4h|${s.tAcc}|${s.d > 0 ? 'long' : 'short'}|FXC`) || !keys.includes(`TST|4h|${s.tAcc}|${s.d > 0 ? 'long' : 'short'}|FXC`)) miss++; }
  ok(miss === 0, `журнал сетапты өткізіп алды: ${miss}/${exp}`);
  console.log(`seed ${seed}: журнал ${log.items.length}, жабық ${closed}, толық қатармен салыстырылды ${cmp}, күтілген ${exp}`);
}
console.log(bad ? `ҚАТЕ: ${bad}` : 'forward fxc: бәрі дұрыс'); process.exit(bad ? 1 : 0);

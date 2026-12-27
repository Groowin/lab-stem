// Импульс (impulse.js): (1) look-ahead жоқ, (2) бір монетада бір позиция, (3) стоп/мерзім есебі қолмен тексерілген мысалмен сәйкес,
// (4) forward.js stepImp шам-шамдап толық қатардағы нәтижемен сәйкес, (5) brain.js оны тек 4h-та негізгі сетап етіп береді, қарсы кіру (fade) жоқ.
const E = require('../js/engine.js'), IM = require('../js/impulse.js'), W = require('../tools/forward.js'), B = require('../js/brain.js');
let bad = 0; const ok = (c, m) => { if (!c) { bad++; if (bad < 15) console.log('ҚАТЕ:', m); } };
const mk = (seed, n) => E.makeDemoCandles({ seed, n }).map((b, i) => Object.assign({}, b, { time: 1577836800 + i * 14400 }));
const tr = t => (Math.floor(t / (20 * 86400)) % 3) - 1;                     // анық, look-ahead-сыз «тренд»
let total = 0;
for (const seed of [21, 22, 23, 24]) {
  const c = mk(seed, 4200), atr = E.atrSeries(c, 14), full = IM.signals(c, atr, tr), N = 3000;
  const pre = IM.signals(c.slice(0, N), E.atrSeries(c.slice(0, N), 14), tr), sg = s => `${s.i}|${s.d}|${s.sl.toFixed(8)}`;
  ok(JSON.stringify(pre.map(sg)) === JSON.stringify(full.filter(s => s.i < N).map(sg)), `seed ${seed}: болашақ шамдар өткен сигналды өзгертті`);
  full.forEach(s => ok(tr(c[s.i].time + 14400) === s.d && (c[s.i].close - s.level) * s.d >= 0 && Math.abs((c[s.i].close - s.sl) * s.d - 2 * atr[s.i]) < 1e-9, 'сигнал шарты бұзылды'));
  const one = IM.find(c, atr, tr); total += one.length;
  for (let q = 1; q < one.length; q++) ok(one[q].i > one[q - 1].res.ex, 'позициялар қабаттасты');
  // forward: шам-шамдап
  const log = { items: [] }, first = {}, n0 = 1500;
  for (let n = n0; n <= c.length; n++) { W.stepImp(log, 'TST', c.slice(0, n), tr, 'x'); log.items.forEach(x => { if (first[x.key] === undefined) first[x.key] = x.sl; ok(first[x.key] === x.sl, 'стоп өзгерді'); }); }
  ok(log.items.length > 3, 'журнал бос');
  const act = [];                                                          // журналға n0-ден бастап кіргендегі күтілетін тізбек
  let busy = -1; for (const s of full) { if (s.i < n0 - 2 || s.i <= busy) continue; const r = IM.resolve(c, s.i, s.d, s.sl); if (r.status === 'cancelled') continue; busy = r.ex === null ? Infinity : r.ex; act.push([c[s.i].time, r.status, r.r === null ? null : +r.r.toFixed(3)]); }
  const got = log.items.filter(x => x.status !== 'cancelled').map(x => [x.created, x.status, x.r]);
  ok(JSON.stringify(got) === JSON.stringify(act), `seed ${seed}: журнал ≠ толық қатар (${got.length}/${act.length})`);
}
// қолмен: 100-ден long, стоп 98 → 3-шамда стоп; гэп → ашылу бағасы; мерзім → соңғы жабылу
const bar = (o, h, l, cl, i) => ({ time: i * 14400, open: o, high: h, low: l, close: cl }), F = [bar(99, 101, 99, 100, 0), bar(100, 101, 99, 100, 1), bar(100, 104, 99, 103, 2)];
ok(Math.abs(IM.resolve(F.concat([bar(103, 103, 97, 97, 3)]), 0, 1, 98).r + 1) < 1e-9, 'стоп');
ok(Math.abs(IM.resolve(F.concat([bar(96, 97, 95, 96, 3)]), 0, 1, 98).r + 2) < 1e-9, 'гэп');
const t = IM.resolve(F, 0, 1, 98, 2); ok(t.status === 'timeout' && Math.abs(t.r - 1.5) < 1e-9 && t.ex === 2, 'мерзім');
ok(IM.resolve(F, 0, 1, 98, 3).status === 'open' && IM.resolve(F, 2, 1, 98).status === 'pending' && IM.resolve(F, 0, 1, 100.5).status === 'cancelled', 'күйлер');
ok(Math.abs(IM.fundR(1, 48, 0.04) - 0.06) < 1e-9 && IM.fundR(-1, 48, 0.04) === 0, 'funding');
// brain
const c4 = mk(31, 4000), a4 = B.analyze(c4, {}), c1 = c4.map((b, i) => Object.assign({}, b, { time: 1577836800 + i * 3600 })), a1 = B.analyze(c1, {});
const im = a4.setups.filter(s => s.model === 'imp');
ok(im.length > 0 && im.every(s => s.main && s.tp === null && s.hold === 48), 'brain 4h: импульс жоқ не өрісі қате');
ok(!a1.setups.some(s => s.model === 'imp'), 'brain 1h: импульс болмауы керек');
ok(!a4.setups.concat(a1.setups).some(s => s.model === 'f141' || s.model === 'f241'), 'қарсы кіру (fade) сөндірілмеген');
ok(B.analyze(c4, { main: false }).setups.every(s => !s.main), 'main: false');
console.log(`импульс: ${total} мәміле, brain 4h-та ${im.length}`);
console.log(bad ? `ҚАТЕ: ${bad}` : 'impulse: бәрі дұрыс'); process.exit(bad ? 1 : 0);

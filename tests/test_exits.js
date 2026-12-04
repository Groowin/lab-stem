// exits.js: (1) pools look-ahead жоқ, (2) first-passage/outcome дұрыс, (3) Table walk-forward (тек res ≤ i), (4) chooseExit стопты құрылымнан тар қоймайды.
const E = require('../js/engine.js'), X = require('../js/exits.js');
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log('ҚАТЕ:', m); } };

// 1) first / outcome
const mk = (fav, adv, closeEx) => ({ fav: Float32Array.from(fav), adv: Float32Array.from(adv), closeEx: closeEx || 0 });
const pad = (a, n) => { const o = a.slice(); while (o.length < n) o.push(o[o.length - 1]); return o; };
const su1 = mk(pad([0, 0.5, 1.2, 2.1, 3.0], X.HOLD), pad([0.2, 0.2, 0.4, 0.4, 0.4], X.HOLD));
ok(X.first(su1.fav, 2) === 3, 'first fav 2 → 3, алынды ' + X.first(su1.fav, 2));
ok(X.first(su1.adv, 1) === 999, 'first adv 1 → NEVER');
ok(Math.abs(X.outcome(su1, 1, 2) - 2) < 1e-9, 'тейк бірінші: t/s=2');
const su2 = mk(pad([0, 1, 1, 1], X.HOLD), pad([0, 0, 1.5, 1.5], X.HOLD));
ok(X.outcome(su2, 1.5, 2) === -1, 'стоп бірінші → −1');
const su3 = mk(pad([0, 2, 2], X.HOLD), pad([0, 2, 2], X.HOLD));
ok(X.outcome(su3, 2, 2) === -1, 'бір шамда екеуі → стоп (консервативті)');
const su4 = mk(pad([0, 0.3], X.HOLD), pad([0, 0.2], X.HOLD), -0.5);
ok(Math.abs(X.outcome(su4, 1, 2) - (-0.5)) < 1e-9, 'мерзімі бітті → closeEx/s');

// 2) pools префикс-тесті: i сәтіндегі пулдар i-ден кейінгі деректі өзгертсе де өзгермейді
const c = E.makeDemoCandles({ seed: 21, n: 5000 }), atr = E.atrSeries(c, 14);
const full = X.prep(c);
let cmp = 0;
for (const cut of [1200, 2600, 4100]) {
  const sub = c.slice(0, cut + 1), part = X.prep(sub), asub = E.atrSeries(sub, 14);
  for (const i of [cut, cut - 7, cut - 40]) for (const d of [1, -1]) {
    const px = c[i].close, a = asub[i]; if (!(a > 0)) continue;
    const A = X.pools(part, i, d, px, a), B = X.pools(full, i, d, px, a);
    const key = L => L.map(p => p.kind + ':' + p.p.toFixed(6)).join('|');
    cmp++; ok(key(A) === key(B), `pools i=${i} d=${d} кесу ${cut}: префикс ≠ толық\n  ${key(A)}\n  ${key(B)}`);
  }
}
console.log('pools префикс-салыстыру:', cmp);

// 3) Table walk-forward: advance(i) тек res ≤ i; нәтиже алдын-ала толтырылмайды
const ents = X.allEntries(c, atr, ['turtle', 'bos']);
const tb = new X.Table(); let nsu = 0; const sus = [];
ents.forEach(e => { const su = X.mkSetup(c, atr, e); if (su) { tb.add(su); sus.push(su); nsu++; } });
ok(nsu > 100, 'сетап аз: ' + nsu);
tb.advance(1000); const n1000 = tb.n, expect1000 = sus.filter(s => s.res <= 1000).length;
ok(n1000 === expect1000, `advance(1000): ${n1000} vs ${expect1000}`);
tb.advance(3000); ok(tb.n === sus.filter(s => s.res <= 3000).length, 'advance(3000)');
// жинақталған орташа = тікелей орташа
const s = 1.0, t = 2.0, cell = tb.cell(10, 20), direct = sus.filter(q => q.res <= 3000).reduce((a, q) => a + X.outcome(q, s, t), 0) / tb.n;
ok(Math.abs(cell.mean - direct) < 1e-6, `Table.mean ${cell.mean} vs тікелей ${direct}`);

// 4) chooseExit: стоп құрылымнан тар емес, тейк пулдан алыс емес, толық сәйкестік
const ctx = X.prep(c); let chk = 0;
for (const e of ents.filter(q => q.i > 3000).slice(0, 200)) {
  const ch = X.chooseExit(tb, ctx, c, atr, e, { bps: 6 }); if (!ch) continue;
  const a = atr[e.i], px = e.entry === null ? c[e.i].close : e.entry;
  chk++;
  ok(e.dir > 0 ? ch.sl <= e.sl + 1e-9 : ch.sl >= e.sl - 1e-9, `стоп құрылымнан тар: ${ch.sl} vs ${e.sl}`);
  ok(e.dir > 0 ? ch.tp <= ch.pool + 1e-9 && ch.tp > px : ch.tp >= ch.pool - 1e-9 && ch.tp < px, 'тейк пулдан алыс/қате жақта');
  ok(Math.abs(Math.abs(px - ch.sl) / a - ch.s) < 1e-6 && Math.abs(Math.abs(ch.tp - px) / a - ch.t) < 1e-6, 's/t сәйкес емес');
}
console.log('chooseExit тексерілді:', chk);
console.log(bad ? `ҚАТЕ: ${bad}` : 'exits: бәрі дұрыс');
process.exit(bad ? 1 : 0);

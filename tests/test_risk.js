const R = require('../tools/risk.js'); let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.log('ҚАТЕ:', m); } };
const D = 86400; let n = 0;
const mk = (t, dir, o) => Object.assign({ key: 'k' + (n++), model: 'FXC', dir, created: t, risk_pct: 0.05, r: null, closed: null, status: 'open' }, o || {});
// 1) 11 бір бағыттағы сигнал бір мезгілде: тек 3 алынады (side), қалғаны өткізіледі
let it = []; for (let i = 0; i < 11; i++) it.push(mk(1000 + i, 'short'));
let p = R.evaluate(it, {}); ok(p.taken === 3 && p.skipped.side === 8, `side: ${p.taken}/${JSON.stringify(p.skipped)}`);
// 2) екі бағыт аралас: жалпы ≤ 4
it = []; for (let i = 0; i < 3; i++) it.push(mk(1000 + i, 'short')); for (let i = 0; i < 3; i++) it.push(mk(1010 + i, 'long'));
p = R.evaluate(it, {}); ok(p.taken === 4 && p.skipped.cap === 2, `cap: ${p.taken}/${JSON.stringify(p.skipped)}`);
// 3) жабылған мәміле орын босатады; cancelled ескерілмейді; басқа модель сүзілмейді
it = [mk(1000, 'long', { status: 'win', r: 2, closed: 1500 }), mk(1001, 'long'), mk(1002, 'long'), mk(1003, 'long'), mk(2000, 'long'), mk(2001, 'long', { status: 'cancelled' }), mk(2002, 'long', { model: 'ict' })];
p = R.evaluate(it, {}); ok(it[4].taken === true && it[5].skip === 'cancelled' && it[6].taken === undefined, `босау: ${p.taken} ${it.map(x => x.taken)}`);
// 4) просадка: 6% түсу → 14 күн үзіліс, сосын қайта басталады
it = []; for (let i = 0; i < 13; i++) it.push(mk(1000 + i * D, 'long', { status: 'loss', r: -1, closed: 1000 + i * D + 3600, risk_pct: 0.0006 }));  // net ≈ −1−0.2 → ≈ −0.6% әрқайсысы
it.push(mk(1000 + 13 * D, 'long')); it.push(mk(1000 + 13 * D + 14 * D + 7200 * 0, 'long', {}));
p = R.evaluate(it, {});
const firstSkip = it.findIndex(x => x.skip === 'dd'); ok(firstSkip > 0 && firstSkip < 13, 'DD үзіліс басталмады: ' + firstSkip);
ok(it[it.length - 1].taken === true, 'үзілістен кейін қайта басталмады');
// 5) детерминділік және look-ahead жоқ: соңына сетап қосу бұрынғы шешімдерді өзгертпейді
const base = []; for (let i = 0; i < 8; i++) base.push(mk(1000 + i * 3600, i % 2 ? 'long' : 'short', i < 4 ? { status: 'win', r: 1.5, closed: 1000 + i * 3600 + 5000 } : {}));
const a = JSON.stringify(base.map(x => (R.evaluate(base, {}), x.taken)));
const ext = base.concat([mk(9e6, 'long'), mk(9e6 + 1, 'short', { status: 'loss', r: -1, closed: 9e6 + 5 })]); R.evaluate(ext, {});
ok(JSON.stringify(ext.slice(0, 8).map(x => x.taken)) === a, 'болашақ сетап бұрынғы шешімді өзгертті');
console.log(bad ? `ҚАТЕ: ${bad}` : 'risk: бәрі дұрыс'); process.exit(bad ? 1 : 0);

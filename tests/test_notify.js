const N = require('../tools/notify.js'); let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.log('ҚАТЕ:', m); } };
const now = '2026-12-05T10:00:00.000Z';
const log = { updated: now, items: [
  { model: 'FXC', symbol: 'BTCUSDT', tf: '4h', dir: 'short', entry: null, sl: 95000.5, tp: 85000, rr: 2.44, risk_pct: 0.052, seen_at: now, status: 'pending' },
  { model: 'FXC', symbol: 'ADAUSDT', tf: '1d', dir: 'long', entry: 0.4321, sl: 0.4, tp: 0.5, rr: 2, risk_pct: 0.07, seen_at: 'ескі', status: 'open' },
  { model: 'ict', symbol: 'ETHUSDT', tf: '1h', dir: 'long', entry: 1, sl: 0.9, tp: 1.3, rr: 3, risk_pct: 0.1, seen_at: now, status: 'pending' },
  { model: 'FZ', symbol: 'SOLUSDT', tf: '4h', dir: 'long', entry: 150, sl: 140, tp: 170, rr: 2, risk_pct: 0.06, seen_at: now, status: 'cancelled' },
  { model: 'A+', symbol: 'BNBUSDT', tf: '4h', dir: 'short', entry: 430.48, sl: 469.3, tp: 376.1, rr: 1.4, risk_pct: 0.09, seen_at: now, status: 'open' } ] };
log.items.push({ model: 'FXC', symbol: 'XRPUSDT', tf: '4h', dir: 'short', entry: 2, sl: 2.2, tp: 1.6, rr: 2, risk_pct: 0.1, seen_at: now, status: 'pending', taken: false, skip: 'side' });
const it = N.pick(log, ['A+', 'FZ', 'FXC']);
ok(it.length === 3 && it[0].symbol === 'BTCUSDT' && it[1].symbol === 'BNBUSDT', 'сүзгі: тек жаңа, таңдалған модель, күшін жоймаған');
const t = N.format(it);
ok(!t.includes('XRPUSDT') && t.includes('Тағы 1 сетап портфель лимитінен') && t.includes('SHORT') && t.includes('келесі шам ашылуында') && t.includes('95000.5') && t.includes('430.480') && t.includes('5.2%') && t.includes('дәлелденбеген'), 'мәтін: ' + t);
ok(N.fmt(0.0123456) === '0.01235' && N.fmt(2.5) === '2.500' && N.fmt(null) === '—', 'fmt');
console.log(bad ? `ҚАТЕ: ${bad}` : 'notify: бәрі дұрыс'); process.exit(bad ? 1 : 0);

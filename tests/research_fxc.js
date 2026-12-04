// FXC портфелі: закрепление-жалғасу (импульс-экстенш k=1.414 зонасынан тыс жабылу), күндік тренд бағытымен, көп монетада.
// Алдын ала белгіленген ереже (деректен таңдалмаған): k=1.414, тренд бағыты (EMA50/200 күндік), әр монетаға бір позиция,
// әр мәміленің тәуекелі = RISK·капитал. Эквити тек жабылған мәмілелерден (realized). Контроль: тренд қарсы / тренд жоқ / басқа k.
// Қолдану: node tests/research_fxc.js [dataDir] [bps=6] [tfs=4h,1d]   env: SYMS (үтір), GROUPA (бастапқы монеталар), RISK (0.005)
const X = require('./research_fx.js');
const dir = process.argv[2] || 'data', TFS = (process.argv[4] || '4h,1d').split(',');
const SYMS = (process.env.SYMS || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,LTCUSDT').split(',');
const GA = (process.env.GROUPA || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT').split(','), RISK = Number(process.env.RISK || 0.005);
const E = X.E, PPY = 365;

function collect(k, mode) {                 // mode: 'with' | 'against' | 'flat' | 'all'
  const out = [];
  for (const tf of TFS) for (const sym of SYMS) {
    const c = X.load(sym, tf); if (!c) continue;
    const atr = E.atrSeries(c, 14), trend = X.dailyTrend(sym), tr = [];
    for (const g of X.legs(c, atr)) {
      const e = X.event(c, atr, g, k); if (!e || !e.cont) continue;
      const t = trend(e.time), al = t === 0 ? 'flat' : (t === g.d ? 'with' : 'against');
      if (mode !== 'all' && al !== mode) continue;
      tr.push({ sym, tf, t0: e.cont.t0, t1: e.cont.t1, r: e.cont.net, d: g.d, grp: GA.includes(sym) ? 'A' : 'B' });
    }
    tr.sort((a, b) => a.t0 - b.t0);
    let busy = -1, seen = new Set();            // бір монета/ТФ-те бір позиция; бірдей кіру-дубликаттарсыз
    for (const t of tr) { const key = t.t0 + '|' + t.d; if (t.t0 <= busy || seen.has(key)) continue; seen.add(key); busy = t.t1; out.push(t); }
  }
  return out.sort((a, b) => a.t0 - b.t0);
}
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1)); };
function summary(tr, t0, t1) {
  if (tr.length < 10) return `n=${tr.length} (аз)`;
  const r = tr.map(t => t.r), m = mean(r), ci = 1.96 * sd(r) / Math.sqrt(r.length), win = r.filter(x => x > 0).length / r.length;
  const days = Math.max(1, Math.round((t1 - t0) / 86400)), pnl = new Float64Array(days + 1);
  for (const t of tr) pnl[Math.min(days, Math.max(0, Math.floor((t.t1 - t0) / 86400)))] += RISK * t.r;
  let eq = 1, peak = 1, dd = 0; const rets = [];
  for (let i = 0; i <= days; i++) { eq *= 1 + pnl[i]; rets.push(pnl[i]); peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); }
  const yrs = days / PPY, cagr = Math.pow(eq, 1 / yrs) - 1, sh = sd(rets) > 0 ? mean(rets) / sd(rets) * Math.sqrt(PPY) : NaN;
  // бір мезгілде ашық мәмілелер саны
  const ev = []; tr.forEach(t => { ev.push([t.t0, 1], [t.t1, -1]); }); ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, mx = 0; ev.forEach(e => { cur += e[1]; mx = Math.max(mx, cur); });
  return `n=${String(tr.length).padEnd(4)} win ${(win * 100).toFixed(0).padStart(2)}% net ${m >= 0 ? '+' : ''}${m.toFixed(3)}±${ci.toFixed(2)}R | ${(tr.length / yrs).toFixed(0)} мәміле/жыл, CAGR ${(cagr * 100).toFixed(0)}% Sharpe ${sh.toFixed(2)} maxDD ${(dd * 100).toFixed(0)}% (макс. бір мезгілде ${mx})`;
}
function block(lab, tr) {
  if (!tr.length) { console.log(` ${lab}: мәміле жоқ`); return; }
  const t0 = tr[0].t0, t1 = Math.max(...tr.map(t => t.t1)), cut = tr[tr.length >> 1].t0;
  console.log(` ${lab}\n    бәрі   ${summary(tr, t0, t1)}\n    1-жарты ${summary(tr.filter(t => t.t0 < cut), t0, cut)}\n    2-жарты ${summary(tr.filter(t => t.t0 >= cut), cut, t1)}\n    A(${GA.length} негізгі) ${summary(tr.filter(t => t.grp === 'A'), t0, t1)}\n    B(қалғандар) ${summary(tr.filter(t => t.grp === 'B'), t0, t1)}`);
}
console.log(`Монеталар: ${SYMS.join(',')}  ТФ: ${TFS.join(',')}  комиссия ${process.argv[3] || 6} bps/жақ, тәуекел ${(RISK * 100).toFixed(1)}%/мәміле`);
console.log('Ескерту: монеталар бүгін тірі қалғандар (survivorship bias); эквити тек жабылған мәмілелерден.\n');
console.log('=== НЕГІЗГІ (алдын ала белгіленген): k=1.414, закрепление-жалғасу ТРЕНД БАҒЫТЫМЕН ===');
block('4h+1d біріктірілген', collect(1.414, 'with'));
for (const tf of TFS) { const o = TFS.slice(); TFS.length = 0; TFS.push(tf); block('тек ' + tf, collect(1.414, 'with')); TFS.length = 0; o.forEach(x => TFS.push(x)); }
console.log('\n=== КОНТРОЛЬ ===');
block('k=1.414, тренд ҚАРСЫ', collect(1.414, 'against'));
block('k=1.414, тренд жоқ', collect(1.414, 'flat'));
for (const k of [1.2, 1.8, 2.2]) block(`k=${k}, тренд бағытымен`, collect(k, 'with'));

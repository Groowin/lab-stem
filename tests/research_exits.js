// «Ақылды шығу» зерттеуі: құрылым/ликвидке байланған стоп-тейк + тарихи ықтималдық (walk-forward) тұрақты RR-мен және «жақын ликвидпен» салыстырылады.
// Бірдей сигналдар, бірдей кіру; тек шығу (SL/TP) өзгереді. Кесте тек шешім сәтіне дейін аяқталған сетаптардан құрылады (look-ahead жоқ).
// Қолдану: node tests/research_exits.js [dataDir] [bps=6] [tfs=1h,4h]   env: SYMS_A, SYMS_B, MINN (кестедегі ең аз сетап, 40), POOL=model|all, Z (1)
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), X = require('../js/exits.js');
const dir = process.argv[2] || 'data', bps = Number(process.argv[3] || 6), TFS = (process.argv[4] || '1h,4h').split(',');
const SA = (process.env.SYMS_A || 'BTCUSDT,ETHUSDT').split(','), SB = (process.env.SYMS_B || 'SOLUSDT,BNBUSDT').split(',');
const MINN = Number(process.env.MINN || 40), POOL = process.env.POOL || 'model', Z = Number(process.env.Z || 1);
const load = (s, tf) => { const f = path.join(dir, `${s}_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };
const STRATS = ['fix1.5', 'fix2', 'fix3', 'nearLiq', 'ADAPT', 'ADAPT+'];

function stats(tr) {
  const n = tr.length; if (n < 2) return null;
  const x = tr.map(t => t.net), m = x.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  return { n, win: tr.filter(t => t.r > 0).length / n, gross: tr.reduce((a, t) => a + t.r, 0) / n, net: m, ci: 1.96 * sd / Math.sqrt(n), rr: tr.reduce((a, t) => a + t.rr, 0) / n };
}
const sg = v => (v >= 0 ? '+' : '') + v.toFixed(3);
const f = s => s ? `n=${String(s.n).padEnd(5)} win=${(s.win * 100).toFixed(0).padStart(3)}% RR~${s.rr.toFixed(1).padStart(4)} gross=${sg(s.gross)} net=${sg(s.net)}±${s.ci.toFixed(3)}` : 'n<2';

const all = {}; STRATS.forEach(k => all[k] = []);          // барлық ойналған мәмілелер
const reach = [];                                            // пул-жету зерттеуі
const calib = [];                                            // болжанған ықтималдық vs нақты

function runSeries(sym, tf, grp) {
  const c = load(sym, tf); if (!c) return;
  const n = c.length, atr = E.atrSeries(c, 14), ctx = X.prep(c), ents = X.allEntries(c, atr);
  // 1) тарихи сетаптар: әр модель үшін жеке кесте + бәрі бірге
  const tabs = {}, tabAll = new X.Table();
  X.MODELS.forEach(m => tabs[m] = new X.Table());
  ents.forEach(e => {
    const su = X.mkSetup(c, atr, e); if (!su) return;
    tabs[e.model].add(su); tabAll.add(su);
    // pool-reach: құрылымдық стопқа дейін пулға жету ықтималдығы
    const risk = Math.abs(su.entry - e.sl) / su.a, sa = X.first(su.adv, risk);
    if (!(risk > 0.1)) return;
    const ps = X.pools(ctx, e.i, e.dir, su.entry, su.a, 0.4);
    ps.forEach(pl => {
      const dist = Math.abs(pl.p - su.entry) / su.a, R = dist / risk; if (R < 0.5 || R > 8) return;
      const tf_ = X.first(su.fav, dist), hit = tf_ < X.HOLD && tf_ < sa;
      reach.push({ grp, kind: pl.kind, R, hit, time: c[su.fill].time, brk: 1 / (1 + R) });
    });
  });
  // 2) walk-forward: әр сигнал үшін шығу таңдау және ойнату
  const free = {}; STRATS.forEach(k => free[k] = {});        // модель бойынша тәуелсіз «бос» көрсеткіштері
  ents.forEach(e => {
    const tb = (POOL === 'all') ? tabAll : tabs[e.model]; tb.advance(e.i);
    if (tb.n < MINN) return;
    const a = atr[e.i]; if (!(a > 0)) return;
    const px = e.entry === null ? c[e.i].close : e.entry, risk0 = Math.abs(px - e.sl);
    if (!(risk0 > 0) || (e.dir > 0 ? e.sl >= px : e.sl <= px)) return;
    const ch = X.chooseExit(tb, ctx, c, atr, e, { bps, z: Z });
    const plan = {};
    for (const rr of [1.5, 2, 3]) plan['fix' + rr] = { sl: e.sl, tp: px + e.dir * rr * risk0 };
    // nearLiq: ең жақын кіші swing/пул, 1.5R…6R аралығында (қазіргі «авто RR» логикасы)
    const ps = X.pools(ctx, e.i, e.dir, px, a, 0.0).filter(p => p.kind === 'sw2' || p.kind === 'EQ').filter(p => { const d = Math.abs(p.p - px); return d >= 1.5 * risk0 && d <= 6 * risk0; });
    if (ps.length) plan.nearLiq = { sl: e.sl, tp: ps[0].p };
    if (ch) { plan.ADAPT = { sl: ch.sl, tp: ch.tp, ch }; if (ch.lb > 0) plan['ADAPT+'] = { sl: ch.sl, tp: ch.tp, ch }; }
    if (!ch) return;                                              // салыстыру тек ADAPT шешім қабылдаған сигналдарда
    for (const k of STRATS) {
      const pl = plan[k]; if (!pl) continue;
      if (e.i <= (free[k][e.model] ?? -1)) continue;
      const r = X.play(c, e, pl.sl, pl.tp); if (!r || r.status === 'open') continue;
      free[k][e.model] = r.ex;
      const rrv = Math.abs(pl.tp - r.entry) / r.risk;
      const t = { grp, tf, sym, model: e.model, time: c[r.fill].time, r: r.r, rr: rrv, net: r.r - 2 * bps / 1e4 / (r.risk / r.entry), kind: pl.ch && pl.ch.kind, stop: pl.ch && pl.ch.stop, p: pl.ch && pl.ch.pwin };
      all[k].push(t);
      if (k === 'ADAPT') calib.push(t);
    }
  });
}

for (const tf of TFS) { for (const s of SA) runSeries(s, tf, 'A'); for (const s of SB) runSeries(s, tf, 'B'); }

console.log(`Комиссия ${bps} bps/жақ, ТФ ${TFS.join(',')}, кесте: ${POOL === 'all' ? 'барлық модель бірге' : 'әр модель өз алдына'}, ең аз сетап ${MINN}, z=${Z}`);
console.log('Барлық стратегия БІР кіру сигналдарында (ADAPT шешім шығарған), тек шығу өзгереді. net = комиссиядан кейінгі орташа R.\n');
const A = all.ADAPT.filter(t => t.grp === 'A').sort((x, y) => x.time - y.time), cut = A.length ? A[A.length >> 1].time : 0;
console.log(`Бөліну: ${new Date(cut * 1000).toISOString().slice(0, 10)}  (A = ${SA.join('+')}: D 1-жарты / H 2-жарты;  B = ${SB.join('+')})`);
for (const tf of [null].concat(TFS)) {
  console.log(`\n=== ТФ: ${tf || 'бәрі'} ===`);
  for (const k of STRATS) {
    const sel = a => a.filter(t => tf === null || t.tf === tf);
    const D = sel(all[k].filter(t => t.grp === 'A' && t.time < cut)), H = sel(all[k].filter(t => t.grp === 'A' && t.time >= cut)), B = sel(all[k].filter(t => t.grp === 'B'));
    console.log(` ${k.padEnd(8)} D  ${f(stats(D))}\n          H  ${f(stats(H))}\n          B  ${f(stats(B))}`);
  }
}

console.log('\n=== Модель бойынша (бәрі ТФ, A+B біріктірілген): net ===');
const MODELS = X.MODELS;
console.log('модель    ' + STRATS.map(s => s.padEnd(20)).join(''));
for (const m of MODELS) console.log(m.padEnd(10) + STRATS.map(k => { const s = stats(all[k].filter(t => t.model === m)); return (s ? `${sg(s.net)} (n${s.n})` : '–').padEnd(20); }).join(''));

console.log('\n=== ADAPT: қандай пулдар мен стоптар таңдалды (A+B, бәрі) ===');
const byKind = {}, byStop = {};
all.ADAPT.forEach(t => { (byKind[t.kind] = byKind[t.kind] || []).push(t); (byStop[t.stop] = byStop[t.stop] || []).push(t); });
for (const [lab, g] of [['тейк пулы', byKind], ['стоп түрі', byStop]]) { console.log(' ' + lab); for (const k of Object.keys(g)) console.log(`   ${k.padEnd(16)} ${f(stats(g[k]))}`); }

console.log('\n=== Калибрация: кестенің болжаған win-ықтималдығы vs нақты (ADAPT, A+B) ===');
for (const [lo, hi] of [[0, 0.2], [0.2, 0.35], [0.35, 0.5], [0.5, 0.7], [0.7, 1.01]]) {
  const g = calib.filter(t => t.p >= lo && t.p < hi); if (g.length < 5) { console.log(` p∈[${lo},${hi}) n=${g.length}`); continue; }
  const pr = g.reduce((s, t) => s + t.p, 0) / g.length, real = g.filter(t => t.r > 0).length / g.length;
  console.log(` p∈[${lo},${hi}) n=${String(g.length).padEnd(5)} болжам ${(pr * 100).toFixed(0)}%  нақты ${(real * 100).toFixed(0)}%  net ${sg(stats(g).net)}`);
}

console.log('\n=== Ликвид пулына жету ықтималдығы (құрылымдық стопқа дейін, 96 шам ішінде) ===');
console.log('Нөл: break-even = 1/(1+R). «артық» = жету% − break-even%. Жартылар: 1-жарты | 2-жарты (уақыт бойынша).');
const med = reach.length ? reach.map(r => r.time).sort((a, b) => a - b)[reach.length >> 1] : 0;
for (const grp of ['A', 'B']) {
  console.log(` -- ${grp === 'A' ? SA.join('+') : SB.join('+')}`);
  const KS = ['EQ', 'PD', 'PW', 'sw6', 'sw2', 'DAY', 'WK'];
  for (const k of KS) {
    const cells = [[0.5, 1.5], [1.5, 3], [3, 8]].map(([lo, hi]) => {
      const g = reach.filter(r => r.grp === grp && r.kind === k && r.R >= lo && r.R < hi);
      if (g.length < 30) return `${lo}-${hi}R n=${g.length}`.padEnd(40);
      const p = g.filter(r => r.hit).length / g.length, be = g.reduce((s, r) => s + r.brk, 0) / g.length;
      const h1 = g.filter(r => r.time < med), h2 = g.filter(r => r.time >= med);
      const ph = q => q.length >= 15 ? (q.filter(r => r.hit).length / q.length * 100).toFixed(0) : '–';
      return `${lo}-${hi}R n=${g.length} ${(p * 100).toFixed(0)}% (be ${(be * 100).toFixed(0)}%, ${p - be >= 0 ? '+' : ''}${((p - be) * 100).toFixed(0)}) ${ph(h1)}|${ph(h2)}`.padEnd(40);
    });
    console.log(`   ${k.padEnd(5)} ${cells.join(' ')}`);
  }
}

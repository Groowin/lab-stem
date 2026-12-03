// BTC/ETH-те іздеу (discovery = бірінші жарты), тексеру: holdA = BTC/ETH екінші жарты, holdB = SOL/BNB (басқа активтер, бүкіл кезең).
// Барлық модель × ТФ × расталу жиынтығы (≤3) + әр логиканың жеке үлесі. SMT үшін BTC↔ETH, SOL/BNB үшін BTC референс.
// Қолдану: node tests/research_btceth.js [dataDir] [bps=6] [tfs=1h,4h]   (A=BTCUSDT,ETHUSDT B=SOLUSDT,BNBUSDT; env SYMS_A/SYMS_B)
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), C = require('../js/confluence.js');
const dir = process.argv[2] || 'data', bps = Number(process.argv[3] || 6), TFS = (process.argv[4] || '1h,4h').split(',');
const SA = (process.env.SYMS_A || 'BTCUSDT,ETHUSDT').split(','), SB = (process.env.SYMS_B || 'SOLUSDT,BNBUSDT').split(',');
const REF = {}; REF[SA[0]] = SA[1]; REF[SA[1]] = SA[0]; SB.forEach(s => REF[s] = SA[0]);
const TAGS = C.TAGS, MODELS = ['ict', 'ifvg', 'ob', 'turtle', 'bpr', 'sb', 'snr', 'choch', 'bos', 'fz', 'disp', 'engulf'];
const MINN = Number(process.env.MINN || 80);
const CFGS = (process.env.CFGS || '2:0.3,auto:0.3,2:0').split(',').map(x => { const [a, b] = x.split(':'); return [a === 'auto' ? 'auto' : Number(a), Number(b)]; });
const load = (s, tf) => { const f = path.join(dir, `${s}_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };

function stats(tr) {
  const n = tr.length; if (n < 2) return null;
  const x = tr.map(t => t.net), m = x.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  return { n, win: tr.filter(t => t.r > 0).length / n, gross: tr.reduce((a, t) => a + t.r, 0) / n, net: m, ci: 1.96 * sd / Math.sqrt(n), rr: tr.reduce((a, t) => a + t.rr, 0) / n };
}
const f = s => s ? `n=${String(s.n).padEnd(5)} win=${(s.win * 100).toFixed(0).padStart(3)}% gross=${s.gross >= 0 ? '+' : ''}${s.gross.toFixed(3)} net=${s.net >= 0 ? '+' : ''}${s.net.toFixed(3)}±${s.ci.toFixed(3)}` : 'n<2';
function subsets(k, max) { const out = [[]]; (function rec(start, cur) { if (cur.length === max) return; for (let i = start; i < k; i++) { const nx = cur.concat(i); out.push(nx); rec(i + 1, nx); } })(0, []); return out; }
const SUBS = subsets(TAGS.length, 3).map(a => ({ idx: a, mask: a.reduce((m, i) => m | (1 << i), 0) }));

function collect(syms, tf, mode, slBuf) {
  const out = [];
  for (const s of syms) {
    const c = load(s, tf); if (!c) continue;
    const ref = REF[s] ? load(REF[s], tf) : null;
    for (const t of C.detect(c, { rr: mode, minScore: 0, slBuf, perModel: true, ref: ref || undefined }).trades) {
      if (t.status === 'open' || typeof t.r !== 'number') continue;
      out.push({ tf, s, dir: t.dir, model: t.model, time: c[t.fillIdx].time, r: t.r, rr: t.rr, mask: t.tags.reduce((m, g) => m | (1 << TAGS.indexOf(g)), 0),
        net: t.r - 2 * bps / 1e4 / (t.risk / t.entry) });
    }
  }
  return out;
}

for (const [mode, slBuf] of CFGS) {
  let A = [], B = [];
  for (const tf of TFS) { A = A.concat(collect(SA, tf, mode, slBuf)); B = B.concat(collect(SB, tf, mode, slBuf)); }
  A.sort((a, b) => a.time - b.time);
  const cut = A.length ? A[Math.floor(A.length / 2)].time : 0, D = A.filter(t => t.time < cut), H = A.filter(t => t.time >= cut);
  console.log(`\n################ TP: ${mode === 'auto' ? 'авто RR' : 'RR ' + mode}, стоп +${slBuf} ATR, комиссия ${bps} bps/жақ, ТФ ${TFS.join(',')} ################`);
  console.log(`Бөліну: ${new Date(cut * 1000).toISOString().slice(0, 10)}. Discovery=${SA.join('+')} (1-жарты), HOLD-A=${SA.join('+')} (2-жарты), HOLD-B=${SB.join('+')} (бүкіл кезең)`);
  console.log(`Барлығы:  disc ${f(stats(D))}\n          holdA ${f(stats(H))}\n          holdB ${f(stats(B))}`);

  console.log('\n-- Модель бойынша (сүзгісіз)');
  for (const m of MODELS) console.log(`  ${m.padEnd(6)} disc ${f(stats(D.filter(t => t.model === m)))}\n         holdA ${f(stats(H.filter(t => t.model === m)))}\n         holdB ${f(stats(B.filter(t => t.model === m)))}`);

  console.log('\n-- Әр расталудың жеке үлесі (бар / жоқ), барлық модель, discovery | holdA | holdB');
  TAGS.forEach((g, i) => {
    const has = t => (t.mask >> i) & 1;
    const row = set => { const a = stats(set.filter(has)), b = stats(set.filter(t => !has(t))); return a && b ? `${a.net >= 0 ? '+' : ''}${a.net.toFixed(2)}/${b.net >= 0 ? '+' : ''}${b.net.toFixed(2)} (n=${a.n})` : '–'; };
    console.log(`  ${g.padEnd(8)} ${row(D).padEnd(24)} ${row(H).padEnd(24)} ${row(B)}`);
  });

  const res = [];
  for (const m of [null].concat(MODELS)) for (const tf of [null].concat(TFS)) {
    const dm = D.filter(t => (m === null || t.model === m) && (tf === null || t.tf === tf));
    if (dm.length < MINN) continue;
    for (const sb of SUBS) {
      const pick = t => (t.mask & sb.mask) === sb.mask;
      const d = dm.filter(pick); if (d.length < MINN) continue;
      res.push({ m, tf, tags: sb.idx.map(i => TAGS[i]), d: stats(d), m_: m, pick: t => (m === null || t.model === m) && (tf === null || t.tf === tf) && pick(t) });
    }
  }
  const pos = res.filter(r => r.d.net > 0);
  let pA = 0, nA = 0, sA = 0, pB = 0, nB = 0, sB = 0;
  pos.forEach(r => { const a = stats(H.filter(r.pick)), b = stats(B.filter(r.pick)); if (a && a.n >= 50) { nA++; sA += a.net; if (a.net > 0) pA++; } if (b && b.n >= 50) { nB++; sB += b.net; if (b.net > 0) pB++; } });
  console.log(`\nТексерілген комбинация (disc n≥${MINN}): ${res.length}; discovery-де net>0: ${pos.length}`);
  console.log(`  олардың holdA-да (n≥50) net>0: ${pA}/${nA}, орташа net ${nA ? (sA / nA).toFixed(3) : '–'}R`);
  console.log(`  олардың holdB-да (n≥50) net>0: ${pB}/${nB}, орташа net ${nB ? (sB / nB).toFixed(3) : '–'}R`);
  const both = [];
  res.slice().sort((a, b) => b.d.net - a.d.net).slice(0, 12).forEach(r => {
    console.log(` ${(r.m || 'бәрі').padEnd(6)} ${(r.tf || 'бәрі').padEnd(4)} [${r.tags.join('+') || '–'}]\n    disc  ${f(r.d)}\n    holdA ${f(stats(H.filter(r.pick)))}\n    holdB ${f(stats(B.filter(r.pick)))}`);
  });
  console.log('\n-- Discovery ТОП-ында да, holdA мен holdB-да да net>0 (n≥50) комбинациялар');
  const robust = pos.filter(r => { const a = stats(H.filter(r.pick)), b = stats(B.filter(r.pick)); return a && b && a.n >= 50 && b.n >= 50 && a.net > 0 && b.net > 0; }).sort((x, y) => y.d.net - x.d.net).slice(0, 10);
  if (!robust.length) console.log('  жоқ');
  robust.forEach(r => console.log(` ${(r.m || 'бәрі').padEnd(6)} ${(r.tf || 'бәрі').padEnd(4)} [${r.tags.join('+') || '–'}]\n    disc  ${f(r.d)}\n    holdA ${f(stats(H.filter(r.pick)))}\n    holdB ${f(stats(B.filter(r.pick)))}`));
}

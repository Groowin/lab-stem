// Импульс-экстенш зонасы (TradingView fib: 0 = импульс басы, 1 = аяғы, 1.414–1.618 = аяқтан кейінгі проекция) зерттеуі.
// Аяқ (A→B) zigzag-пен нақты уақытта расталады; зона = [k, k+0.204]·L (L = |B−A|), импульс бағытымен B-дан әрі.
// Екі әрекет: FADE — зонаның жақын шетіне тигенде кері бағытқа (стоп зонаның арғы шетінен кейін, тейк B-ға қарай 0.414L);
//             CONT — «закрепление»: шам зонаның арғы шетінен тыс ЖАБЫЛҒАННАН кейін импульс бағытымен (стоп зона шетіне оралса, тейк +1.0L ≈ 2.414).
// Бақылау: k = 1.2…2.6 (ені сол). Контекст: үлкен ТФ-тың 1.414–1.618 зонасымен беттесу, күндік тренд (EMA50/200).
// Қолдану: node tests/research_fx.js [dataDir] [bps=6] [tfs=15m,1h,4h,1d]   env: SYMS_A, SYMS_B, MINLEG (ATR, 4)
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), M = require('../js/models.js');
const dir = process.argv[2] || 'data', bps = Number(process.argv[3] || 6), TFS = (process.argv[4] || '15m,1h,4h,1d').split(',');
const SA = (process.env.SYMS_A || 'BTCUSDT,ETHUSDT').split(','), SB = (process.env.SYMS_B || 'SOLUSDT,BNBUSDT').split(',');
const MINLEG = Number(process.env.MINLEG || 4), K = 3, W = 120, H = 100, WZ = 0.204, FADE_T = 0.414, CONT_T = 1.0, BUF = 0.15;
const KS = [1.2, 1.414, 1.6, 1.8, 2.0, 2.2, 2.6], BIG = { '15m': '1h', '1h': '4h', '4h': '1d' }, DUR = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
const load = (s, tf) => { const f = path.join(dir, `${s}_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };
const cache = {}; const get = (s, tf) => (cache[s + tf] = cache[s + tf] || load(s, tf));

const uf = (b, d, A, L) => d > 0 ? (b.high - A) / L : (A - b.low) / L;
const ub = (b, d, A, L) => d > 0 ? (b.low - A) / L : (A - b.high) / L;
const uc = (b, d, A, L) => d > 0 ? (b.close - A) / L : (A - b.close) / L;
const uo = (b, d, A, L) => d > 0 ? (b.open - A) / L : (A - b.open) / L;

/* zigzag аяқтар: B расталған сәтте (ci) белгілі */
function legs(c, atr) {
  const sw = M.swings(c, K), out = [], piv = [];
  for (let ci = 0; ci < c.length; ci++) for (const [kind, idx, p] of (sw[ci] || [])) {
    const s = { kind, idx, p, ci }, last = piv[piv.length - 1];
    let A = null;
    if (!last) { piv.push(s); continue; }
    if (last.kind !== kind) { A = last; piv.push(s); }
    else if (kind === 'H' ? p > last.p : p < last.p) { piv[piv.length - 1] = s; A = piv[piv.length - 2] || null; }
    if (!A) continue;
    const a = atr[ci], L = Math.abs(s.p - A.p);
    if (a > 0 && L >= MINLEG * a) out.push({ A: A.p, B: s.p, aIdx: A.idx, bIdx: s.idx, ci, d: s.p > A.p ? 1 : -1, L, la: L / a });
  }
  return out;
}

/* бір аяқ × бір k: зонаға жанасу, FADE, ACC/REV, CONT */
function event(c, atr, g, k) {
  const { A, d, L } = g, n = c.length;
  let t = -1;
  for (let j = g.ci + 1; j < Math.min(n, g.ci + 1 + W); j++) {
    if (ub(c[j], d, A, L) <= 0) return null;
    if (uf(c[j], d, A, L) >= k) { t = j; break; }
  }
  if (t < 0 || t + H >= n) return null;
  const a = atr[t]; if (!(a > 0)) return null;
  const price = A + d * k * L, cost = riskU => 2 * bps / 1e4 * price / (riskU * L);
  // FADE
  const rf = WZ + BUF * a / L, slu = k + WZ + BUF * a / L, tpu = k - FADE_T;
  let fr = null;
  for (let j = t; j <= t + H; j++) {
    if (uf(c[j], d, A, L) >= slu) { fr = -1; break; }
    if (j > t && ub(c[j], d, A, L) <= tpu) { fr = FADE_T / rf; break; }
  }
  if (fr === null) fr = (k - uc(c[t + H], d, A, L)) / rf;
  const fade = { r: fr, net: fr - cost(rf) };
  // REV / ACC
  let rev = 'TO', jA = -1;
  for (let j = t; j <= t + H; j++) {
    if (uc(c[j], d, A, L) >= k + WZ) { rev = 'ACC'; jA = j; break; }
    if (ub(c[j], d, A, L) <= tpu) { rev = 'REV'; break; }
  }
  // CONT
  let cont = null;
  if (jA >= 0 && jA + 1 + H < n) {
    const u0 = uo(c[jA + 1], d, A, L), sl = k - BUF * a / L, tp = k + CONT_T;
    if (u0 < tp && u0 > sl) {
      const risk = u0 - sl, rew = tp - u0, pr = A + d * u0 * L;
      let r = null;
      for (let j = jA + 1; j <= jA + 1 + H; j++) {
        if (ub(c[j], d, A, L) <= sl) { r = -1; break; }
        if (uf(c[j], d, A, L) >= tp) { r = rew / risk; break; }
      }
      if (r === null) r = (uc(c[jA + 1 + H], d, A, L) - u0) / risk;
      cont = { r, net: r - 2 * bps / 1e4 * pr / (risk * L), win: r > 0 };
    }
  }
  return { k, t, time: c[t].time, d, rev, fade, cont, la: g.la };
}

/* күндік тренд (алдыңғы жабылған күн бойынша) */
function trendFn(sym) {
  const dc = get(sym, '1d'); if (!dc) return () => 0;
  const cl = dc.map(x => x.close), ema = n => { const k = 2 / (n + 1); let p = cl[0]; return cl.map(v => (p = v * k + p * (1 - k))); };
  const e50 = ema(50), e200 = ema(200), tr = cl.map((v, i) => i < 200 ? 0 : (v > e50[i] && e50[i] > e200[i] ? 1 : v < e50[i] && e50[i] < e200[i] ? -1 : 0));
  return ts => { let lo = 0, hi = dc.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (dc[m].time + 86400 <= ts) { r = m; lo = m + 1; } else hi = m - 1; } return r < 0 ? 0 : tr[r]; };
}

/* үлкен ТФ-тың белсенді 1.414–1.618 зоналары */
function bigZones(sym, tf) {
  const c = get(sym, tf); if (!c) return [];
  const atr = E.atrSeries(c, 14), out = [];
  for (const g of legs(c, atr)) {
    const { A, d, L } = g; let tEnd = c[Math.min(c.length - 1, g.ci + W)].time + DUR[tf];
    for (let j = g.ci + 1; j < Math.min(c.length, g.ci + 1 + W); j++) { if (ub(c[j], d, A, L) <= 0 || uc(c[j], d, A, L) >= 1.414 + WZ) { tEnd = c[j].time; break; } }
    const p1 = A + d * 1.414 * L, p2 = A + d * (1.414 + WZ) * L;
    out.push({ d, lo: Math.min(p1, p2), hi: Math.max(p1, p2), t0: c[g.ci].time + DUR[tf], t1: tEnd });
  }
  return out;
}

const ev = [];
for (const tf of TFS) {
  for (const [grp, syms] of [['A', SA], ['B', SB]]) for (const sym of syms) {
    const c = get(sym, tf); if (!c) continue;
    const atr = E.atrSeries(c, 14), tr = trendFn(sym), bz = BIG[tf] ? bigZones(sym, BIG[tf]) : [];
    for (const g of legs(c, atr)) for (const k of KS) {
      const e = event(c, atr, g, k); if (!e) continue;
      const p1 = g.A + g.d * 1.414 * g.L, p2 = g.A + g.d * (1.414 + WZ) * g.L, lo = Math.min(p1, p2), hi = Math.max(p1, p2);
      e.big = bz.some(z => z.d === g.d && z.t0 <= e.time && z.t1 >= e.time && z.lo <= hi && z.hi >= lo);
      const T = tr(e.time); e.fadeTr = T === 0 ? 'flat' : (-g.d === T ? 'with' : 'against'); e.contTr = T === 0 ? 'flat' : (g.d === T ? 'with' : 'against');
      e.tf = tf; e.grp = grp; e.sym = sym; ev.push(e);
    }
  }
}

const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
function st(a) { const n = a.length; if (n < 2) return null; const m = mean(a), sd = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1)); return { n, m, ci: 1.96 * sd / Math.sqrt(n) }; }
const sg = v => (v >= 0 ? '+' : '') + v.toFixed(3), pc = (a, f) => a.length ? (a.filter(f).length / a.length * 100).toFixed(0).padStart(3) + '%' : '  – ';
function row(set) {
  if (set.length < 15) return `n=${set.length} (аз)`;
  const acc = set.filter(e => e.rev === 'ACC'), co = acc.map(e => e.cont).filter(Boolean), f = st(set.map(e => e.fade.net)), cs = co.length >= 5 ? st(co.map(x => x.net)) : null;
  return `n=${String(set.length).padEnd(5)} REV ${pc(set, e => e.rev === 'REV')} ACC ${pc(set, e => e.rev === 'ACC')} | FADE net ${sg(f.m)}±${f.ci.toFixed(2)} | CONT(n${co.length}) win ${pc(co, x => x.win)} net ${cs ? sg(cs.m) + '±' + cs.ci.toFixed(2) : '–'}`;
}
console.log(`Импульс-экстенш зонасы [k, k+${WZ}]·L; аяқ ≥ ${MINLEG} ATR; комиссия ${bps} bps/жақ. REV = B-ға қарай 0.414L қайту, ACC = шам зонаның арғы шетінен тыс жабылды.`);
console.log('FADE: зона шетіне лимитпен кері бағытқа (R-да, net); CONT: закрепление кейін импульс бағытымен (тейк +1.0L ≈ 2.414). Бақылау: k=1.414 басқа k-лармен салыстырылады.\n');
for (const tf of TFS) {
  const E_ = ev.filter(e => e.tf === tf); if (!E_.length) continue;
  const A = E_.filter(e => e.grp === 'A').sort((x, y) => x.time - y.time), cut = A.length ? A[A.length >> 1].time : 0;
  console.log(`\n################ ТФ ${tf} (бөліну ${new Date(cut * 1000).toISOString().slice(0, 10)}) ################`);
  for (const k of KS) {
    const q = E_.filter(e => e.k === k), mk = k === 1.414 ? '  ◀ 141–161' : '';
    console.log(` k=${k.toFixed(3)}${mk}\n   D ${row(q.filter(e => e.grp === 'A' && e.time < cut))}\n   H ${row(q.filter(e => e.grp === 'A' && e.time >= cut))}\n   B ${row(q.filter(e => e.grp === 'B'))}`);
  }
  const z = E_.filter(e => e.k === 1.414);
  console.log(` -- k=1.414 контекст (D+H = BTC/ETH бүкіл | B = SOL/BNB)`);
  const ctxs = [['үлкен ТФ зонасымен БЕТТЕСТІ', e => e.big], ['беттеспеді', e => !e.big], ['FADE: күндік тренд бағытымен', e => e.fadeTr === 'with'], ['FADE: тренд қарсы', e => e.fadeTr === 'against'], ['аяқ <6 ATR', e => e.la < 6], ['аяқ 6–12 ATR', e => e.la >= 6 && e.la < 12], ['аяқ ≥12 ATR', e => e.la >= 12]];
  for (const [lab, f] of ctxs) console.log(`   ${lab.padEnd(30)} AB ${row(z.filter(e => e.grp === 'A' && f(e)))}\n   ${''.padEnd(30)} B  ${row(z.filter(e => e.grp === 'B' && f(e)))}`);
  console.log(`   CONT: тренд бағытымен / қарсы (A+B)`);
  for (const [lab, f] of [['with', e => e.contTr === 'with'], ['against', e => e.contTr === 'against']]) {
    const g = z.filter(f).filter(e => e.rev === 'ACC' && e.cont), s = st(g.map(e => e.cont.net));
    console.log(`     ${lab.padEnd(8)} n=${g.length} win ${pc(g, e => e.cont.win)} net ${s ? sg(s.m) + '±' + s.ci.toFixed(2) : '–'}`);
  }
  const both = z.filter(e => e.big && e.fadeTr !== 'against');
  console.log(`   КОМБО (үлкен ТФ беттесу + FADE тренд қарсы емес): A ${row(both.filter(e => e.grp === 'A'))}\n                                                  B ${row(both.filter(e => e.grp === 'B'))}`);
}

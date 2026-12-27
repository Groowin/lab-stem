// Forward-тест журналы: жаңа сетаптарды пайда болған сәтте жазады, кейін нәтижесін жаңартады.
// Қолдану: node tools/forward.js <dataDir> <logFile>
// Тек жаңа (соңғы 2 шамдағы) және әлі толмаған сетаптар жазылады, сондықтан нәтиже алдын ала белгісіз.
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), C = require('../js/confluence.js'), FX = require('../js/fxc.js'), RISK = require('./risk.js');
const BR = require('../js/brain.js'), X = require('../js/exits.js'), CRT = require('../js/crt.js'), TR = require('../js/trend.js'), IM = require('../js/impulse.js');
const SEC = { '1h': 3600, '4h': 14400, '1d': 86400 };

/** Бір серия (символ+ТФ) үшін журналды жаңартады. c — жабылған шамдар. */
const APLUS = { label: 'A+', tf: '4h', opts: { rr: 2, minScore: 0, slBuf: 0.3 }, ok: t => t.model === 'snr' && t.tags.includes('Bias') && t.tags.includes('Liq') };
// 141–161 үміткері: зерттеуде 4h/1d-та ғана әлсіз оң (n аз), сондықтан нақты уақытта бақыланады. Тек Fib 141–161 моделі, RR 3, стоп +0.5 ATR.
const FZ = { label: 'FZ', tf: '4h', opts: { rr: 3, minScore: 0, slBuf: 0.5, perModel: true }, ok: t => t.model === 'fz' };
const SPECIAL = ['A+', 'FZ', 'FXC', 'AI', 'IMP'];
const BASE = { label: null, opts: { rr: 'auto', minScore: 0 }, ok: () => true };

function step(log, sym, tf, c, now, cfg) {
  cfg = cfg || BASE;
  const byKey = new Map(log.items.map(x => [x.key, x]));
  const n = c.length; let added = 0, updated = 0;
  if (n < 500) return { added, updated };
  const res = C.detect(c, cfg.opts);
  const all = res.trades.concat(res.pending).filter(cfg.ok);
  const lab = t => cfg.label || t.model;
  const found = new Set();
  for (const t of all) {
    const k = `${sym}|${tf}|${c[t.createdIdx].time}|${t.dir}|${lab(t)}`; found.add(k);
    let it = byKey.get(k);
    if (!it) {
      const fresh = t.createdIdx >= n - 2 && (t.fillIdx === null || t.fillIdx >= n - 1) && (t.exitIdx === null || t.exitIdx >= n - 1);
      if (!fresh) continue;
      it = { key: k, symbol: sym, tf, model: lab(t), dir: t.dir, created: c[t.createdIdx].time, seen_at: now, entry: t.entry, sl: t.sl, tp: t.tp, rr: +t.rr.toFixed(2),
        risk_pct: +(t.risk / t.entry).toFixed(5), score: t.conf, tags: t.tags, status: 'pending', r: null, filled: null, closed: null };
      log.items.push(it); byKey.set(k, it); added++;
    }
    if (['win', 'loss', 'timeout', 'cancelled'].includes(it.status)) continue;
    const before = it.status;
    if (t.status === 'pending') it.status = 'pending';
    else {
      it.filled = c[t.fillIdx].time;
      if (t.status === 'open') it.status = 'open';
      else { it.status = t.status; it.r = +t.r.toFixed(3); it.closed = c[t.exitIdx].time; }
    }
    if (it.status !== before) updated++;
  }
  for (const it of log.items) {            // сетап енді жоқ және ордер мерзімі өтті → толмады
    if (it.symbol !== sym || it.tf !== tf || it.status !== 'pending' || found.has(it.key) || (cfg.label ? it.model !== cfg.label : SPECIAL.includes(it.model))) continue;
    if ((c[n - 1].time - it.created) / SEC[tf] > 50) { it.status = 'cancelled'; updated++; }
  }
  return { added, updated };
}

/* FXC үміткері: закрепление-жалғасу (js/fxc.js), күндік тренд бағытымен, 4h және 1d, 10 монета.
   Жаңа сетап — закрепление шамы жабылған соң (соңғы 2 шам). Кіру = келесі шам ашылуы, SL/TP сетап пайда болған сәтте бекітіледі.
   Ашық/күтудегі сетаптар бекітілген деңгейлермен resolve() арқылы қайта бағаланады (аяқтар өзгерсе де деңгейлер өзгермейді). */
function stepFxc(log, sym, tf, c, trend, now) {
  const n = c.length; let added = 0, updated = 0;
  if (n < 250) return { added, updated };
  const byKey = new Map(log.items.map(x => [x.key, x]));
  const dist = (a, b) => Math.abs(a - b) / a;
  for (const s of FX.find(c, E.atrSeries(c, 14), trend)) {
    if (s.jA < n - 2) continue;                       // тек жаңа сетаптар (алдын ала белгісіз нәтиже)
    const dir = s.d > 0 ? 'long' : 'short', k = `${sym}|${tf}|${c[s.jA].time}|${dir}|FXC`;
    if (byKey.has(k)) continue;
    const ref = c[s.jA].close;
    const it = { key: k, symbol: sym, tf, model: 'FXC', dir, created: c[s.jA].time, seen_at: now, entry: null, sl: s.sl, tp: s.tp, rr: +(s.rr || 0).toFixed(2),
      risk_pct: +dist(ref, s.sl).toFixed(5), score: null, tags: ['Trend', 'Hold'], status: 'pending', r: null, filled: null, closed: null };
    log.items.push(it); byKey.set(k, it); added++;
  }
  for (const it of log.items) {
    if (it.model !== 'FXC' || it.symbol !== sym || it.tf !== tf || (it.status !== 'pending' && it.status !== 'open')) continue;
    const r = FX.resolve(c, { d: it.dir === 'long' ? 1 : -1, created: it.created, sl: it.sl, tp: it.tp }), before = it.status + '|' + it.r;
    if (r.status === 'cancelled') it.status = 'cancelled';
    else if (r.status !== 'pending') {
      it.entry = r.entry; it.rr = +r.rr.toFixed(2); it.risk_pct = +dist(r.entry, it.sl).toFixed(5); it.filled = c[r.entryIdx].time;
      if (r.status === 'open') it.status = 'open';
      else { it.status = r.status; it.r = +r.r.toFixed(3); it.closed = c[r.exitIdx].time; }
    }
    if (it.status + '|' + it.r !== before) updated++;
  }
  return { added, updated };
}

/* ИМПУЛЬС — негізгі сетап (js/impulse.js), тек 4h, барлық күндік деректі монета. Стоп сетап пайда болған сәтте бекітіледі, тейк жоқ (tp = null),
   48 шамнан кейін жабылады. Бір монетада бір позиция: журналда ашық/күтудегі IMP болса, жаңасы жазылмайды. */
function stepImp(log, sym, c, trend, now) {
  const n = c.length, tf = '4h'; let added = 0, updated = 0;
  if (n < 250) return { added, updated };
  const mine = log.items.filter(x => x.model === 'IMP' && x.symbol === sym);
  for (const it of mine) {
    if (it.status !== 'pending' && it.status !== 'open') continue;
    const i = c.findIndex(b => b.time === it.created); if (i < 0) continue;
    const d = it.dir === 'long' ? 1 : -1, r = IM.resolve(c, i, d, it.sl, it.hold), before = it.status;
    it.status = r.status;
    if (r.fill !== null) { it.entry = r.entry; it.filled = c[r.fill].time; it.risk_pct = +(Math.abs(r.entry - it.sl) / r.entry).toFixed(5); }
    if (r.r !== null) { it.r = +r.r.toFixed(3); it.closed = c[r.ex].time; }
    if (it.status !== before) updated++;
  }
  for (const s of IM.signals(c, E.atrSeries(c, 14), trend)) {
    if (s.i < n - 2) continue;                        // тек жаңа сигнал
    const t = c[s.i].time, dir = s.d > 0 ? 'long' : 'short', key = `${sym}|${tf}|${t}|${dir}|IMP`;
    if (mine.some(x => x.key === key || x.status === 'pending' || x.status === 'open' || (x.closed !== null && x.closed >= t))) continue;
    const r = IM.resolve(c, s.i, s.d, s.sl), it = { key, symbol: sym, tf, model: 'IMP', dir, created: t, seen_at: now, entry: r.fill !== null ? r.entry : null, sl: s.sl, tp: null, hold: IM.CFG.hold, rr: null,
      risk_pct: +(Math.abs(s.ref - s.sl) / s.ref).toFixed(5), score: null, tags: ['Impulse', 'Hold', 'Trend'], status: r.status, r: r.r === null ? null : +r.r.toFixed(3),
      filled: r.fill !== null ? c[r.fill].time : null, closed: r.ex !== null ? c[r.ex].time : null };
    log.items.push(it); mine.push(it); added++;
  }
  return { added, updated };
}

/* AI (brain.js): тек A+/A сыныпты ЖАҢА сетаптар жазылады. Деңгейлер (кіру/лимит, SL, TP, TP1) сетап пайда болған сәтте бекітіледі,
   кейін resolveFixed() арқылы сол деңгейлермен бағаланады (AI кейін ойын өзгертсе де журнал өзгермейді). */
function resolveFixed(c, it) {
  const n = c.length; let i = -1, lo = 0, hi = n - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (c[m].time === it.created) { i = m; break; } if (c[m].time < it.created) lo = m + 1; else hi = m - 1; }
  if (i < 0 || i + 1 >= n) return { status: 'pending' };
  const d = it.dir === 'long' ? 1 : -1;
  if (it.tp1) {                                             // CRT: 50% TP1-де, қалғаны BE / TP2
    const end = Math.min(n - 1, i + 1 + it.hold), s = CRT.simulate(c, i + 1, end, d, c[i + 1].open, it.sl, it.tp1, it.tp);
    let ex = null; for (let j = i + 1; j <= end; j++) { const b = c[j]; if (d > 0 ? b.low <= it.sl || b.high >= it.tp : b.high >= it.sl || b.low <= it.tp) { ex = j; break; } }
    if (ex === null && i + 1 + it.hold > n - 1) return { status: 'open', entry: c[i + 1].open, filled: c[i + 1].time };
    return { status: s.C > 0.05 ? 'win' : s.C < -0.05 ? 'loss' : 'timeout', r: s.C, entry: c[i + 1].open, filled: c[i + 1].time, closed: c[ex !== null ? ex : end].time };
  }
  const p = X.play(c, { i, dir: d, entry: it.limit, valid: it.valid || 1 }, it.sl, it.tp, it.hold);
  if (!p) {
    if (it.limit !== null && i + (it.valid || 1) >= n - 1) return { status: 'pending' };
    return { status: 'cancelled' };
  }
  const out = { status: p.status, entry: p.entry, filled: c[p.fill].time };
  if (typeof p.r === 'number') { out.r = p.r; out.closed = c[p.ex].time; }
  return out;
}
function stepAI(log, sym, tf, c, ref, daily, now) {
  const n = c.length; let added = 0, updated = 0;
  if (n < 600) return { added, updated };
  const res = BR.analyze(c, { ref, daily, bps: 6 }), byKey = new Map(log.items.map(x => [x.key, x]));
  for (const s of res.setups) {
    if (s.i < n - 2 || (s.grade !== 'A+' && s.grade !== 'A') || s.model === 'imp') continue;   // импульс өз журналында (IMP)
    if (s.status !== 'pending' && !(s.status === 'open' && s.fillIdx >= n - 1)) continue;
    const dir = s.dir > 0 ? 'long' : 'short', k = `${sym}|${tf}|${c[s.i].time}|${dir}|AI:${s.model}`;
    if (byKey.has(k)) continue;
    const it = { key: k, symbol: sym, tf, model: 'AI', sub: s.model, grade: s.grade, dir, created: c[s.i].time, seen_at: now, entry: null, limit: s.isLimit ? s.entry : null,
      valid: s.valid, hold: s.hold, sl: s.sl, tp: s.tp, tp1: s.tp1, rr: +s.rrEff.toFixed(2),
      risk_pct: +(Math.abs(s.px - s.sl) / s.px).toFixed(5), p: +s.p.toFixed(3), ev: +s.ev.toFixed(3), score: s.tags.length, tags: s.tags, status: 'pending', r: null, filled: null, closed: null };
    log.items.push(it); byKey.set(k, it); added++;
  }
  for (const it of log.items) {
    if (it.model !== 'AI' || it.symbol !== sym || it.tf !== tf || (it.status !== 'pending' && it.status !== 'open')) continue;
    const r = resolveFixed(c, it), before = it.status + '|' + it.r;
    it.status = r.status;
    if (r.entry !== undefined) { it.entry = r.entry; it.filled = r.filled; }
    if (typeof r.r === 'number') { it.r = +r.r.toFixed(3); it.closed = r.closed; }
    if (it.status + '|' + it.r !== before) updated++;
  }
  return { added, updated };
}

/* 10 монеталық тренд портфелі (trend.js), vol-targeting. Әр жаңа жабылған күн: кешегі салмақтармен нақты қайтарым есептеледі,
   содан соң бүгінгі жабылған күнге дейінгі деректен ертеңгі салмақтар бекітіледі. Тек алдағы күндер есептеледі (forward). */
function stepTrend(log, series, bps) {
  bps = bps === undefined ? 10 : bps;
  const syms = Object.keys(series).filter(s => series[s] && series[s].length >= 250); if (!syms.length) return 0;
  const lastDay = Math.min(...syms.map(s => series[s][series[s].length - 1].time));
  const T = log.trend = log.trend || { started: null, equity: 1, days: [], w: null, asof: null };
  let added = 0;
  if (T.w && T.asof !== null) {
    const days = [...new Set(syms.flatMap(s => series[s].filter(b => b.time > T.asof && b.time <= lastDay).map(b => b.time)))].sort((a, b) => a - b);
    for (const d of days) {
      let r = 0;
      for (const s of Object.keys(T.w)) {
        const c = series[s]; if (!c) continue; const j = c.findIndex(b => b.time === d); if (j < 1) continue;
        r += T.w[s] * (c[j].close / c[j - 1].close - 1);
      }
      T.equity *= 1 + r; T.days.push({ t: d, r: +r.toFixed(6), eq: +T.equity.toFixed(6) }); T.asof = d; added++;
    }
  }
  if (T.asof === null || T.asof < lastDay) T.asof = lastDay;
  const cut = {}; syms.forEach(s => { cut[s] = series[s].filter(b => b.time <= lastDay); });
  const pf = TR.portfolio(cut, { bps }), w = {};
  Object.keys(pf.weights).forEach(s => { w[s] = +pf.weights[s].w.toFixed(4); });
  if (T.w) { let turn = 0; new Set([...Object.keys(w), ...Object.keys(T.w)]).forEach(s => { turn += Math.abs((w[s] || 0) - (T.w[s] || 0)); }); if (turn > 0 && added) { T.equity *= 1 - turn * bps / 1e4; } }
  if (!T.started) T.started = new Date(lastDay * 1000).toISOString().slice(0, 10);
  T.w = w; T.backtest = pf.metrics; T.exposure = +Object.values(w).reduce((a, b) => a + b, 0).toFixed(3);
  return added;
}

function main() {
  const dir = process.argv[2] || 'data', file = process.argv[3] || 'data/forward_log.json';
  const log = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 1, started: new Date().toISOString(), items: [] };
  const syms = [...new Set(fs.readdirSync(dir).filter(f => /_1h\.json$/.test(f)).map(f => f.split('_')[0]))].sort();
  const now = new Date().toISOString();
  let added = 0, updated = 0;
  for (const tf of ['1h', '4h']) for (const sym of syms) {
    const f = path.join(dir, `${sym}_${tf}.json`); if (!fs.existsSync(f)) continue;
    const c = E.parseCandles(fs.readFileSync(f, 'utf8'));
    const cfgs = tf === APLUS.tf ? [BASE, APLUS, FZ] : [BASE];
    for (const cfg of cfgs) { const r = step(log, sym, tf, c, now, cfg); added += r.added; updated += r.updated; }
  }
  // FXC: күндік тренд + 4h/1d сетаптар (барлық күндік деректі монеталар)
  const fsyms = [...new Set(fs.readdirSync(dir).filter(f => /_1d\.json$/.test(f)).map(f => f.split('_')[0]))].sort();
  for (const sym of fsyms) {
    const fd = path.join(dir, `${sym}_1d.json`); if (!fs.existsSync(fd)) continue;
    const daily = E.parseCandles(fs.readFileSync(fd, 'utf8')), trend = FX.dailyTrend(daily);
    for (const tf of ['4h', '1d']) {
      const f = path.join(dir, `${sym}_${tf}.json`); if (!fs.existsSync(f)) continue;
      const c = tf === '1d' ? daily : E.parseCandles(fs.readFileSync(f, 'utf8')), r = stepFxc(log, sym, tf, c, trend, now); added += r.added; updated += r.updated;
      if (tf === '4h') { const q = stepImp(log, sym, c, trend, now); added += q.added; updated += q.updated; }
    }
  }
  // AI: BTC/ETH (SMT жұбымен), 1h және 4h
  for (const tf of ['1h', '4h']) for (const sym of ['BTCUSDT', 'ETHUSDT']) {
    const f = path.join(dir, `${sym}_${tf}.json`), fr = path.join(dir, `${sym === 'BTCUSDT' ? 'ETHUSDT' : 'BTCUSDT'}_${tf}.json`), fd = path.join(dir, `${sym}_1d.json`);
    if (!fs.existsSync(f)) continue;
    const rd = p => fs.existsSync(p) ? E.parseCandles(fs.readFileSync(p, 'utf8')) : null;
    try { const r = stepAI(log, sym, tf, rd(f), rd(fr), rd(fd), now); added += r.added; updated += r.updated; } catch (e) { console.log('AI қатесі', sym, tf, e.message); }
  }
  // тренд портфелі (10 монета, күндік)
  const ser = {}; for (const sym of fsyms) { const fd = path.join(dir, `${sym}_1d.json`); if (fs.existsSync(fd)) ser[sym] = E.parseCandles(fs.readFileSync(fd, 'utf8')); }
  const td = stepTrend(log, ser);
  log.portfolio = RISK.evaluate(log.items);       // портфель ережесі: бір нарық қозғалысынан шыққан сетаптар лимитпен алынады
  log.updated = now;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(log));
  const cnt = s => log.items.filter(x => x.status === s).length;
  console.log(`Тренд портфелі: +${td} күн, equity ${(log.trend && log.trend.equity || 1).toFixed(4)}`);
  console.log(`Forward: +${added} жаңа, ${updated} жаңарды. Барлығы ${log.items.length} (pending ${cnt('pending')}, open ${cnt('open')}, win ${cnt('win')}, loss ${cnt('loss')}, timeout ${cnt('timeout')}, cancelled ${cnt('cancelled')})`);
}
if (require.main === module) main();
module.exports = { step, stepFxc, stepImp, stepAI, stepTrend, resolveFixed, APLUS, BASE, FZ };

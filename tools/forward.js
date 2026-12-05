// Forward-тест журналы: жаңа сетаптарды пайда болған сәтте жазады, кейін нәтижесін жаңартады.
// Қолдану: node tools/forward.js <dataDir> <logFile>
// Тек жаңа (соңғы 2 шамдағы) және әлі толмаған сетаптар жазылады, сондықтан нәтиже алдын ала белгісіз.
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), C = require('../js/confluence.js'), FX = require('../js/fxc.js'), RISK = require('./risk.js');
const SEC = { '1h': 3600, '4h': 14400, '1d': 86400 };

/** Бір серия (символ+ТФ) үшін журналды жаңартады. c — жабылған шамдар. */
const APLUS = { label: 'A+', tf: '4h', opts: { rr: 2, minScore: 0, slBuf: 0.3 }, ok: t => t.model === 'snr' && t.tags.includes('Bias') && t.tags.includes('Liq') };
// 141–161 үміткері: зерттеуде 4h/1d-та ғана әлсіз оң (n аз), сондықтан нақты уақытта бақыланады. Тек Fib 141–161 моделі, RR 3, стоп +0.5 ATR.
const FZ = { label: 'FZ', tf: '4h', opts: { rr: 3, minScore: 0, slBuf: 0.5, perModel: true }, ok: t => t.model === 'fz' };
const SPECIAL = ['A+', 'FZ', 'FXC'];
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
      const r = stepFxc(log, sym, tf, tf === '1d' ? daily : E.parseCandles(fs.readFileSync(f, 'utf8')), trend, now); added += r.added; updated += r.updated;
    }
  }
  log.portfolio = RISK.evaluate(log.items);       // портфель ережесі: бір нарық қозғалысынан шыққан сетаптар лимитпен алынады
  log.updated = now;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(log));
  const cnt = s => log.items.filter(x => x.status === s).length;
  console.log(`Forward: +${added} жаңа, ${updated} жаңарды. Барлығы ${log.items.length} (pending ${cnt('pending')}, open ${cnt('open')}, win ${cnt('win')}, loss ${cnt('loss')}, timeout ${cnt('timeout')}, cancelled ${cnt('cancelled')})`);
}
if (require.main === module) main();
module.exports = { step, stepFxc, APLUS, BASE, FZ };

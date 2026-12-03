// ML үшін мәмілелерді CSV-ге шығарады (сигнал сәтіндегі белгілер + нәтиже). Қолдану: node tests/export_trades.js [dataDir] [out.csv] [rr=2] [slBuf=0.3] [tfs=1h,4h]
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), C = require('../js/confluence.js');
const dir = process.argv[2] || 'data', out = process.argv[3] || 'trades.csv', rrArg = process.argv[4] || '2', slBuf = Number(process.argv[5] || 0.3), TFS = (process.argv[6] || '1h,4h').split(',');
const rr = rrArg === 'auto' ? 'auto' : Number(rrArg), bps = 6;
const A = (process.env.SYMS_A || 'BTCUSDT,ETHUSDT').split(','), B = (process.env.SYMS_B || 'SOLUSDT,BNBUSDT').split(',');
const REF = {}; REF[A[0]] = A[1]; REF[A[1]] = A[0]; B.forEach(s => REF[s] = A[0]);
const MODELS = ['ict', 'ifvg', 'ob', 'turtle', 'bpr', 'sb', 'snr', 'choch', 'bos', 'fz', 'disp', 'engulf'];
const load = (s, tf) => { const f = path.join(dir, `${s}_${tf}.json`); return fs.existsSync(f) ? E.parseCandles(fs.readFileSync(f, 'utf8')) : null; };
const head = ['grp', 'sym', 'tf', 'time', 'model', 'dir', 'rr', 'risk_atr', 'risk_pct', 'hour', 'dow', 'ret20', 'ret100', 'atr_pct'].concat(C.TAGS.map(g => 't_' + g), ['r', 'net']);
const rows = [head.join(',')];
for (const [grp, syms] of [['A', A], ['B', B]]) for (const tf of TFS) for (const s of syms) {
  const c = load(s, tf); if (!c) continue; const ref = REF[s] ? load(REF[s], tf) : null;
  for (const t of C.detect(c, { rr, minScore: 0, slBuf, perModel: true, ref: ref || undefined }).trades) {
    if (t.status === 'open' || typeof t.r !== 'number') continue;
    const i = t.createdIdx, tm = c[t.fillIdx].time, p = c[i].close, d = new Date(c[i].time * 1000);
    const ret = k => i >= k ? (p / c[i - k].close - 1) * 100 * (t.dir === 'long' ? 1 : -1) : 0;   // сигнал бағытына қарай өткен қозғалыс
    const net = t.r - 2 * bps / 1e4 / (t.risk / t.entry);
    rows.push([grp, s, tf, tm, t.model, t.dir === 'long' ? 1 : -1, t.rr.toFixed(3), (t.risk / t.atrAt).toFixed(3), (t.risk / t.entry * 100).toFixed(4), d.getUTCHours(), d.getUTCDay(), ret(20).toFixed(3), ret(100).toFixed(3), (t.atrAt / p * 100).toFixed(4)]
      .concat(C.TAGS.map(g => t.tags.includes(g) ? 1 : 0), [t.r.toFixed(3), net.toFixed(4)]).join(','));
  }
}
fs.writeFileSync(out, rows.join('\n')); console.log(`${rows.length - 1} мәміле → ${out}`);

/* Тәуекел қабаты: forward-сетаптар бір портфель ережесімен сүзіледі (алдын ала бекітілген, нәтижеге қарап түзетілмейді).
   Ережелер: әр мәміле = risk (0.5%) капитал; бір мезгілде ашық/күтудегі ≤ maxOpen (4); бір бағытта ≤ maxSide (3);
   эквити шыңынан ddPause (6%) түссе — pauseDays (14) күн жаңа сетап алынбайды, шың қайта есептеледі.
   Бір нарық қозғалысынан шыққан 11 сигнал → ең көбі 3 алынады. Нәтиже: item.taken (true/false), item.skip (cap|side|dd), log.portfolio.
   Тек сүзілетін модельдер (A+, FZ, FXC). Look-ahead жоқ: шешім сетап created сәтіндегі жабылған мәмілелерге ғана қарайды. */
const CFG = { models: ['A+', 'FZ', 'FXC'], risk: 0.005, maxOpen: 4, maxSide: 3, ddPause: 0.06, pauseDays: 14, bps: 12 };
const done = x => x.status === 'win' || x.status === 'loss' || x.status === 'timeout';
const netR = (x, cfg) => x.r - (cfg.bps / 1e4) / x.risk_pct;

function evaluate(items, cfg) {
  cfg = Object.assign({}, CFG, cfg || {});
  const cand = items.filter(x => cfg.models.includes(x.model)).sort((a, b) => a.created - b.created || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  cand.forEach(x => { delete x.taken; delete x.skip; });
  const taken = [], skips = { cap: 0, side: 0, dd: 0 };
  // эквити/пауза күйі t сәтіне дейінгі жабылған алынған мәмілелер бойынша
  function equityAt(t) {
    let eq = 1, peak = 1, pauseUntil = -Infinity, maxdd = 0;
    taken.filter(y => done(y) && y.closed !== null && y.closed <= t).sort((a, b) => a.closed - b.closed).forEach(y => {
      eq *= 1 + cfg.risk * netR(y, cfg); if (eq > peak) peak = eq;
      maxdd = Math.min(maxdd, eq / peak - 1);
      if (eq <= peak * (1 - cfg.ddPause)) { pauseUntil = y.closed + cfg.pauseDays * 86400; peak = eq; }
    });
    return { eq, maxdd, pauseUntil };
  }
  for (const x of cand) {
    if (x.status === 'cancelled') { x.taken = false; x.skip = 'cancelled'; continue; }
    const t = x.created, active = taken.filter(y => !(done(y) && y.closed !== null && y.closed <= t));
    if (t < equityAt(t).pauseUntil) { x.taken = false; x.skip = 'dd'; skips.dd++; continue; }
    if (active.length >= cfg.maxOpen) { x.taken = false; x.skip = 'cap'; skips.cap++; continue; }
    if (active.filter(y => y.dir === x.dir).length >= cfg.maxSide) { x.taken = false; x.skip = 'side'; skips.side++; continue; }
    x.taken = true; taken.push(x);
  }
  const fin = equityAt(Infinity), closed = taken.filter(done);
  return { cfg: { risk: cfg.risk, maxOpen: cfg.maxOpen, maxSide: cfg.maxSide, ddPause: cfg.ddPause, pauseDays: cfg.pauseDays, bps: cfg.bps },
    taken: taken.length, skipped: skips, closed: closed.length, wins: closed.filter(x => x.r > 0).length, equity: +fin.eq.toFixed(5), maxDD: +fin.maxdd.toFixed(5),
    openNow: taken.filter(x => !done(x)).length };
}
module.exports = { evaluate, CFG };

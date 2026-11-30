const E = require(require('path').join(__dirname,'../js/engine.js'));
const assert = require('assert');

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL:', m); } };

// 1) қарапайым нәтиже және инварианттар
for (const seed of [1, 7, 21, 99]) {
  for (const rr of [1.5, 2, 3]) {
    const c = E.makeDemoCandles({ seed, n: 1800 });
    const r = E.detectSignals(c, { rr });
    const st = E.computeStats(r.trades);
    if (rr === 2) console.log(`seed ${seed} rr ${rr}: trades ${r.trades.length}, missed ${r.missed.length}, pending ${r.pending.length}, winrate ${(st.winrate * 100).toFixed(0)}%, expectancy ${st.expectancy?.toFixed(2)}R, maxDD ${st.maxDD.toFixed(1)}R`);
    for (const t of r.trades) {
      const lg = t.dir === 'long';
      ok(lg ? t.sl < t.entry && t.entry < t.tp : t.tp < t.entry && t.entry < t.sl, `levels order seed ${seed} id ${t.id}`);
      ok(t.fillIdx > t.createdIdx, 'fill after creation');
      ok(t.createdIdx === t.mssIdx && t.mssIdx > t.sweepIdx, 'mss after sweep');
      ok(t.exitIdx === null ? t.status === 'open' : t.exitIdx >= t.fillIdx, 'exit order');
      if (t.status === 'win') ok(Math.abs(t.r - rr) < 1e-9, 'win r == rr');
      if (t.status === 'loss') ok(Math.abs(t.r + 1) < 1e-9, 'loss r == -1');
      ok(t.fvg.i1 <= t.mssIdx, 'fvg known at mss');
    }
    // бір уақытта бір ғана мәміле
    const cl = r.trades.filter(t => t.exitIdx !== null).sort((a, b) => a.fillIdx - b.fillIdx);
    for (let i = 1; i < cl.length; i++) ok(cl[i].fillIdx >= cl[i - 1].exitIdx, 'no overlap');
  }
}

// 2) look-ahead тесті: префикспен іске қосқанда, сол шамға дейін құрылған ордерлер бірдей болуы керек
{
  const c = E.makeDemoCandles({ seed: 7, n: 1800 });
  const full = E.detectSignals(c, { rr: 2 });
  const allFull = [...full.trades, ...full.missed, ...full.pending];
  let checked = 0;
  for (const cut of [600, 900, 1300, 1700]) {
    const part = E.detectSignals(c.slice(0, cut), { rr: 2 });
    const allPart = [...part.trades, ...part.missed, ...part.pending];
    const byCreated = new Map(allPart.map(t => [t.createdIdx, t]));
    for (const t of allFull) {
      if (t.createdIdx >= cut) continue;
      const p = byCreated.get(t.createdIdx);
      ok(!!p, `order created@${t.createdIdx} missing in prefix ${cut}`);
      if (p) {
        ok(p.dir === t.dir && Math.abs(p.entry - t.entry) < 1e-9 && Math.abs(p.sl - t.sl) < 1e-9 && Math.abs(p.tp - t.tp) < 1e-9 && p.score === t.score,
          `order created@${t.createdIdx} differs in prefix ${cut}`);
        checked++;
      }
    }
    // және префиксте артық ордер болмауы керек
    const setFull = new Set(allFull.map(t => t.createdIdx));
    for (const p of allPart) ok(setFull.has(p.createdIdx), `extra order in prefix ${cut}@${p.createdIdx}`);
  }
  console.log('look-ahead checks passed on', checked, 'orders');
}

// 3) парсер
{
  const c = E.makeDemoCandles({ seed: 3, n: 120 });
  const asJson = JSON.stringify(c);
  ok(E.parseCandles(asJson).length === 120, 'json objects');
  const raw = c.map(b => [b.time * 1000, String(b.open), String(b.high), String(b.low), String(b.close), String(b.volume)]);
  const p2 = E.parseCandles(JSON.stringify(raw));
  ok(p2.length === 120 && p2[0].time === c[0].time, 'binance raw arrays ms→s');
  const csv = 'time,open,high,low,close,volume\n' + c.map(b => [b.time, b.open, b.high, b.low, b.close, b.volume].join(',')).join('\n');
  ok(E.parseCandles(csv).length === 120, 'csv');
  const csv2 = 'Date;Open;High;Low;Close\n' + c.map(b => [new Date(b.time * 1000).toISOString(), b.open, b.high, b.low, b.close].join(';')).join('\n');
  const p4 = E.parseCandles(csv2);
  ok(p4.length === 120 && p4[0].time === c[0].time, 'csv ; + iso date');
  let threw = false; try { E.parseCandles('hello'); } catch (e) { threw = true; }
  ok(threw, 'garbage throws');
  threw = false; try { E.parseCandles('[]'); } catch (e) { threw = /аз/.test(e.message); }
  ok(threw, 'too few throws');
}

// 4) ликвидтік тейк режимі: инварианттар және look-ahead
{
  let checked = 0;
  for (const seed of [1, 7, 21]) {
    const c = E.makeDemoCandles({ seed, n: 3000 });
    const o = { target: 'liquidity' };
    const full = E.detectSignals(c, o);
    const all = [...full.trades, ...full.missed, ...full.pending];
    for (const t of all) {
      const lg = t.dir === 'long', dist = Math.abs(t.tp - t.entry);
      ok(lg ? t.tp > t.entry : t.tp < t.entry, 'liq tp side');
      ok(dist >= 1.5 * t.risk - 1e-9 && dist <= 6 * t.risk + 1e-9, `liq rr range ${t.rr}`);
      ok(Math.abs(t.rr - dist / t.risk) < 1e-9, 'liq rr matches tp');
      if (t.status === 'win') ok(Math.abs(t.r - t.rr) < 1e-9, 'liq win r == rr');
    }
    for (const cut of [800, 1500, 2400]) {
      const part = E.detectSignals(c.slice(0, cut), o);
      const byCreated = new Map([...part.trades, ...part.missed, ...part.pending].map(t => [t.createdIdx, t]));
      for (const t of all) {
        if (t.createdIdx >= cut) continue;
        const p = byCreated.get(t.createdIdx);
        ok(!!p && Math.abs(p.tp - t.tp) < 1e-9 && Math.abs(p.entry - t.entry) < 1e-9, `liq look-ahead created@${t.createdIdx} prefix ${cut}`);
        checked++;
      }
    }
  }
  console.log('liquidity look-ahead checks passed on', checked, 'orders');
}

console.log(fails ? `\n${fails} FAILURES` : '\nбарлығы жақсы');
process.exit(fails ? 1 : 0);

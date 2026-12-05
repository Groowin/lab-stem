"""Бүгінгі сигналдар және веб-бетке арналған нәтиже файлы (data/results.json).

Қолдану:
    python fetch_data.py --symbols BTCUSDT ETHUSDT SOLUSDT BNBUSDT XRPUSDT ADAUSDT DOGEUSDT AVAXUSDT LINKUSDT LTCUSDT --tfs 1d --days 3000
    python ml/signals.py

Стратегиялар backtest.py-мен бірдей (параметрлері әдебиеттен, тарихқа қарап таңдалмаған).
Бұл ақпараттық құрал, қаржы кеңесі емес.
"""
import argparse
import datetime as dt
import json
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backtest as bt  # noqa: E402
import engine as eng  # noqa: E402

SHOW = ["Buy & hold", "Тренд ансамблі (3)", "Тренд (3) + vol", "TS моментум (ансамбль)", "Donchian (ансамбль)"]
SIGNAL_STRATS = SHOW[1:]


def clean(o):
    """NaN/inf → null (JSON жарамды болуы үшін)."""
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if isinstance(o, (float, np.floating)):
        return None if (math.isnan(o) or math.isinf(o)) else round(float(o), 5)
    if isinstance(o, (np.integer,)):
        return int(o)
    return o


def curves(net, step=7):
    """Күндік net қайтарымнан апталық equity және просадка (аптадағы ең терең мән)."""
    eq = (1 + net.fillna(0)).cumprod()
    dd = eq / eq.cummax() - 1
    e = eq.iloc[::-1].iloc[::step].iloc[::-1]                       # соңғы күн міндетті түрде кіреді
    idx = e.index
    d = dd.groupby(np.searchsorted(idx.values, dd.index.values)).min()
    d = d.reindex(range(len(idx))).fillna(0.0)
    return [i.strftime("%Y-%m-%d") for i in idx], e.round(4).tolist(), d.round(4).tolist()


def since_change(raw):
    """Соңғы сигнал өзгерісінен бері неше бар өтті."""
    last = raw[-1]
    n = 0
    for v in raw[::-1]:
        if v != last:
            break
        n += 1
    return n


def main(argv=None):
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default=str(root / "data"))
    ap.add_argument("--out", default=None)
    ap.add_argument("--cost-bps", type=float, default=10.0)
    ap.add_argument("--target-vol", type=float, default=0.25)
    ap.add_argument("--cap", type=float, default=2.0)
    ap.add_argument("--rebalance-thr", type=float, default=0.20)
    a = ap.parse_args(argv)

    files = sorted(Path(a.data_dir).glob("*_1d.json"))
    if not files:
        print("Күндік дерек жоқ: python fetch_data.py --tfs 1d --days 3000"); return 1
    out_path = Path(a.out) if a.out else Path(a.data_dir) / "results.json"
    res = {"updated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
           "params": {"cost_bps": a.cost_bps, "target_vol": a.target_vol, "cap": a.cap, "rebalance_thr": a.rebalance_thr},
           "strategies": SHOW, "symbols": {}}
    runs, helds = {}, {}
    for f in files:
        sym = f.name.split("_")[0]
        d = eng.load_candles(f)
        if len(d["c"]) < 500:
            print(f"{sym}: шам аз, өткізілді"); continue
        runs[sym] = {n: bt.run(d, n, a.cost_bps, a.target_vol, a.cap, a.rebalance_thr) for n in SHOW}
        sig = {}
        for n in SIGNAL_STRATS:
            fn, vt = bt.STRATS[n]
            raw = fn(d)
            pos = bt.positions(raw, d["c"], vt, a.target_vol, a.cap, a.rebalance_thr)
            prev_pos = pos[-2] if len(pos) > 1 else 0.0
            sig[n] = {"exposure": float(pos[-1]), "prev_exposure": float(prev_pos), "raw": float(raw[-1]), "bars_since_change": since_change(list(raw))}
        c = d["c"]
        dates, _, _ = curves(runs[sym]["Buy & hold"][0])
        symres = {"first": pd.to_datetime(d["t"][0], unit="s").strftime("%Y-%m-%d"), "last": pd.to_datetime(d["t"][-1], unit="s").strftime("%Y-%m-%d"),
                  "close": c[-1], "change_1d": c[-1] / c[-2] - 1, "signals": sig, "metrics": {}, "curves": {"dates": dates}}
        for n in SHOW:
            symres["metrics"][n] = bt.metrics(*runs[sym][n])
            _, eq, dd = curves(runs[sym][n][0])
            symres["curves"][n] = {"equity": eq, "dd": dd}
        res["symbols"][sym] = symres
        print(f"{sym}: {symres['last']} жабылу {c[-1]:g}  |  " + "  ".join(f"{n[:12]} {sig[n]['exposure'] * 100:.0f}%" for n in SIGNAL_STRATS))

    if len(runs) > 1:
        port = {"metrics": {}, "curves": {}, "signals": {}}
        for n in SHOW:
            # тең салмақ: әр күні тізімде бар (деректі) монеталар бойынша орташа; әлі листингке шықпаған монета кэш емес, қатыспайды
            rets = pd.concat([runs[s][n][0] for s in runs], axis=1, sort=True).dropna(how="all")
            hl = pd.concat([runs[s][n][1] for s in runs], axis=1, sort=True).reindex(rets.index)
            net = rets.mean(axis=1, skipna=True)
            port["metrics"][n] = bt.metrics(net, hl.mean(axis=1, skipna=True).fillna(0.0), float(np.mean([runs[s][n][2] for s in runs])))
            dates, eq, dd = curves(net)
            port["curves"]["dates"] = dates
            port["curves"][n] = {"equity": eq, "dd": dd}
        for n in SIGNAL_STRATS:
            port["signals"][n] = {"exposure": float(np.mean([res["symbols"][s]["signals"][n]["exposure"] for s in runs])),
                                  "prev_exposure": float(np.mean([res["symbols"][s]["signals"][n]["prev_exposure"] for s in runs]))}
        res["portfolio"] = {"symbols": list(runs), **port}
    out_path.write_text(json.dumps(clean(res), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Жазылды: {out_path} ({out_path.stat().st_size // 1024} КБ)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Көп монеталы портфель: тренд ансамблі (3) + волатильдік бойынша өлшем (vol-targeting), адал holdout.

Қолдану:
    python fetch_data.py --symbols BTCUSDT ETHUSDT SOLUSDT BNBUSDT XRPUSDT ADAUSDT DOGEUSDT AVAXUSDT LINKUSDT LTCUSDT --tfs 1d --days 3000
    python ml/portfolio.py [--cost-bps 10]

Нұсқалар (бәрі long-only, сигнал t-1 жабылғанда, қайтарым t-да — look-ahead жоқ):
  B&H            — тең салмақты buy & hold
  Тренд          — тренд ансамблі (3), әр монета 1/N капитал, өлшемсіз
  Тренд+монета   — әр монета өз волатильдігі бойынша (target-vol), содан кейін 1/N
  Тренд+портфель — алдыңғысы + портфель деңгейіндегі vol-targeting (60 күн)
Holdout: (1) уақыт бойынша екі жарты; (2) A тобы (негізгі монеталар) vs B тобы (қалғандар).
Ескерту: монеталар бүгін тірі қалғандар (survivorship bias): нәтиже оптимистік.
"""
import argparse
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backtest as bt  # noqa: E402
import engine as eng  # noqa: E402

PPY = bt.PPY


def coin_returns(d, raw, vol_target, cost_bps, target_vol, cap, thr):
    pos = bt.positions(raw, d["c"], vol_target, target_vol, cap, thr)
    c = np.array(d["c"]); ret = np.concatenate([[0.0], c[1:] / c[:-1] - 1])
    held = np.concatenate([[0.0], pos[:-1]])
    turn = np.abs(np.diff(np.concatenate([[0.0], held])))
    idx = pd.to_datetime(d["t"], unit="s")
    return pd.Series(held * ret - turn * cost_bps / 1e4, index=idx), pd.Series(held, index=idx), pd.Series(turn, index=idx)


def combine(parts):
    """parts: [(net, held, turn)] → тең салмақты (белсенді монеталар бойынша орташа) портфель."""
    net = pd.concat([p[0] for p in parts], axis=1).sort_index()
    held = pd.concat([p[1] for p in parts], axis=1).reindex(net.index)
    turn = pd.concat([p[2] for p in parts], axis=1).reindex(net.index)
    return net.mean(axis=1, skipna=True).dropna(), held.mean(axis=1, skipna=True).reindex(net.mean(axis=1, skipna=True).dropna().index), turn.mean(axis=1, skipna=True).reindex(net.mean(axis=1, skipna=True).dropna().index)


def port_vol_target(net, held, turn, pvol, cap, cost_bps, lb=60, thr=0.2):
    """Портфель деңгейіндегі масштаб: s_t = min(cap, pvol / realized vol (t-1 дейін)); тек >thr өзгерісте жаңартылады."""
    vol = net.rolling(lb).std().shift(1) * math.sqrt(PPY)
    s = np.zeros(len(net)); last = 0.0
    for i, v in enumerate(vol.to_numpy()):
        tgt = 0.0 if (math.isnan(v) or v <= 0) else min(cap, pvol / v)
        if last == 0.0 or abs(tgt - last) > thr * last:
            last = tgt
        s[i] = last
    s = pd.Series(s, index=net.index)
    ds = s.diff().abs().fillna(s.iloc[0])
    cost = ds * held.abs() * cost_bps / 1e4              # масштаб өзгерісінің шығыны (орташа экспозицияға)
    return net * s - cost, held * s, turn * s + ds * held.abs()


def main(argv=None):
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default=str(root / "data"))
    ap.add_argument("--cost-bps", type=float, default=10.0)
    ap.add_argument("--target-vol", type=float, default=0.30, help="бір монетаның мақсатты жылдық волатильдігі")
    ap.add_argument("--cap", type=float, default=1.5)
    ap.add_argument("--pvol", type=float, default=0.20, help="портфельдің мақсатты жылдық волатильдігі")
    ap.add_argument("--pcap", type=float, default=2.0)
    ap.add_argument("--thr", type=float, default=0.20)
    ap.add_argument("--groupa", default="BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT")
    a = ap.parse_args(argv)
    GA = a.groupa.split(",")
    data = {}
    for f in sorted(Path(a.data_dir).glob("*_1d.json")):
        sym = f.name.split("_")[0]
        d = eng.load_candles(f)
        if len(d["c"]) >= 500:
            data[sym] = d
    if len(data) < 2:
        print("Күндік дерек аз"); return 1
    print(f"Монеталар ({len(data)}): {', '.join(data)}; комиссия {a.cost_bps:g} bps/жақ; A тобы: {', '.join(g for g in GA if g in data)}")

    def build(syms):
        out = {}
        out["B&H (1/N)"] = combine([coin_returns(data[s], bt.raw_hold(data[s]), False, a.cost_bps, a.target_vol, a.cap, a.thr) for s in syms])
        out["Тренд (өлшемсіз)"] = combine([coin_returns(data[s], bt.raw_trend3(data[s]), False, a.cost_bps, a.target_vol, a.cap, a.thr) for s in syms])
        pc = combine([coin_returns(data[s], bt.raw_trend3(data[s]), True, a.cost_bps, a.target_vol, a.cap, a.thr) for s in syms])
        out["Тренд+монета vol"] = pc
        out["Тренд+портфель vol"] = port_vol_target(*pc, a.pvol, a.pcap, a.cost_bps)
        return out

    def show(title, res, start=None):
        rows = {}
        for n, (net, held, turn) in res.items():
            if start is not None:
                net, held, turn = net[net.index >= start], held[held.index >= start], turn[turn.index >= start]
            rows[n] = bt.metrics(net, held, float(turn.sum()))
        bt.table(title, rows)

    allc = list(data)
    full = build(allc)
    # тренд сигналдары 200 күннен кейін ғана толық жұмыс істейді; салыстыру үшін ортақ бастама
    start = max(pd.to_datetime(d["t"][0], unit="s") for d in data.values()) if False else None
    show(f"БАРЛЫҒЫ ({len(allc)} монета), бүкіл кезең", full)
    ref = full["Тренд (өлшемсіз)"][0]
    mid = ref.index[len(ref) // 2]
    print(f"\n(уақыт бөлігі: бөліну {mid.date()}; S 1-жарты / S 2-жарты бағандары осыны көрсетеді)")
    GA = [g for g in GA if g in data]; GB = [s for s in allc if s not in GA]
    if GA and GB:
        show(f"A тобы ({', '.join(GA)})", build(GA))
        show(f"B тобы — holdout монеталар ({', '.join(GB)})", build(GB))
    print("\nЕскерту: бүкіл кезең крипто өсуін қамтиды; B&H-пен салыстырғанда DD, Sharpe және екі жарты Sharpe-ке қара.")
    print("Survivorship bias: тізімдегі монеталар бүгін тірі; жойылған/құлаған монеталар жоқ → нәтиже оптимистік.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

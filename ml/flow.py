"""Ағын сигналдары (CVD / funding / open interest) тексеруі. Алдын ала белгіленген 9 гипотеза, 1h шам, ұстау H сағат.

Қолдану: python ml/flow.py --data-dir data/flow --hold 24 --cost-bps 12

Look-ahead жоқ: белгілер шам жабылғанда (t+1h) белгілі деректерден; OI/funding 1 сағатқа кешіктіріліп алынады.
Кіру: шам жабылу бағасы, шығу: H сағаттан кейінгі жабылу. Бір символда мәмілелер қабаттаспайды.
Комиссия: айналым (кіру+шығу) үшін --cost-bps (әдепкі 12 = 6+6).
"""
import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd


def load(data_dir, sym):
    d = Path(data_dir)
    k = pd.DataFrame(json.loads((d / f"{sym}_1h_flow.json").read_text()), columns=["t", "o", "h", "l", "c", "v", "tbv"])
    k["t"] = pd.to_datetime(k["t"], unit="s", utc=True)
    k = k.set_index("t")
    f = json.loads((d / f"{sym}_funding.json").read_text())
    if f:
        fd = pd.DataFrame(f, columns=["t", "fr"]); fd["t"] = pd.to_datetime(fd["t"], unit="s", utc=True)
        k["fr"] = fd.set_index("t")["fr"].reindex(k.index, method="ffill", limit=12).shift(1)       # 1 сағат кешігу
    else:
        k["fr"] = np.nan
    oi = json.loads((d / f"{sym}_oi.json").read_text())
    if oi:
        od = pd.DataFrame(oi, columns=["t", "oi", "oiv", "top", "tk"]); od["t"] = pd.to_datetime(od["t"], unit="s", utc=True)
        k["oi"] = od.drop_duplicates("t").set_index("t")["oi"].reindex(k.index).ffill(limit=3).shift(1)
    else:
        k["oi"] = np.nan
    return k


def zs(x, n=720):
    return (x - x.rolling(n, min_periods=n // 2).mean()) / x.rolling(n, min_periods=n // 2).std()


def signals(k):
    ret24 = k["c"] / k["c"].shift(24) - 1
    net = 2 * k["tbv"] - k["v"]
    imb = net.rolling(24).sum() / k["v"].rolling(24).sum()
    fz = zs(k["fr"], 2160)
    oiz = zs(k["oi"].pct_change(24))
    z = zs(imb)
    S = {}
    S["1 CVD: ағын бағытымен (continuation)"] = np.where(z > 1.5, 1, np.where(z < -1.5, -1, 0))
    S["1r CVD: ағынға қарсы (reversal)"] = -S["1 CVD: ағын бағытымен (continuation)"]
    S["2 CVD дивергенция: баға↑ ағын↓ → short"] = np.where((ret24 > 0) & (z < -1), -1, np.where((ret24 < 0) & (z > 1), 1, 0))
    S["2c дивергенция керісінше"] = -S["2 CVD дивергенция: баға↑ ағын↓ → short"]
    S["3 Funding шеткі → қарсы бағыт"] = np.where(fz > 2, -1, np.where(fz < -2, 1, 0))
    S["3c Funding шеткі → бағытымен"] = -S["3 Funding шеткі → қарсы бағыт"]
    S["4 OI өсті + баға бағыты (confirmation)"] = np.where(oiz > 2, np.sign(ret24), 0).astype(int)
    S["4r OI өсті, қарсы бағыт (crowded → flush)"] = -S["4 OI өсті + баға бағыты (confirmation)"]
    S["5 OI құлады + баға төмен → long (capitulation)"] = np.where((oiz < -2) & (ret24 < 0), 1, 0)
    return {n: pd.Series(np.nan_to_num(v), index=k.index).astype(int) for n, v in S.items()}


def trades(k, sig, hold, cost):
    """Қабаттаспайтын мәмілелер: тізім (уақыт, net_bps)."""
    c = k["c"].values
    fwd = np.full(len(c), np.nan)
    fwd[:-hold] = c[hold:] / c[:-hold] - 1
    out, free = [], -1
    for i in np.flatnonzero(sig.values != 0):
        if i <= free or np.isnan(fwd[i]):
            continue
        out.append((k.index[i], (sig.values[i] * fwd[i]) * 1e4 - cost))
        free = i + hold
    return out


def fmt(tr):
    n = len(tr)
    if n < 8:
        return f"n={n:<4d} (аз)"
    x = np.array([b for _, b in tr])
    m, ci = x.mean(), 1.96 * x.std(ddof=1) / math.sqrt(n)
    return f"n={n:<4d} win={np.mean(x > 0) * 100:3.0f}%  нетто={m:+7.1f} bps ±{ci:5.1f}  {'*' if m - ci > 0 else ' '}"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default="data/flow")
    ap.add_argument("--hold", type=int, default=24)
    ap.add_argument("--cost-bps", type=float, default=12.0)
    a = ap.parse_args(argv)
    syms = sorted({p.name.split("_")[0] for p in Path(a.data_dir).glob("*_1h_flow.json")})
    data = {s: load(a.data_dir, s) for s in syms}
    for s, k in data.items():
        cov = lambda col: f"{k[col].notna().mean() * 100:.0f}%"
        print(f"{s}: {len(k)} сағ ({k.index[0]:%Y-%m-%d} → {k.index[-1]:%Y-%m-%d}), funding {cov('fr')}, OI {cov('oi')}")
    drift = np.mean([(k['c'].shift(-a.hold) / k['c'] - 1).mean() * 1e4 for k in data.values()])
    print(f"\nҰстау {a.hold} сағ, комиссия {a.cost_bps:g} bps (айналым). Базалық дрейф (long-only орташа): {drift:+.1f} bps/мәміле.")
    print("Мәмілелер қабаттаспайды; символдар бір-бірімен корреляцияланған, сондықтан pooled n артық оптимистік. '*' = 95% аралық нөлден жоғары.\n")
    names = list(signals(next(iter(data.values()))).keys())
    stars = 0
    for nm in names:
        allt, per = [], {}
        for s, k in data.items():
            tr = trades(k, signals(k)[nm], a.hold, a.cost_bps)
            per[s] = tr; allt += tr
        allt.sort(key=lambda x: x[0])
        if not allt:
            print(f"[{nm}] сигнал жоқ (дерек жеткіліксіз)\n"); continue
        mid = allt[int(len(allt) * 0.6)][0]
        print(f"[{nm}]\n   барлығы     {fmt(allt)}\n   іздеу 60%   {fmt([x for x in allt if x[0] < mid])}\n   тексеру 40% {fmt([x for x in allt if x[0] >= mid])}")
        print("   символ: " + " | ".join(f"{s[:3]} {np.mean([b for _, b in t]):+.0f}" if len(t) >= 8 else f"{s[:3]} –" for s, t in per.items()))
        hold_pos = [x for x in allt if x[0] >= mid]
        if len(hold_pos) >= 8:
            m = np.mean([b for _, b in hold_pos]); ci = 1.96 * np.std([b for _, b in hold_pos], ddof=1) / math.sqrt(len(hold_pos))
            stars += (m - ci > 0)
        print()
    print(f"Тексеру кезеңінде CI нөлден жоғары болған гипотеза: {stars} / {len(names)}. Кездейсоқтықтан күтілетіні ≈ {len(names) * 0.025:.1f}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

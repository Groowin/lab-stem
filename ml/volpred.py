"""Волатильдікті болжау (бағытты емес): келесі 20 күннің нақты волатильдігі. Нәтиже — позиция өлшемін (vol-targeting) дәлдеу.

Неге волатильдік: баға бағыты кездейсоқ серуенге жақын (ML AUC≈0.50), ал волатильдік кластерленеді және болжанады.
Walk-forward: әр 60 күнде қайта оқытылады, тек мақсаты (келесі 20 күн) шешім сәтінде белгілі сынамалармен.
Салыстыру: naive (соңғы 90 күн) / HAR (сызықтық) / GBM (градиент бустинг) / oracle (болашақты біледі — жоғарғы шек, сауда үшін емес).

Қолдану: python ml/volpred.py [--data-dir data] [--cost-bps 10]
"""
import argparse
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.linear_model import LinearRegression

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backtest as bt  # noqa: E402
import engine as eng  # noqa: E402

PPY = 365.0
HZ = 20
FEATS_HAR = ["l5", "l20", "l60"]
FEATS_ALL = ["l1", "l5", "l10", "l20", "l60", "l120", "p20", "neg20", "r20abs", "dd60"]


def features(d):
    c = pd.Series(d["c"], index=pd.to_datetime(d["t"], unit="s"))
    h = pd.Series(d["h"], index=c.index); l = pd.Series(d["l"], index=c.index)
    r = c.pct_change()
    f = pd.DataFrame(index=c.index)
    lg = lambda x: np.log(x.clip(lower=1e-5))  # noqa: E731
    f["l1"] = lg(r.abs().rolling(2).mean())
    for n in (5, 10, 20, 60, 120):
        f[f"l{n}"] = lg(r.rolling(n).std())
    f["l90"] = lg(r.rolling(90).std())
    f["p20"] = lg(np.sqrt((np.log(h / l) ** 2).rolling(20).mean() / (4 * math.log(2))))
    f["neg20"] = (r < 0).rolling(20).mean()
    f["r20abs"] = (c / c.shift(20) - 1).abs()
    f["dd60"] = c / c.rolling(60).max() - 1
    f["y"] = lg(r.rolling(HZ).std().shift(-HZ))            # келесі 20 күн: t+1..t+20
    f["ret"] = r
    f["c"] = c
    return f


def walk_forward(frames, oos_start, step=60):
    """Қосынды (барлық монета) деректе қайта оқыту; {coin: Series(pred log daily vol)} қайтарады."""
    allf = pd.concat([f.assign(coin=k) for k, f in frames.items()])
    dates = pd.DatetimeIndex(sorted(allf.index.unique()))
    preds = {m: {k: pd.Series(np.nan, index=f.index) for k, f in frames.items()} for m in ("har", "gbm")}
    T = oos_start
    while T <= dates[-1]:
        train = allf[(allf.index + pd.Timedelta(days=HZ) <= T)].dropna(subset=FEATS_ALL + ["y"])
        if len(train) > 500:
            har = LinearRegression().fit(train[FEATS_HAR], train["y"])
            gbm = GradientBoostingRegressor(n_estimators=150, max_depth=3, learning_rate=0.05, subsample=0.8, random_state=1).fit(train[FEATS_ALL], train["y"])
            for k, f in frames.items():
                seg = f[(f.index >= T) & (f.index < T + pd.Timedelta(days=step))].dropna(subset=FEATS_ALL)
                if len(seg):
                    preds["har"][k].loc[seg.index] = har.predict(seg[FEATS_HAR])
                    preds["gbm"][k].loc[seg.index] = gbm.predict(seg[FEATS_ALL])
        T += pd.Timedelta(days=step)
    return preds


def positions_v(raw, vol_ann, tv, cap, thr):
    n = len(raw); pos = np.zeros(n); prev_raw = 0.0
    for t in range(n):
        v = vol_ann[t]
        target = 0.0 if (math.isnan(v) or v <= 0) else raw[t] * min(cap, tv / v)
        last = pos[t - 1] if t else 0.0
        if raw[t] != prev_raw:
            pos[t] = target
        elif last > 0 and abs(target - last) > thr * last:
            pos[t] = target
        else:
            pos[t] = last
        prev_raw = raw[t]
    return pos


def coin_net(f, raw, vol_ann, cost_bps, tv, cap, thr):
    pos = positions_v(raw, vol_ann, tv, cap, thr)
    ret = f["ret"].fillna(0.0).to_numpy()
    held = np.concatenate([[0.0], pos[:-1]])
    turn = np.abs(np.diff(np.concatenate([[0.0], held])))
    return pd.Series(held * ret - turn * cost_bps / 1e4, index=f.index), pd.Series(held, index=f.index), float(turn.sum())


def main(argv=None):
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default=str(root / "data"))
    ap.add_argument("--cost-bps", type=float, default=10.0)
    ap.add_argument("--target-vol", type=float, default=0.30)
    ap.add_argument("--cap", type=float, default=1.5)
    ap.add_argument("--thr", type=float, default=0.20)
    ap.add_argument("--oos-years", type=float, default=3.0, help="OOS басталуы = ең ерте дерек + осынша жыл")
    a = ap.parse_args(argv)
    raws, frames = {}, {}
    for fpath in sorted(Path(a.data_dir).glob("*_1d.json")):
        sym = fpath.name.split("_")[0]
        d = eng.load_candles(fpath)
        if len(d["c"]) < 900:
            continue
        frames[sym] = features(d); raws[sym] = bt.raw_trend3(d)
    if len(frames) < 2:
        print("Дерек аз"); return 1
    first = min(f.index[0] for f in frames.values())
    oos = first + pd.Timedelta(days=int(a.oos_years * 365))
    print(f"Монеталар ({len(frames)}): {', '.join(frames)}; OOS басталуы {oos.date()}; келесі {HZ} күн волатильдігі болжанады")
    preds = walk_forward(frames, oos)

    # ---- болжам сапасы (OOS, барлық монета) ----
    rows = []
    for k, f in frames.items():
        x = f[f.index >= oos].copy()
        x["har"] = preds["har"][k].reindex(x.index); x["gbm"] = preds["gbm"][k].reindex(x.index); x["naive"] = x["l90"]
        rows.append(x.dropna(subset=["y", "har", "gbm", "naive"]))
    X = pd.concat(rows)
    print(f"\n== Болжам сапасы (OOS, n={len(X)}): log(келесі {HZ} күн вол.)")
    mse0 = float(((X["naive"] - X["y"]) ** 2).mean())
    for m in ("naive", "har", "gbm"):
        e = X[m] - X["y"]
        print(f"  {m:<6} RMSE {math.sqrt(float((e ** 2).mean())):.3f}  corr {float(np.corrcoef(X[m], X['y'])[0, 1]):.3f}  bias {float(e.mean()):+.3f}  MSE vs naive {float((e ** 2).mean()) / mse0 - 1:+.1%}")
    half = X.index.sort_values()[len(X) // 2]
    for lab, S in (("1-жарты", X[X.index < half]), ("2-жарты", X[X.index >= half])):
        print(f"  {lab}: corr naive {np.corrcoef(S['naive'], S['y'])[0, 1]:.3f} har {np.corrcoef(S['har'], S['y'])[0, 1]:.3f} gbm {np.corrcoef(S['gbm'], S['y'])[0, 1]:.3f}")

    # ---- стратегия: тренд + vol-targeting, әртүрлі болжаммен ----
    res = {}
    for name in ("naive90", "har", "gbm", "oracle"):
        parts = []
        for k, f in frames.items():
            if name == "naive90":
                v = np.exp(f["l90"].to_numpy()) * math.sqrt(PPY)
            elif name == "oracle":
                v = np.exp(f["y"].to_numpy()) * math.sqrt(PPY)
            else:
                v = np.exp(preds[name][k].to_numpy()) * math.sqrt(PPY)
            parts.append(coin_net(f, raws[k], v, a.cost_bps, a.target_vol, a.cap, a.thr))
        net = pd.concat([p[0] for p in parts], axis=1).sort_index()
        held = pd.concat([p[1] for p in parts], axis=1).reindex(net.index)
        net_p = net.mean(axis=1, skipna=True); held_p = held.mean(axis=1, skipna=True)
        keep = net_p.index >= oos
        res[name] = (net_p[keep], held_p[keep], float(np.mean([p[2] for p in parts])))
    rows = {n: bt.metrics(*v) for n, v in res.items()}
    bt.table(f"Тренд (3) + vol-targeting, OOS {oos.date()} … (портфель, {len(frames)} монета, комиссия {a.cost_bps:g} bps)", rows)
    print("\nРеализацияланған портфель волатильдігінің тұрақтылығы (60 күндік вол. std; аз = мақсатқа жақын):")
    for n, (net, held, _) in res.items():
        rv = net.rolling(60).std() * math.sqrt(PPY)
        print(f"  {n:<8} орташа вол {rv.mean():.3f}  std {rv.std():.3f}  макс {rv.max():.3f}")
    print("\noracle — болашақ волатильдікті біледі, нақты сауданың жоғарғы шегі; naive90 мен har/gbm айырмасы ғана нақты пайда.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

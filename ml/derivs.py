"""Деривативтік ақпарат (funding, open interest, top-trader long/short, taker ratio) бағыт/тәуекелге қосымша ақпарат бере ме?

1) Оқиға зерттеуі: күн соңындағы белгінің (өз тарихындағы ӨСУШІ перцентилі — болашақсыз) квинтильдері бойынша келесі 1 және 5 күндік қайтарым.
   Күн бойынша монеталар орташаланады, t-статистика Newey-West (lag 5). Q5−Q1 айырмасы.
2) Қабаттау (overlay): тренд ансамблі + монета бойынша vol-targeting (ml/portfolio.py) негізгі; «жиналған (crowded)» күндерде позиция ×0.5.
   Ереже АЛДЫН АЛА бекітілген: белгі перцентилі ≥ 0.8 (шектер деректен таңдалмаған). Бағалау кезеңі --eval-start-тан (әдепкі 2022-06-01, перцентилдің «қызуынан» кейін).
Ескерту: бірнеше белгі = бірнеше сынақ; тек екі жартыда да жақсарған, сенім аралығы нәтижені растаған жағдай ғана есепке алынады.
Деректер: python ml/derivs_fetch.py, python fetch_data.py --tfs 1d.
Қолдану: python ml/derivs.py [--data-dir data] [--dv-dir data_dv] [--cost-bps 10]
"""
import argparse
import bisect
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backtest as bt  # noqa: E402
import engine as eng  # noqa: E402
import portfolio as pf  # noqa: E402

FEATS = ["fund7", "oi7", "lsp", "tk"]
LABEL = {"fund7": "funding (7 күн орташа)", "oi7": "OI өзгерісі (7 күн)", "lsp": "top-trader long/short (позиция)", "tk": "taker buy/sell"}
MIN_OBS = 120


def expanding_pct(x, min_obs=MIN_OBS):
    """Әр күн үшін: сол күнге дейінгі (қоса) мәндердің ішіндегі перцентил. Болашақ қолданылмайды."""
    out = np.full(len(x), np.nan)
    seen = []
    for i, v in enumerate(np.asarray(x, dtype=float)):
        if math.isnan(v):
            continue
        bisect.insort(seen, v)
        if len(seen) >= min_obs:
            out[i] = bisect.bisect_right(seen, v) / len(seen)
    return out


def load_dv(dv_dir, sym):
    fp, mp = Path(dv_dir) / f"{sym}_funding.csv", Path(dv_dir) / f"{sym}_metrics.csv"
    if not fp.exists() or not mp.exists():
        return None
    f = pd.read_csv(fp)
    m = pd.read_csv(mp, parse_dates=["date"])
    return f, m


def features(d, fund, met):
    """Дәл күндік кесте: белгі күн соңында белгілі (D күнінің барлық деректері), келесі күннің қайтарымын болжайды."""
    idx = pd.to_datetime(d["t"], unit="s").normalize()
    px = pd.Series(d["c"], index=idx)
    f = pd.DataFrame(index=idx)
    fd = fund.assign(day=pd.to_datetime(fund["ts_ms"], unit="ms").dt.normalize()).groupby("day")["rate"].sum()
    f["fund7"] = fd.reindex(idx).rolling(7, min_periods=5).mean().to_numpy()
    mm = met.set_index("date")
    oi = mm["oi"].replace(0, np.nan).reindex(idx)
    f["oi7"] = np.log(oi / oi.shift(7)).to_numpy()
    f["lsp"] = mm["top_pos"].reindex(idx).to_numpy()
    f["tk"] = mm["taker"].reindex(idx).to_numpy()
    for k in FEATS:
        f[k + "_p"] = expanding_pct(f[k].to_numpy())
    r = px.pct_change()
    f["fwd1"] = r.shift(-1)
    f["fwd5"] = px.shift(-5) / px - 1
    return f


def nw_t(x, lag=5):
    x = np.asarray(pd.Series(x).dropna(), dtype=float)
    n = len(x)
    if n < 30:
        return float("nan"), float("nan"), n
    m = x.mean()
    e = x - m
    g0 = float((e * e).sum() / n)
    s = g0
    for k in range(1, lag + 1):
        s += 2 * (1 - k / (lag + 1)) * float((e[k:] * e[:-k]).sum() / n)
    se = math.sqrt(max(s, 1e-18) / n)
    return m, m / se, n


def event_study(frames, feat, h, label):
    rows = []
    for coin, f in frames.items():
        sub = f[[feat + "_p", h]].dropna()
        if len(sub):
            q = np.minimum((sub[feat + "_p"].to_numpy() * 5).astype(int), 4)
            rows.append(pd.DataFrame({"q": q, "r": sub[h].to_numpy()}, index=sub.index))
    if not rows:
        return None
    a = pd.concat(rows)
    bydate = a.groupby([a.index, "q"])["r"].mean().unstack("q")
    out = {}
    for q in range(5):
        out[q] = nw_t(bydate[q], 5) if q in bydate else (float("nan"), float("nan"), 0)
    m1, t1, n1 = out[0]
    m5, t5, n5 = out[4]
    se1 = abs(m1 / t1) if t1 and not math.isnan(t1) and t1 != 0 else float("nan")
    se5 = abs(m5 / t5) if t5 and not math.isnan(t5) and t5 != 0 else float("nan")
    sp = m5 - m1
    tsp = sp / math.sqrt(se1 ** 2 + se5 ** 2) if not (math.isnan(se1) or math.isnan(se5)) else float("nan")
    scale = 1e4  # bps
    cells = "  ".join(f"Q{q + 1} {out[q][0] * scale:+6.1f}" + (f" (t {out[q][1]:+.1f})" if not math.isnan(out[q][1]) else "") for q in range(5))
    print(f"  {label:<34} {cells}  | Q5−Q1 {sp * scale:+6.1f} bps (t {tsp:+.1f}, n={a.shape[0]})")
    return sp, tsp


def overlay(data, frames, cost, tv, cap, thr, start, pct_cut, mult):
    """Негізгі тренд+vol және «crowded → ×mult» нұсқалары. Бір бағалау кезеңінде (start-тан) салыстырады."""
    def build(variant):
        parts = []
        for s, d in data.items():
            raw = bt.raw_trend3(d)
            f = frames.get(s)
            if variant is not None and f is not None:
                if variant == "combo":
                    cnt = sum((f[k + "_p"].to_numpy() >= pct_cut).astype(float) for k in FEATS)
                    m = np.where(cnt >= 2, mult, 1.0)
                else:
                    p = f[variant + "_p"].to_numpy()
                    m = np.where(p >= pct_cut, mult, 1.0)       # NaN ≥ x жалған → m=1 (ақпарат жоқ)
                raw = raw * m
            parts.append(pf.coin_returns(d, raw, True, cost, tv, cap, thr))
        net, held, turn = pf.combine(parts)
        k = net.index >= start
        return net[k], held[k], float(turn[k].sum())
    res = {"Негізгі: тренд + vol": bt.metrics(*build(None))}
    for v in FEATS + ["combo"]:
        res[("Crowded ≥2/4 → ×%.1f" % mult) if v == "combo" else f"{LABEL[v].split(' (')[0]} crowded → ×{mult:.1f}"] = bt.metrics(*build(v))
    return res


def main(argv=None):
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default=str(root / "data"))
    ap.add_argument("--dv-dir", default=str(root / "data_dv"))
    ap.add_argument("--cost-bps", type=float, default=10.0)
    ap.add_argument("--target-vol", type=float, default=0.30)
    ap.add_argument("--cap", type=float, default=1.5)
    ap.add_argument("--thr", type=float, default=0.20)
    ap.add_argument("--eval-start", default="2022-06-01")
    ap.add_argument("--pct-cut", type=float, default=0.8)
    ap.add_argument("--mult", type=float, default=0.5)
    a = ap.parse_args(argv)
    data, frames = {}, {}
    for fpath in sorted(Path(a.data_dir).glob("*_1d.json")):
        sym = fpath.name.split("_")[0]
        d = eng.load_candles(fpath)
        dv = load_dv(a.dv_dir, sym)
        if len(d["c"]) < 500 or dv is None:
            continue
        data[sym] = d
        frames[sym] = features(d, *dv)
        frames[sym]["trend_on"] = bt.raw_trend3(d) >= 0.5
    if len(data) < 2:
        print("Дерек аз (күндік баға + деривативтік дерек керек)")
        return 1
    print(f"Монеталар ({len(data)}): {', '.join(data)}; белгі перцентилі өсуші терезеде (≥{MIN_OBS} күн)")
    print("Белгі қамтуы (бірінші дұрыс перцентил күні / күн саны):")
    for k, v in frames.items():
        print(f"  {k:<9}" + "  ".join(f"{c} {(v[c + '_p'].dropna().index.min().date() if v[c + '_p'].notna().any() else '–')}/{int(v[c + '_p'].notna().sum())}" for c in FEATS))
    for title, syms in (("БАРЛЫҒЫ", list(frames)), ("BTC+ETH", [s for s in ("BTCUSDT", "ETHUSDT") if s in frames])):
        if not syms:
            continue
        sub = {s: frames[s] for s in syms}
        print(f"\n== Оқиға зерттеуі ({title}): келесі күн / келесі 5 күн қайтарымы, белгі квинтильдері бойынша (bps, күн-орташа, Newey-West t) ==")
        for h, hl in (("fwd1", "1 күн"), ("fwd5", "5 күн")):
            print(f" горизонт {hl}")
            for k in FEATS:
                event_study(sub, k, h, LABEL[k])
    on = {s: f[f["trend_on"]] for s, f in frames.items()}
    print("\n== Тек тренд ҚОСУЛЫ күндер (тренд ансамблі ≥ 0.5): белгі тренд үстінде қосымша ақпарат бере ме? (БАРЛЫҒЫ) ==")
    for h, hl in (("fwd1", "1 күн"), ("fwd5", "5 күн")):
        print(f" горизонт {hl}")
        for k in FEATS:
            event_study(on, k, h, LABEL[k])
    start = pd.Timestamp(a.eval_start)
    res = overlay(data, frames, a.cost_bps, a.target_vol, a.cap, a.thr, start, a.pct_cut, a.mult)
    bt.table(f"Қабаттау: тренд+vol портфелі, {len(data)} монета, {a.eval_start} бастап, комиссия {a.cost_bps:g} bps, ереже: перцентил ≥ {a.pct_cut:g} → позиция ×{a.mult:g}", res)
    print("\nМәні: Sharpe/DD екі жартыда да жақсарса және CI кең қабаттаспаса ғана белгі пайдалы. Бір-екі белгінің кездейсоқ жақсаруы (5 сынақ) нәтиже емес.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

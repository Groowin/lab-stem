#!/usr/bin/env python3
"""Күндік тренд / режим / ағын (funding, OI) / carry зерттеуі. Параметрлер АЛДЫН АЛА бекітілген (оңтайландырылмайды).

Look-ahead жоқ: белгі күн жабылғанда (t) белгілі деректен; позиция t+1 күнінің өнімінде. Шығын: әр жаққа fee bps · |Δпозиция|.
Тренд позициясы perp деп есептеледі: ұзын позиция funding төлейді (t+1 күніндегі нақты төлемдер).
Бөліну: DISC = ...2022-12-31, HOLD = 2023-01-01... . Таңдау BTC/ETH-те, тексеру SOL/BNB-те (cross-asset).

Қолдану: python ml/regime.py --daily data --flow data/flow [--fee-bps 6]"""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

SPLIT = pd.Timestamp("2023-01-01", tz="UTC")


def load_daily(d, sym):
    k = pd.DataFrame(json.loads((Path(d) / f"{sym}_1d.json").read_text()), columns=["t", "o", "h", "l", "c", "v"])
    k["t"] = pd.to_datetime(k["t"], unit="s", utc=True).dt.normalize()
    return k.drop_duplicates("t").set_index("t").sort_index()


def load_funding_daily(flow, sym):
    p = Path(flow) / f"{sym}_funding.json"
    f = json.loads(p.read_text()) if p.exists() else []
    if not f:
        return pd.Series(dtype=float)
    s = pd.DataFrame(f, columns=["t", "fr"]); s["t"] = pd.to_datetime(s["t"], unit="s", utc=True)
    return s.set_index("t")["fr"].groupby(lambda x: x.normalize()).sum()          # күндегі төлемдер қосындысы


def load_oi_daily(flow, sym):
    p = Path(flow) / f"{sym}_oi.json"
    o = json.loads(p.read_text()) if p.exists() else []
    if not o:
        return pd.Series(dtype=float)
    s = pd.DataFrame(o, columns=["t", "oi", "oiv", "top", "tk"]); s["t"] = pd.to_datetime(s["t"], unit="s", utc=True)
    s = s.drop_duplicates("t").set_index("t")["oiv"]
    return s.groupby(lambda x: x.normalize()).last()


# ---------- сигналдар (позиция 0..1, күн жабылғанда) ----------
def donchian(k, n_in=20, n_out=10):
    c, h, l = k["c"].values, k["h"].values, k["l"].values
    pos = np.zeros(len(c)); st = 0
    for i in range(len(c)):
        if i >= n_in:
            if st == 0 and c[i] > h[i - n_in:i].max():
                st = 1
            elif st == 1 and i >= n_out and c[i] < l[i - n_out:i].min():
                st = 0
        pos[i] = st
    return pd.Series(pos, index=k.index)


def tsmom(c, lbs=(20, 50, 100, 200)):
    return sum((c > c.shift(n)).astype(float) for n in lbs) / len(lbs)


def ema_ens(c, pairs=((10, 30), (20, 60), (50, 150))):
    return sum((c.ewm(span=a, adjust=False).mean() > c.ewm(span=b, adjust=False).mean()).astype(float) for a, b in pairs) / len(pairs)


def ensemble(k, scale=1.0):
    c = k["c"]
    lbs = tuple(int(x * scale) for x in (20, 50, 100, 200)); pr = tuple((int(a * scale), int(b * scale)) for a, b in ((10, 30), (20, 60), (50, 150)))
    return (donchian(k, int(20 * scale), int(10 * scale)) + tsmom(c, lbs) + ema_ens(c, pr)) / 3


def vol_target(pos, ret, target=0.40, cap=1.0):
    rv = ret.rolling(20).std() * np.sqrt(365)
    return pos * (target / rv).clip(upper=cap).fillna(0)


def eff_ratio(c, n=30):
    return (c - c.shift(n)).abs() / c.diff().abs().rolling(n).sum()


def zscore(x, n=365):
    return (x - x.rolling(n, min_periods=n // 2).mean()) / x.rolling(n, min_periods=n // 2).std()


# ---------- бэктест ----------
def run(pos, ret, fund, fee_bps, perp=True):
    """pos[t] — t жабылғанда шешілген позиция; өнім t+1 күнінде."""
    pos = pos.fillna(0)
    gross = pos.shift(1) * ret
    cost = pos.diff().abs().fillna(pos.abs()) .shift(0) * fee_bps / 1e4          # позиция өзгерген күні (t) шығын сол күнгі t+1 өнімінен алынады → shift
    r = gross - cost.shift(1).fillna(0)
    if perp and len(fund):
        r = r - pos.shift(1) * fund.reindex(r.index).fillna(0)
    return r


def metrics(r, pos=None):
    r = r.dropna()
    if len(r) < 60:
        return None
    eq = (1 + r).cumprod(); n = len(r)
    cagr = eq.iloc[-1] ** (365 / n) - 1; vol = r.std() * np.sqrt(365)
    dd = (eq / eq.cummax() - 1).min()
    return dict(cagr=cagr, vol=vol, sharpe=(r.mean() * 365) / vol if vol > 0 else 0, dd=dd, calmar=cagr / abs(dd) if dd < 0 else 0,
                expo=float(pos.reindex(r.index).abs().mean()) if pos is not None else 1.0, n=n)


def fmt(m):
    return "n/a" if m is None else f"CAGR {m['cagr']*100:+6.1f}% | vol {m['vol']*100:4.0f}% | Sharpe {m['sharpe']:+5.2f} | maxDD {m['dd']*100:6.1f}% | Calmar {m['calmar']:+5.2f} | ұстау {m['expo']*100:3.0f}%"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--daily", default="data"); ap.add_argument("--flow", default="data/flow")
    ap.add_argument("--fee-bps", type=float, default=6.0); ap.add_argument("--syms", nargs="+", default=["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"])
    a = ap.parse_args()
    results = {}
    for sym in a.syms:
        try:
            k = load_daily(a.daily, sym)
        except FileNotFoundError:
            continue
        c = k["c"]; ret = c.pct_change()
        fund = load_funding_daily(a.flow, sym); oi = load_oi_daily(a.flow, sym)
        fz = zscore(fund.reindex(k.index).fillna(0).rolling(7).sum()) if len(fund) else pd.Series(0.0, index=k.index)
        oiz = zscore(oi.reindex(k.index).ffill().pct_change(7)) if len(oi) else pd.Series(0.0, index=k.index)
        ens = ensemble(k); er = eff_ratio(c)
        r7 = c.pct_change(7)
        start = k.index[0] + pd.Timedelta(days=230)           # funding/OI жоқ кезеңде олар қабаттары өшірулі (z=0), perp шығыны 0
        S = {
            "Buy&Hold (spot)": pd.Series(1.0, index=k.index),
            "Buy&Hold (perp, funding төлейді)": pd.Series(1.0, index=k.index),
            "Donchian 20/10": donchian(k),
            "TSMOM ансамбль": tsmom(c),
            "EMA ансамбль": ema_ens(c),
            "Тренд ансамблі (3)": ens,
            "Ансамбль ×0.5 (қысқа)": ensemble(k, 0.5),
            "Ансамбль ×2 (ұзын)": ensemble(k, 2.0),
            "Ансамбль + vol-target 40%": vol_target(ens, ret, 0.40, 1.0),
            "Ансамбль + режим (ER>0.2)": ens * (er > 0.2),
            "Ансамбль + funding сүзгісі": ens * np.where(fz > 1.5, 0.5, 1.0),
            "Ансамбль + OI сүзгісі": ens * np.where((oiz > 1.5) & (r7 > 0), 0.5, 1.0),
            "Ансамбль + vol-target + funding + OI": vol_target(ens, ret, 0.40, 1.0) * np.where(fz > 1.5, 0.5, 1.0) * np.where((oiz > 1.5) & (r7 > 0), 0.5, 1.0),
        }
        out = {}
        for name, pos in S.items():
            pos = pd.Series(pos, index=k.index) if not isinstance(pos, pd.Series) else pos
            r = run(pos, ret, fund, 0.0 if name == "Buy&Hold (spot)" else a.fee_bps, perp=name != "Buy&Hold (spot)")
            r = r[r.index >= start]
            out[name] = (r, pos)
        # carry (delta-neutral): spot long + perp short, funding алынады. Базис P&L мен маржа есепке алынбаған!
        if len(fund):
            cs = max(start, fund.index[0])
            f = fund.reindex(k.index).fillna(0)[k.index >= cs]
            on = (fund.rolling(7).sum().reindex(k.index).shift(0) > 0).astype(float)[k.index >= cs]
            carry_all = f.copy(); carry_all.iloc[0] -= 30 / 1e4
            fl = f * on.shift(1).fillna(0) - on.diff().abs().fillna(0) * 15 / 1e4          # әр ауысуда 15 bps (spot+perp, бір жақ)
            out["Carry (spot long + perp short), әрқашан"] = (carry_all, pd.Series(1.0, index=f.index))
            out["Carry, тек 7к funding>0 кезінде"] = (fl, on)
        results[sym] = (start, out)
        print(f"\n########## {sym}: бағалау {start:%Y-%m-%d} → {k.index[-1]:%Y-%m-%d}; funding {'бар' if len(fund) else 'жоқ'}, OI {'бар' if len(oi) else 'жоқ'} ##########")
        for name, (r, pos) in out.items():
            print(f"-- {name}" + ("   [ЕСКЕРТУ: базис, маржа, ликвидация, биржа тәуекелі есепте жоқ, Sharpe/DD нақты емес]" if name.startswith("Carry") else ""))
            for lab, rr in (("толық", r), ("DISC ≤2022", r[r.index < SPLIT]), ("HOLD ≥2023", r[r.index >= SPLIT])):
                print(f"   {lab:11s} {fmt(metrics(rr, pos))}")
    # BTC+ETH тең салмақты портфель (таңдау) және SOL+BNB (cross-asset) үшін бас стратегиялар
    for title, syms in (("BTC+ETH портфелі (тең салмақ)", ["BTCUSDT", "ETHUSDT"]), ("SOL+BNB портфелі (cross-asset)", ["SOLUSDT", "BNBUSDT"])):
        have = [s for s in syms if s in results]
        if len(have) < 2:
            continue
        print(f"\n########## {title} ##########")
        names = list(results[have[0]][1].keys())
        for name in names:
            rs = [results[s][1][name][0] for s in have if name in results[s][1]]
            if len(rs) < 2:
                continue
            rr = pd.concat(rs, axis=1).dropna().mean(axis=1)
            print(f"-- {name}")
            for lab, x in (("толық", rr), ("DISC ≤2022", rr[rr.index < SPLIT]), ("HOLD ≥2023", rr[rr.index >= SPLIT])):
                print(f"   {lab:11s} {fmt(metrics(x))}")


if __name__ == "__main__":
    main()

"""Стратегиялар зертханасы: тренд-ізбасарлау, моментум, EMA және buy-and-hold әділ салыстырылады.

Қолдану (күндік деректер):
    python fetch_data.py --symbols BTCUSDT ETHUSDT SOLUSDT BNBUSDT --tfs 1d --days 3000
    python ml/backtest.py

Әділдік ережелері:
  * Сигнал бар жабылғанда есептеліп, келесі бардың қайтарымына қолданылады (look-ahead жоқ).
  * Параметрлер әдебиеттен алынған, тарихқа қарап ТАҢДАЛМАЙДЫ (деректі «жаттап алу» қаупі аз).
  * Комиссия әр позиция өзгерісінде алынады (--cost-bps, бір жақты).
  * Нәтиже екі жарты кезеңде бөлек көрсетіледі және Sharpe-ке bootstrap сенім аралығы беріледі.
Бұл зерттеу құралы, қаржы кеңесі емес. Өткен нәтиже болашақты кепілдемейді.
"""
import argparse
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine as eng  # noqa: E402

DONCHIAN_LB = [5, 10, 20, 30, 60, 90, 150, 250, 360]
MOM_LB = [30, 60, 90, 180, 365]
PPY = 365.0  # күндік бар саны жылына (крипто 24/7)


# ---------- сигналдар (әрқайсысы 0..1, бар жабылғанда белгілі) ----------
def donchian_state(h, l, c, L):
    hh = pd.Series(h).rolling(L).max().shift(1).to_numpy()   # алдыңғы L бардың ең жоғарысы
    ll = pd.Series(l).rolling(L).min().shift(1).to_numpy()
    mid = (hh + ll) / 2
    out = np.zeros(len(c)); in_pos, stop = False, -np.inf
    for t in range(len(c)):
        if math.isnan(hh[t]):
            continue
        if not in_pos:
            if c[t] >= hh[t]:
                in_pos, stop = True, mid[t]
        else:
            stop = max(stop, mid[t])                          # стоп ешқашан төмен түспейді
            if c[t] < stop:
                in_pos, stop = False, -np.inf
        out[t] = 1.0 if in_pos else 0.0
    return out


def raw_donchian(d):
    return np.mean([donchian_state(d["h"], d["l"], d["c"], L) for L in DONCHIAN_LB], axis=0)


def raw_tsmom(d):
    c = pd.Series(d["c"])
    return np.mean([(c > c.shift(L)).astype(float).to_numpy() for L in MOM_LB], axis=0)


def raw_ema(d):
    c = d["c"]
    return (np.array(eng.ema_series(c, 50)) > np.array(eng.ema_series(c, 200))).astype(float) * (np.arange(len(c)) >= 200)


def _donch_simple(h, l, c, n_in=20, n_out=10):
    """Классикалық Donchian: n_in-ең жоғарыдан жоғары жабылса кіру, n_out-ең төменнен төмен жабылса шығу."""
    out = np.zeros(len(c)); st = 0
    for i in range(len(c)):
        if i >= n_in:
            if st == 0 and c[i] > max(h[i - n_in:i]):
                st = 1
            elif st == 1 and i >= n_out and c[i] < min(l[i - n_out:i]):
                st = 0
        out[i] = st
    return out


def raw_trend3(d):
    """Тренд ансамблі (3): Donchian 20/10 + TSMOM (20/50/100/200) + EMA жұптары (10/30, 20/60, 50/150), орташасы 0..1."""
    c = pd.Series(d["c"])
    don = _donch_simple(d["h"], d["l"], d["c"])
    tsm = np.mean([(c > c.shift(n)).astype(float).to_numpy() for n in (20, 50, 100, 200)], axis=0)
    ema = np.mean([(c.ewm(span=a, adjust=False).mean() > c.ewm(span=b, adjust=False).mean()).astype(float).to_numpy()
                   for a, b in ((10, 30), (20, 60), (50, 150))], axis=0)
    return (don + tsm + ema) / 3


def raw_hold(d):
    return np.ones(len(d["c"]))


STRATS = {  # атауы: (сигнал функциясы, волатильдік бойынша өлшемдеу керек пе)
    "Buy & hold": (raw_hold, False),
    "Тренд ансамблі (3)": (raw_trend3, False),
    "Тренд (3) + vol": (raw_trend3, True),
    "EMA 50/200": (raw_ema, False),
    "TS моментум (ансамбль)": (raw_tsmom, True),
    "Donchian (ансамбль)": (raw_donchian, True),
}


# ---------- позиция және қайтарым ----------
def positions(raw, close, vol_target, target_vol, cap, thr):
    n = len(raw); pos = np.zeros(n)
    ret = pd.Series(close).pct_change()
    vol = (ret.rolling(90).std() * math.sqrt(PPY)).to_numpy()
    prev_raw = 0.0
    for t in range(n):
        if vol_target:
            if math.isnan(vol[t]) or vol[t] <= 0:
                target = 0.0
            else:
                target = raw[t] * min(cap, target_vol / vol[t])
        else:
            target = raw[t]
        last = pos[t - 1] if t else 0.0
        if raw[t] != prev_raw:                                # сигнал өзгерді: әрқашан қайта балансталады
            pos[t] = target
        elif last > 0 and abs(target - last) > thr * last:    # тек волатильдік өзгерісі: шектен асса ғана
            pos[t] = target
        else:
            pos[t] = last
        prev_raw = raw[t]
    return pos


def run(d, name, cost_bps, target_vol, cap, thr):
    fn, vt = STRATS[name]
    raw = fn(d)
    pos = positions(raw, d["c"], vt, target_vol, cap, thr)
    c = np.array(d["c"]); ret = np.concatenate([[0.0], c[1:] / c[:-1] - 1])
    held = np.concatenate([[0.0], pos[:-1]])                  # t-1 жабылғанда шешілген позиция t қайтарымын алады
    turn = np.abs(np.diff(np.concatenate([[0.0], held])))
    net = held * ret - turn * cost_bps / 1e4
    idx = pd.to_datetime(d["t"], unit="s")
    return pd.Series(net, index=idx), pd.Series(held, index=idx), float(turn.sum())


# ---------- метрикалар ----------
def sharpe(r):
    s = r.std()
    return float(r.mean() / s * math.sqrt(PPY)) if s > 0 else float("nan")


def boot_ci(r, block=20, n=1000, seed=3):
    r = r.to_numpy(); m = len(r)
    if m < 3 * block:
        return (float("nan"), float("nan"))
    rng = np.random.default_rng(seed); k = math.ceil(m / block); out = []
    for _ in range(n):
        st = rng.integers(0, m - block, k)
        x = np.concatenate([r[s:s + block] for s in st])[:m]
        out.append(x.mean() / x.std() * math.sqrt(PPY) if x.std() > 0 else 0.0)
    return float(np.percentile(out, 2.5)), float(np.percentile(out, 97.5))


def metrics(r, held, turn):
    r = r.dropna()
    eq = (1 + r).cumprod()
    years = len(r) / PPY
    cagr = eq.iloc[-1] ** (1 / years) - 1 if years > 0 and eq.iloc[-1] > 0 else -1.0
    dd = float((eq / eq.cummax() - 1).min())
    half = len(r) // 2
    lo, hi = boot_ci(r)
    return {"CAGR": cagr, "vol": float(r.std() * math.sqrt(PPY)), "Sharpe": sharpe(r), "maxDD": dd,
            "in_mkt": float((held > 0).mean()), "turn_yr": turn / years if years else 0.0,
            "S1": sharpe(r.iloc[:half]), "S2": sharpe(r.iloc[half:]), "lo": lo, "hi": hi, "years": years}


def table(title, results):
    print(f"\n{title}")
    print(f"{'стратегия':<26}{'CAGR':>7}{'вол.':>6}{'Sharpe':>8}{'[95% CI]':>15}{'макс.DD':>9}{'нарықта':>9}{'айналым/ж':>10}{'S 1-жарты':>10}{'S 2-жарты':>10}")
    for name, m in results.items():
        print(f"{name:<26}{m['CAGR'] * 100:>6.0f}%{m['vol'] * 100:>5.0f}%{m['Sharpe']:>8.2f}  [{m['lo']:>5.2f},{m['hi']:>5.2f}]{m['maxDD'] * 100:>8.0f}%{m['in_mkt'] * 100:>8.0f}%{m['turn_yr']:>10.1f}{m['S1']:>10.2f}{m['S2']:>10.2f}")


def main(argv=None):
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default=str(root / "data"))
    ap.add_argument("--cost-bps", type=float, default=10.0, help="әр позиция өзгерісіне бір жақты шығын, bps")
    ap.add_argument("--target-vol", type=float, default=0.25)
    ap.add_argument("--cap", type=float, default=2.0, help="ең үлкен леверидж")
    ap.add_argument("--rebalance-thr", type=float, default=0.20)
    a = ap.parse_args(argv)

    files = sorted(Path(a.data_dir).glob("*_1d.json"))
    if not files:
        print("Күндік дерек жоқ. Алдымен:\n  python fetch_data.py --symbols BTCUSDT ETHUSDT SOLUSDT BNBUSDT --tfs 1d --days 3000"); return 1
    per_sym = {}
    for f in files:
        sym = f.name.split("_")[0]
        d = eng.load_candles(f)
        if len(d["c"]) < 500:
            print(f"{sym}: шам аз ({len(d['c'])}), өткізілді"); continue
        res = {n: run(d, n, a.cost_bps, a.target_vol, a.cap, a.rebalance_thr) for n in STRATS}
        per_sym[sym] = res
        first, last = pd.to_datetime(d["t"][0], unit="s").date(), pd.to_datetime(d["t"][-1], unit="s").date()
        table(f"{sym}: {first} … {last} ({len(d['c'])} күн), комиссия {a.cost_bps:g} bps", {n: metrics(*r) for n, r in res.items()})
    if len(per_sym) > 1:
        port = {}
        for n in STRATS:
            rets = pd.concat([per_sym[s][n][0] for s in per_sym], axis=1).dropna(how="all").fillna(0.0)
            helds = pd.concat([per_sym[s][n][1] for s in per_sym], axis=1).reindex(rets.index).fillna(0.0)
            port[n] = metrics(rets.mean(axis=1), helds.mean(axis=1), float(np.mean([per_sym[s][n][2] for s in per_sym])))
        table(f"Тең салмақты портфель ({', '.join(per_sym)})", port)
    print("\nЕскерту: 2015–2025 аралығында крипто күшті өсті. Long-only стратегиялардың нәтижесі соған тәуелді,")
    print("сондықтан екі жарты кезеңдегі Sharpe мен сенім аралығына қара. Аралық нөлді қамтыса, нәтиже сенімсіз.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

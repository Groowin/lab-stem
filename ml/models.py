"""Басқа ICT кіру модельдерін бір өлшемде тексеру: IFVG (инверсия), Turtle Soup (тең биіктер/төмендер), Order Block.

Қолдану:
    python ml/models.py --data-dir data --base 15m 1h --rr 2 --fee-bps 5 --slip-bps 1

Әр модель себепті (look-ahead жоқ) жұмыс істейді: белгі шам жабылғанда ғана пайда болады.
Симуляция: бір уақытта бір мәміле, бір шамда SL мен TP екеуі де тисе — SL бірінші, комиссия R өлшемімен.
Күндік тренд: Donchian ансамблі (жабылып біткен күндік шамдар ғана); aligned = бағыт ≥ 0.67 сәйкес.
"""
import argparse
import bisect
import math
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backtest as bt  # noqa: E402
import engine as eng  # noqa: E402

KILL_HOURS = set(range(7, 11)) | set(range(12, 16))  # UTC, Лондон/Нью-Йорк сессиясы


def swings(h, l, k=2):
    """i-k шамындағы swing i шамы жабылғанда расталады. Қайтарады: confirm_idx -> [(kind, idx, price)]."""
    out = {}
    for i in range(2 * k, len(h)):
        m = i - k
        if all(h[m] > h[m - j] and h[m] >= h[m + j] for j in range(1, k + 1)):
            out.setdefault(i, []).append(("H", m, h[m]))
        if all(l[m] < l[m - j] and l[m] <= l[m + j] for j in range(1, k + 1)):
            out.setdefault(i, []).append(("L", m, l[m]))
    return out


def entries_ifvg(c, atr, valid=48, min_fvg=0.15, rmin=0.35, rmax=4.0):
    """Инверсия FVG: бір FVG қарсы жаққа денемен жабылса, ол қарсы бағыттағы аймаққа айналады; қайта тесттен кіру."""
    h, l, cl = c["h"], c["l"], c["c"]
    act, res = [], []
    for i in range(2, len(cl)):
        a = atr[i]
        if a != a or a <= 0:
            continue
        # жаңа FVG
        if l[i] > h[i - 2] and (l[i] - h[i - 2]) >= min_fvg * a:
            act.append({"d": 1, "lo": h[i - 2], "hi": l[i], "born": i})
        elif h[i] < l[i - 2] and (l[i - 2] - h[i]) >= min_fvg * a:
            act.append({"d": -1, "lo": h[i], "hi": l[i - 2], "born": i})
        # инверсия
        keep = []
        for z in act:
            if i - z["born"] > 200:
                continue
            if z["born"] != i and z["d"] == 1 and cl[i] < z["lo"]:       # өсу FVG төмен жабылды → short аймақ
                mid = (z["lo"] + z["hi"]) / 2
                risk = z["hi"] + 0.1 * a - mid
                if rmin * a <= risk <= rmax * a:
                    res.append({"i": i, "dir": -1, "entry": mid, "sl": z["hi"] + 0.1 * a, "valid": valid})
                continue
            if z["born"] != i and z["d"] == -1 and cl[i] > z["hi"]:      # түсу FVG жоғары жабылды → long аймақ
                mid = (z["lo"] + z["hi"]) / 2
                risk = mid - (z["lo"] - 0.1 * a)
                if rmin * a <= risk <= rmax * a:
                    res.append({"i": i, "dir": 1, "entry": mid, "sl": z["lo"] - 0.1 * a, "valid": valid})
                continue
            keep.append(z)
        act = keep[-30:]
    return res


def entries_turtle(c, atr, lookback=80, tol=0.1, rmin=0.35, rmax=4.0):
    """Тең биіктер/төмендер (EQH/EQL) ликвидтігін алып, денемен қайтып кіру (turtle soup). Кіру: келесі шам ашылуы."""
    h, l, cl = c["h"], c["l"], c["c"]
    sw = swings(h, l)
    highs, lows, res = [], [], []
    for i in range(len(cl)):
        for kind, m, p in sw.get(i, []):
            (highs if kind == "H" else lows).append((m, p))
        a = atr[i]
        if a != a or a <= 0 or i + 1 >= len(cl):
            continue
        highs = [(m, p) for m, p in highs if i - m <= lookback]
        lows = [(m, p) for m, p in lows if i - m <= lookback]
        for dr, pool, hit in ((-1, highs, lambda p: h[i] > p and cl[i] < p), (1, lows, lambda p: l[i] < p and cl[i] > p)):
            lv = [p for _, p in pool]
            eq = [p for j, p in enumerate(lv) if any(abs(p - q) <= tol * a for q in lv[:j] + lv[j + 1:])]  # ≥2 жақын деңгей
            if not eq:
                continue
            level = max(eq) if dr < 0 else min(eq)
            if not hit(level):
                continue
            sl = h[i] + 0.1 * a if dr < 0 else l[i] - 0.1 * a
            risk = abs(cl[i] - sl)
            if rmin * a <= risk <= rmax * a:
                res.append({"i": i, "dir": dr, "entry": None, "sl": sl, "valid": 1})   # market, келесі шамның ашылуы
                if dr < 0:
                    highs = [(m, p) for m, p in highs if p < level - tol * a]
                else:
                    lows = [(m, p) for m, p in lows if p > level + tol * a]
                break
    return res


def entries_ob(c, atr, valid=48, disp=1.0, rmin=0.35, rmax=4.0):
    """Order block: swing бұзатын күшті импульстен (дене ≥ disp·ATR) бұрынғы соңғы қарсы шам; кіру — OB ортасы."""
    h, l, o, cl = c["h"], c["l"], c["o"], c["c"]
    sw = swings(h, l)
    hi_lv, lo_lv, res = [], [], []
    for i in range(len(cl)):
        for kind, m, p in sw.get(i, []):
            (hi_lv if kind == "H" else lo_lv).append(p)
        hi_lv, lo_lv = hi_lv[-3:], lo_lv[-3:]
        a = atr[i]
        if a != a or a <= 0 or i < 6:
            continue
        body = cl[i] - o[i]
        if body >= disp * a and hi_lv and cl[i] > max(hi_lv):               # өсу BOS → bullish OB
            j = next((j for j in range(i - 1, max(i - 6, 0), -1) if cl[j] < o[j]), None)
            if j is not None:
                lo, hi = l[j], h[j]
                mid = (lo + hi) / 2
                sl = lo - 0.1 * a
                if rmin * a <= mid - sl <= rmax * a and cl[i] > mid:
                    res.append({"i": i, "dir": 1, "entry": mid, "sl": sl, "valid": valid})
            hi_lv = []
        elif -body >= disp * a and lo_lv and cl[i] < min(lo_lv):            # түсу BOS → bearish OB
            j = next((j for j in range(i - 1, max(i - 6, 0), -1) if cl[j] > o[j]), None)
            if j is not None:
                lo, hi = l[j], h[j]
                mid = (lo + hi) / 2
                sl = hi + 0.1 * a
                if rmin * a <= sl - mid <= rmax * a and cl[i] < mid:
                    res.append({"i": i, "dir": -1, "entry": mid, "sl": sl, "valid": valid})
            lo_lv = []
    return res


def simulate(c, ents, rr, max_hold=96):
    """Бір уақытта бір мәміле. Қайтарады: тізім {t, r, dir, i_fill}. r — комиссиясыз, R өлшемінде."""
    h, l, o, cl, t = c["h"], c["l"], c["o"], c["c"], c["t"]
    n, free, out = len(cl), -1, []
    for e in sorted(ents, key=lambda x: x["i"]):
        i = e["i"]
        if i <= free:
            continue
        d, sl = e["dir"], e["sl"]
        fill = None
        if e["entry"] is None:
            if i + 1 >= n:
                continue
            fill, entry = i + 1, o[i + 1]
            if (d > 0 and entry <= sl) or (d < 0 and entry >= sl):
                continue
            tp = entry + d * rr * abs(entry - sl)
            risk = abs(entry - sl)
            start = fill                                                  # ашылу бағасымен кірдік: сол шамда SL/TP тексеріледі
        else:
            entry = e["entry"]; risk = abs(entry - sl); tp = entry + d * rr * risk
            for j in range(i + 1, min(i + 1 + e["valid"], n)):
                if (d > 0 and l[j] <= entry) or (d < 0 and h[j] >= entry):
                    fill = j                                             # SL-ға дейін міндетті түрде entry-ден өтеді → толады, SL сол шамда тексеріледі
                    break
                if (d > 0 and h[j] >= tp) or (d < 0 and l[j] <= tp):
                    break                                                # толмай жатып TP-ға жетті — ордер бас тартылды
            if fill is None:
                continue
            start = fill
        res = None
        for j in range(start, min(start + max_hold, n)):
            hit_sl = (l[j] <= sl) if d > 0 else (h[j] >= sl)
            hit_tp = (h[j] >= tp) if d > 0 else (l[j] <= tp)
            if hit_sl:
                res = (-1.0, j); break
            if hit_tp and not (j == fill and e["entry"] is not None):   # лимит толған шамда TP есепке алынбайды (ретін білмейміз)
                res = (rr, j); break
        if res is None:
            j = min(start + max_hold, n) - 1
            res = (d * (cl[j] - entry) / risk, j)
        free = res[1]
        out.append({"t": t[fill], "r": res[0], "dir": d, "cost_base": entry / risk})   # cost_r = 2·bps/1e4 · entry/risk
    return out


def summarize(trades, bps):
    n = len(trades)
    if n < 5:
        return f"n={n:<5d} (аз)"
    gross = [x["r"] for x in trades]
    net = [x["r"] - 2 * bps / 1e4 * x["cost_base"] for x in trades]
    m = statistics.mean(net)
    sd = statistics.pstdev(net) or 1e-9
    ci = 1.96 * sd / math.sqrt(n)
    win = sum(1 for g in gross if g > 0) / n
    return f"n={n:<5d} win={win * 100:4.0f}%  брутто={statistics.mean(gross):+.3f}R  нетто={m:+.3f}R ±{ci:.3f}"


def load(data_dir, sym, tf):
    p = Path(data_dir) / f"{sym}_{tf}.json"
    return eng.load_candles(p) if p.exists() else None


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default="data")
    ap.add_argument("--base", nargs="+", default=["15m", "1h"])
    ap.add_argument("--rr", type=float, default=2.0)
    ap.add_argument("--fee-bps", type=float, default=5.0)
    ap.add_argument("--slip-bps", type=float, default=1.0)
    a = ap.parse_args(argv)
    bps = a.fee_bps + a.slip_bps
    syms = sorted({p.name.split("_")[0] for p in Path(a.data_dir).glob("*_1d.json")})
    models = {"IFVG (инверсия)": entries_ifvg, "Turtle soup (EQH/EQL)": entries_turtle, "Order block": entries_ob}
    print(f"RR={a.rr}, комиссия+slippage={bps:g} bps бір жаққа. нетто ± 95% сенім аралығы. Символдар: {', '.join(syms)}")
    for base in a.base:
        for name, fn in models.items():
            allt = []
            for s in syms:
                c, d1 = load(a.data_dir, s, base), load(a.data_dir, s, "1d")
                if not c or not d1:
                    continue
                dn = bt.raw_donchian({"h": d1["h"], "l": d1["l"], "c": d1["c"]})
                atr = eng.atr_series(c, 14)
                for tr in simulate(c, fn(c, atr), a.rr):
                    idx = bisect.bisect_right(d1["t"], tr["t"] - 86400) - 1     # тек жабылған күндік шам
                    if idx < 200:
                        continue
                    al = dn[idx] if tr["dir"] > 0 else 1 - dn[idx]
                    tr["al"], tr["hour"] = al, (tr["t"] // 3600) % 24
                    allt.append(tr)
            allt.sort(key=lambda x: x["t"])
            if not allt:
                print(f"\n[{base}] {name}: дерек жоқ")
                continue
            mid = allt[len(allt) // 2]["t"]
            print(f"\n[{base}] {name}")
            groups = [("барлығы", lambda x: True), ("күндік тренд бойынша (aligned ≥0.67)", lambda x: x["al"] >= 0.67),
                      ("тренд қарсы (aligned <0.33)", lambda x: x["al"] < 0.33), ("aligned + killzone", lambda x: x["al"] >= 0.67 and x["hour"] in KILL_HOURS)]
            for gname, f in groups:
                sub = [x for x in allt if f(x)]
                print(f"  {gname:<40s} {summarize(sub, bps)}")
                print(f"  {'':<40s} 1-жарты: {summarize([x for x in sub if x['t'] < mid], bps)}")
                print(f"  {'':<40s} 2-жарты: {summarize([x for x in sub if x['t'] >= mid], bps)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

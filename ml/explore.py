"""Қай жағдайда сетап жұмыс істейді? Белгілер бойынша net expectancy кестесі, екі кезеңде.

Қолдану:
    python ml/explore.py
    python ml/explore.py --split 0.6 --min-n 30 --fee-bps 5 --slip-bps 1

Деректі уақыт бойынша екіге бөледі: «іздеу» (алғашқы 60%) және «тексеру» (соңғы 40%).
Жұмыс істейді деп тек екі кезеңде де оң (≥ +0.10R, комиссиядан кейін) және жеткілікті n болған топтарды санаймыз.
Көп топ тексерілгендіктен, кездейсоқ «табылатын» топ саны да есептеліп көрсетіледі: табылған саны оған жақын болса, ол жай кездейсоқтық.
"""
import argparse
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd


def side(x):
    return "жоқ" if pd.isna(x) else ("сәйкес" if x > 0 else "қарсы" if x < 0 else "бейтарап")


def groupings(df):
    g = {}
    g["таймфрейм"] = df["tf_min"].map(lambda m: f"{m}m" if m < 60 else f"{m // 60}h")
    g["жұп"] = df["symbol"]
    g["бағыт"] = df["dir"].map({1: "long", -1: "short"})
    g["UTC сағат (4с блок)"] = (df["hour"] // 4 * 4).map(lambda h: f"{h:02d}-{h + 4:02d}")
    g["killzone (UTC)"] = df["hour"].map(lambda h: "Лондон 7-10" if 7 <= h < 10 else "Нью-Йорк 12-15" if 12 <= h < 15 else "басқа уақыт")
    g["апта күні"] = df["dow"].map(lambda d: ["дс", "сс", "ср", "бс", "жм", "сб", "жс"][int(d)])
    for tf in ("1h", "4h", "1d"):
        if f"htf_{tf}_ema_side" in df:
            g[f"{tf} баға EMA50-ге қатысты"] = df[f"htf_{tf}_ema_side"].map(side)
            g[f"{tf} EMA50/EMA200 тізбегі"] = df[f"htf_{tf}_ema_stack"].map(side)
    if "htf_1h_ema_side" in df and "htf_4h_ema_side" in df:
        a, b = df["htf_1h_ema_side"], df["htf_4h_ema_side"]
        g["1h және 4h бірге"] = pd.Series(np.where(a.isna() | b.isna(), "жоқ", np.where((a > 0) & (b > 0), "екеуі сәйкес", np.where((a < 0) & (b < 0), "екеуі қарсы", "аралас"))), index=df.index)
    if "htf_4h_range_pos" in df:
        g["4h диапазондағы орын (1 = қолайлы)"] = pd.cut(df["htf_4h_range_pos"], [-0.01, 0.33, 0.66, 1.01]).astype(str)
    if "htf_1d_donch_align" in df:
        g["1d Donchian тренд сәйкестігі (1 = толық)"] = pd.cut(df["htf_1d_donch_align"], [-0.01, 0.33, 0.67, 1.01]).astype(str)
    g["premium/discount (1 = қолайлы)"] = pd.cut(df["pd_align"], [-0.01, 0.33, 0.66, 1.01]).astype(str)
    g["sweep тереңдігі, ATR"] = pd.cut(df["depth_atr"], [0, 0.2, 0.5, 1, 99]).astype(str)
    g["FVG өлшемі, ATR"] = pd.cut(df["fvg_atr"], [0, 0.15, 0.3, 0.6, 99]).astype(str)
    g["displacement, ATR"] = pd.cut(df["disp_atr"], [0, 0.8, 1.2, 1.8, 99]).astype(str)
    g["тәуекел, ATR"] = pd.cut(df["risk_atr"], [0, 1, 2, 3, 99]).astype(str)
    g["MSS-ке дейінгі шам"] = pd.cut(df["bars_to_mss"], [0, 2, 5, 9, 99]).astype(str)
    g["EMA тренд сәйкестігі"] = df["trend_ema"].map({0: "қарсы", 0.5: "жартылай", 1: "толық"})
    if df["rr"].nunique() > 3:
        g["RR (ликвидтік тейк)"] = pd.cut(df["rr"], [0, 2, 3, 4, 99]).astype(str)
    return g


def ci_line(x):
    n = len(x)
    if n < 2:
        return f"n={n}"
    m, se = float(x.mean()), float(x.std() / math.sqrt(n))
    return f"n={n:<5} {m:+.3f}R  95% CI [{m - 1.96 * se:+.3f}; {m + 1.96 * se:+.3f}]"


def hypothesis(df, a):
    """Алдын ала белгіленген ЖАЛҒЫЗ гипотеза (деректі қарамай тұрып): күндік Donchian трендіне сәйкес сетаптар жақсырақ."""
    col = "htf_1d_donch_align"
    if col not in df:
        return
    print("\n== Алдын ала белгіленген гипотеза: күндік Donchian трендіне сәйкес (≥ 0.67) сетаптар қалғандардан жақсы ма?")
    for part, nm in (("d", "іздеу  "), ("h", "тексеру")):
        sub = df[df.part == part]
        al, ot = sub[sub[col] >= 0.67]["r"], sub[sub[col] < 0.67]["r"]
        print(f"   {nm}  сәйкес : {ci_line(al)}")
        print(f"   {nm}  қалғаны: {ci_line(ot)}")
    kz = df["hour"].map(lambda h: 7 <= h < 10 or 12 <= h < 15)
    al = df[(df[col] >= 0.67) & kz]
    print(f"   сәйкес + killzone (UTC 7-10, 12-15), барлық кезең: {ci_line(al['r'])}")
    print("   Сенім аралығы нөлден толық жоғары болса ғана нақты edge бар деп айтуға болады (екі кезеңде де).")


def tail(z):
    return 0.5 * math.erfc(z / math.sqrt(2))


def main(argv=None):
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--setups", default=str(root / "data" / "setups.csv"))
    ap.add_argument("--split", type=float, default=0.6)
    ap.add_argument("--min-n", type=int, default=30, help="әр кезеңдегі ең аз мәміле саны")
    ap.add_argument("--min-r", type=float, default=0.10, help="екі кезеңде де қажетті ең аз expectancy (R)")
    ap.add_argument("--fee-bps", type=float, default=5.0)
    ap.add_argument("--slip-bps", type=float, default=1.0)
    a = ap.parse_args(argv)

    if not Path(a.setups).exists():
        print(f"{a.setups} жоқ. Алдымен: python ml/extract.py"); return 1
    df = pd.read_csv(a.setups).sort_values("t_fill").reset_index(drop=True)
    df["r"] = df["r"] - 2 * (a.fee_bps + a.slip_bps) / 1e4 / df["risk_pct"]       # net R
    cut = int(len(df) * a.split)
    df["part"] = np.where(df.index < cut, "d", "h")
    sd = float(df["r"].std())
    d0, h0 = df[df.part == "d"], df[df.part == "h"]
    print(f"Сетап: {len(df)} | іздеу: {len(d0)} | тексеру: {len(h0)} | комиссиядан кейін")
    print(f"Барлығы: іздеу {d0['r'].mean():+.3f}R, тексеру {h0['r'].mean():+.3f}R\n")

    found, expected = [], 0.0
    for name, key in groupings(df).items():
        print(f"== {name}")
        print(f"   {'топ':<22}{'іздеу n':>8}{'R':>8}{'тексеру n':>11}{'R':>8}")
        for k in sorted(key.dropna().unique(), key=str):
            m = key == k
            d, h = df[m & (df.part == "d")]["r"], df[m & (df.part == "h")]["r"]
            if len(d) < a.min_n or len(h) < a.min_n:
                continue
            ok = d.mean() >= a.min_r and h.mean() >= a.min_r
            # нөлдік гипотезада (шын expectancy = 0) осы топтың екі кезеңде де ≥ min_r болу ықтималдығы
            expected += tail(a.min_r / (sd / math.sqrt(len(d)))) * tail(a.min_r / (sd / math.sqrt(len(h))))
            if ok:
                found.append((name, k, len(d), d.mean(), len(h), h.mean()))
            print(f"   {str(k):<22}{len(d):>8}{d.mean():>+8.2f}{len(h):>11}{h.mean():>+8.2f}  {'✓' if ok else ''}")
        print()

    print(f"Екі кезеңде де ≥ {a.min_r:+.2f}R болған топтар: {len(found)}. Кездейсоқтықтан күтілетіні: ≈ {expected:.1f}")
    if found:
        for n, k, nd, rd, nh, rh in sorted(found, key=lambda f: -(f[3] + f[5])):
            print(f"  ✓ {n}: {k}  (іздеу {nd} мәміле {rd:+.2f}R, тексеру {nh} мәміле {rh:+.2f}R)")
    verdict = "Табылғандар кездейсоқтықтан көп емес: нақты заңдылық жоқ деп есепте." if len(found) <= expected * 1.5 + 1 else \
        "Табылғандар кездейсоқтықтан көп: бұл топтарды басқа деректе (басқа жұп, кезең) тексер."
    print(verdict)
    hypothesis(df, a)
    return 0


if __name__ == "__main__":
    sys.exit(main())

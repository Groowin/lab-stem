"""Сигналдарды жинап, ML үшін белгілер кестесін жасайды (data/setups.csv).

Қолдану:
    python ml/extract.py                          # data/ ішіндегі барлық жұп, 15m және 1h базалық таймфрейм
    python ml/extract.py --base 15m --rr 2
    python ml/extract.py --target liquidity      # тейк ликвидтік деңгейде

Әр сетап үшін белгілер тек MSS шамы жабылған сәтке дейінгі деректен есептеледі (look-ahead жоқ).
Жоғары таймфрейм (HTF) белгілері үшін тек жабылып біткен HTF шамдары алынады.
"""
import argparse
import bisect
import csv
import math
import re
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backtest as bt  # noqa: E402
import engine as eng  # noqa: E402

TF_SEC = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "2h": 7200, "4h": 14400, "1d": 86400}


def _sign(x):
    return (x > 0) - (x < 0)


def prep_htf(c, tf):
    """HTF үшін бір рет есептелетін қатарлар (бәрі себептік: тек өткенге қарайды)."""
    out = {"tf": tf, "sec": TF_SEC[tf], "t": c["t"], "c": c["c"], "h": c["h"], "l": c["l"],
           "ema50": eng.ema_series(c["c"], 50), "ema200": eng.ema_series(c["c"], 200), "atr": eng.atr_series(c, 14)}
    if tf == "1d":                                            # күндік тренд жүйесінің (Donchian ансамблі) күйі
        out["donch"] = bt.raw_donchian({"h": c["h"], "l": c["l"], "c": c["c"]})
    return out


def htf_features(htf, t_close, d):
    """t_close уақытында жабылып біткен соңғы HTF шамы бойынша белгілер; d = +1 long, -1 short."""
    p = f"htf_{htf['tf']}_"
    idx = bisect.bisect_right(htf["t"], t_close - htf["sec"]) - 1
    nan = float("nan")
    if idx < 200:
        r = {p + "ema_side": nan, p + "ema_stack": nan, p + "range_pos": nan, p + "mom": nan}
        if "donch" in htf:
            r[p + "donch_align"] = nan
        return r
    cl = htf["c"][idx]
    lo, hi = min(htf["l"][idx - 49: idx + 1]), max(htf["h"][idx - 49: idx + 1])
    pos = (cl - lo) / (hi - lo) if hi > lo else 0.5
    a = htf["atr"][idx]
    extra = {p + "donch_align": (htf["donch"][idx] if d > 0 else 1 - htf["donch"][idx])} if "donch" in htf else {}
    return {
        **extra,
        p + "ema_side": _sign(cl - htf["ema50"][idx]) * d,
        p + "ema_stack": _sign(htf["ema50"][idx] - htf["ema200"][idx]) * d,
        p + "range_pos": (1 - pos) if d > 0 else pos,           # long үшін discount, short үшін premium → жоғары мән
        p + "mom": (cl - htf["c"][idx - 10]) / a * d if a and not math.isnan(a) else nan,
    }


def build_rows(symbol, base_tf, candles, htfs, rr, target="fixed"):
    res = eng.detect(candles, rr=rr, target=target)
    H, L, C, T = candles["h"], candles["l"], candles["c"], candles["t"]
    atr = res["atr"]
    sec = TF_SEC[base_tf]
    rows = []
    for tr in res["trades"]:
        if tr["status"] not in ("win", "loss", "timeout"):
            continue
        t = tr["created_idx"]
        d = 1 if tr["dir"] == "long" else -1
        t_close = T[t] + sec                                  # шешім MSS шамы жабылғанда қабылданады
        lo, hi = min(L[max(0, t - 95): t + 1]), max(H[max(0, t - 95): t + 1])
        pos = (tr["entry"] - lo) / (hi - lo) if hi > lo else 0.5
        win_atr = [x for x in atr[max(0, t - 199): t + 1] if not math.isnan(x)]
        f = tr["feats"]
        row = {
            "symbol": symbol, "tf_min": sec // 60, "dir": d, "rr": round(tr["rr"], 6), "risk_pct": tr["risk"] / tr["entry"],
            "t_create": t_close, "t_fill": T[tr["fill_idx"]], "t_exit": T[tr["exit_idx"]] + sec,
            "status": tr["status"], "r": round(tr["r"], 6), "y": int(tr["r"] > 0),
            "fvg_atr": f["fvg_atr"], "depth_atr": f["depth_atr"], "disp_atr": f["disp_atr"], "bars_to_mss": f["bars"],
            "trend_ema": f["trend"], "risk_atr": tr["risk"] / tr["atr_at"],
            "retrace_atr": abs(C[t] - tr["entry"]) / tr["atr_at"], "sweep_dist": tr["sweep_idx"] - tr["swing_idx"],
            "pd_align": (1 - pos) if d > 0 else pos,
            "atr_ratio": tr["atr_at"] / statistics.median(win_atr),
            "mom20": (C[t] - C[t - 20]) / tr["atr_at"] * d if t >= 20 else float("nan"),
            "hour": (T[t] // 3600) % 24, "dow": ((T[t] // 86400) + 3) % 7,   # 0 = дүйсенбі
            "heur_score": tr["score"],
        }
        for h in htfs:
            row.update(htf_features(h, t_close, d))
        rows.append(row)
    return rows


def find_files(data_dir):
    out = {}
    for p in sorted(Path(data_dir).glob("*_*.json")):
        m = re.fullmatch(r"([A-Z0-9]+)_(\d+[mhd])\.json", p.name)
        if m and m.group(2) in TF_SEC:
            out.setdefault(m.group(1), {})[m.group(2)] = p
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default=str(Path(__file__).resolve().parent.parent / "data"))
    ap.add_argument("--base", nargs="+", default=["15m", "1h"], help="сигнал іздейтін таймфреймдер")
    ap.add_argument("--rr", type=float, default=2.0, help="тұрақты RR (--target fixed кезінде)")
    ap.add_argument("--target", choices=["fixed", "liquidity"], default="fixed", help="тейк: тұрақты RR немесе жақын бұзылмаған қарсы swing")
    ap.add_argument("--out", default=None)
    a = ap.parse_args(argv)

    files = find_files(a.data_dir)
    if not files:
        print(f"{a.data_dir} ішінде дерек жоқ. Алдымен: python fetch_data.py"); return 1
    out_path = Path(a.out) if a.out else Path(a.data_dir) / "setups.csv"
    all_rows = []
    for sym, tfs in files.items():
        cache = {tf: eng.load_candles(p) for tf, p in tfs.items()}
        for base in a.base:
            if base not in cache:
                continue
            htfs = [prep_htf(cache[tf], tf) for tf in sorted(cache, key=TF_SEC.get) if TF_SEC[tf] > TF_SEC[base]]
            rows = build_rows(sym, base, cache[base], htfs, a.rr, a.target)
            wins = sum(r["y"] for r in rows)
            print(f"{sym} {base}: {len(cache[base]['t'])} шам → {len(rows)} сетап, winrate {wins / len(rows) * 100:.0f}%" if rows else f"{sym} {base}: сетап жоқ")
            all_rows += rows
    if not all_rows:
        print("Сетап табылмады."); return 1
    cols = list(dict.fromkeys(k for r in all_rows for k in r))
    all_rows.sort(key=lambda r: r["t_fill"])
    with open(out_path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=cols); w.writeheader()
        for r in all_rows:
            w.writerow({k: r.get(k, "") for k in cols})
    print(f"Жазылды: {out_path} ({len(all_rows)} сетап, {len(cols)} баған)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""ICT сигнал детекторы: js/engine.js логикасының дәл Python көшірмесі.

Бұл файл тек стандартты кітапхана арқылы жұмыс істейді. Сәйкестік tests/test_parity.py-мен тексеріледі.
Шамдар: dict {"t": [...], "o": [...], "h": [...], "l": [...], "c": [...], "v": [...]} (t — секунд).
"""
import json
import math
from pathlib import Path

DEFAULTS = dict(
    rr=2.0, k=2, max_sweep_age=100, mss_window=14, retrace_window=36, max_hold=96,
    min_risk_atr=0.35, max_risk_atr=4.0, buffer_atr=0.1, min_fvg_atr=0.08,
    target="fixed",            # "fixed" — тұрақты RR; "liquidity" — жақын бұзылмаған қарсы swing деңгейі
    min_rr=1.5, max_rr=6.0, target_age=300,
)


def load_candles(path):
    """data/*.json (fetch_data.py форматы: [t, o, h, l, c, v]) немесе {time, open, ...} тізімі."""
    rows = json.loads(Path(path).read_text(encoding="utf-8"))
    out = {k: [] for k in "tohlcv"}
    for r in rows:
        if isinstance(r, dict):
            r = [r["time"], r["open"], r["high"], r["low"], r["close"], r.get("volume", 0)]
        t = float(r[0])
        if t > 1e11:
            t /= 1000.0
        o, h, l, c = float(r[1]), float(r[2]), float(r[3]), float(r[4])
        out["t"].append(int(t)); out["o"].append(o); out["c"].append(c)
        out["h"].append(max(h, o, c)); out["l"].append(min(l, o, c)); out["v"].append(float(r[5]) if len(r) > 5 else 0.0)
    order = sorted(range(len(out["t"])), key=out["t"].__getitem__)
    out = {k: [v[i] for i in order] for k, v in out.items()}
    return out


def atr_series(c, n=14):
    h, l, cl, o = c["h"], c["l"], c["c"], c["o"]
    out = [math.nan] * len(h)
    s = 0.0
    for i in range(len(h)):
        pc = cl[i - 1] if i else o[i]
        tr = max(h[i] - l[i], abs(h[i] - pc), abs(l[i] - pc))
        if i < n:
            s += tr
            if i == n - 1:
                out[i] = s / n
        else:
            out[i] = (out[i - 1] * (n - 1) + tr) / n
    return out


def ema_series(v, n):
    k = 2.0 / (n + 1)
    out = [0.0] * len(v)
    for i, x in enumerate(v):
        out[i] = x if i == 0 else x * k + out[i - 1] * (1 - k)
    return out


def _clamp(x, a, b):
    return min(b, max(a, x))


def score_setup(f, mss_window):
    s = (30 + 20 * _clamp(f["fvg_atr"] / 0.8, 0, 1) + 15 * _clamp(f["depth_atr"] / 0.5, 0, 1)
         + 15 * _clamp(f["disp_atr"] / 1.2, 0, 1) + 15 * f["trend"] + 5 * (1 - f["bars"] / mss_window))
    return int(math.floor(_clamp(s, 0, 100) + 0.5))


def detect(c, **opts):
    o = dict(DEFAULTS); o.update(opts)
    H, L, C, O = c["h"], c["l"], c["c"], c["o"]
    n = len(H)
    atr = atr_series(c, 14)
    e50, e200 = ema_series(C, 50), ema_series(C, 200)

    sw_h, sw_l, live_h, live_l = [], [], [], []
    ctxs, pending, active = [], [], None
    trades, missed = [], []
    next_id = 1

    def close_trade(tr, t, status, price):
        tr["exit_idx"] = t; tr["status"] = status; tr["exit_price"] = price
        tr["r"] = ((price - tr["entry"]) if tr["dir"] == "long" else (tr["entry"] - price)) / tr["risk"]

    def find_target(lng, entry, risk, t):
        """Entry-ден алыс, бірақ әлі бұзылмаған ең жақын қарсы swing. Тек t сәтіне дейінгі деректі қолданады."""
        arr = sw_h if lng else sw_l
        best = None
        for r in range(len(arr) - 1, -1, -1):
            z = arr[r]
            if t - z["i"] > o["target_age"]:
                break
            p = z["p"]
            dist = (p - entry) if lng else (entry - p)
            if dist < o["min_rr"] * risk or dist > o["max_rr"] * risk:
                continue
            taken = False
            for m in range(z["i"] + 1, t + 1):
                if (H[m] >= p) if lng else (L[m] <= p):
                    taken = True; break
            if taken:
                continue
            if best is None or ((p < best) if lng else (p > best)):
                best = p
        return best

    def trend_score(d, t):
        if t < 200:
            return 0.5
        px = C[t]
        if d == "long":
            return 1 if (px > e50[t] and e50[t] > e200[t]) else (0.5 if px > e200[t] else 0)
        return 1 if (px < e50[t] and e50[t] < e200[t]) else (0.5 if px < e200[t] else 0)

    k = o["k"]
    for t in range(n):
        # 1) расталған swing-тер
        j = t - k
        if j >= k:
            is_h = is_l = True
            for m in range(j - k, j + k + 1):
                if m == j:
                    continue
                if H[m] >= H[j]:
                    is_h = False
                if L[m] <= L[j]:
                    is_l = False
            if is_h:
                z = {"i": j, "p": H[j], "conf": t, "swept": False}; sw_h.append(z); live_h.append(z)
            if is_l:
                z = {"i": j, "p": L[j], "conf": t, "swept": False}; sw_l.append(z); live_l.append(z)

        # 2) ашық мәміле
        if active is not None and t > active["fill_idx"]:
            lg = active["dir"] == "long"
            hit_sl = (L[t] <= active["sl"]) if lg else (H[t] >= active["sl"])
            hit_tp = (H[t] >= active["tp"]) if lg else (L[t] <= active["tp"])
            if hit_sl:
                close_trade(active, t, "loss", active["sl"])
            elif hit_tp:
                close_trade(active, t, "win", active["tp"])
            elif t - active["fill_idx"] >= o["max_hold"]:
                close_trade(active, t, "timeout", C[t])
            if active["status"] != "open":
                active = None

        # 3) күтіп тұрған лимит ордерлер
        for q in range(len(pending) - 1, -1, -1):
            od = pending[q]
            if t <= od["created_idx"]:
                continue
            lg = od["dir"] == "long"
            filled = (L[t] <= od["entry"]) if lg else (H[t] >= od["entry"])
            if filled:
                pending.pop(q)
                od["fill_idx"] = t; od["status"] = "open"
                trades.append(od); active = od
                if (L[t] <= od["sl"]) if lg else (H[t] >= od["sl"]):
                    close_trade(od, t, "loss", od["sl"]); active = None
            elif ((C[t] < od["sl"]) if lg else (C[t] > od["sl"])) \
                    or ((H[t] >= od["tp"]) if lg else (L[t] <= od["tp"])) \
                    or t >= od["created_idx"] + o["retrace_window"]:
                pending.pop(q)
                od["status"] = "unfilled"
                missed.append(od)

        a_t = atr[t]
        if math.isnan(a_t):
            continue

        # 4) liquidity sweep
        best_h = best_l = None
        live_h = [z for z in live_h if not z["swept"] and t - z["i"] <= o["max_sweep_age"]]
        live_l = [z for z in live_l if not z["swept"] and t - z["i"] <= o["max_sweep_age"]]
        for s in live_h:
            if s["conf"] >= t:
                continue
            if H[t] > s["p"]:
                s["swept"] = True
                if C[t] < s["p"] and (best_h is None or s["p"] > best_h["p"]):
                    best_h = s
        for s in live_l:
            if s["conf"] >= t:
                continue
            if L[t] < s["p"]:
                s["swept"] = True
                if C[t] > s["p"] and (best_l is None or s["p"] < best_l["p"]):
                    best_l = s
        if best_h:
            ctxs.append({"dir": "short", "sweep_idx": t, "swing_idx": best_h["i"], "level": best_h["p"], "extreme": H[t], "depth": (H[t] - best_h["p"]) / a_t})
        if best_l:
            ctxs.append({"dir": "long", "sweep_idx": t, "swing_idx": best_l["i"], "level": best_l["p"], "extreme": L[t], "depth": (best_l["p"] - L[t]) / a_t})

        # 5) MSS + FVG → лимит ордер
        keep = []
        for cx in ctxs:
            if cx["sweep_idx"] == t:
                keep.append(cx); continue
            lng = cx["dir"] == "long"
            if t - cx["sweep_idx"] > o["mss_window"] or ((C[t] < cx["extreme"]) if lng else (C[t] > cx["extreme"])):
                continue
            cx["extreme"] = min(cx["extreme"], L[t]) if lng else max(cx["extreme"], H[t])

            arr = sw_h if lng else sw_l
            ref = None
            for r in range(len(arr) - 1, -1, -1):
                if arr[r]["i"] < cx["sweep_idx"]:
                    ref = arr[r]; break
            if ref is None:
                continue
            mss = (C[t] > ref["p"]) if lng else (C[t] < ref["p"])
            if not mss:
                keep.append(cx); continue

            fvg = None
            for jj in range(max(cx["sweep_idx"] + 1, 2), t + 1):
                if lng:
                    if L[jj] > H[jj - 2]:
                        lo, hi = H[jj - 2], L[jj]
                    else:
                        continue
                else:
                    if H[jj] < L[jj - 2]:
                        lo, hi = H[jj], L[jj - 2]
                    else:
                        continue
                size = hi - lo
                if size < o["min_fvg_atr"] * a_t:
                    continue
                if fvg is None or size > fvg["size"]:
                    fvg = {"i0": jj - 2, "i1": jj, "lo": lo, "hi": hi, "size": size}
            if fvg is None:
                continue

            entry = (fvg["lo"] + fvg["hi"]) / 2
            sl = cx["extreme"] - o["buffer_atr"] * a_t if lng else cx["extreme"] + o["buffer_atr"] * a_t
            risk = abs(entry - sl)
            if (entry >= C[t]) if lng else (entry <= C[t]):
                continue
            if risk < o["min_risk_atr"] * a_t or risk > o["max_risk_atr"] * a_t:
                continue
            if active is not None or pending:
                continue

            rr_used = o["rr"]
            if o["target"] == "liquidity":
                tp_price = find_target(lng, entry, risk, t)
                if tp_price is None:
                    continue
                rr_used = abs(tp_price - entry) / risk
            else:
                tp_price = entry + o["rr"] * risk if lng else entry - o["rr"] * risk

            feats = {"fvg_atr": fvg["size"] / a_t, "depth_atr": cx["depth"], "disp_atr": abs(C[t] - O[t]) / a_t,
                     "bars": t - cx["sweep_idx"], "trend": trend_score(cx["dir"], t)}
            pending.append({
                "id": next_id, "dir": cx["dir"], "sweep_idx": cx["sweep_idx"], "swing_idx": cx["swing_idx"], "level": cx["level"],
                "extreme": cx["extreme"], "mss_idx": t, "created_idx": t, "fvg": fvg, "entry": entry, "sl": sl,
                "tp": tp_price, "rr": rr_used, "risk": risk, "atr_at": a_t,
                "feats": feats, "score": score_setup(feats, o["mss_window"]),
                "fill_idx": None, "exit_idx": None, "exit_price": None, "status": "pending", "r": None,
            })
            next_id += 1
        ctxs = keep

    return {"trades": trades, "missed": missed, "pending": list(pending), "atr": atr, "opts": o}

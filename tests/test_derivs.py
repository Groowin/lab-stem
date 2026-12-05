"""derivs.py: (1) белгілер look-ahead-сыз, (2) жоқ эффектте жалған сигнал жоқ, (3) енгізілген эффект табылады, (4) қабаттау жұмыс істейді."""
import io
import json
import sys
import tempfile
from contextlib import redirect_stdout
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "ml"))
import derivs as dv  # noqa: E402
import engine as eng  # noqa: E402

bad = 0


def ok(c, m):
    global bad
    if not c:
        bad += 1
        print("ҚАТЕ:", m)


def make(tmp, effect, seed=0, coins=("AUSDT", "BUSDT", "CUSDT", "DUSDT"), n=1500):
    ddir, vdir = Path(tmp) / "d", Path(tmp) / "v"
    ddir.mkdir()
    vdir.mkdir()
    t0 = int(pd.Timestamp("2020-01-01").timestamp())
    for j, s in enumerate(coins):
        rng = np.random.default_rng(seed * 100 + j)
        fund = np.zeros(n)
        for i in range(1, n):
            fund[i] = 0.9 * fund[i - 1] + rng.normal(0, 0.0002)
        oi = np.exp(np.cumsum(rng.normal(0, 0.02, n))) * 1e5
        fs = pd.Series(fund).rolling(7, min_periods=5).mean().to_numpy()
        p = dv.expanding_pct(fs)
        ret = rng.normal(0.0004, 0.03, n)
        if effect:
            for i in range(n - 1):
                if not np.isnan(p[i]) and p[i] >= 0.8:
                    ret[i + 1] -= 0.006
        c = 100 * np.cumprod(1 + ret)
        rows = [[t0 + i * 86400, c[i - 1] if i else c[0], max(c[i], c[i - 1] if i else c[0]) * 1.01, min(c[i], c[i - 1] if i else c[0]) * 0.99, c[i], 1.0] for i in range(n)]
        (ddir / f"{s}_1d.json").write_text(json.dumps(rows))
        days = pd.date_range("2020-01-01", periods=n)
        pd.DataFrame({"ts_ms": [int((d + pd.Timedelta(hours=h)).timestamp() * 1000) for d in days for h in (0, 8, 16)], "rate": np.repeat(fund / 3, 3)}).to_csv(vdir / f"{s}_funding.csv", index=False)
        pd.DataFrame({"date": days.strftime("%Y-%m-%d"), "oi": oi, "oi_usd": oi * 2, "top_acct": rng.normal(1.5, 0.2, n), "top_pos": rng.normal(1.2, 0.2, n), "glob": rng.normal(2, 0.3, n), "taker": rng.normal(1, 0.1, n)}).to_csv(vdir / f"{s}_metrics.csv", index=False)
    return str(ddir), str(vdir)


def run(args):
    buf = io.StringIO()
    with redirect_stdout(buf):
        rc = dv.main(args)
    return rc, buf.getvalue()


def tvals(out, title, feat_label, horizon):
    sec = out.split(f"Оқиға зерттеуі ({title})")[1].split("\n== ")[0].split("Қабаттау")[0]
    part = sec.split(f"горизонт {horizon}")[1].split(" горизонт")[0]
    line = [l for l in part.split("\n") if l.strip().startswith(feat_label)][0]
    return float(line.split("Q5−Q1")[1].split("(t")[1].split(",")[0])


# (1) look-ahead жоқ: деректі кесіп, белгілерді салыстыру
with tempfile.TemporaryDirectory() as tmp:
    dd, vd = make(tmp, False, seed=1)
    d = eng.load_candles(Path(dd) / "AUSDT_1d.json")
    fund, met = dv.load_dv(vd, "AUSDT")
    full = dv.features(d, fund, met)
    cut = 900
    dcut = {k: (v[:cut] if isinstance(v, list) else v) for k, v in d.items()}
    sub = dv.features(dcut, fund, met)
    for col in ("fund7", "oi7", "lsp", "tk", "fund7_p", "oi7_p", "lsp_p", "tk_p"):
        a, b = full[col].iloc[: cut - 1].to_numpy(), sub[col].iloc[: cut - 1].to_numpy()
        ok(np.allclose(a, b, equal_nan=True), f"look-ahead: {col}")

# (2) эффект жоқ
with tempfile.TemporaryDirectory() as tmp:
    dd, vd = make(tmp, False, seed=2)
    rc, out = run(["--data-dir", dd, "--dv-dir", vd, "--eval-start", "2021-06-01"])
    ok(rc == 0, "rc")
    for k in ("funding (7 күн орташа)", "OI өзгерісі (7 күн)", "top-trader long/short (позиция)", "taker buy/sell"):
        t = tvals(out, "БАРЛЫҒЫ", k, "1 күн")
        ok(abs(t) < 3.5, f"эффект жоқ, бірақ t={t} ({k})")
    ok("Негізгі: тренд + vol" in out and "Crowded" in out, "қабаттау кестесі жоқ")

# (3) енгізілген эффект (funding жоғары → келесі күн −60 bps)
with tempfile.TemporaryDirectory() as tmp:
    dd, vd = make(tmp, True, seed=3)
    rc, out = run(["--data-dir", dd, "--dv-dir", vd, "--eval-start", "2021-06-01"])
    t = tvals(out, "БАРЛЫҒЫ", "funding (7 күн орташа)", "1 күн")
    ok(t < -4, f"енгізілген эффект табылмады: t={t}")
    # (4) қабаттау: funding crowded нұсқасы Sharpe-ты жақсартуы тиіс
    tab = out.split("Қабаттау")[1]
    sh = {l.split("%")[0][:26].strip(): float(l.split("%")[2].split()[1]) if False else None for l in []}
    lines = [l for l in tab.split("\n") if "→" in l or "Негізгі" in l]
    def sharpe(line):
        # баған: ... Sharpe [lo,hi] ...; Sharpe — [ ішіндегі алдыңғы сан
        return float(line.split("[")[0].split()[-1])
    base = sharpe([l for l in lines if l.startswith("Негізгі")][0])
    fl = sharpe([l for l in lines if l.startswith("funding crowded")][0])
    ok(fl > base, f"funding crowded Sharpe {fl} ≤ негізгі {base}")
print("derivs: бәрі дұрыс" if not bad else f"ҚАТЕ: {bad}")
sys.exit(1 if bad else 0)

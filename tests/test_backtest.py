"""backtest.py тесттері: look-ahead жоқ, кездейсоқ деректе жалған edge жоқ. Іске қосу: python tests/test_backtest.py"""
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ml"))
import backtest as bt  # noqa: E402


def synth(n, seed, drift=0.0, vol=0.03):
    rng = np.random.default_rng(seed)
    r = rng.normal(drift, vol, n)
    c = 100 * np.exp(np.cumsum(r))
    o = np.concatenate([[100], c[:-1]])
    h = np.maximum(o, c) * (1 + np.abs(rng.normal(0, vol / 3, n)))
    l = np.minimum(o, c) * (1 - np.abs(rng.normal(0, vol / 3, n)))
    return {"t": [1_500_000_000 + i * 86400 for i in range(n)], "o": list(o), "h": list(h), "l": list(l), "c": list(c), "v": [1.0] * n}


def cut(d, k):
    return {key: v[:k] for key, v in d.items()}


def main():
    bad = 0
    # 1) look-ahead: деректі кескенде, кесілген нүктеге дейінгі позициялар өзгермеуі керек
    d = synth(1500, 1, drift=0.0005)
    for name in bt.STRATS:
        full = bt.run(d, name, 10, 0.25, 2.0, 0.2)[1].to_numpy()
        for k in (700, 1100):
            part = bt.run(cut(d, k), name, 10, 0.25, 2.0, 0.2)[1].to_numpy()
            if not np.allclose(full[:k], np.concatenate([part])[:k], atol=1e-12):
                bad += 1; print("LOOK-AHEAD:", name, k)
    # 2) кездейсоқ серуен (drift=0): орташа Sharpe нөлге жақын, комиссиядан кейін оң болмауы керек
    for name in ("EMA 50/200", "Тренд ансамблі (3)", "Тренд (3) + vol", "TS моментум (ансамбль)", "Donchian (ансамбль)"):
        s = [bt.sharpe(bt.run(synth(1800, sd), name, 10, 0.25, 2.0, 0.2)[0]) for sd in range(40)]
        m, se = float(np.nanmean(s)), float(np.nanstd(s) / np.sqrt(len(s)))
        print(f"кездейсоқ серуен, {name}: орташа Sharpe {m:+.2f} ± {se:.2f}")
        if m > 3 * se + 0.1:
            bad += 1; print("ЖАЛҒАН EDGE:", name)
    # 3) күшті тренд: тренд стратегиялары оң нәтиже беруі керек (құбыр жұмыс істейтінін көрсетеді)
    d = synth(1800, 5, drift=0.002, vol=0.025)
    for name in ("Тренд ансамблі (3)", "Тренд (3) + vol", "TS моментум (ансамбль)", "Donchian (ансамбль)"):
        if bt.sharpe(bt.run(d, name, 10, 0.25, 2.0, 0.2)[0]) <= 0.5:
            bad += 1; print("ТРЕНДТЕ ОҢ ЕМЕС:", name)
    print("барлығы жақсы" if not bad else f"{bad} ҚАТЕ")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

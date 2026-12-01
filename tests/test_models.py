"""ml/models.py тексеруі: дрейфсіз кездейсоқ серуенде брутто күтім ≈ 0 болуы керек (симулятордың жасанды артықшылығы жоқ)."""
import statistics
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "ml"))
import engine as eng  # noqa: E402
import models as m  # noqa: E402

rng = np.random.default_rng(11)
n, sub = 60000, 10
p = 20000 * np.exp(np.cumsum(rng.standard_normal(n * sub) * 0.0003)).reshape(n, sub)
o = np.r_[20000, p[:-1, -1]]
c = {"t": list(range(0, n * 900, 900)), "o": o.tolist(), "h": np.maximum(p.max(1), o).tolist(),
     "l": np.minimum(p.min(1), o).tolist(), "c": p[:, -1].tolist(), "v": [1.0] * n}
atr = eng.atr_series(c, 14)
bad = []
for name, fn in (("ifvg", m.entries_ifvg), ("turtle", m.entries_turtle), ("ob", m.entries_ob)):
    tr = m.simulate(c, fn(c, atr), 2.0)
    g = statistics.mean(x["r"] for x in tr)
    se = statistics.pstdev([x["r"] for x in tr]) / len(tr) ** 0.5
    print(f"{name}: n={len(tr)} брутто={g:+.3f}R (±{1.96 * se:.3f})")
    if len(tr) < 100 or abs(g) > 0.2 + 1.96 * se:
        bad.append(name)
print("барлығы жақсы" if not bad else f"ҚАТЕ: {bad}")
sys.exit(1 if bad else 0)

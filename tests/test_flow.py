"""ml/flow.py тексеруі: (а) кездейсоқ деректе артықшылық жоқ, (б) ендірілген заңдылық табылады (құрал сезімталдығы)."""
import json, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parent.parent
rng = np.random.default_rng(2)

def make(d, sym, planted):
    n = 30000
    t0 = 1_600_000_000 // 3600 * 3600
    v = rng.uniform(50, 150, n)
    share = np.clip(0.5 + rng.normal(0, 0.05, n), 0.2, 0.8)      # taker-buy үлесі
    r = rng.normal(0, 0.004, n)
    if planted:                                                   # соңғы 24 сағ ағын болашақ қайтарымды болжайды
        imb = pd_roll(2 * share - 1, 24)
        r[24:] += 0.00002 * imb[:-24] / (np.std(imb) + 1e-9) * 40
    c = 100 * np.exp(np.cumsum(r)); o = np.r_[100, c[:-1]]
    rows = [[t0 + i * 3600, o[i], max(o[i], c[i]) * 1.001, min(o[i], c[i]) * 0.999, c[i], v[i], v[i] * share[i]] for i in range(n)]
    json.dump(rows, open(d / f"{sym}_1h_flow.json", "w"))
    json.dump([[t0 + i * 28800, float(rng.normal(1e-4, 5e-5))] for i in range(n // 8)], open(d / f"{sym}_funding.json", "w"))
    json.dump([[t0 + i * 3600, 1e6 * (1 + rng.normal(0, .01)), 1, 1, 1] for i in range(n)], open(d / f"{sym}_oi.json", "w"))

def pd_roll(x, w):
    cs = np.cumsum(np.r_[0, x]); out = np.zeros(len(x)); out[w - 1:] = (cs[w:] - cs[:-w]) / w; return out

res = {}
for planted in (False, True):
    d = Path(tempfile.mkdtemp())
    for s in ("AAAUSDT", "BBBUSDT"): make(d, s, planted)
    out = subprocess.run([sys.executable, str(ROOT / "ml/flow.py"), "--data-dir", str(d), "--cost-bps", "0"], capture_output=True, text=True, check=True).stdout
    res[planted] = out
    print(out.splitlines()[-1])
last = lambda o: int(o.splitlines()[-1].split(":")[1].split("/")[0])
ok = last(res[False]) <= 2 and last(res[True]) >= 1
print("барлығы жақсы" if ok else "ҚАТЕ: null/сезімталдық тесті өтпеді")
sys.exit(0 if ok else 1)

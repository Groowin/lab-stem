"""js/models.js мен ml/models.py бірдей мәмілелер беретінін тексереді (кездейсоқ серуен деректінде)."""
import json, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ml"))
import engine as eng, models as m  # noqa: E402

rng = np.random.default_rng(3)
n, sub = 20000, 10
p = 20000 * np.exp(np.cumsum(rng.standard_normal(n * sub) * 0.0003)).reshape(n, sub)
o = np.r_[20000, p[:-1, -1]]
h, l, cl = np.maximum(p.max(1), o), np.minimum(p.min(1), o), p[:, -1]
rows = [[1_700_000_000 + i * 900, float(o[i]), float(h[i]), float(l[i]), float(cl[i]), 1.0] for i in range(n)]
tmp = Path(tempfile.mkdtemp()) / "x_15m.json"; tmp.write_text(json.dumps(rows))
c = eng.load_candles(tmp); atr = eng.atr_series(c, 14)
js = f"""const E=require('{ROOT}/js/engine.js'),M=require('{ROOT}/js/models.js');
const c=E.parseCandles(require('fs').readFileSync('{tmp}','utf8'));const out={{}};
for(const k of ['ifvg','ob','turtle']){{const r=M.detect(c,k,{{rr:2}});out[k]=r.trades.filter(t=>t.status!=='open').map(t=>[t.fillIdx,t.dir==='long'?1:-1,t.r]);}}
console.log(JSON.stringify(out));"""
got = json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)
bad = 0
for k, fn in (("ifvg", m.entries_ifvg), ("ob", m.entries_ob), ("turtle", m.entries_turtle)):
    py = [x for x in m.simulate(c, fn(c, atr), 2.0)]
    py = [(c["t"].index(x["t"]) if False else (x["t"] - 1_700_000_000) // 900, x["dir"], x["r"]) for x in py]
    py = py[: len(got[k])] if len(py) > len(got[k]) and len(py) - len(got[k]) <= 1 else py   # соңғы ашық мәміле
    same = len(py) == len(got[k]) and all(a[0] == b[0] and a[1] == b[1] and abs(a[2] - b[2]) < 1e-6 for a, b in zip(py, got[k]))
    print(k, "JS", len(got[k]), "PY", len(py), "OK" if same else "ҚАТЕ"); bad += not same
print("барлығы жақсы" if not bad else "ҚАТЕЛЕР")
sys.exit(1 if bad else 0)

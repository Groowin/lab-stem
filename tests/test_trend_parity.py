"""trend.js (браузер/forward) ↔ ml/backtest.py (зерттеу) паритеті: тренд ансамблі (3) және vol-targeting позициялары бірдей."""
import json, subprocess, sys
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ml"))
import backtest as bt  # noqa: E402

JS = ("const E=require(process.argv[1]+'/js/engine.js'),T=require(process.argv[1]+'/js/trend.js');"
      "const c=E.makeDemoCandles({seed:5,n:1200});const r=T.raw3(c),p=T.positions(c,r);"
      "console.log(JSON.stringify({c:c.map(b=>[b.high,b.low,b.close]),r,p}))")
out = json.loads(subprocess.check_output(["node", "-e", JS, str(ROOT)]))
c = np.array(out["c"]); d = {"h": c[:, 0], "l": c[:, 1], "c": c[:, 2]}
raw = bt.raw_trend3(d); pos = bt.positions(raw, d["c"], True, 0.30, 1.5, 0.20)
e1 = np.max(np.abs(raw - np.array(out["r"]))); e2 = np.max(np.abs(pos - np.array(out["p"])))
print(f"trend паритет: raw max|Δ|={e1:.2e}, pos max|Δ|={e2:.2e}")
sys.exit(0 if e1 < 1e-9 and e2 < 1e-6 else 1)

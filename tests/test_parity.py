"""JS (js/engine.js) және Python (ml/engine.py) детекторлары бірдей нәтиже беретінін тексереді.
Node.js керек. Іске қосу: python tests/test_parity.py"""
import json
import math
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ml"))
import engine as py  # noqa: E402

JS = r"""
const E = require(process.argv[1]);
const out = [];
for (const [seed, rr, target] of [[1,1.5,'fixed'],[1,2,'fixed'],[1,3,'fixed'],[7,1.5,'fixed'],[7,2,'fixed'],[7,3,'fixed'],[21,2,'fixed'],[1,2,'liquidity'],[7,2,'liquidity'],[21,2,'liquidity'],[5,2,'liquidity']]) {
  const c = E.makeDemoCandles({ seed, n: 5000 });
  const r = E.detectSignals(c, { rr, target });
  const pick = t => [t.createdIdx, t.dir, t.entry, t.sl, t.tp, t.status, t.exitIdx, t.fillIdx, t.r, t.score, t.rr];
  out.push({ seed, rr, target, candles: c, trades: r.trades.map(pick), missed: r.missed.map(pick), pending: r.pending.map(pick) });
}
console.log(JSON.stringify(out));
"""


def main():
    if not shutil.which("node"):
        print("Node.js жоқ, тест өткізілді"); return 0
    res = subprocess.run(["node", "-e", JS, str(ROOT / "js" / "engine.js")], capture_output=True, text=True, check=True)
    cases = json.loads(res.stdout)
    bad = checked = 0
    for cs in cases:
        c = {k: [b[n] for b in cs["candles"]] for k, n in zip("tohlcv", ["time", "open", "high", "low", "close", "volume"])}
        r = py.detect(c, rr=cs["rr"], target=cs["target"])
        pick = lambda t: [t["created_idx"], t["dir"], t["entry"], t["sl"], t["tp"], t["status"], t["exit_idx"], t["fill_idx"], t["r"], t["score"], t["rr"]]  # noqa: E731
        for name in ("trades", "missed", "pending"):
            a, b = cs[name], [pick(t) for t in r[name]]
            ok = len(a) == len(b)
            if ok:
                for x, y in zip(a, b):
                    for u, v in zip(x, y):
                        if isinstance(u, float) or isinstance(v, float):
                            if not (u is None and v is None) and abs(u - v) > 1e-9:
                                ok = False
                        elif u != v:
                            ok = False
            checked += len(a)
            if not ok:
                bad += 1; print("ҚАТЕ", cs["seed"], cs["rr"], cs["target"], name, len(a), len(b))
    print(f"тексерілді {checked} жазба, айырмашылық: {bad}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

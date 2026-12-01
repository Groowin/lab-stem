"""Тест үшін ұзақ жасанды дерек жасайды (нақты нарық емес!): 15m → 1h, 4h, 1d.
Мақсаты: құбырдың жұмыс істеуін және look-ahead/leak жоқ екенін тексеру.
Қолдану: python tests/demo_data.py <шығыс қалта> [шам саны]   (Node.js керек)"""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JS = "const E=require(process.argv[1]);const [seed,n]=[Number(process.argv[2]),Number(process.argv[3])];" \
     "const c=E.makeDemoCandles({seed,n,price:seed*1000+20000});console.log(JSON.stringify(c.map(b=>[b.time,b.open,b.high,b.low,b.close,b.volume])))"


def resample(rows, sec):
    out, cur = [], None
    for t, o, h, l, c, v in rows:
        b = t - t % sec
        if cur is None or cur[0] != b:
            if cur: out.append(cur)
            cur = [b, o, h, l, c, v]
        else:
            cur[2] = max(cur[2], h); cur[3] = min(cur[3], l); cur[4] = c; cur[5] += v
    return out


def main():
    out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 60000
    for seed, sym in [(3, "AAAUSDT"), (11, "BBBUSDT")]:
        rows = json.loads(subprocess.run(["node", "-e", JS, str(ROOT / "js" / "engine.js"), str(seed), str(n)], capture_output=True, text=True, check=True).stdout)
        for tf, sec in [("15m", 900), ("1h", 3600), ("4h", 14400), ("1d", 86400)]:
            (out / f"{sym}_{tf}.json").write_text(json.dumps(resample(rows, sec) if sec != 900 else rows, separators=(",", ":")))
    print("дайын:", out)


if __name__ == "__main__":
    main()

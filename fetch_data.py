#!/usr/bin/env python3
"""Binance-тен шам деректерін жүктейді (API кілті керек емес, тек Python 3 stdlib).

Қолдану:
    python fetch_data.py                       # BTCUSDT, ETHUSDT · 15m, 1h · соңғы 90 күн
    python fetch_data.py --symbols BTCUSDT SOLUSDT --tfs 15m 1h 4h --days 180

Нәтиже: data/<SYMBOL>_<TF>.json және data/manifest.json (сайт осыны өзі оқиды).
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HOSTS = ["https://data-api.binance.vision", "https://api.binance.com"]
TF_SECONDS = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "2h": 7200, "4h": 14400, "1d": 86400}
OUT = Path(__file__).resolve().parent / "data"


def get_json(path, params, retries=4):
    """Бірнеше хостты және қайталауды байқап көреді."""
    last = None
    for attempt in range(retries):
        for host in HOSTS:
            url = f"{host}{path}?{urllib.parse.urlencode(params)}"
            try:
                with urllib.request.urlopen(url, timeout=20) as r:
                    return json.load(r)
            except urllib.error.HTTPError as e:
                last = e
                if e.code in (418, 429):
                    time.sleep(5 * (attempt + 1))
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                last = e
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Binance жауап бермеді: {last}")


def fetch_klines(symbol, tf, days):
    step_ms = TF_SECONDS[tf] * 1000
    end = int(time.time() * 1000)
    start = end - days * 86400 * 1000
    rows, cursor = [], start
    while cursor < end:
        chunk = get_json("/api/v3/klines", {"symbol": symbol, "interval": tf, "startTime": cursor, "endTime": end, "limit": 1000})
        if not chunk:
            break
        rows.extend(chunk)
        nxt = chunk[-1][0] + step_ms
        if nxt <= cursor:
            break
        cursor = nxt
        time.sleep(0.15)  # лимитті сақтау үшін
    # тек жабылған шамдар, қайталануларсыз
    now_ms = int(time.time() * 1000)
    seen, out = set(), []
    for k in rows:
        t = k[0]
        if t in seen or t + step_ms > now_ms:
            continue
        seen.add(t)
        out.append([t // 1000, float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5])])
    out.sort(key=lambda r: r[0])
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--symbols", nargs="+", default=["BTCUSDT", "ETHUSDT"])
    ap.add_argument("--tfs", nargs="+", default=["15m", "1h"], choices=sorted(TF_SECONDS))
    ap.add_argument("--days", type=int, default=90)
    a = ap.parse_args(argv)

    OUT.mkdir(exist_ok=True)
    manifest = []
    for sym in a.symbols:
        for tf in a.tfs:
            sym = sym.upper()
            print(f"{sym} {tf}: жүктеп жатыр...", end=" ", flush=True)
            try:
                rows = fetch_klines(sym, tf, a.days)
            except Exception as e:  # noqa: BLE001
                print(f"қате: {e}")
                continue
            if len(rows) < 60:
                print(f"шам аз ({len(rows)}), өткізіп жіберді")
                continue
            name = f"{sym}_{tf}.json"
            (OUT / name).write_text(json.dumps(rows, separators=(",", ":")), encoding="utf-8")
            manifest.append({"symbol": sym, "tf": tf, "file": name, "candles": len(rows), "last": rows[-1][0]})
            print(f"{len(rows)} шам")
    if not manifest:
        print("Ешқандай дерек жүктелмеді. Интернетті тексер немесе VPN қос (Binance кейбір елдерде бұғатталған).")
        return 1
    # бұрынғы manifest-пен біріктіреміз: әр таймфреймді бөлек жүктесе де тізім толық қалады
    mpath = OUT / "manifest.json"
    merged = {}
    if mpath.exists():
        try:
            for m in json.loads(mpath.read_text(encoding="utf-8")):
                if (OUT / m["file"]).exists():
                    merged[(m["symbol"], m["tf"])] = m
        except (ValueError, KeyError, TypeError):
            pass
    for m in manifest:
        merged[(m["symbol"], m["tf"])] = m
    allm = sorted(merged.values(), key=lambda m: (m["symbol"], TF_SECONDS[m["tf"]]))
    mpath.write_text(json.dumps(allm, indent=1), encoding="utf-8")
    print(f"Дайын: {len(manifest)} файл жүктелді, manifest-те барлығы {len(allm)}. Енді сайтты ашу үшін: python -m http.server 8000")
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Ағын (flow) деректерін жүктейді: taker buy көлемі (CVD), funding rate, open interest. Кілт керек емес, тек stdlib.

Көздері (көпшілікке ашық):
  - Spot 1h шамдар taker-buy көлемімен: data-api.binance.vision
  - Funding тарихы (айлық zip) және OI метрикалары (күндік zip, 5 мин): data.binance.vision, USDT-M futures

Қолдану: python ml/fetch_flow.py --symbols BTCUSDT ETHUSDT --days 1200 --out data/flow
"""
import argparse
import csv
import io
import json
import sys
import time
import urllib.error
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

VISION = "https://data.binance.vision/data/futures/um"
API = ["https://data-api.binance.vision", "https://api.binance.com"]


def http(url, tries=3, timeout=30):
    for k in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(1 + k)
        except (urllib.error.URLError, TimeoutError, OSError):
            time.sleep(1 + k)
    return None


def klines_flow(sym, days):
    """1h spot шамдар: [t, o, h, l, c, volume, taker_buy_base_volume]."""
    end, start, rows = int(time.time() * 1000), int((time.time() - days * 86400) * 1000), []
    cur = start
    while cur < end:
        chunk = None
        for host in API:
            raw = http(f"{host}/api/v3/klines?symbol={sym}&interval=1h&startTime={cur}&endTime={end}&limit=1000")
            if raw:
                chunk = json.loads(raw)
                break
        if not chunk:
            break
        rows.extend(chunk)
        nxt = chunk[-1][0] + 3600_000
        if nxt <= cur:
            break
        cur = nxt
        time.sleep(0.12)
    now = int(time.time() * 1000)
    seen, out = set(), []
    for k in rows:
        if k[0] in seen or k[0] + 3600_000 > now:
            continue
        seen.add(k[0])
        out.append([k[0] // 1000, float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5]), float(k[9])])
    out.sort()
    return out


def funding(sym, months):
    out = []
    today = datetime.now(timezone.utc).replace(day=1)
    for i in range(months, -1, -1):
        y, m = today.year, today.month - i
        while m <= 0:
            y, m = y - 1, m + 12
        raw = http(f"{VISION}/monthly/fundingRate/{sym}/{sym}-fundingRate-{y}-{m:02d}.zip")
        if not raw:
            continue
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            for row in csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))):
                try:
                    out.append([int(row[0]) // 1000, float(row[2])])
                except (ValueError, IndexError):
                    continue
    out.sort()
    return out


def metrics_day(args):
    sym, day = args
    raw = http(f"{VISION}/daily/metrics/{sym}/{sym}-metrics-{day:%Y-%m-%d}.zip")
    if not raw:
        return []
    rows = []
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        for r in csv.DictReader(io.TextIOWrapper(z.open(z.namelist()[0]))):
            try:
                t = int(datetime.strptime(r["create_time"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc).timestamp())
                if t % 3600 == 0:                       # тек сағат басындағы жазба
                    rows.append([t, float(r["sum_open_interest"]), float(r["sum_open_interest_value"] or 0),
                                 float(r["sum_toptrader_long_short_ratio"] or 0), float(r["sum_taker_long_short_vol_ratio"] or 0)])
            except (ValueError, KeyError, TypeError):
                continue
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--symbols", nargs="+", default=["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"])
    ap.add_argument("--days", type=int, default=1200)
    ap.add_argument("--out", default="data/flow")
    a = ap.parse_args(argv)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for sym in a.symbols:
        k = klines_flow(sym, a.days)
        f = funding(sym, a.days // 30 + 1)
        today = datetime.now(timezone.utc).date()
        days = [datetime.combine(today - timedelta(days=i), datetime.min.time()) for i in range(1, a.days + 1)]
        with ThreadPoolExecutor(12) as ex:
            oi = sorted(r for part in ex.map(metrics_day, [(sym, d) for d in days]) for r in part)
        print(f"{sym}: шам {len(k)}, funding {len(f)}, OI/метрика {len(oi)}", flush=True)
        (out / f"{sym}_1h_flow.json").write_text(json.dumps(k, separators=(",", ":")))
        (out / f"{sym}_funding.json").write_text(json.dumps(f, separators=(",", ":")))
        (out / f"{sym}_oi.json").write_text(json.dumps(oi, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())

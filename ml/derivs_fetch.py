"""Binance USDT-M futures архивінен (data.binance.vision, кілтсіз, аймақ бұғатынсыз) funding және "metrics" (OI, top-trader/global long-short, taker ratio) жүктеу.

Шығыс (--out, әдепкі data_dv):
  <SYM>_funding.csv  — ts_ms, rate (әр 8 сағат сайынғы funding, ай сайынғы архивтен)
  <SYM>_metrics.csv  — date, oi, oi_usd, top_acct, top_pos, glob, taker (5 минуттық метрикалардың күндік қорытындысы: OI = күн соңы, қалғаны = орташа)
Қайта іске қосқанда бар күндер/айлар өткізіледі. Қолжетімсіз файл (404) — қате емес.
Қолдану: python ml/derivs_fetch.py [--syms BTCUSDT,ETHUSDT,...] [--start 2021-01-01] [--out data_dv]
"""
import argparse
import csv
import datetime as dt
import io
import sys
import time
import urllib.error
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BASE = "https://data.binance.vision/data/futures/um"
SYMS = "BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,LTCUSDT".split(",")


def get(url, tries=3):
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "lab-stem-dv/1.0"}), timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                return None
        except Exception:  # noqa: BLE001
            pass
        time.sleep(1.0 * (k + 1))
    return None


def _rows(raw):
    z = zipfile.ZipFile(io.BytesIO(raw))
    with z.open(z.namelist()[0]) as f:
        return list(csv.DictReader(io.TextIOWrapper(f, encoding="utf-8")))


def _num(x):
    try:
        v = float(x)
        return v if v == v else None
    except (TypeError, ValueError):
        return None


def parse_funding(raw):
    out = []
    for r in _rows(raw):
        ts = _num(r.get("calc_time") or r.get("fundingTime"))
        rate = _num(r.get("last_funding_rate") if r.get("last_funding_rate") is not None else r.get("fundingRate"))
        if ts is not None and rate is not None:
            out.append((int(ts), rate))
    return out


def parse_metrics(raw):
    """5 минуттық жолдар → бір күндік жол: (oi, oi_usd) = соңғы мән; қалғаны = орташа."""
    rows = _rows(raw)
    if not rows:
        return None
    mean = lambda k: (lambda v: sum(v) / len(v) if v else None)([x for x in (_num(r.get(k)) for r in rows) if x is not None])  # noqa: E731
    last = lambda k: next((x for x in (_num(r.get(k)) for r in reversed(rows)) if x is not None), None)  # noqa: E731
    day = str(rows[0].get("create_time", ""))[:10]
    return [day, last("sum_open_interest"), last("sum_open_interest_value"), mean("count_toptrader_long_short_ratio"),
            mean("sum_toptrader_long_short_ratio"), mean("count_long_short_ratio"), mean("sum_taker_long_short_vol_ratio")]


def months(start, end):
    y, m = start.year, start.month
    while (y, m) <= (end.year, end.month):
        yield y, m
        m += 1
        if m == 13:
            y, m = y + 1, 1


def fetch_symbol(sym, out, start, today, pool):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    # funding (ай сайын; ағымдағы ай архивте жоқ)
    fp = out / f"{sym}_funding.csv"
    have = {}
    if fp.exists():
        with open(fp, newline="") as f:
            for r in csv.reader(f):
                if r and r[0] != "ts_ms":
                    have[int(r[0])] = r[1]
    need = [(y, m) for y, m in months(dt.date(2019, 9, 1), dt.date(today.year, today.month, 1) - dt.timedelta(days=1))]
    have_months = {(dt.datetime.utcfromtimestamp(t / 1000).year, dt.datetime.utcfromtimestamp(t / 1000).month) for t in have}
    todo = [(y, m) for y, m in need if (y, m) not in have_months]
    nf = 0
    for res in pool.map(lambda ym: get(f"{BASE}/monthly/fundingRate/{sym}/{sym}-fundingRate-{ym[0]}-{ym[1]:02d}.zip"), todo):
        if res:
            for ts, rate in parse_funding(res):
                have[ts] = rate
                nf += 1
    with open(fp, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["ts_ms", "rate"])
        for t in sorted(have):
            w.writerow([t, have[t]])
    # metrics (күн сайын)
    mp = out / f"{sym}_metrics.csv"
    got = {}
    if mp.exists():
        with open(mp, newline="") as f:
            for r in csv.reader(f):
                if r and r[0] != "date":
                    got[r[0]] = r
    days = []
    d = start
    while d < today:
        if d.isoformat() not in got:
            days.append(d)
        d += dt.timedelta(days=1)
    nm = 0
    for dday, res in zip(days, pool.map(lambda d: get(f"{BASE}/daily/metrics/{sym}/{sym}-metrics-{d.isoformat()}.zip"), days)):
        if res:
            row = parse_metrics(res)
            if row:
                got[row[0]] = [("" if v is None else v) for v in row]
                nm += 1
    with open(mp, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", "oi", "oi_usd", "top_acct", "top_pos", "glob", "taker"])
        for k in sorted(got):
            w.writerow(got[k])
    print(f"{sym}: funding {len(have)} жол (+{nf}), metrics {len(got)} күн (+{nm}), сұралған күн {len(days)}", flush=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--syms", default=",".join(SYMS))
    ap.add_argument("--start", default="2021-01-01")
    ap.add_argument("--out", default="data_dv")
    ap.add_argument("--threads", type=int, default=24)
    a = ap.parse_args(argv)
    start = dt.date.fromisoformat(a.start)
    today = dt.datetime.utcnow().date()
    with ThreadPoolExecutor(a.threads) as pool:
        for s in a.syms.split(","):
            fetch_symbol(s, a.out, start, today, pool)
    return 0


if __name__ == "__main__":
    sys.exit(main())

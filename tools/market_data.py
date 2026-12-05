"""Нарық дерегін жинау (бағадан тыс ақпарат): funding, open interest, long/short арақатынасы, taker көлемі.
Binance USDT-M futures (fapi) және OKX (rubik) ашық endpoint-тері, кілт керек емес. Әр іске қосуда соңғы ~30 күн (Binance OI/ratio тарихы шектеулі)
бар CSV-ге біріктіріледі (ts бойынша қайталанбайды), сондықтан кемінде айына бір рет жұмыс істесе жеткілікті. Funding тарихы толық жүктеледі.

Қолдану: python tools/market_data.py [--out data_md] [--syms BTCUSDT,ETHUSDT,...]
Файлдар: <out>/<SYM>_<src>_<name>.csv (src = bn | okx). Қол жетпейтін көз (мысалы, аймақ бұғаты) — экранға жазылады, қате емес.
"""
import argparse
import csv
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

SYMS = "BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,LTCUSDT".split(",")
BN = "https://fapi.binance.com"
OKX = "https://www.okx.com"
STATUS = []          # (көз, endpoint, код, жол саны)
BN_BLOCKED = [False]  # Binance fapi аймақ бойынша бұғатталса (HTTP 451), қалған сұранысты өткізіп жібереміз


def http_json(url, tries=3, timeout=25):
    last = (0, None)
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "lab-stem-md/1.0", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            last = (e.code, None)
            if e.code in (400, 403, 404, 451):      # қайталаудың мәні жоқ (бұғат/жарамсыз)
                break
        except Exception:  # noqa: BLE001 — желі қатесі: қайталау
            last = (0, None)
        time.sleep(1.5 * (k + 1))
    return last


def merge_csv(path, header, rows):
    """ts (1-баған) бойынша қайталанбай біріктіреді; қанша жаңа жол қосылғанын қайтарады."""
    path = Path(path)
    old = {}
    if path.exists():
        with open(path, newline="", encoding="utf-8") as f:
            rd = csv.reader(f)
            next(rd, None)
            for r in rd:
                if r:
                    old[r[0]] = r
    new = 0
    for r in rows:
        k = str(r[0])
        if k not in old:
            new += 1
        old[k] = [str(x) for x in r]
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(header)
        for k in sorted(old, key=lambda s: int(s)):
            w.writerow(old[k])
    return new


def last_ts(path):
    path = Path(path)
    if not path.exists():
        return 0
    last = 0
    with open(path, newline="", encoding="utf-8") as f:
        rd = csv.reader(f)
        next(rd, None)
        for r in rd:
            if r:
                last = max(last, int(r[0]))
    return last


def note(src, ep, code, n):
    STATUS.append((src, ep, code, n))


# ---------------- Binance ----------------
def bn_funding(sym, out):
    p = Path(out) / f"{sym}_bn_funding.csv"
    start = last_ts(p) + 1 if p.exists() else 1546300800000      # 2019-01-01
    rows, total, code = [], 0, 0
    for _ in range(60):
        code, d = http_json(f"{BN}/fapi/v1/fundingRate?symbol={sym}&startTime={start}&limit=1000")
        if not d:
            break
        rows += [[x["fundingTime"], x["fundingRate"], x.get("markPrice", "")] for x in d]
        total += len(d)
        if len(d) < 1000:
            break
        start = int(d[-1]["fundingTime"]) + 1
    note("bn", f"{sym} funding", code, total)
    if rows:
        merge_csv(p, ["ts_ms", "rate", "mark"], rows)


def bn_hist(sym, out, path, name, header, pick):
    code, d = http_json(f"{BN}{path}?symbol={sym}&period=1h&limit=500")
    note("bn", f"{sym} {name}", code, len(d) if d else 0)
    if d:
        merge_csv(Path(out) / f"{sym}_bn_{name}.csv", header, [pick(x) for x in d])


def run_binance(sym, out):
    if BN_BLOCKED[0]:
        return
    bn_funding(sym, out)
    if STATUS and STATUS[-1][1].endswith("funding") and STATUS[-1][2] == 451:
        BN_BLOCKED[0] = True
        return
    bn_hist(sym, out, "/futures/data/openInterestHist", "oi", ["ts_ms", "oi", "oi_usd"], lambda x: [x["timestamp"], x["sumOpenInterest"], x["sumOpenInterestValue"]])
    bn_hist(sym, out, "/futures/data/globalLongShortAccountRatio", "ls_global", ["ts_ms", "ratio", "long", "short"], lambda x: [x["timestamp"], x["longShortRatio"], x["longAccount"], x["shortAccount"]])
    bn_hist(sym, out, "/futures/data/topLongShortAccountRatio", "ls_top_acct", ["ts_ms", "ratio", "long", "short"], lambda x: [x["timestamp"], x["longShortRatio"], x["longAccount"], x["shortAccount"]])
    bn_hist(sym, out, "/futures/data/topLongShortPositionRatio", "ls_top_pos", ["ts_ms", "ratio", "long", "short"], lambda x: [x["timestamp"], x["longShortRatio"], x["longAccount"], x["shortAccount"]])
    bn_hist(sym, out, "/futures/data/takerlongshortRatio", "taker", ["ts_ms", "buy_sell", "buy_vol", "sell_vol"], lambda x: [x["timestamp"], x["buySellRatio"], x["buyVol"], x["sellVol"]])


# ---------------- OKX (қосалқы көз) ----------------
def okx_get(ep, q):
    code, d = http_json(f"{OKX}{ep}?{q}")
    ok = bool(d) and d.get("code") == "0" and d.get("data")
    return code, (d["data"] if ok else None)


def run_okx(sym, out):
    ccy = sym.replace("USDT", "")
    rows, after, code = [], "", 0
    for _ in range(40):                                   # funding тарихын артқа қарай беттеу (OKX сақтаған шамада)
        code, d = okx_get("/api/v5/public/funding-rate-history", f"instId={ccy}-USDT-SWAP&limit=100" + (f"&after={after}" if after else ""))
        if not d:
            break
        rows += [[x["fundingTime"], x["fundingRate"], ""] for x in d]
        if len(d) < 100 or str(d[-1]["fundingTime"]) == after:
            break
        after = str(d[-1]["fundingTime"])
    note("okx", f"{sym} funding", code, len(rows))
    if rows:
        merge_csv(Path(out) / f"{sym}_okx_funding.csv", ["ts_ms", "rate", "mark"], rows)
    code, d = okx_get("/api/v5/rubik/stat/contracts/open-interest-volume", f"ccy={ccy}&period=1H")
    note("okx", f"{ccy} oi_vol", code, len(d) if d else 0)
    if d:
        merge_csv(Path(out) / f"{sym}_okx_oi.csv", ["ts_ms", "oi_usd", "vol_usd"], [[x[0], x[1], x[2]] for x in d])
    code, d = okx_get("/api/v5/rubik/stat/contracts/long-short-account-ratio", f"ccy={ccy}&period=1H")
    note("okx", f"{ccy} ls_global", code, len(d) if d else 0)
    if d:
        merge_csv(Path(out) / f"{sym}_okx_ls_global.csv", ["ts_ms", "ratio"], [[x[0], x[1]] for x in d])


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default="data_md")
    ap.add_argument("--syms", default=",".join(SYMS))
    a = ap.parse_args(argv)
    for s in a.syms.split(","):
        run_binance(s, a.out)
        run_okx(s, a.out)
    by = {}
    for src, ep, code, n in STATUS:
        d = by.setdefault(src, {"ok": 0, "fail": 0, "codes": set(), "rows": 0})
        d["ok" if n else "fail"] += 1
        d["codes"].add(code)
        d["rows"] += n
    for src, d in by.items():
        print(f"{src}: сәтті {d['ok']}, бос/қате {d['fail']}, HTTP кодтар {sorted(d['codes'])}, жол {d['rows']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""market_data.py: біріктіру/қайталанбау, funding беттеуі, көз қол жетпегенде қате шықпайды."""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import market_data as md  # noqa: E402

bad = 0


def ok(c, m):
    global bad
    if not c:
        bad += 1
        print("ҚАТЕ:", m)


tmp = Path(tempfile.mkdtemp())
p = tmp / "x.csv"
ok(md.merge_csv(p, ["ts_ms", "v"], [[3, 1], [1, 1], [2, 1]]) == 3, "алғашқы біріктіру")
ok(md.merge_csv(p, ["ts_ms", "v"], [[2, 9], [4, 1]]) == 1, "қайталанбау: 1 жаңа")
lines = p.read_text().strip().split("\n")
ok([x.split(",")[0] for x in lines[1:]] == ["1", "2", "3", "4"] and lines[2] == "2,9", f"тәртіп/жаңарту: {lines}")
ok(md.last_ts(p) == 4 and md.last_ts(tmp / "жоқ.csv") == 0, "last_ts")

# funding беттеуі: 1000 + 250 жол
calls = []


def fake(url, tries=3, timeout=25):
    calls.append(url)
    if "fundingRate" in url:
        st = int(url.split("startTime=")[1].split("&")[0])
        n = 1000 if len(calls) == 1 else 250
        return 200, [{"fundingTime": st + i, "fundingRate": "0.0001", "markPrice": "1"} for i in range(n)]
    if "openInterestHist" in url:
        return 200, [{"timestamp": 100 + i, "sumOpenInterest": "1", "sumOpenInterestValue": "2"} for i in range(5)]
    return 451, None


md.http_json = fake
out = tmp / "o"
md.run_binance("TESTUSDT", str(out))
f = (out / "TESTUSDT_bn_funding.csv").read_text().strip().split("\n")
ok(len(f) == 1251 and len(calls) >= 2, f"funding беттеу: {len(f)} жол, {len(calls)} сұраныс")
ok((out / "TESTUSDT_bn_oi.csv").exists() and not (out / "TESTUSDT_bn_taker.csv").exists(), "451 болса файл жасалмайды")
st = [s for s in md.STATUS if s[1].endswith("taker")]
ok(st and st[0][2] == 451 and st[0][3] == 0, "статус 451 жазылды")
# 451 болса Binance қалған символдарды өткізеді
n0 = len(calls); md.run_binance("T2USDT", str(out)); ok(len(calls) == n0 + 1 or md.BN_BLOCKED[0] is False, "451 → бұғат белгісі")
md.BN_BLOCKED[0] = True; n1 = len(calls); md.run_binance("T3USDT", str(out)); ok(len(calls) == n1, "бұғатталса сұраныс жоқ")
# OKX funding беттеуі: 100 + 100 + 30
pages = []
def okx_fake(url, tries=3, timeout=25):
    pages.append(url)
    if "funding-rate-history" in url:
        base = 10_000 if "after=" not in url else int(url.split("after=")[1]) - 1
        n = 100 if len(pages) < 3 else 30
        return 200, {"code": "0", "data": [{"fundingTime": str(base - i), "fundingRate": "0.0001"} for i in range(n)]}
    return 200, {"code": "0", "data": []}
md.http_json = okx_fake
md.run_okx("PAGEUSDT", str(out))
pf = (out / "PAGEUSDT_okx_funding.csv").read_text().strip().split("\n")
ok(len(pf) == 231, f"OKX funding беттеу: {len(pf) - 1} жол")
# OKX қате форматы
md.http_json = lambda url, tries=3, timeout=25: (200, {"code": "50000", "data": []})
md.run_okx("TESTUSDT", str(out))
ok(not (out / "TESTUSDT_okx_oi.csv").exists(), "OKX қате жауабы файл жасамайды")
print("market_data: бәрі дұрыс" if not bad else f"ҚАТЕ: {bad}")
sys.exit(1 if bad else 0)

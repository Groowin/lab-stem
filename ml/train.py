"""Walk-forward тексеру: модель тек өткен деректен үйреніп, көрмеген болашақта сетапты сүзеді.

Қолдану:
    python ml/train.py                       # data/setups.csv бойынша
    python ml/train.py --folds 6 --min-edge 0.15 --save-model

Қажет: pip install -r requirements.txt   (pandas, numpy, scikit-learn, lightgbm)

Шешім ережесі: ықтималдық p болса, күтілетін нәтиже E[R] = p·RR − (1−p). E[R] > min_edge болса ғана мәміле аламыз.
Табалдырықты тарихқа қарап «жақсарту» жоқ: ол экономикалық логикадан (RR) шығады, сондықтан overfitting аз.
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

META = {"symbol", "t_create", "t_fill", "t_exit", "status", "r", "y", "heur_score", "dir", "risk_pct", "cost_r", "r_gross"}


def make_model(n_train, seed=7):
    try:
        import lightgbm as lgb
        return lgb.LGBMClassifier(
            n_estimators=200, learning_rate=0.03, num_leaves=7, max_depth=3,
            min_child_samples=max(20, int(0.03 * n_train)), subsample=0.8, subsample_freq=1,
            colsample_bytree=0.8, reg_lambda=10.0, random_state=seed, verbosity=-1), "lightgbm"
    except Exception:  # lightgbm жоқ не оған scikit-learn жетіспейді
        from sklearn.ensemble import HistGradientBoostingClassifier
        return HistGradientBoostingClassifier(max_iter=200, learning_rate=0.05, max_depth=3, min_samples_leaf=max(20, int(0.03 * n_train)),
                                              l2_regularization=10.0, random_state=seed), "sklearn"


def parse_hours(spec):
    hrs = set()
    for part in spec.split(","):
        a, b = (part.split("-") + [None])[:2]
        hrs.update(range(int(a), int(b))) if b is not None else hrs.add(int(a))
    return hrs


def auc(y, p):
    y, p = np.asarray(y), np.asarray(p)
    pos, neg = int(y.sum()), int(len(y) - y.sum())
    if pos == 0 or neg == 0:
        return float("nan")
    ranks = pd.Series(p).rank().to_numpy()
    return float((ranks[y == 1].sum() - pos * (pos + 1) / 2) / (pos * neg))


def summarize(r):
    r = np.asarray(r, dtype=float)
    if len(r) == 0:
        return {"n": 0, "winrate": None, "expectancy": None, "total_r": 0.0, "max_dd": 0.0}
    eq = np.cumsum(r)
    dd = float(np.max(np.maximum.accumulate(np.concatenate([[0], eq])) - np.concatenate([[0], eq])))
    return {"n": int(len(r)), "winrate": float((r > 0).mean()), "expectancy": float(r.mean()), "total_r": float(r.sum()), "max_dd": dd}


def walk_forward(df, features, folds, min_edge):
    df = df.sort_values("t_fill").reset_index(drop=True)
    edges = np.linspace(0, len(df), folds + 2).astype(int)         # 0-ші бөлік тек үйрету үшін
    out, backend = [], None
    for i in range(1, folds + 1):
        test = df.iloc[edges[i]:edges[i + 1]]
        if test.empty:
            continue
        t0 = test["t_fill"].min()
        train = df.iloc[:edges[i]]
        train = train[train["t_exit"] < t0]                        # purge: нәтижесі әлі белгісіз сетаптар үйретуге кірмейді
        if len(train) < 100 or train["y"].nunique() < 2:
            continue
        model, backend = make_model(len(train))
        model.fit(train[features], train["y"])
        p = model.predict_proba(test[features])[:, 1]
        c, rr = test["cost_r"].to_numpy(), test["rr"].to_numpy()
        out.append(test.assign(p=p, fold=i, edge=p * (rr - c) - (1 - p) * (1 + c)))   # комиссиядан кейінгі күтілетін R
    if not out:
        return None, backend
    res = pd.concat(out)
    return res, backend


def random_subset_pvalue(r_all, n_pick, observed, trials=3000, seed=1):
    """Кездейсоқ таңдалған n_pick мәміленің орташа R мәні observed-тен жоғары болу ықтималдығы."""
    if n_pick == 0 or len(r_all) <= n_pick:
        return None
    rng = np.random.default_rng(seed)
    hits = sum(r_all[rng.choice(len(r_all), n_pick, replace=False)].mean() >= observed for _ in range(trials))
    return (hits + 1) / (trials + 1)


def main(argv=None):
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--setups", default=str(root / "data" / "setups.csv"))
    ap.add_argument("--folds", type=int, default=5)
    ap.add_argument("--min-edge", type=float, default=0.10, help="кіру үшін минималды күтілетін R")
    ap.add_argument("--drop", nargs="*", default=[], help="алып тастайтын белгілер")
    ap.add_argument("--fee-bps", type=float, default=5.0, help="бір жақты комиссия, bps (5 = 0.05%%, futures taker)")
    ap.add_argument("--slip-bps", type=float, default=1.0, help="бір жақты slippage, bps")
    ap.add_argument("--hours", default=None, help="тек осы UTC сағаттары, мысалы 7-10,12-15 (соңы кірмейді)")
    ap.add_argument("--save-model", action="store_true", help="барлық деректе үйретіп, data/model.* файлына сақтау")
    ap.add_argument("--report", default=str(root / "data" / "model_report.json"))
    a = ap.parse_args(argv)

    if not Path(a.setups).exists():
        print(f"{a.setups} жоқ. Алдымен: python ml/extract.py"); return 1
    df = pd.read_csv(a.setups)
    if a.hours:
        df = df[df["hour"].isin(parse_hours(a.hours))].reset_index(drop=True)
        print(f"Сессия сүзгісі (UTC {a.hours}): {len(df)} сетап қалды")
    # комиссия + slippage R бірлікке аударылады: тар стоп = қымбат мәміле
    df["r_gross"] = df["r"]
    df["cost_r"] = 2 * (a.fee_bps + a.slip_bps) / 1e4 / df["risk_pct"]
    df["r"] = df["r_gross"] - df["cost_r"]
    rr = float(df["rr"].median())
    features = [c for c in df.columns if c not in META and c not in a.drop]
    print(f"Сетап: {len(df)} | белгілер: {len(features)} | RR (медиана) {rr:g} | орташа комиссия {df['cost_r'].mean():.2f}R | фолд: {a.folds}")
    print(f"Комиссиясыз орташа нәтиже (барлық сетап): {df['r_gross'].mean():+.3f}R  →  комиссиямен: {df['r'].mean():+.3f}R")
    if len(df) < 300:
        print("Ескерту: сетап саны аз (<300). Нәтиже сенімсіз, көбірек тарих/жұп қосыңыз.")

    res, backend = walk_forward(df, features, a.folds, a.min_edge)
    if res is None:
        print("Үйрету үшін дерек жеткіліксіз."); return 1

    take = res[res["edge"] > a.min_edge]
    base, filt = summarize(res["r"]), summarize(take["r"])
    pv = random_subset_pvalue(res["r"].to_numpy(), len(take), take["r"].mean()) if len(take) else None
    a_auc = auc(res["y"], res["p"])

    print(f"\nМодель: {backend}. Тексеру тек көрмеген кезеңдерде (walk-forward), {res['fold'].nunique()} фолд, {len(res)} сетап.")
    print(f"AUC (0.5 = кездейсоқ): {a_auc:.3f}")
    fmt = lambda s: (f"n={s['n']:<4} winrate={s['winrate'] * 100:4.0f}%  expectancy={s['expectancy']:+.2f}R  барлығы={s['total_r']:+.1f}R  макс.просадка={s['max_dd']:.1f}R" if s["n"] else "мәміле жоқ")  # noqa: E731
    print("Сүзгісіз :", fmt(base) + "  (комиссиямен)")
    print("ML сүзгі :", fmt(filt) + "  (комиссиямен)")
    if pv is not None:
        print(f"Кездейсоқ таңдаудан жақсы ма? p = {pv:.3f}  (p < 0.05 болса ғана сүзгіде нақты күш бар деп айтуға болады)")
    print("\nФолдтар бойынша (сүзгісіз → ML сүзгі, expectancy R):")
    for f, g in res.groupby("fold"):
        t = g[g["edge"] > a.min_edge]
        b, m = summarize(g["r"]), summarize(t["r"])
        print(f"  {f}: n={b['n']:<4} {b['expectancy']:+.2f}R → " + (f"n={m['n']:<4} {m['expectancy']:+.2f}R" if m["n"] else "мәміле жоқ"))

    # белгілердің маңыздылығы (барлық деректе үйретілген модельден)
    final, _ = make_model(len(df))
    final.fit(df[features], df["y"])
    imp = getattr(final, "feature_importances_", None)
    importance = {}
    if imp is not None and np.sum(imp) > 0:
        importance = dict(sorted(zip(features, (imp / np.sum(imp)).round(4).tolist()), key=lambda kv: -kv[1]))
        print("\nМаңызды белгілер:", ", ".join(f"{k} {v * 100:.0f}%" for k, v in list(importance.items())[:6]))
    if a.save_model and backend == "lightgbm":
        path = Path(a.setups).parent / "model.txt"
        final.booster_.save_model(str(path)); print("Модель сақталды:", path)

    Path(a.report).write_text(json.dumps({
        "backend": backend, "folds": a.folds, "min_edge": a.min_edge, "rr_median": rr, "fee_bps": a.fee_bps, "slip_bps": a.slip_bps, "hours": a.hours, "n_setups": int(len(df)),
        "oos_auc": a_auc, "unfiltered": base, "filtered": filt, "random_subset_p": pv, "importance": importance,
    }, indent=1, ensure_ascii=False), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())

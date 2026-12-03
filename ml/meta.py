#!/usr/bin/env python3
"""Мета-модель: сигнал сәтіндегі белгілерден мәміленің net R-ын болжау (тарихтан заңдылық іздеу).
Train = BTC+ETH бірінші жарты, Test-A = BTC+ETH екінші жарты, Test-B = SOL+BNB (модель ешқашан көрмеген актив).
Қолдану: python ml/meta.py trades.csv"""
import sys
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.metrics import roc_auc_score

df = pd.read_csv(sys.argv[1])
df = pd.concat([df, pd.get_dummies(df["model"], prefix="m").astype(int)], axis=1)
df["tf1h"] = (df["tf"] == "1h").astype(int)
drop = {"grp", "sym", "tf", "time", "model", "r", "net"}
feat = [c for c in df.columns if c not in drop]
A, B = df[df.grp == "A"].sort_values("time"), df[df.grp == "B"]
cut = A["time"].iloc[len(A) // 2]
tr, teA, teB = A[A.time < cut], A[A.time >= cut], B
print(f"мәміле: train {len(tr)}, test-A {len(teA)}, test-B {len(teB)}; белгі саны {len(feat)}; бөліну {pd.to_datetime(cut, unit='s').date()}")


def rep(name, d, score):
    base = d["net"].mean()
    out = [f"{name}: базалық net {base:+.3f}R (n={len(d)})"]
    if (d["r"] > 0).nunique() > 1:
        out.append(f"AUC(win)={roc_auc_score(d['r'] > 0, score):.3f}")
    for q in (0.5, 0.2, 0.1):
        k = max(int(len(d) * q), 1)
        top = d.iloc[np.argsort(-score)[:k]]
        se = top["net"].std() / np.sqrt(max(len(top), 1)) * 1.96
        out.append(f"топ{int(q*100)}%: net {top['net'].mean():+.3f}±{se:.3f} win {100*(top['r']>0).mean():.0f}% (n={len(top)})")
    print("  " + " | ".join(out))


for seed_name, mk in (("регрессия(net R)", lambda: HistGradientBoostingRegressor(max_depth=3, learning_rate=0.05, max_iter=150, l2_regularization=10.0, min_samples_leaf=100, random_state=7)),
                      ("классификация(win)", lambda: HistGradientBoostingClassifier(max_depth=3, learning_rate=0.05, max_iter=150, l2_regularization=10.0, min_samples_leaf=100, random_state=7))):
    print(f"\n== {seed_name}")
    m = mk()
    if "регр" in seed_name:
        m.fit(tr[feat], tr["net"]); f = lambda d: m.predict(d[feat])
    else:
        m.fit(tr[feat], (tr["r"] > 0).astype(int)); f = lambda d: m.predict_proba(d[feat])[:, 1] * d["rr"].values   # күтілетін R ~ P(win)*RR
    rep("train (in-sample, сенбе)", tr, f(tr))
    rep("TEST-A BTC/ETH 2-жарты", teA, f(teA))
    rep("TEST-B SOL/BNB", teB, f(teB))

# walk-forward: A-ның 2-жартысын 6 бөлікке бөліп, әр бөлікке дейінгі бәрімен қайта үйрету
print("\n== Walk-forward (регрессия), BTC/ETH 2-жарты, 6 қадам; топ20% жиынтығы")
edges = np.linspace(cut, A["time"].max() + 1, 7)
picks = []
for a, b in zip(edges[:-1], edges[1:]):
    trn, tst = A[A.time < a], A[(A.time >= a) & (A.time < b)]
    if len(tst) < 20:
        continue
    m = HistGradientBoostingRegressor(max_depth=3, learning_rate=0.05, max_iter=150, l2_regularization=10.0, min_samples_leaf=100, random_state=7).fit(trn[feat], trn["net"])
    s = m.predict(tst[feat]); k = max(int(len(tst) * 0.2), 1); picks.append(tst.iloc[np.argsort(-s)[:k]])
P = pd.concat(picks)
print(f"  таңдалған {len(P)} мәміле: net {P['net'].mean():+.3f}±{1.96*P['net'].std()/np.sqrt(len(P)):.3f}R, win {100*(P['r']>0).mean():.0f}%; сол кезеңнің барлығы {teA['net'].mean():+.3f}R")

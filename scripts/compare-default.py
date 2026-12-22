#!/usr/bin/env python3
"""Compares the two runs of CI run 46637208368 (default unit size and timeout, 4 threads) with each other and with results/full/mutants.json. Writes diff.json."""
import json, pathlib
import xml.etree.ElementTree as ET
from collections import Counter

root = pathlib.Path(__file__).resolve().parent.parent
ci = root / "results/ci/run-46637208368"
FIELDS = ("class", "method", "line", "mutator", "description")


def load(path):
    out = {}
    for m in ET.parse(path).getroot():
        cls, idx = m.findtext("mutatedClass"), m.findtext("indexes/index")
        mutator = m.findtext("mutator").rsplit(".", 1)[-1]
        key = (cls, m.findtext("mutatedMethod"), m.findtext("methodDescription"), int(m.findtext("lineNumber")), mutator, m.findtext("description"), idx)
        assert key not in out
        out[key] = {"status": m.get("status"), "killingTest": (m.findtext("killingTest") or "").rsplit("/", 1)[-1] or None}
    return out


def short(key):
    return (key[0], key[1], key[3], key[4], key[5])


runs = [load(ci / f"mutations-{i}.xml") for i in (1, 2)]
assert runs[0].keys() == runs[1].keys()
final = Counter(tuple(m[f] for f in FIELDS) for m in json.loads((root / "results/full/mutants.json").read_text()) if m["status"] == "SURVIVED")

flipped = [dict(zip(FIELDS, short(k)), run1=runs[0][k], run2=runs[1][k]) for k in runs[0] if runs[0][k]["status"] != runs[1][k]["status"]]
gap = []
for i, run in enumerate(runs, 1):
    survived = Counter(short(k) for k, v in run.items() if v["status"] == "SURVIVED")
    gap.append({
        "run": i,
        "statuses": dict(sorted(Counter(v["status"] for v in run.values()).items())),
        "survivesOnlyInFinal": [dict(zip(FIELDS, k), killingTests=sorted({v["killingTest"] for q, v in run.items() if short(q) == k and v["killingTest"]})) for k in sorted(final - survived)],
        "survivesOnlyInDefault": [dict(zip(FIELDS, k)) for k in sorted(survived - final)],
    })
(ci / "diff.json").write_text(json.dumps({"flippedBetweenDefaultRuns": flipped, "defaultVsFinal": gap}, indent=2) + "\n")

#!/usr/bin/env python3
"""Turns a PIT mutations.xml into summary.json and mutants.json. Usage: summarize.py <scenario> <sha> <mutations.xml> <console.txt> <out-dir>"""
import collections, json, re, sys
import xml.etree.ElementTree as ET

scenario, sha, xml_path, console_path, out = sys.argv[1:6]
rows = []
for m in ET.parse(xml_path).getroot():
    cls = m.findtext("mutatedClass")
    pkg = cls.rsplit(".", 1)[0].replace(".", "/")
    rows.append({
        "status": m.get("status"),
        "detected": m.get("detected") == "true",
        "class": cls,
        "mutator": m.findtext("mutator").rsplit(".", 1)[-1],
        "file": f"{pkg}/{m.findtext('sourceFile')}",
        "method": m.findtext("mutatedMethod"),
        "line": int(m.findtext("lineNumber")),
        "description": m.findtext("description"),
    })

total = len(rows)
detected = sum(r["detected"] for r in rows)
console = re.search(r"Generated (\d+) mutations Killed (\d+) \((\d+)%\)", open(console_path).read())
if not console or (int(console[1]), int(console[2])) != (total, detected):
    sys.exit(f"console line does not match mutations.xml: {console and console.group(0)} vs {total}/{detected}")

by_status = collections.Counter(r["status"] for r in rows)
survivors = [r for r in rows if r["status"] == "SURVIVED"]
nocov = [r for r in rows if r["status"] == "NO_COVERAGE"]
ranked = lambda items, key: dict(sorted(collections.Counter(r[key] for r in items).items(), key=lambda kv: (-kv[1], kv[0])))

summary = {
    "scenario": scenario,
    "subject": {"repo": "JodaOrg/joda-money", "sha": sha},
    "mutatedClasses": sorted({r["class"] for r in rows}),
    "mutants": total,
    "killed": by_status["KILLED"],
    "timedOut": by_status["TIMED_OUT"],
    "survived": len(survivors),
    "noCoverage": len(nocov),
    "other": {k: v for k, v in sorted(by_status.items()) if k not in ("KILLED", "TIMED_OUT", "SURVIVED", "NO_COVERAGE")},
    "score": round(100 * detected / total, 2),
    "testStrength": round(100 * detected / (total - len(nocov)), 2),
    "survivedByMutator": ranked(survivors, "mutator"),
    "survivedByFile": ranked(survivors, "file"),
    "noCoverageByFile": ranked(nocov, "file"),
}
open(f"{out}/summary.json", "w").write(json.dumps(summary, indent=2) + "\n")
undetected = sorted((r for r in rows if r["status"] != "KILLED"), key=lambda r: (r["file"], r["line"], r["mutator"], r["method"], r["status"], r["description"]))
open(f"{out}/mutants.json", "w").write(json.dumps(undetected, indent=2) + "\n")
print(f'{scenario}: {total} mutants, score {summary["score"]}%, survived {len(survivors)}, no coverage {len(nocov)}')

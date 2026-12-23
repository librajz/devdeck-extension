"""Write a small public readiness report, without events or machine information."""
import argparse
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("input")
parser.add_argument("--output", required=True)
args = parser.parse_args()
audit = json.loads(Path(args.input).read_text())
gaps = []
for row in audit["rows"]:
    if row.get("minuteCoverage") is False:
        gaps.append({"hour": row["hour"], "segmentCount": row.get("segments")})
report = {"schema": 1, "source": "OpenDigger public event archives",
          "scope": "archive-manifests", "globalComplete": False, "aggregationEnabled": False,
          "checkedAt": audit["checkedAt"], "start": audit["start"], "end": audit["end"],
          "expectedHours": audit["expectedHours"], "availableHours": audit["availableHours"],
          "uncheckedHours": audit.get("uncheckedHours", []), "missingHours": audit["missingHours"],
          "failedHours": audit["failedHours"], "minuteGaps": gaps,
          "compressedBytes": audit["compressedBytes"], "decodedBytes": audit["uncompressedBytes"],
          "assemblyDelaySeconds": audit["assemblyDelaySeconds"], "upstreamCompleteness": "unproven",
          "reasons": ["upstream-completeness-unproven", "full-aggregation-not-run"]}
if gaps or report["missingHours"] or report["failedHours"] or report["uncheckedHours"]:
    report["reasons"].append("archive-coverage-unconfirmed")
target = Path(args.output)
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")

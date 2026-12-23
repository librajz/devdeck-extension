"""Historical manifest audit, run manually with explicit networking authorization."""
import argparse
import concurrent.futures
import json
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from research.archive_audit import UTC, audit_one, hours, iso, parse, summarize

parser = argparse.ArgumentParser()
parser.add_argument("--start")
parser.add_argument("--end")
parser.add_argument("--output", required=True)
args = parser.parse_args()
end = parse(args.end) if args.end else datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
start = parse(args.start) if args.start else end-timedelta(days=30)
target = Path(args.output)
existing = json.loads(target.read_text()) if target.exists() else {}
cache = {r["hour"]: r for r in existing.get("rows", []) if r["status"] == "available" and
         existing.get("auditVersion") == 2 and r.get("minuteCoverage")}
wanted = list(hours(start, end))
rows = [cache[iso(h)] for h in wanted if iso(h) in cache]
todo = [h for h in wanted if iso(h) not in cache]
def save():
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(summarize(sorted(rows, key=lambda r:r["hour"]), start, end), ensure_ascii=False, indent=2)+"\n")
save()
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    pending = {}
    stop = False
    for hour in todo:
        while len(pending) >= 2:
            done, _ = concurrent.futures.wait(pending, return_when=concurrent.futures.FIRST_COMPLETED)
            for job in done:
                result = job.result()
                rows.append(result); del pending[job]
                if result.get("httpStatus") in (403, 429):
                    stop = True
            save()
        if stop:
            break
        pending[pool.submit(audit_one, hour)] = hour
        time.sleep(.5)
    for job in concurrent.futures.as_completed(pending):
        rows.append(job.result()); save()
summary = summarize(rows, start, end)
print(json.dumps({k:v for k,v in summary.items() if k!="rows"}, ensure_ascii=False))

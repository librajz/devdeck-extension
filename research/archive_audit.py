"""Historical read-only manifest audit. Not used by the local extension."""
import json
import re
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

ORIGIN = "https://gharchive.open-digger.net"
UTC = timezone.utc

def iso(value):
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")

def parse(value):
    if not isinstance(value, str) or not (value.endswith("Z") or "+" in value[10:] or "-" in value[10:]):
        raise ValueError("timezone required")
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(UTC)

def hour_key(value):
    return value.strftime("%Y-%m-%d-") + str(value.hour)

def valid_hour(value, hour):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}-\d{1,2}", value):
        return False
    return value.rsplit("-", 1)[0] == hour.strftime("%Y-%m-%d") and int(value.rsplit("-", 1)[1]) == hour.hour

def hours(start, end):
    if start.minute or start.second or start.microsecond or end.minute or end.second or end.microsecond or start >= end:
        raise ValueError("whole-hour range required")
    while start < end:
        yield start
        start += timedelta(hours=1)

def read_manifest(hour, opener=urllib.request.urlopen):
    key = hour_key(hour)
    url = f"{ORIGIN}/{key}.manifest.json"
    request = urllib.request.Request(url, headers={"User-Agent": "GitPulse-Coverage/1.0", "Accept": "application/json"})
    with opener(request, timeout=20) as response:
        if not response.geturl().startswith(ORIGIN + "/"):
            raise ValueError("unexpected redirect")
        raw = response.read(131073)
        if len(raw) > 131072:
            raise ValueError("manifest too large")
        data = json.loads(raw)
        modified = response.headers.get("Last-Modified")
    if not isinstance(data, dict):
        raise ValueError("invalid manifest")
    archive_key = data.get("hour_utc")
    if not valid_hour(archive_key, hour) or not isinstance(data.get("segments"), list):
        raise ValueError("manifest hour mismatch")
    count, size = data.get("event_count"), data.get("compressed_bytes")
    if type(count) is not int or count < 0 or type(size) is not int or size < 0:
        raise ValueError("invalid manifest counters")
    segments = data["segments"]
    if not all(isinstance(s, dict) and isinstance(s.get("segment_key"), str) for s in segments):
        raise ValueError("invalid segment")
    expected = {f"{archive_key}-{minute:02d}-00" for minute in range(60)}
    actual = {s.get("segment_key") for s in segments}
    counts_ok = all(type(s.get("count")) is int and s["count"] >= 0 and
                    type(s.get("size")) is int and s["size"] >= 0 and s.get("hour_key") == archive_key
                    for s in segments)
    if not counts_ok or sum(s["count"] for s in segments) != count:
        raise ValueError("segment count mismatch")
    first, last, created = (parse(data.get(k)) for k in ("first_observed_at", "last_observed_at", "created_at"))
    if first > last or first < hour or last >= hour + timedelta(hours=1) or created < hour + timedelta(hours=1):
        raise ValueError("observation range outside hour")
    digest = data.get("sha256", "")
    if not isinstance(digest, str) or len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
        raise ValueError("invalid checksum")
    return {"hour": iso(hour), "key": key, "archiveKey": archive_key, "url": url, "status": "available",
            "events": count, "compressedBytes": size, "segments": len(segments),
            "uncompressedBytes": sum(s["size"] for s in segments),
            "minuteCoverage": actual == expected and len(segments) == 60,
            "firstObservedAt": iso(first), "lastObservedAt": iso(last),
            "createdAt": iso(created), "assemblyDelaySeconds": (created-hour-timedelta(hours=1)).total_seconds(),
            "lastModified": modified, "sha256": digest}

def audit_one(hour, opener=urllib.request.urlopen):
    started = time.monotonic()
    try:
        result = read_manifest(hour, opener)
    except urllib.error.HTTPError as error:
        result = {"hour": iso(hour), "key": hour_key(hour), "status": "missing" if error.code == 404 else "http-error",
                  "httpStatus": error.code}
    except (ValueError, OSError) as error:
        result = {"hour": iso(hour), "key": hour_key(hour), "status": "invalid", "error": type(error).__name__}
    result["requestMs"] = round((time.monotonic()-started)*1000)
    return result

def summarize(rows, start, end):
    valid = [r for r in rows if r["status"] == "available"]
    seen = {r["hour"] for r in rows}
    delays = sorted(r["assemblyDelaySeconds"] for r in valid)
    percentile = lambda p: delays[min(len(delays)-1, int((len(delays)-1)*p))] if delays else None
    return {"auditVersion": 2, "start": iso(start), "end": iso(end), "checkedAt": iso(datetime.now(UTC)),
            "expectedHours": len(list(hours(start, end))), "availableHours": len(valid),
            "uncheckedHours": [iso(h) for h in hours(start, end) if iso(h) not in seen],
            "missingHours": [r["hour"] for r in rows if r["status"] == "missing"],
            "failedHours": [r["hour"] for r in rows if r["status"] not in ("available", "missing")],
            "minuteGapHours": [r["hour"] for r in valid if not r["minuteCoverage"]],
            "events": sum(r["events"] for r in valid), "compressedBytes": sum(r["compressedBytes"] for r in valid),
            "uncompressedBytes": sum(r.get("uncompressedBytes", 0) for r in valid),
            "assemblyDelaySeconds": {"p50": percentile(.5), "p95": percentile(.95), "max": max(delays) if delays else None},
            "scope": "archive-manifests", "upstreamCompleteness": "unproven",
            "rows": rows}

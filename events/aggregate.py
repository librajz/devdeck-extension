"""Stream public archives into bounded counters. No actor data or archive files persist."""
import argparse
import gzip
import hashlib
import json
import re
import sqlite3
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
from research.archive_audit import read_manifest, parse, iso, UTC
from events import catalog

STATE_LIMIT = 1024 ** 3
JSON_LIMIT = 2 * 1024 ** 2
HOUR_LIMIT = 1536 * 1024 ** 2
DECODED_LIMIT = 8 * 1024 ** 3
PREFIX = "https://raw.githubusercontent.com/librajz/gitpulse-extension/rankings/"
TYPE = re.compile(rb'"type"\s*:\s*"(?:WatchEvent|ForkEvent)"')
NAME = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")


def read_json(url, missing=False, opener=urllib.request.urlopen):
    try:
        with opener(urllib.request.Request(url, headers={"User-Agent": "GitPulse-Events/1"}), timeout=20) as response:
            if response.geturl() != url:
                raise ValueError("unexpected redirect")
            raw = response.read(JSON_LIMIT + 1)
            if len(raw) > JSON_LIMIT:
                raise ValueError("JSON size limit")
            return json.loads(raw)
    except urllib.error.HTTPError as error:
        if missing and error.code == 404:
            return None
        raise


def meta(db):
    return dict(db.execute("SELECT k,v FROM meta"))


def open_state(path, config, remote=None):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.stat().st_size > STATE_LIMIT:
        raise ValueError("checkpoint exceeds free state budget")
    if not path.exists() and remote and remote.get("ingestedHours", 0):
        raise ValueError("checkpoint missing: keep published results; restore state before resuming")
    db = sqlite3.connect(path, isolation_level=None)
    db.execute("PRAGMA trusted_schema=OFF")
    db.execute("PRAGMA auto_vacuum=INCREMENTAL")
    db.execute("PRAGMA cache_size=-16384")
    db.execute("PRAGMA max_page_count=" + str(STATE_LIMIT // 4096))
    db.executescript("""
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS seen(id TEXT PRIMARY KEY,repo INTEGER,at INTEGER,kind INTEGER) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS expiry ON seen(at);
      CREATE INDEX IF NOT EXISTS unassigned ON seen(at,kind) WHERE repo IS NULL;
      CREATE TABLE IF NOT EXISTS daily(day TEXT,repo INTEGER,stars INTEGER,forks INTEGER,
                                      PRIMARY KEY(day,repo)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS repos(id INTEGER PRIMARY KEY,name TEXT,observed INTEGER);
      CREATE TABLE IF NOT EXISTS hours(hour TEXT PRIMARY KEY,digest TEXT,gaps INTEGER) WITHOUT ROWID;
    """)
    catalog.init(db)
    existing = meta(db)
    start = iso(parse(config["startedAt"]))
    zone = ZoneInfo(config["timeZone"])
    if existing and (existing.get("startedAt") != start or existing.get("timeZone") != str(zone)):
        db.close()
        raise ValueError("checkpoint configuration mismatch")
    if not existing:
        hour = parse(start).replace(minute=0, second=0, microsecond=0)
        db.executemany("INSERT INTO meta VALUES(?,?)", [
            ("startedAt", start), ("timeZone", str(zone)), ("cursor", iso(hour)), ("ingestedHours", "0")])
    if remote and (remote.get("startedAt") != start or parse(remote["cursor"]) > parse(meta(db)["cursor"])):
        db.close()
        raise ValueError("checkpoint older than published results")
    if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
        db.close()
        raise ValueError("checkpoint integrity failure")
    return db


def retain(db, now, zone):
    first = now.astimezone(zone).date() - timedelta(days=31)
    stamp = int(datetime.combine(first, datetime.min.time(), zone).timestamp())
    db.execute("DELETE FROM seen WHERE at<?", (stamp,))
    db.execute("DELETE FROM daily WHERE day<?", (first.isoformat(),))
    db.execute("DELETE FROM hours WHERE hour<?", (iso(datetime.fromtimestamp(stamp, UTC)),))
    db.execute("DELETE FROM repos WHERE id NOT IN (SELECT DISTINCT repo FROM daily)")
    db.execute("PRAGMA incremental_vacuum(256)")
    return stamp


class Bounded:
    def __init__(self, response, limit):
        self.response, self.limit, self.size = response, limit, 0
        self.digest = hashlib.sha256()

    def read(self, n=-1):
        if n < 0:
            n = 65536
        raw = self.response.read(min(n, self.limit - self.size + 1))
        self.size += len(raw)
        if self.size > self.limit:
            raise ValueError("compressed size budget exceeded")
        self.digest.update(raw)
        return raw


def repository(event):
    """Return an attributable source repository, never mistake a child fork for its parent."""
    candidates = [event.get("repo")]
    if event.get("type") == "ForkEvent":
        payload = event.get("payload") or {}
        forkee = payload.get("forkee") if isinstance(payload, dict) else {}
        if isinstance(forkee, dict):
            candidates.append(forkee.get("parent"))
    for repo in candidates:
        if not isinstance(repo, dict):
            continue
        rid, name = repo.get("id"), repo.get("full_name") or repo.get("name")
        if isinstance(rid, str) and re.fullmatch(r"[0-9]{1,19}", rid):
            rid = int(rid)
        if type(rid) is int and 0 < rid < 2**63 and isinstance(name, str) and NAME.fullmatch(name) and len(name) <= 202:
            return rid, name
    return None, None


def ingest(db, manifest, stream, config, now, deadline=None):
    if manifest["compressedBytes"] > HOUR_LIMIT:
        raise ValueError("hour exceeds free resource budget")
    zone = ZoneInfo(config["timeZone"])
    opening = int(parse(config["startedAt"]).timestamp())
    retained = int(datetime.combine(now.astimezone(zone).date()-timedelta(days=31),
                                    datetime.min.time(), zone).timestamp())
    raw = Bounded(stream, HOUR_LIMIT)
    count = decoded = added = unassigned = recovered = 0
    observed = int(parse(manifest["hour"]).timestamp())
    db.execute("BEGIN IMMEDIATE")
    try:
        with gzip.GzipFile(fileobj=raw) as source:
            while True:
                line = source.readline(16 * 1024 ** 2 + 1)
                if not line:
                    break
                decoded += len(line)
                if len(line) > 16 * 1024 ** 2 or decoded > DECODED_LIMIT:
                    raise ValueError("decoded size budget exceeded")
                if deadline and time.monotonic() > deadline:
                    raise TimeoutError("run resource budget exceeded")
                if not line.strip():
                    continue
                count += 1
                if not TYPE.search(line):
                    continue
                event = json.loads(line)
                kind = event.get("type")
                if kind not in ("WatchEvent", "ForkEvent") or event.get("public") is not True:
                    continue
                if kind == "WatchEvent" and event.get("payload", {}).get("action") != "started":
                    continue
                at = int(parse(event.get("created_at")).timestamp())
                if at < max(opening, retained):
                    continue
                if at > int(now.timestamp()) + 300:
                    raise ValueError("future event")
                rid, name = repository(event)
                eid = event.get("id")
                if type(eid) not in (str, int):
                    raise ValueError("invalid event id")
                eid = str(eid)
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", eid):
                    raise ValueError("invalid event id")
                k = int(kind == "ForkEvent")
                old = db.execute("SELECT repo,at,kind FROM seen WHERE id=?", (eid,)).fetchone()
                if old:
                    if old[1:] != (at, k) or old[0] is not None and rid is not None and old[0] != rid:
                        raise ValueError("conflicting event identity")
                    if old[0] is not None or rid is None:
                        continue
                    db.execute("UPDATE seen SET repo=? WHERE id=?", (rid, eid))
                    recovered += 1
                else:
                    db.execute("INSERT INTO seen VALUES(?,?,?,?)", (eid, rid, at, k))
                if rid is None:
                    unassigned += 1
                    continue
                date = datetime.fromtimestamp(at, zone).date().isoformat()
                db.execute("""INSERT INTO daily VALUES(?,?,?,?) ON CONFLICT(day,repo)
                           DO UPDATE SET stars=stars+excluded.stars,forks=forks+excluded.forks""",
                           (date, rid, 1-k, k))
                db.execute("""INSERT INTO repos VALUES(?,?,?) ON CONFLICT(id) DO UPDATE
                           SET name=excluded.name,observed=excluded.observed
                           WHERE excluded.observed>=repos.observed""", (rid, name, observed))
                added += 1
        if raw.digest.hexdigest() != manifest["sha256"] or raw.size != manifest["compressedBytes"]:
            raise ValueError("archive integrity mismatch")
        if count != manifest["events"]:
            raise ValueError("archive event count mismatch")
        db.execute("INSERT INTO hours VALUES(?,?,?)", (manifest["hour"], manifest["sha256"],
                                                       int(not manifest["minuteCoverage"])))
        db.execute("UPDATE meta SET v=? WHERE k='cursor'", (iso(parse(manifest["hour"])+timedelta(hours=1)),))
        db.execute("UPDATE meta SET v=CAST(v AS INTEGER)+1 WHERE k='ingestedHours'")
        db.commit()
    except BaseException:
        db.rollback()
        raise
    return {"eventsRead": count, "additionsStored": added, "compressedBytes": raw.size, "decodedBytes": decoded,
            "unattributedRecords": unassigned, "recoveredRecords": recovered}


def snapshot(db, config, now, priorities=None):
    m = meta(db)
    zone = ZoneInfo(config["timeZone"])
    today = now.astimezone(zone).replace(hour=0, minute=0, second=0, microsecond=0)
    starts = {"daily": today, "weekly": today-timedelta(days=today.weekday()), "monthly": today.replace(day=1)}
    gaps = [r[0] for r in db.execute("SELECT hour FROM hours WHERE gaps=1 ORDER BY hour")]
    ingested = int(m["ingestedHours"])
    unknown = {"stars": 0, "forks": 0}
    for kind, total in db.execute("SELECT kind,COUNT(*) FROM seen WHERE repo IS NULL GROUP BY kind"):
        unknown["forks" if kind else "stars"] = total
    result = {"schema": 1, "source": "OpenDigger public events", "startedAt": m["startedAt"],
              "generatedAt": iso(now), "cursor": m["cursor"], "ingestedHours": ingested,
              "collectedThrough": m["cursor"] if ingested else None, "timeZone": str(zone),
              "globalComplete": False, "coverage": "observed-public-events", "minuteGapHours": gaps,
              "retentionDays": 32, "limit": config["limit"], "unattributed": unknown, "periods": {}}
    for key, start in starts.items():
        values = list(db.execute("""SELECT r.id,r.name,SUM(d.stars),SUM(d.forks) FROM daily d
                                   JOIN repos r ON r.id=d.repo WHERE d.day>=? GROUP BY r.id""",
                                 (start.date().isoformat(),)))
        period_unknown = {"stars": 0, "forks": 0}
        for kind, total in db.execute("SELECT kind,COUNT(*) FROM seen WHERE repo IS NULL AND at>=? GROUP BY kind", (int(start.timestamp()),)):
            period_unknown["forks" if kind else "stars"] = total
        stars = sorted([list(r) for r in values if r[2]],key=lambda r:(-r[2],r[1]))
        forks = sorted([list(r) for r in values if r[3]],key=lambda r:(-r[3],r[1]))
        if priorities is not None:
            priorities.extend(([r[0] for r in stars],[r[0] for r in forks]))
        result["periods"][key] = {"start": iso(start), "partial": parse(m["startedAt"]) > start or bool(gaps) or any(period_unknown.values()),
                                  "unattributed": period_unknown,
                                  "stars": stars[:config["limit"]],"forks":forks[:config["limit"]]}
    return result


def run(config, state, output, now=None, manifest_reader=read_manifest, archive_opener=urllib.request.urlopen,
        remote_reader=read_json):
    live = now is None
    now = now or datetime.now(UTC)
    max_hours = config.get("maxHoursPerRun", 8)
    if config.get("schema") != 1 or not 1 <= config.get("limit", 0) <= 1000 or parse(config["startedAt"]) > now or type(max_hours) is not int or not 1 <= max_hours <= 8:
        raise ValueError("invalid collection configuration")
    remote = remote_reader(PREFIX+"status.json", missing=True)
    db = open_state(state, config, remote)
    counts = {"hoursProcessed": 0, "eventsRead": 0, "additionsStored": 0, "compressedBytes": 0, "decodedBytes": 0,
              "unattributedRecords": 0, "recoveredRecords": 0}
    deadline = time.monotonic() + 1200
    try:
        retain(db, now, ZoneInfo(config["timeZone"]))
        for hour, digest in db.execute("SELECT hour,digest FROM hours ORDER BY hour DESC LIMIT 6").fetchall():
            current = manifest_reader(parse(hour))
            if current["sha256"] != digest:
                raise ValueError("archive revised: keep published results; rebuild requires review")
        cursor = parse(meta(db)["cursor"])
        for _ in range(max_hours):
            if time.monotonic() > deadline - 120:
                break
            if cursor >= now.replace(minute=0, second=0, microsecond=0):
                break
            try:
                manifest = manifest_reader(cursor)
            except urllib.error.HTTPError as error:
                if error.code == 404:
                    break
                raise
            if manifest["compressedBytes"] > HOUR_LIMIT:
                raise ValueError("hour exceeds free resource budget")
            url = "https://gharchive.open-digger.net/" + manifest["key"] + ".json.gz"
            request = urllib.request.Request(url, headers={"User-Agent": "GitPulse-Events/1"})
            with archive_opener(request, timeout=30) as response:
                if response.geturl() != url:
                    raise ValueError("unexpected archive redirect")
                try:
                    outcome = ingest(db, manifest, response, config, now, deadline)
                except TimeoutError:
                    if not counts["hoursProcessed"]:
                        raise
                    break
            for k, v in outcome.items():
                counts[k] += v
            counts["hoursProcessed"] += 1
            cursor += timedelta(hours=1)
        orders = []
        current = datetime.now(UTC) if live else now
        data = snapshot(db, config, current, orders)
        target = Path(output)
        target.mkdir(parents=True, exist_ok=True)
        priority = {r[0] for period in data["periods"].values() for key in ("stars","forks") for r in period[key][:100]}
        data["metadataUpdate"] = catalog.hydrate(db,current,priority,orders=orders,previous=remote)
        catalog.build(db, data, target)
        blob = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
        if len(blob) > JSON_LIMIT:
            raise ValueError("static JSON budget exceeded")
        (target/"snapshot.json").write_bytes(blob+b"\n")
        status = {k:v for k,v in data.items() if k not in ("periods","repositories","topicExtras","topicsFull","trends")}
        (target/"status.json").write_text(json.dumps(status, ensure_ascii=False, separators=(",", ":"))+"\n")
        counts.update(stateBytes=Path(state).stat().st_size, staticBytes=len(blob)+1)
        if counts["stateBytes"] > STATE_LIMIT:
            raise ValueError("state budget exceeded")
        print(json.dumps(counts))
        return data, counts
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--state", default=".events-state/counters.sqlite")
    parser.add_argument("--output", default="generated")
    args = parser.parse_args()
    run(json.loads(Path("events/config.json").read_text()), args.state, args.output)

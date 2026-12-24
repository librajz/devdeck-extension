"""Bounded public repository metadata and a complete, sharded event search catalog."""
import base64
import gzip
import hashlib
import json
import os
import time
import urllib.error
import urllib.request
from collections import deque
from datetime import datetime, timezone

PART_LIMIT = 1024 ** 2
CATALOG_LIMIT = 32 * 1024 ** 2
FIELDS = """... on Repository {
 databaseId nameWithOwner description stargazerCount forkCount isPrivate
 primaryLanguage{name} repositoryTopics(first:20){nodes{topic{name}} pageInfo{hasNextPage}}
 }"""
QUERY = "query($ids:[ID!]!){nodes(ids:$ids){"+FIELDS+"} rateLimit{remaining cost limit resetAt}}"
HOUR_POINTS = 400


class MetadataRateLimit(ValueError):
    def __init__(self, until=0):
        super().__init__("metadata rate limit")
        self.until = until


def read_meta(db, key, default=None):
    row = db.execute("SELECT v FROM meta WHERE k=?", (key,)).fetchone()
    return json.loads(row[0]) if row else default


def write_meta(db, key, value):
    db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (key,json.dumps(value,separators=(",",":"))))


def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS repo_meta(id INTEGER PRIMARY KEY,description TEXT,
      language TEXT,topics TEXT,stars INTEGER,forks INTEGER,checked INTEGER,available INTEGER)""")
    columns = {r[1] for r in db.execute("PRAGMA table_info(repo_meta)")}
    if "complete" not in columns:
        db.execute("ALTER TABLE repo_meta ADD COLUMN complete INTEGER NOT NULL DEFAULT 0")
        db.execute("UPDATE repo_meta SET complete=1 WHERE available=1 AND json_array_length(topics)<10")
    if "retry_after" not in columns:
        db.execute("ALTER TABLE repo_meta ADD COLUMN retry_after INTEGER NOT NULL DEFAULT 0")
        db.execute("UPDATE repo_meta SET retry_after=checked+604800 WHERE available=0")
    if db.execute("PRAGMA user_version").fetchone()[0]<2:
        db.execute("""UPDATE repo_meta SET complete=0 WHERE available=1 AND EXISTS
          (SELECT 1 FROM json_each(topics) WHERE length(value)=40)""")
        db.execute("PRAGMA user_version=2")


def queue(db, stamp, priority=(), orders=(), limit=20000):
    """Interleave all six event orders with an oldest-observation lane; no repository is excluded."""
    pending, refresh = {}, []
    hot = set(priority)
    for rid, checked, available, complete, retry in db.execute("""SELECT r.id,m.checked,m.available,m.complete,m.retry_after
      FROM repos r LEFT JOIN repo_meta m ON m.id=r.id ORDER BY r.observed,r.id"""):
        if checked is None or not complete and (retry or 0)<=stamp:
            pending[rid] = checked
        elif complete and checked<stamp-(21600 if rid in hot else 604800):
            refresh.append((checked,rid))
    fifo = deque(pending)
    active = deque(iter(order) for order in orders)
    ranked, seen = deque(), set()
    while active:
        stream = active.popleft()
        rid = next(stream,None)
        if rid is not None:
            active.append(stream)
            if rid in pending and rid not in seen:
                ranked.append(rid);seen.add(rid)
    refresh = deque(rid for _,rid in sorted(refresh))
    chosen, seen = [], set()
    refreshed = 0
    while len(chosen)<limit and (fifo or ranked or refresh):
        position = len(chosen)
        if refresh and (not fifo and not ranked or position%20==19 and refreshed<200):
            lane = refresh;refreshed+=1
        else:
            lane = ranked if ranked and position%10<7 else fifo or ranked
        if not lane:
            break
        rid = lane.popleft()
        if rid not in seen:
            chosen.append(rid);seen.add(rid)
    return chosen


def counts(db):
    row = db.execute("""SELECT COUNT(*),COALESCE(SUM(m.available=1),0),COALESCE(SUM(m.complete=1),0),
      COALESCE(SUM(m.available=0),0) FROM repos r LEFT JOIN repo_meta m ON m.id=r.id""").fetchone()
    return dict(zip(("total","available","complete","unavailable"),row))


def estimate(db, stamp, result, previous=None):
    history = read_meta(db,"metadataSamples",[])
    current = counts(db)
    if result["requests"]:
        history.append({"at":stamp+int(result["seconds"]),"startedAt":stamp,"total":current["total"],
          "pending":current["total"]-current["complete"]-current["unavailable"],
          "new":result["newlyCompleted"],"newUnavailable":result["newlyUnavailable"],
          "seconds":result["seconds"],"points":result["points"],"batch":50})
        history = history[-16:]
        write_meta(db,"metadataSamples",history)
    samples = [h for h in history if h.get("batch")==50 and h["new"]>0 and h.get("points",0)>0 and h["seconds"]>0 and stamp-h["at"]<14400]
    starts = [h.get("startedAt",h["at"]) for h in history if h.get("batch")==50]
    intervals = [b-a for a,b in zip(starts,starts[1:]) if b>a]
    cadence = max(600,sorted(intervals)[len(intervals)//2] if intervals else 600)
    # Capacity uses measured successful first-index throughput, bounded by the planned cadence.
    rate = min(sum(h["new"] for h in samples)/sum(h["seconds"] for h in samples)*300*3600/cadence,
               HOUR_POINTS*sum(h["new"] for h in samples)/sum(h["points"] for h in samples)) if samples else 0
    arrivals = None
    workload = [h for h in history if "pending" in h]
    if len(workload)>1 and workload[-1]["at"]>workload[0]["at"]:
        change = workload[-1]["pending"]-workload[0]["pending"]+sum(h["new"]+h.get("newUnavailable",0) for h in workload[1:])
        arrivals = max(0,change)*3600/(workload[-1]["at"]-workload[0]["at"])
    elif previous and previous.get("search"):
        at = datetime.fromisoformat(previous["generatedAt"].replace("Z","+00:00")).timestamp()
        if stamp-at>=300:
            arrivals = max(0,current["total"]-previous["search"]["repositories"])*3600/(stamp-at)
    pending = current["total"]-current["complete"]-current["unavailable"]
    net = rate-(arrivals or 0)
    retry = read_meta(db,"metadataRetryAt",0)
    eta = pending/net if net>0 and arrivals is not None else None
    return {**current,"pending":pending,"unavailable":current["unavailable"],"perHour":round(rate),
      "arrivalsPerHour":round(arrivals) if arrivals is not None else None,
      "minimumHours":round(pending/rate,2) if rate else None,
      "etaHours":round(eta+max(0,retry-stamp)/3600,2) if eta is not None else None,
      "status":"complete" if not pending else "growing" if rate and arrivals is not None and net<=0 else "estimated" if eta is not None else "sampling",
      "conditional":True,"samples":len(samples),"cadenceSeconds":cadence,"retryAt":retry}


def fetch_nodes(ids, token, opener=urllib.request.urlopen):
    nodes = [base64.b64encode(f"010:Repository{rid}".encode()).decode() for rid in ids]
    if not nodes or len(nodes)>100:
        raise ValueError("metadata batch limit")
    request = urllib.request.Request("https://api.github.com/graphql", method="POST",
        data=json.dumps({"query": QUERY, "variables": {"ids":nodes}}).encode(),
        headers={"Authorization": "Bearer "+token, "Content-Type": "application/json",
                 "User-Agent": "GitPulse-Events/1"})
    with opener(request, timeout=15) as response:
        if response.geturl() != request.full_url:
            raise ValueError("metadata redirect")
        raw = response.read(2*1024**2+1)
        if len(raw) > 2*1024**2:
            raise ValueError("metadata response budget")
        headers = getattr(response,"headers",{})
    body = json.loads(raw)
    # Missing/deleted repository IDs may be null. Other GraphQL errors are not ignored.
    errors = sorted({str(error.get("type") or "UNKNOWN")[:60] for error in body.get("errors",[]) if error.get("type")!="NOT_FOUND"})
    if any("RATE" in error for error in errors):
        raise MetadataRateLimit(int(headers.get("X-RateLimit-Reset",0)))
    if errors:
        raise ValueError("metadata upstream "+",".join(errors))
    data = body.get("data") or {}
    values = data.get("nodes")
    if not isinstance(values, list) or len(values) != len(ids):
        raise ValueError("metadata format")
    quota = data.get("rateLimit",{})
    reset = quota.get("resetAt")
    reset = int(datetime.fromisoformat(reset.replace("Z","+00:00")).timestamp()) if isinstance(reset,str) else 0
    return values, {"remaining":int(quota.get("remaining",0)),"cost":max(1,int(quota.get("cost",1))),
                    "limit":int(quota.get("limit",1000)),"resetAt":reset}


def hydrate(db, now, priority=(), fetcher=None, budget=300, orders=(), previous=None, pause=None):
    token = os.environ.get("GH_TOKEN", "")
    if fetcher is None and (os.environ.get("GITHUB_ACTIONS") != "true" or not token):
        return {"updated": 0, "attempted": 0, "warning": ""}
    live = fetcher is None
    pause = pause or (time.sleep if live else lambda seconds: None)
    fetcher = fetcher or (lambda ids: fetch_nodes(ids, token))
    stamp = int(now.timestamp())
    retry = read_meta(db,"metadataRetryAt",0)
    result = {"updated":0,"attempted":0,"newlyCompleted":0,"refreshed":0,"unavailable":0,"newlyUnavailable":0,
              "requests":0,"points":0,"warning":"","seconds":0}
    if retry>stamp:
        result.update(warning="rate",retryAt=retry)
        result["progress"] = estimate(db,stamp,result,previous)
        return result
    ids = queue(db,stamp,priority,orders)
    before = {r[0]:r[1] for r in db.execute("SELECT id,complete FROM repo_meta")}
    unavailable_before = {r[0] for r in db.execute("SELECT id FROM repo_meta WHERE available=0")}
    ledger = [item for item in read_meta(db,"metadataBudget",[]) if stamp-item[0]<3600]
    started = time.monotonic()
    end = started+budget
    expected_cost = max(1,ledger[-1][1] if ledger else 1)
    for offset in range(0,len(ids),50):
        at = stamp+int(time.monotonic()-started)
        ledger = [item for item in ledger if at-item[0]<3600]
        if sum(item[1] for item in ledger)+expected_cost>HOUR_POINTS:
            until = min(item[0] for item in ledger)+3601
            write_meta(db,"metadataRetryAt",until)
            result.update(warning="quota",retryAt=until)
            break
        if time.monotonic()>end-16:
            break
        if result["requests"]:
            pause(1)
        batch = ids[offset:offset+50]
        result["requests"] += 1
        result["attempted"] += len(batch)
        ledger.append([at,expected_cost])
        write_meta(db,"metadataBudget",ledger)
        try:
            nodes, quota = fetcher(batch)
            if isinstance(quota,int):
                quota = {"remaining":quota,"cost":1,"limit":1000,"resetAt":at+3600}
            expected_cost = max(1,int(quota["cost"]))
            ledger[-1][1] = expected_cost
            write_meta(db,"metadataBudget",ledger)
            result["points"] += expected_cost
            result["remaining"] = quota["remaining"]
            result["resetAt"] = quota["resetAt"]
            if len(nodes)!=len(batch):
                raise ValueError("metadata count")
            values = []
            for rid,node in zip(batch,nodes):
                if node is None or node.get("isPrivate") is True:
                    values.append((rid,"","","[]",None,None,at,0,0,at+604800))
                    continue
                if node.get("databaseId")!=rid or any(type(node.get(k)) is not int or node[k]<0 for k in ("stargazerCount","forkCount")):
                    raise ValueError("metadata identity or counters")
                connection = node.get("repositoryTopics",{})
                topics = [x["topic"]["name"] for x in connection.get("nodes",[])]
                complete = int(not connection.get("pageInfo",{}).get("hasNextPage",len(topics)>20))
                if len(topics)>20 or any(not isinstance(topic,str) or len(topic)>50 for topic in topics):
                    raise ValueError("metadata topics limit")
                values.append((rid,str(node.get("description") or "")[:360],
                    str((node.get("primaryLanguage") or {}).get("name") or "")[:80],
                    json.dumps(topics),node["stargazerCount"],node["forkCount"],at,1,complete,0 if complete else at+3600))
            with db:
                db.executemany("""INSERT OR REPLACE INTO repo_meta
                  (id,description,language,topics,stars,forks,checked,available,complete,retry_after)
                  VALUES(?,?,?,?,?,?,?,?,?,?)""",values)
            result["updated"] += sum(v[7] for v in values)
            result["unavailable"] += sum(not v[7] for v in values)
            result["newlyUnavailable"] += sum(not v[7] and not before.get(v[0]) and v[0] not in unavailable_before for v in values)
            result["newlyCompleted"] += sum(v[8] and not before.get(v[0]) for v in values)
            result["refreshed"] += sum(v[8] and bool(before.get(v[0])) for v in values)
            if quota["remaining"]<max(50,expected_cost*2):
                until = quota["resetAt"] or at+3600
                write_meta(db,"metadataRetryAt",until)
                result.update(warning="rate",retryAt=until)
                break
        except Exception as error:
            result["warning"] = "metadata"
            result["reason"] = str(error)[:160] if isinstance(error,ValueError) else type(error).__name__
            until = 0
            if isinstance(error,MetadataRateLimit):
                until = max(at+60,error.until or at+3600)
            elif isinstance(error,urllib.error.HTTPError):
                result["reason"] = "HTTP "+str(error.code)
                if error.code in (403,429):
                    delay = error.headers.get("Retry-After","") if error.headers else ""
                    reset = error.headers.get("X-RateLimit-Reset","") if error.headers else ""
                    until = max(at+int(delay) if delay.isdigit() else at+3600,int(reset) if reset.isdigit() else 0)
            if until:
                write_meta(db,"metadataRetryAt",until)
                result.update(warning="rate",retryAt=until)
            break
    result["seconds"] = round(time.monotonic()-started,3)
    result["progress"] = estimate(db,stamp,result,previous)
    db.execute("DELETE FROM repo_meta WHERE id NOT IN (SELECT id FROM repos)")
    return result


def build(db, data, target):
    from datetime import timedelta
    starts = [(datetime.fromisoformat(data["periods"][p]["start"])+timedelta(hours=8)).date().isoformat()
              for p in ("daily","weekly","monthly")]
    totals = counts(db)
    overflow = db.execute("""SELECT COUNT(*) FROM repo_meta WHERE complete=1 AND (json_array_length(topics)>10
      OR EXISTS (SELECT 1 FROM json_each(topics) WHERE length(value)>40))""").fetchone()[0]
    manifest = {"schema":1,"repositories":totals["total"],"metadataRepositories":totals["complete"]-overflow,
                "metadataPending":totals["total"]-totals["complete"]+overflow,
                "metadataCompleteRepositories":totals["complete"],"metadataPendingFull":totals["total"]-totals["complete"],
                "metadataUnavailable":totals["unavailable"],
                "metadataUnindexed":totals["total"]-totals["complete"]-totals["unavailable"],
                "topicLimit":20,"parts":[],"status":"ready"}
    rows, supplements, size, total, full_total = [], {}, 2, 0, 0

    def store_part(raw, prefix, count):
        body = gzip.compress(raw,compresslevel=6,mtime=0)
        digest = hashlib.sha256(body).hexdigest()
        name = prefix+"-"+digest+".json.gz"
        (target/name).write_bytes(body)
        return {"file":name,"bytes":len(body),"decodedBytes":len(raw),"rows":count}

    def flush():
        nonlocal rows, supplements, size, total, full_total
        if not rows:
            return
        raw = ("["+",".join(rows)+"]").encode()
        extra = json.dumps(supplements,ensure_ascii=False,separators=(",",":")).encode() if supplements else b""
        total += len(raw);full_total += len(raw)+len(extra)
        if full_total>CATALOG_LIMIT or len(extra)>PART_LIMIT:
            raise ValueError("catalog budget")
        part = store_part(raw,"catalog",len(rows))
        if extra:
            part["extra"] = store_part(extra,"meta",len(supplements))
        manifest["parts"].append(part)
        rows, supplements, size = [], {}, 2

    query = """SELECT r.id,r.name,COALESCE(m.description,''),COALESCE(m.language,''),COALESCE(m.topics,'[]'),
      m.stars,m.forks,COALESCE(m.checked,0),
      SUM(CASE WHEN d.day>=? THEN d.stars ELSE 0 END),SUM(CASE WHEN d.day>=? THEN d.forks ELSE 0 END),
      SUM(CASE WHEN d.day>=? THEN d.stars ELSE 0 END),SUM(CASE WHEN d.day>=? THEN d.forks ELSE 0 END),
      SUM(CASE WHEN d.day>=? THEN d.stars ELSE 0 END),SUM(CASE WHEN d.day>=? THEN d.forks ELSE 0 END),
      COALESCE(m.complete,0)
      FROM daily d JOIN repos r ON r.id=d.repo LEFT JOIN repo_meta m ON m.id=r.id GROUP BY r.id ORDER BY r.id"""
    try:
        for row in db.execute(query,tuple(x for start in starts for x in (start,start))):
            item = list(row[:14])
            topics = json.loads(item[4])
            item[4] = [topic[:40] for topic in topics[:10]]  # Keep the existing 14-column view readable.
            text = json.dumps(item,ensure_ascii=False,separators=(",",":"))
            length = len(text.encode())+1
            if size+length>PART_LIMIT:
                flush()
            rows.append(text);size+=length
            if item[5] is not None and (len(topics)>=10 or not row[14] or any(len(t)>=40 for t in topics)):
                value = [int(row[14]),topics[10:]]
                if any(len(t)>40 for t in topics[:10]):
                    value.append(topics)
                supplements[str(item[0])] = value
        flush()
    except ValueError:
        for entry in manifest["parts"]:
            (target/entry["file"]).unlink()
            if entry.get("extra"):
                (target/entry["extra"]["file"]).unlink()
        manifest.update(parts=[],status="budget")
    manifest["decodedBytes"] = total
    manifest["fullDecodedBytes"] = full_total
    manifest["revision"] = hashlib.sha256(json.dumps(manifest,sort_keys=True).encode()).hexdigest()
    manifest["progress"] = data.get("metadataUpdate",{}).get("progress",{})
    data["search"] = manifest
    ids = {row[0] for p in data["periods"].values() for metric in ("stars","forks") for row in p[metric]}
    detailed = {row[0] for p in data["periods"].values() for metric in ("stars","forks") for row in p[metric][:100]}
    data["repositories"], data["topicExtras"], data["topicsFull"] = {}, {}, {}
    for rid,description,language,topics,stars,forks,checked in db.execute(
        "SELECT id,description,language,topics,stars,forks,checked FROM repo_meta WHERE available=1"):
        if rid not in ids:
            continue
        labels = json.loads(topics) if rid in detailed else []
        data["repositories"][str(rid)] = [stars,forks,description if rid in detailed else "",language,[t[:40] for t in labels[:10]],checked]
        if len(labels)>10:
            data["topicExtras"][str(rid)] = labels[10:]
        if any(len(t)>40 for t in labels[:10]):
            data["topicsFull"][str(rid)] = labels
    data["trends"] = {}
    if detailed and data["collectedThrough"]:
        end = int(datetime.fromisoformat(data["collectedThrough"]).timestamp())//3600
        start = max(end-24,int(datetime.fromisoformat(data["startedAt"]).timestamp())//3600)
        trends = {str(rid):{"stars":[0]*(end-start),"forks":[0]*(end-start)} for rid in detailed}
        marks = ",".join("?" for _ in detailed)
        for rid,hour,kind,count in db.execute("SELECT repo,at/3600,kind,COUNT(*) FROM seen WHERE at>=? AND at<? AND repo IN ("+marks+") GROUP BY repo,at/3600,kind",
            (start*3600,end*3600,*sorted(detailed))):
            trends[str(rid)]["forks" if kind else "stars"][hour-start] = count
        data["trends"] = trends
    return manifest

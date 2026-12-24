"""Bounded public repository metadata and a complete, sharded event search catalog."""
import base64
import gzip
import hashlib
import json
import os
import time
import urllib.error
import urllib.request

PART_LIMIT = 1024 ** 2
CATALOG_LIMIT = 32 * 1024 ** 2
FIELDS = """... on Repository {
 databaseId nameWithOwner description stargazerCount forkCount isPrivate
 primaryLanguage{name} repositoryTopics(first:10){nodes{topic{name}}}
 }"""
QUERY = "query($ids:[ID!]!){nodes(ids:$ids){"+FIELDS+"} rateLimit{remaining}}"


def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS repo_meta(id INTEGER PRIMARY KEY,description TEXT,
      language TEXT,topics TEXT,stars INTEGER,forks INTEGER,checked INTEGER,available INTEGER)""")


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
    body = json.loads(raw)
    # Missing/deleted repository IDs may be null. Other GraphQL errors are not ignored.
    errors = sorted({str(error.get("type") or "UNKNOWN")[:60] for error in body.get("errors",[]) if error.get("type")!="NOT_FOUND"})
    if errors:
        raise ValueError("metadata upstream "+",".join(errors))
    data = body.get("data") or {}
    values = data.get("nodes")
    if not isinstance(values, list) or len(values) != len(ids):
        raise ValueError("metadata format")
    return values, data.get("rateLimit", {}).get("remaining", 0)


def hydrate(db, now, priority=(), fetcher=None, budget=300):
    token = os.environ.get("GH_TOKEN", "")
    if fetcher is None and (os.environ.get("GITHUB_ACTIONS") != "true" or not token):
        return {"updated": 0, "attempted": 0, "warning": ""}
    fetcher = fetcher or (lambda ids: fetch_nodes(ids, token))
    stamp = int(now.timestamp())
    retry = db.execute("SELECT v FROM meta WHERE k='metadataRetryAt'").fetchone()
    if retry and int(retry[0])>stamp:
        return {"updated":0,"attempted":0,"warning":"rate","retryAt":int(retry[0])}
    wanted = set(priority)
    marks = ",".join("?" for _ in wanted) or "NULL"
    pending = db.execute("""SELECT r.id FROM repos r LEFT JOIN repo_meta m ON m.id=r.id
      WHERE m.checked IS NULL OR m.checked<? ORDER BY CASE WHEN r.id IN ("""+marks+""") THEN 0 ELSE 1 END,
      COALESCE(m.checked,0),r.id LIMIT 20000""", (stamp-21600,*sorted(wanted)))
    ids = [r[0] for r in pending]
    end = time.monotonic()+budget
    result = {"updated": 0, "attempted": 0, "warning": ""}
    for offset in range(0, len(ids), 100):
        if time.monotonic() > end-15:
            break
        batch = ids[offset:offset+100]
        try:
            nodes, remaining = fetcher(batch)
            if len(nodes) != len(batch):
                raise ValueError("metadata count")
            values = []
            for rid, node in zip(batch, nodes):
                if node is None or node.get("isPrivate") is True:
                    values.append((rid,"","","[]",None,None,stamp,0))
                    continue
                if node.get("databaseId") != rid or any(type(node.get(k)) is not int or node[k]<0 for k in ("stargazerCount","forkCount")):
                    raise ValueError("metadata identity or counters")
                topics = [x["topic"]["name"][:40] for x in node.get("repositoryTopics",{}).get("nodes",[])][:10]
                values.append((rid,str(node.get("description") or "")[:360],
                    str((node.get("primaryLanguage") or {}).get("name") or "")[:80],
                    json.dumps(topics),node["stargazerCount"],node["forkCount"],stamp,1))
            with db:
                db.executemany("INSERT OR REPLACE INTO repo_meta VALUES(?,?,?,?,?,?,?,?)", values)
            result["attempted"] += len(batch)
            result["updated"] += sum(v[-1] for v in values)
            if remaining < 50:
                result["warning"] = "rate"
                break
        except Exception as error:
            result["warning"] = "metadata"
            result["reason"] = str(error)[:160] if isinstance(error,ValueError) else type(error).__name__
            if isinstance(error,urllib.error.HTTPError):
                result["reason"] = "HTTP "+str(error.code)
                if error.code in (403,429):
                    delay = error.headers.get('Retry-After','') if error.headers else ''
                    reset = error.headers.get('X-RateLimit-Reset','') if error.headers else ''
                    until = max(stamp+int(delay) if delay.isdigit() else stamp+3600,int(reset) if reset.isdigit() else 0)
                    db.execute("INSERT OR REPLACE INTO meta VALUES('metadataRetryAt',?)",(str(until),))
                    result.update(warning="rate",retryAt=until)
            break
    db.execute("DELETE FROM repo_meta WHERE id NOT IN (SELECT id FROM repos)")
    return result


def build(db, data, target):
    # SQL day keys are in UTC+8; ISO period starts are UTC, on the preceding date.
    from datetime import datetime, timedelta
    starts = [(datetime.fromisoformat(data["periods"][p]["start"])+timedelta(hours=8)).date().isoformat()
              for p in ("daily","weekly","monthly")]
    totals = db.execute("SELECT COUNT(*),COALESCE(SUM(m.available),0) FROM repos r LEFT JOIN repo_meta m ON m.id=r.id").fetchone()
    manifest = {"schema":1,"repositories":totals[0],"metadataRepositories":totals[1],
                "metadataPending":totals[0]-totals[1],"parts":[],"status":"ready"}
    rows, size, total = [], 2, 0
    def flush():
        nonlocal rows, size, total
        if not rows:
            return
        raw = ("["+",".join(rows)+"]").encode()
        total += len(raw)
        if total > CATALOG_LIMIT:
            raise ValueError("catalog budget")
        body = gzip.compress(raw, compresslevel=6, mtime=0)
        digest = hashlib.sha256(body).hexdigest()
        name = "catalog-"+digest+".json.gz"
        (target/name).write_bytes(body)
        manifest["parts"].append({"file":name,"bytes":len(body),"decodedBytes":len(raw),"rows":len(rows)})
        rows, size = [], 2
    query = """SELECT r.id,r.name,COALESCE(m.description,''),COALESCE(m.language,''),COALESCE(m.topics,'[]'),
      m.stars,m.forks,COALESCE(m.checked,0),
      SUM(CASE WHEN d.day>=? THEN d.stars ELSE 0 END),SUM(CASE WHEN d.day>=? THEN d.forks ELSE 0 END),
      SUM(CASE WHEN d.day>=? THEN d.stars ELSE 0 END),SUM(CASE WHEN d.day>=? THEN d.forks ELSE 0 END),
      SUM(CASE WHEN d.day>=? THEN d.stars ELSE 0 END),SUM(CASE WHEN d.day>=? THEN d.forks ELSE 0 END)
      FROM daily d JOIN repos r ON r.id=d.repo LEFT JOIN repo_meta m ON m.id=r.id GROUP BY r.id ORDER BY r.id"""
    try:
        for row in db.execute(query, tuple(x for start in starts for x in (start,start))):
            item = list(row)
            item[4] = json.loads(item[4])
            text = json.dumps(item,ensure_ascii=False,separators=(",",":"))
            length = len(text.encode())+1
            if size+length>PART_LIMIT:
                flush()
            rows.append(text);size+=length
        flush()
    except ValueError:
        # Do not stop the global boards or publish a truncated keyword catalog.
        for entry in manifest["parts"]:
            (target/entry["file"]).unlink()
        manifest.update(parts=[],status="budget")
    manifest["decodedBytes"] = total
    manifest["revision"] = hashlib.sha256(json.dumps(manifest,sort_keys=True).encode()).hexdigest()
    data["search"] = manifest
    ids = {row[0] for p in data["periods"].values() for metric in ("stars","forks") for row in p[metric]}
    detailed = {row[0] for p in data["periods"].values() for metric in ("stars","forks") for row in p[metric][:100]}
    data["repositories"] = {str(r[0]):[r[4],r[5],r[1] if r[0] in detailed else "",r[2],json.loads(r[3]) if r[0] in detailed else [],r[6]]
        for r in db.execute("SELECT id,description,language,topics,stars,forks,checked FROM repo_meta WHERE available=1") if r[0] in ids}
    data["trends"] = {}
    if detailed and data["collectedThrough"]:
        end = int(datetime.fromisoformat(data["collectedThrough"]).timestamp())//3600
        start = max(end-24,int(datetime.fromisoformat(data["startedAt"]).timestamp())//3600)
        trends = {str(rid):{"stars":[0]*(end-start),"forks":[0]*(end-start)} for rid in detailed}
        marks = ",".join("?" for _ in detailed)
        for rid, hour, kind, count in db.execute("SELECT repo,at/3600,kind,COUNT(*) FROM seen WHERE at>=? AND at<? AND repo IN ("+marks+") GROUP BY repo,at/3600,kind",(start*3600,end*3600,*sorted(detailed))):
            trends[str(rid)]["forks" if kind else "stars"][hour-start] = count
        data["trends"] = trends
    return manifest

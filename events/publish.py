"""Bounded cache and atomic generated branch publication, only inside project Actions."""
import argparse
import base64
import json
import os
import re
import subprocess
from pathlib import Path

CACHE_PREFIX = "gitpulse-events-v1-"
CACHE_BUDGET = 9 * 1024 ** 3


def gh(path, method="GET"):
    args = ["gh", "api", path]
    if method != "GET":
        args += ["--method", method]
    raw = subprocess.check_output(args)
    return json.loads(raw) if raw.strip() else None


def guard_cache(repo, size, api=gh):
    if not 0 <= size <= 1024 ** 3:
        raise ValueError("state exceeds 1 GiB free budget")
    page = api(f"repos/{repo}/actions/caches?per_page=100&ref=refs/heads/main&key={CACHE_PREFIX}")
    own = sorted([c for c in page["actions_caches"] if c["key"].startswith(CACHE_PREFIX)],
                 key=lambda c:c["created_at"], reverse=True)
    for entry in own[2:]:
        api(f"repos/{repo}/actions/caches/{entry['id']}", "DELETE")
    used = api(f"repos/{repo}/actions/cache/usage")["active_caches_size_in_bytes"]
    if used + size + 64 * 1024**2 > CACHE_BUDGET:
        raise ValueError("cache free budget unavailable; aggregation stopped")
    return len(own[2:])


def publish(repo, key, directory, api=gh, objects=subprocess.check_output, push=subprocess.check_call):
    caches = api(f"repos/{repo}/actions/caches?per_page=100&ref=refs/heads/main&key={key}")
    if not any(c["key"] == key for c in caches["actions_caches"]):
        raise ValueError("checkpoint save unconfirmed; keep previous static data")
    status = json.loads((Path(directory)/"status.json").read_text())
    if api(f"repos/{repo}")["size"] >= 512 * 1024:
        raise ValueError("repository size budget exceeded; keep published data")
    listing = api(f"repos/{repo}/git/refs/heads")
    old = next((r["object"]["sha"] for r in listing if r["ref"] == "refs/heads/rankings"), "")
    token = os.environ.get("GH_TOKEN", "")
    if not token:
        raise ValueError("Actions token required")
    entries = []
    base = status.get("search",{}).get("parts",[])
    parts = [part for entry in base for part in ([entry,entry["extra"]] if entry.get("extra") else [entry])]
    if any(not re.fullmatch(r"(?:catalog|meta)-[a-f0-9]{64}\.json\.gz", entry.get("file","")) for entry in parts) or len(parts)>256:
        raise ValueError("invalid catalog paths")
    for name in ("snapshot.json", "status.json", *(entry["file"] for entry in parts)):
        raw = (Path(directory)/name).read_bytes()
        blob = objects(["git","hash-object","-w","--stdin"], input=raw).decode().strip()
        entries.append(f"100644 blob {blob}\t{name}\n")
    tree = objects(["git","mktree"], input="".join(entries).encode()).decode().strip()
    commit = objects(["git","-c","user.name=github-actions[bot]",
                      "-c","user.email=41898282+github-actions[bot]@users.noreply.github.com",
                      "commit-tree",tree], input=b"Update observed public event rankings\n", env=dict(os.environ,
                          GIT_AUTHOR_NAME="github-actions[bot]",GIT_COMMITTER_NAME="github-actions[bot]",
                          GIT_AUTHOR_EMAIL="41898282+github-actions[bot]@users.noreply.github.com",
                          GIT_COMMITTER_EMAIL="41898282+github-actions[bot]@users.noreply.github.com")).decode().strip()
    auth = base64.b64encode(("x-access-token:"+token).encode()).decode()
    env = dict(os.environ, GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="http.https://github.com/.extraheader",
               GIT_CONFIG_VALUE_0="AUTHORIZATION: basic "+auth)
    # Generated data only: one live commit, guarded against another branch writer.
    push(["git","push","--force-with-lease=refs/heads/rankings:"+old,"origin",
          commit+":refs/heads/rankings"], env=env)
    return {"commit":commit, "ingestedHours":status["ingestedHours"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["guard-cache", "publish"])
    parser.add_argument("--key")
    args = parser.parse_args()
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    if os.environ.get("GITHUB_ACTIONS") != "true" or not re.fullmatch(r"[\w-]+/[\w.-]+", repo):
        raise ValueError("run only inside the project Actions")
    if args.command == "guard-cache":
        print(json.dumps({"oldCachesDeleted":guard_cache(repo, Path(".events-state/counters.sqlite").stat().st_size)}))
    else:
        print(json.dumps(publish(repo, args.key, "generated")))

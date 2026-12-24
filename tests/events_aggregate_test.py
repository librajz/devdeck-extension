import gzip
import hashlib
import io
import json
import os
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo
from events import aggregate as a
from events import publish as p

CONFIG = {"schema":1,"startedAt":"2026-12-23T17:09:48Z","timeZone":"Asia/Shanghai","limit":1000}
NOW = a.parse("2026-12-23T20:00:00Z")

def event(eid, rid=1, at="2026-12-23T17:10:00Z", kind="WatchEvent", name=None):
    return {"id":str(eid),"type":kind,"public":True,"created_at":at,
            "repo":{"id":rid,"name":name or f"demo/repo{rid}"},"payload":{"action":"started"},
            "actor":{"login":"never-store-me"}}

def archive(events, hour="2026-12-23T17:00:00Z"):
    raw = gzip.compress(b"\n".join(json.dumps(e).encode() for e in events)+b"\n", mtime=0)
    return {"hour":hour,"key":hour[:10]+"-"+str(a.parse(hour).hour),"sha256":hashlib.sha256(raw).hexdigest(),
            "events":len(events),"compressedBytes":len(raw),"minuteCoverage":True}, raw

class Counters(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)/"state.sqlite"
        self.db = a.open_state(self.path, CONFIG)
        self.addCleanup(self.db.close)

    def feed(self, records, hour="2026-12-23T17:00:00Z", **changes):
        m, raw = archive(records, hour)
        m.update(changes)
        return a.ingest(self.db,m,io.BytesIO(raw),CONFIG,NOW)

    def test_activation_dedup_no_cumulative_floor_and_metric_ranks(self):
        before=event(1,at="2026-12-23T17:09:47Z")
        out=self.feed([before,event(2),event(2),event(3,2),event(4,2),event(5,1,kind="ForkEvent")])
        self.assertEqual(out["additionsStored"],4)
        payload=a.snapshot(self.db,CONFIG,NOW)
        day=payload["periods"]["daily"]
        self.assertEqual([r[1] for r in day["stars"]],["demo/repo2","demo/repo1"])
        self.assertEqual(day["forks"][0][3],1)
        self.assertTrue(day["partial"])
        self.assertFalse(payload["globalComplete"])
        self.assertNotIn("never-store-me",self.path.read_bytes().decode(errors="ignore"))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM seen").fetchone()[0],4)

    def test_overlap_and_rename_use_stable_repo_id(self):
        self.feed([event(1)])
        out=self.feed([event(1),event(2,name="new/repo")],hour="2026-12-23T18:00:00Z")
        self.assertEqual(out["additionsStored"],1)
        self.assertEqual(a.snapshot(self.db,CONFIG,NOW)["periods"]["daily"]["stars"],[[1,"new/repo",2,0]])

    def test_invalid_archive_rolls_back_counters(self):
        for changes in [{"sha256":"f"*64},{"events":20},{"compressedBytes":1}]:
            with self.assertRaises(ValueError):self.feed([event(1)],**changes)
            self.assertEqual(self.db.execute("SELECT COUNT(*) FROM seen").fetchone()[0],0)
        self.assertEqual(a.meta(self.db)["ingestedHours"],"0")

    def test_conflicting_id_invalid_repo_and_future_dates_fail_closed(self):
        self.feed([event(1)])
        for bad in [event(1,rid=2),event(2,at="2027-01-01T00:00:00Z")]:
            with self.assertRaises(ValueError):self.feed([bad],hour="2026-12-23T18:00:00Z")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM seen").fetchone()[0],1)

    def test_real_fork_shape_without_repo_keeps_valid_counts_and_tracks_unknowns(self):
        missing=event(1,kind="ForkEvent");missing["repo"]=None
        out=self.feed([missing,event(2),missing])
        self.assertEqual(out["additionsStored"],1)
        self.assertEqual(out["unattributedRecords"],1)
        data=a.snapshot(self.db,CONFIG,NOW)
        self.assertEqual(data["periods"]["daily"]["stars"],[[1,"demo/repo1",1,0]])
        self.assertEqual(data["unattributed"],{"stars":0,"forks":1})
        fixed=self.feed([event(1,kind="ForkEvent")],hour="2026-12-23T18:00:00Z")
        self.assertEqual(fixed["recoveredRecords"],1)
        self.assertEqual(a.snapshot(self.db,CONFIG,NOW)["unattributed"]["forks"],0)
        self.assertEqual(a.snapshot(self.db,CONFIG,NOW)["periods"]["daily"]["forks"][0][3],1)

    def test_only_explicit_parent_recovers_fork_identity_and_decimal_ids_normalize(self):
        missing=event(1,kind="ForkEvent");missing["repo"]={}
        missing["payload"]["forkee"]={"id":99,"full_name":"child/fork","parent":{"id":"2","name":"source","full_name":"original/source"}}
        self.assertEqual(a.repository(missing),(2,"original/source"))
        del missing["payload"]["forkee"]["parent"]
        self.assertEqual(a.repository(missing),(None,None))
        self.assertEqual(a.repository(event(2,rid="3")),(3,"demo/repo3"))
        self.assertEqual(a.repository(event(3,name="../bad/path")),(None,None))

    def test_missing_event_id_still_fails_integrity_instead_of_deduplicating_under_None(self):
        bad=event(1);bad["id"]=None
        with self.assertRaisesRegex(ValueError,"invalid event id"):
            self.feed([bad])

    def test_private_unstar_and_push_do_not_add(self):
        private=event(3);private["public"]=False
        stopped=event(4);stopped["payload"]["action"]="stopped"
        self.feed([event(1,kind="PushEvent"),private,stopped,event(5,kind="ForkEvent")])
        self.assertEqual(a.snapshot(self.db,CONFIG,NOW)["periods"]["daily"]["stars"],[])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM seen").fetchone()[0],1)

    def test_resource_size_and_deadline_limits(self):
        m,raw=archive([event(1)])
        with patch.object(a,"HOUR_LIMIT",1),self.assertRaises(ValueError):
            a.ingest(self.db,m,io.BytesIO(raw),CONFIG,NOW)
        with patch.object(a,"DECODED_LIMIT",1),self.assertRaises(ValueError):
            a.ingest(self.db,m,io.BytesIO(raw),CONFIG,NOW)
        with self.assertRaises(TimeoutError):
            a.ingest(self.db,m,io.BytesIO(raw),CONFIG,NOW,deadline=1)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM seen").fetchone()[0],0)

    def test_retention_covers_31_day_month_and_prunes_unused_repos(self):
        self.feed([event(1)])
        self.db.execute("INSERT INTO daily VALUES('2027-01-01',2,5,1)")
        self.db.execute("INSERT INTO repos VALUES(2,'demo/january',0)")
        a.retain(self.db,a.parse("2027-01-31T12:00:00Z"),ZoneInfo("Asia/Shanghai"))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM seen").fetchone()[0],0)
        self.assertEqual(self.db.execute("SELECT name FROM repos").fetchall(),[("demo/january",)])
        data=a.snapshot(self.db,CONFIG,a.parse("2027-01-31T12:00:00Z"))
        self.assertEqual(data["periods"]["monthly"]["stars"][0][2],5)
        self.assertFalse(data["periods"]["monthly"]["partial"])

    def test_missing_or_older_checkpoint_never_resets_published_data(self):
        with self.assertRaisesRegex(ValueError,"checkpoint missing"):
            a.open_state(Path(self.tmp.name)/"missing.sqlite",CONFIG,{"ingestedHours":1})
        remote={"startedAt":CONFIG["startedAt"],"cursor":"2026-12-23T19:00:00Z","ingestedHours":2}
        with self.assertRaisesRegex(ValueError,"older"):a.open_state(self.path,CONFIG,remote)
        with self.assertRaisesRegex(ValueError,"configuration"):
            a.open_state(self.path,{**CONFIG,"timeZone":"UTC"})

    def test_pipeline_waits_without_pre_activation_backfill(self):
        calls=[]
        def missing(hour):
            calls.append(hour)
            raise urllib.error.HTTPError("https://example.invalid",404,"missing",{},None)
        out=Path(self.tmp.name)/"out"
        result,stats=a.run(CONFIG,self.path,out,NOW,manifest_reader=missing,remote_reader=lambda *a,**k:None)
        self.assertEqual(calls,[a.parse("2026-12-23T17:00:00Z")])
        self.assertIsNone(result["collectedThrough"])
        self.assertEqual(stats["compressedBytes"],0)
        self.assertTrue((out/"snapshot.json").exists())

    def test_pipeline_streams_new_hour_and_detects_later_revision(self):
        m,raw=archive([event(1)]);requested=[]
        class Reply(io.BytesIO):
            def geturl(self):return requested[-1]
        def opener(req,timeout):
            requested.append(req.full_url)
            return Reply(raw)
        def manifests(hour):
            if hour==a.parse(m["hour"]):return m
            raise urllib.error.HTTPError("url",404,"missing",{},None)
        result,stats=a.run(CONFIG,self.path,Path(self.tmp.name)/"out",NOW,
                           manifest_reader=manifests,archive_opener=opener,remote_reader=lambda *a,**k:None)
        self.assertEqual(stats["hoursProcessed"],1)
        self.assertEqual(result["periods"]["daily"]["stars"][0][2],1)
        with self.assertRaisesRegex(ValueError,"revised"):
            a.run(CONFIG,self.path,Path(self.tmp.name)/"out",NOW,
                  manifest_reader=lambda _:dict(m,sha256="0"*64),remote_reader=lambda *a,**k:None)

class Publication(unittest.TestCase):
    def test_cache_cleanup_is_scoped_and_free_budget_enforced(self):
        calls=[]
        items=[{"key":p.CACHE_PREFIX+str(i),"id":i,"created_at":str(i)} for i in range(5)]
        def api(url,method="GET"):
            calls.append((url,method))
            if "/cache/usage" in url:return {"active_caches_size_in_bytes":100}
            return {"actions_caches":[*items,{"key":"unrelated","id":99,"created_at":"9"}]}
        self.assertEqual(p.guard_cache("a/b",100,api),3)
        self.assertEqual([u for u,m in calls if m=="DELETE"],
                         ["repos/a/b/actions/caches/2","repos/a/b/actions/caches/1","repos/a/b/actions/caches/0"])
        with self.assertRaises(ValueError):p.guard_cache("a/b",2**31,api)
        with self.assertRaises(ValueError):
            p.guard_cache("a/b",100,lambda u,*a:{"active_caches_size_in_bytes":p.CACHE_BUDGET} if "/cache/usage" in u else {"actions_caches":[]})

    def test_unconfirmed_save_prevents_publication(self):
        with self.assertRaisesRegex(ValueError,"unconfirmed"):
            p.publish("a/b","key","unused",api=lambda _:{"actions_caches":[]})

    def test_one_root_commit_lease_and_public_bot_identity(self):
        with tempfile.TemporaryDirectory() as directory,patch.dict(os.environ,{"GH_TOKEN":"synthetic-test-token"}):
            for name in ["snapshot.json","status.json"]:Path(directory,name).write_text('{"ingestedHours":1}')
            calls=[];writes=[]
            def api(url):
                if "/caches?" in url:return {"actions_caches":[{"key":"test"}]}
                if url=="repos/a/b":return {"size":0}
                return [{"ref":"refs/heads/rankings","object":{"sha":"b"*40}}]
            def objects(args,**kw):
                writes.append((args,kw));return ("a"*40+"\n").encode()
            def push(args,**kw):calls.append((args,kw))
            result=p.publish("a/b","test",directory,api,objects,push)
            self.assertEqual(result["ingestedHours"],1)
            self.assertIn("--force-with-lease=refs/heads/rankings:"+"b"*40,calls[0][0])
            self.assertIn("commit-tree",writes[-1][0]);self.assertNotIn("-p",writes[-1][0])
            self.assertIn("user.email=41898282+github-actions[bot]@users.noreply.github.com",writes[-1][0])
            self.assertNotIn("synthetic-test-token"," ".join(calls[0][0]))

if __name__=="__main__":unittest.main()

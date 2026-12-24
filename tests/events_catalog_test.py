import base64
import gzip
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from events import aggregate as a, catalog as c

CONFIG={"schema":1,"startedAt":"2026-12-23T17:09:48Z","timeZone":"Asia/Shanghai","limit":1}
NOW=a.parse("2026-12-23T20:00:00Z")

class Catalog(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.db=a.open_state(self.root/'state.sqlite',CONFIG);self.addCleanup(self.db.close)
        self.db.executemany("INSERT INTO repos VALUES(?,?,?)",[(1,'a/global',1),(2,'b/low-total',1)])
        self.db.executemany("INSERT INTO daily VALUES(?,?,?,?)",[('2026-12-24',1,900,5),('2026-12-24',2,100,9)])
        self.db.execute("UPDATE meta SET v='1' WHERE k='ingestedHours'")
        self.db.execute("UPDATE meta SET v='2026-12-23T18:00:00Z' WHERE k='cursor'")

    def node(self,rid):
        return {"databaseId":rid,"isPrivate":False,"description":"AI tools" if rid==2 else 'ordinary',
          "stargazerCount":0,"forkCount":0,"primaryLanguage":{"name":"Python"},
          "repositoryTopics":{"nodes":[{"topic":{"name":"rag"}}]}}

    def test_catalog_contains_all_collected_repositories_before_top_cutoff(self):
        result=c.hydrate(self.db,NOW,fetcher=lambda ids:([self.node(i) for i in ids],1000))
        self.assertEqual(result['updated'],2)
        data=a.snapshot(self.db,CONFIG,NOW);manifest=c.build(self.db,data,self.root)
        self.assertEqual(len(data['periods']['daily']['stars']),1)
        self.assertEqual(manifest['repositories'],2)
        self.assertEqual(manifest['metadataPending'],0)
        rows=json.loads(gzip.decompress((self.root/manifest['parts'][0]['file']).read_bytes()))
        self.assertEqual(rows[1][1:3],['b/low-total','AI tools'])
        self.assertEqual(rows[1][5:7],[0,0])
        self.assertEqual(rows[1][8:],[100,9,100,9,100,9])
        self.assertEqual(data['repositories']['2'][:2],[0,0])
        self.assertNotIn('actor',(self.root/'state.sqlite').read_bytes().decode(errors='ignore'))

    def test_null_nodes_are_not_invented_as_zero_totals_and_cool_down(self):
        calls=[]
        def fetch(ids):calls.append(ids);return [None]*len(ids),1000
        c.hydrate(self.db,NOW,fetcher=fetch)
        c.hydrate(self.db,NOW,fetcher=fetch)
        self.assertEqual(len(calls),1)
        data=a.snapshot(self.db,CONFIG,NOW);c.build(self.db,data,self.root)
        self.assertEqual(data['search']['metadataPending'],2)
        self.assertEqual(data['repositories'],{})

    def test_upstream_identity_errors_and_rate_limit_do_not_damage_event_counts(self):
        bad=self.node(1);bad['databaseId']=99
        result=c.hydrate(self.db,NOW,fetcher=lambda ids:([bad]*len(ids),1000))
        self.assertEqual(result['warning'],'metadata')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM repo_meta').fetchone()[0],0)
        result=c.hydrate(self.db,NOW,fetcher=lambda ids:([self.node(i) for i in ids],0))
        self.assertEqual(result['warning'],'rate')
        self.assertEqual(a.snapshot(self.db,CONFIG,NOW)['periods']['daily']['stars'][0][2],900)

    def test_catalog_budget_never_publishes_a_truncated_index(self):
        data=a.snapshot(self.db,CONFIG,NOW)
        with patch.object(c,'CATALOG_LIMIT',1):c.build(self.db,data,self.root)
        self.assertEqual(data['search']['status'],'budget')
        self.assertEqual(data['search']['parts'],[])
        self.assertEqual(data['periods']['daily']['stars'][0][2],900)

    def test_graphql_uses_read_only_batched_ids_and_bounds_response(self):
        class Reply(io.BytesIO):
            def geturl(self):return 'https://api.github.com/graphql'
        def open_request(request,timeout):
            payload=json.loads(request.data)
            self.assertEqual(base64.b64decode(payload['variables']['ids'][0]).decode(),'010:Repository1')
            self.assertNotIn('mutation',payload['query'])
            return Reply(json.dumps({'data':{'nodes':[self.node(1)],'rateLimit':{'remaining':1000}}}).encode())
        self.assertEqual(c.fetch_nodes([1],'synthetic',open_request)[1]['remaining'],1000)
        with self.assertRaises(ValueError):c.fetch_nodes([1],'synthetic',lambda *a,**k:Reply(b'x'*(2*1024**2+1)))

    def test_secondary_rate_limit_persists_cooldown_and_does_not_retry(self):
        import urllib.error
        calls=[]
        def fetch(ids):
            calls.append(ids)
            raise urllib.error.HTTPError('https://api.github.com/graphql',429,'rate',{'Retry-After':'600'},None)
        first=c.hydrate(self.db,NOW,fetcher=fetch)
        second=c.hydrate(self.db,NOW,fetcher=fetch)
        self.assertEqual(first['reason'],'HTTP 429')
        self.assertEqual(second['warning'],'rate')
        self.assertEqual(len(calls),1)
        with self.assertRaises(ValueError):c.fetch_nodes(list(range(101)),'synthetic')

    def test_known_cold_repositories_do_not_reenter_the_initial_queue_every_six_hours(self):
        c.hydrate(self.db,NOW,fetcher=lambda ids:([self.node(i) for i in ids],1000))
        later=int(NOW.timestamp())+7*3600
        self.assertEqual(c.queue(self.db,later),[])
        self.assertEqual(c.queue(self.db,later,priority=[2]),[2])
        self.assertEqual(set(c.queue(self.db,int(NOW.timestamp())+8*86400)),{1,2})

    def test_event_priority_and_fair_lane_cover_every_repository_without_total_filters(self):
        self.db.executemany("INSERT INTO repos VALUES(?,?,?)",[(i,f'small/repo{i}',i) for i in range(3,51)])
        orders=[list(range(50,0,-1)),list(range(25,0,-1))]
        chosen=c.queue(self.db,int(NOW.timestamp()),orders=orders)
        self.assertEqual(chosen[0],50)
        self.assertIn(1,chosen[:10])
        self.assertEqual(set(chosen),set(range(1,51)))
        self.assertEqual(len(chosen),50)

    def test_all_twenty_topics_use_a_compatible_supplement_instead_of_silent_truncation(self):
        def fetch(ids):
            nodes=[self.node(i) for i in ids]
            nodes[0]['repositoryTopics']={'nodes':[{'topic':{'name':f'topic-{i}'}} for i in range(20)],'pageInfo':{'hasNextPage':False}}
            return nodes,1000
        c.hydrate(self.db,NOW,fetcher=fetch)
        data=a.snapshot(self.db,CONFIG,NOW);manifest=c.build(self.db,data,self.root)
        self.assertEqual(manifest['metadataCompleteRepositories'],2)
        self.assertEqual(manifest['metadataPendingFull'],0)
        self.assertEqual(manifest['metadataPending'],1)
        part=manifest['parts'][0]
        legacy=json.loads(gzip.decompress((self.root/part['file']).read_bytes()))
        extra=json.loads(gzip.decompress((self.root/part['extra']['file']).read_bytes()))
        self.assertEqual(len(legacy[0]),14);self.assertEqual(len(legacy[0][4]),10)
        self.assertEqual(extra['1'],[1,[f'topic-{i}' for i in range(10,20)]])
        self.assertEqual(manifest['fullDecodedBytes'],manifest['decodedBytes']+part['extra']['decodedBytes'])

    def test_local_hour_budget_stops_before_another_request(self):
        stamp=int(NOW.timestamp())
        c.write_meta(self.db,'metadataBudget',[[stamp,400]])
        result=c.hydrate(self.db,NOW,fetcher=lambda ids:self.fail('quota must be checked first'))
        self.assertEqual(result['warning'],'quota');self.assertEqual(result['requests'],0)
        self.assertGreater(result['retryAt'],stamp)

    def test_growing_queue_never_promises_a_fixed_completion_time(self):
        stamp=int(NOW.timestamp())
        c.write_meta(self.db,'metadataSamples',[{'at':stamp-600,'total':2,'pending':2,'new':10,'seconds':60,'batch':50,'points':10},
          {'at':stamp,'total':1000,'pending':1000,'new':10,'seconds':60,'batch':50,'points':10}])
        result=c.estimate(self.db,stamp,{'requests':0})
        self.assertEqual(result['status'],'growing');self.assertIsNone(result['etaHours'])

    def test_serial_requests_pause_and_report_measured_cost(self):
        self.db.executemany("INSERT INTO repos VALUES(?,?,?)",[(i,f'small/repo{i}',i) for i in range(3,252)])
        pauses=[]
        result=c.hydrate(self.db,NOW,fetcher=lambda ids:([self.node(i) for i in ids],
          {'remaining':900,'cost':1,'limit':1000,'resetAt':int(NOW.timestamp())+3600}),pause=pauses.append)
        self.assertEqual(result['requests'],6);self.assertEqual(result['points'],6)
        self.assertEqual(pauses,[1]*5);self.assertEqual(result['newlyCompleted'],251)

    def test_fifty_character_topic_is_not_lost_and_the_base_view_stays_compatible(self):
        topic='a'*40+'-new-topic'
        def fetch(ids):
            nodes=[self.node(i) for i in ids]
            nodes[0]['repositoryTopics']={'nodes':[{'topic':{'name':topic}}],'pageInfo':{'hasNextPage':False}}
            return nodes,1000
        c.hydrate(self.db,NOW,fetcher=fetch)
        data=a.snapshot(self.db,CONFIG,NOW);manifest=c.build(self.db,data,self.root)
        part=manifest['parts'][0]
        base=json.loads(gzip.decompress((self.root/part['file']).read_bytes()))
        extra=json.loads(gzip.decompress((self.root/part['extra']['file']).read_bytes()))
        self.assertEqual(len(base[0][4][0]),40)
        self.assertEqual(extra['1'][2],[topic])
        self.assertEqual(data['topicsFull']['1'],[topic])

if __name__=='__main__':unittest.main()

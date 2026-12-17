"""Deterministic, synthetic retrieval stress cases. Python 3.10+, SQLite FTS5.
Tests evidence selection given perfect source metadata, NOT extraction or QA.
No user files, no third-party libraries, no persisted database.
"""
import math, random, sqlite3, statistics, time, platform

SEED = 12417
PROJECTS = 1000
ROWS = 100
LIMIT = 5

def examples():
    rng = random.Random(SEED)
    for p in range(PROJECTS):
        key = f"lab{p:04d}"
        for j in range(ROWS):
            # Each version has a policy decision, an experiment, and zero or
            # more follow-up discussions. v1 and v2 have equal lexical weight.
            if j < 4:
                rev = 1 + j // 2
                kind = "approval" if j % 2 == 0 else "test"
                source = "mail" if kind == "approval" else "csv"
                text = f"{key} 图像 宽度 版本{rev} {kind} {800 if rev==1 else 640}"
            elif j == 4:
                rev, kind, source, text = 2, "private", "private", f"{key} 图像 宽度"
            elif j < 5 + (p % 10):
                rev, kind, source = rng.choice((1, 2)), "discussion", "chat"
                text = f"{key} 图像 宽度 待议"
            else:
                rev, kind = rng.choice((1, 2)), "note"
                source = rng.choice(("chat","notes","git","ics"))
                text = key+" "+rng.choice(("版本 测试","会议 时间","方案 讨论","图像 性能","范围 变更"))+f" r{j}"
            yield (p*ROWS+j+1,p,rev,kind,source,text)

def main():
    db=sqlite3.connect(":memory:")
    db.executescript("""
    CREATE TABLE doc(id INTEGER PRIMARY KEY,project INTEGER,rev INTEGER,kind TEXT,src TEXT,txt TEXT);
    CREATE INDEX lookup ON doc(project,rev,kind);
    CREATE VIRTUAL TABLE ft USING fts5(txt,content='doc',content_rowid='id');
    """)
    db.executemany("INSERT INTO doc VALUES (?,?,?,?,?,?)",examples())
    db.execute("INSERT INTO ft(ft) VALUES('rebuild')")
    db.commit()
    print("python",platform.python_version(),"sqlite",sqlite3.sqlite_version,
          "segments",db.execute("SELECT count(*) FROM doc").fetchone()[0],
          "seed",SEED,"k",LIMIT)
    # Same project and visible sources, same lexical retrieval and tie-breaker.
    # A request explicitly asks for the approval and test for version 2.
    # A separate abstention test removes access to the test source.
    template = """
    SELECT d.id,d.src FROM ft JOIN doc d ON d.id=ft.rowid
    WHERE ft MATCH ? AND d.project=? AND d.src IN ('mail','chat','notes','git','ics',?)
    {restriction}
    ORDER BY bm25(ft), d.id LIMIT ?
    """
    for name,extra in [("lexical",""),("version","AND d.rev=2"),
                       ("version+kind","AND d.rev=2 AND d.kind IN ('approval','test')")]:
        statement=template.format(restriction=extra)
        def query(p,allow):
            rows=db.execute(statement,(f'lab{p:04d} AND 图像 AND 宽度',p,"csv" if allow else "mail",LIMIT)).fetchall()
            assert not any(src=="private" or (not allow and src=="csv") for _,src in rows)
            return {result[0] for result in rows}
        for p in range(25):
            query(p,True)
        gold_hits, missing_source_hits, times = [], [], []
        for p in range(PROJECTS):
            required={p*ROWS+3,p*ROWS+4}
            start=time.perf_counter()
            got=query(p,True)
            times.append(1000*(time.perf_counter()-start))
            gold_hits.append(len(got & required))
            missing_source_hits.append(required.issubset(query(p,False)))
        complete=sum(h==2 for h in gold_hits)
        print(name,"complete",complete,"of",PROJECTS,
              "mean_recall",round(statistics.mean(gold_hits)/2,3),
              "complete_after_csv_denied",sum(missing_source_hits),
              "warm_p95_ms",round(sorted(times)[math.ceil(0.95*PROJECTS)-1],3))
        assert not any(missing_source_hits)
        if name=="version+kind":
            assert complete==PROJECTS
    db.close()

if __name__=="__main__":
    main()

"""Compare only fusion components on fixed synthetic candidate lists (Python 3.11+)."""
import ast
from collections import defaultdict
from dataclasses import dataclass, field, fields, replace
from datetime import datetime
import hashlib
import json
from pathlib import Path
import sys
from typing import Any, Dict, List


def load(path, blob, names, env):
    data = path.read_bytes()
    key = hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()
    if key != blob:
        raise ValueError(f"Unexpected upstream source at {path}")
    nodes = [n for n in ast.parse(data).body
             if isinstance(n, (ast.FunctionDef, ast.ClassDef)) and n.name in names]
    if len(nodes) != len(names):
        raise ValueError("Missing pinned definitions")
    exec(compile(ast.Module(nodes, []), str(path), "exec"), env)


def compare(base, inputs):
    # Do not import the projects or run their initialization code.
    search = base / "hindsight/hindsight-api-slim/hindsight_api/engine/search"
    h = dict(datetime=datetime, dataclass=dataclass, field=field, fields=fields,
             replace=replace, Any=Any)
    load(search / "types.py", "fff895956fd33e4fa5206fbc7d2d6c8d2a2f968e",
         {"RetrievalResult", "ArmScores", "MergedCandidate"}, h)
    load(search / "fusion.py", "92db4d3754bb9d4fd68e788c7eae1a8bb9a57993",
         {"reciprocal_rank_fusion", "_merge_retrieval"}, h)
    g = dict(defaultdict=defaultdict)
    load(base / "graphiti/graphiti_core/search/search_utils.py",
         "5579d497485fe3ecd7d400b111c5289bfea4a1af", {"rrf"}, g)
    m = dict(Any=Any, List=List, Dict=Dict, ENTITY_BOOST_WEIGHT=0.5)
    load(base / "mem0/mem0/utils/scoring.py", "e85a9cb8e8b263dbab898faa07578044c0a07386",
         {"score_and_rank"}, m)
    stats = defaultdict(lambda: [0, 0, 0, 0, 0])
    for line in inputs.read_text().splitlines():
        q = json.loads(line)
        sparse = {row["id"]: row["score"] for row in q["sparse"]}
        exact = dict.fromkeys(q["exact"], 1.0)
        result = h["RetrievalResult"]
        arms = [[result(id=k, text="", fact_type="world", similarity=v) for k, v in sparse.items()],
                [result(id=k, text="", fact_type="world", bm25_score=v) for k, v in exact.items()]]
        union = [{"id": k, "score": sparse.get(k, 0.0)} for k in (sparse | exact)]
        outputs = {
            "OwnRecall-literal": q["exact"],
            "OwnRecall-RRF": q["fused"],
            "OwnRecall-user-only-diagnostic": q["personal"],
            "Hindsight-fusion": [r.retrieval.id for r in h["reciprocal_rank_fusion"](arms)],
            "Graphiti-rrf": g["rrf"]([list(sparse), list(exact)])[0],
            "Mem0-scoring": [r["id"] for r in m["score_and_rank"](union, exact, {}, 0.0, 3)],
        }
        for name, ranked in outputs.items():
            row = stats[name]
            if q["gold"]:
                row[0] += 1
                row[1] += bool(ranked and ranked[0] in q["gold"])
                row[2] += set(q["gold"]).issubset(ranked[:3])
            else:
                row[3] += 1
                row[4] += bool(ranked)
    print("component", "answerable", "hit1", "all3", "withheld", "nonempty", sep="\t")
    for name, row in stats.items():
        print(name, *row, sep="\t")


if __name__ == "__main__":
    compare(Path(sys.argv[1]), Path(sys.argv[2]))

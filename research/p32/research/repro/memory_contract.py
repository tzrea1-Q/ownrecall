"""A tiny, deterministic read-path specification. Day numbers are synthetic.
Python 3.10+, no data files, no models, no network. Not an authorization service.
"""
from dataclasses import dataclass
from typing import FrozenSet
INF=10**6
@dataclass(frozen=True)
class Evidence:
    resource:str
    seen:int
    allow:FrozenSet[str]
    author:str="person"
@dataclass(frozen=True)
class Claim:
    key:str
    value:str
    valid:tuple[int,int]
    known:tuple[int,int]
    proof:tuple[str,...]
    state:str="accepted"
    subject:str="me"
    ttl:int=INF

P=frozenset(["personal"])
W=frozenset(["work"])
docs={
    "calendar:v1":Evidence("calendar:A",1,P),
    "mail:v1":Evidence("mail:B",9,P),
    "work:v1":Evidence("project:K",5,W),
    "note:v1":Evidence("notes:N",6,P),
    "note:v2":Evidence("notes:N",10,P),
    "auto:v1":Evidence("chat:auto",6,P,"agent_context"),
    "log:v1":Evidence("chat:bot",2,P,"assistant"),
    "chat:v1":Evidence("chat:me",4,P)
}
# An update learned on day 9 is effective retroactively from day 7.
facts=[
 Claim("meeting","Tue",(1,INF),(1,9),("calendar:v1",)),
 Claim("meeting","Tue",(1,7),(9,INF),("calendar:v1",)),
 Claim("meeting","Thu",(7,INF),(9,INF),("calendar:v1","mail:v1")),
 Claim("meeting","Fri",(1,INF),(5,INF),("work:v1",)),
 Claim("language","Chinese",(4,INF),(4,INF),("chat:v1",)),
 Claim("language","Korean",(4,INF),(4,INF),("chat:v1",),subject="other"),
 Claim("language","French",(2,INF),(2,INF),("log:v1",),state="proposed"),
 Claim("language","English",(6,INF),(6,INF),("auto:v1",)),
 Claim("trip","Hangzhou",(6,INF),(6,INF),("note:v1",),ttl=10),
 Claim("mixed","secret",(6,INF),(6,INF),("work:v1","note:v1")),
 Claim("x","one",(6,INF),(6,INF),("note:v1",)),
 Claim("x","two",(10,INF),(10,INF),("note:v2",)),
 Claim("orphan","guess",(6,INF),(6,INF),()),
 Claim("future","leak",(1,INF),(1,INF),("mail:v1",)),
]
def read(key,valid_at,known_at,principal,*,revoked=(),hidden=(),subject="me",budget=4096):
    # Read ACL at the current request, independently of valid_at and known_at.
    def visible(k):
        if k not in docs or k in revoked:return False
        e=docs[k]
        return (principal in e.allow and e.seen<=known_at and e.resource not in hidden
                and e.author!="agent_context")
    found=[]
    for c in facts:
        if c.state!="accepted" or c.subject!=subject or c.key!=key:continue
        if not (c.valid[0]<=valid_at<min(c.ttl,c.valid[1]) and c.known[0]<=known_at<c.known[1]):continue
        if c.proof and all(visible(k) for k in c.proof):
            found.append(c)
    values={c.value for c in found}
    if not values:return "UNKNOWN"
    if len(values)>1:return "CONFLICT"
    record=found[0].value+"|" +",".join(found[0].proof)
    return record if len(record.encode())<=budget else "BUDGET"
def run():
    checks=[
        ("as then known",read("meeting",8,8,"personal"),"Tue|calendar:v1"),
        ("same event time, later knowledge",read("meeting",8,10,"personal"),"Thu|calendar:v1,mail:v1"),
        ("before change",read("meeting",6,10,"personal"),"Tue|calendar:v1"),
        ("closed-open boundary",read("meeting",7,9,"personal"),"Thu|calendar:v1,mail:v1"),
        ("different vault",read("meeting",8,10,"work"),"Fri|work:v1"),
        ("no permission",read("meeting",8,10,"guest"),"UNKNOWN"),
        ("no hindsight privilege",read("meeting",6,6,"personal",hidden={"calendar:A"}),"UNKNOWN"),
        ("revoked supporting source, no reverting to stale answer",read("meeting",8,10,"personal",revoked={"mail:v1"}),"UNKNOWN"),
        ("all supporting sources visible",read("mixed",7,7,"personal"),"UNKNOWN"),
        ("subject plus feedback isolation",read("language",8,8,"personal"),"Chinese|chat:v1"),
        ("other subject",read("language",8,8,"personal",subject="other"),"Korean|chat:v1"),
        ("expired temporary plan",read("trip",10,10,"personal"),"UNKNOWN"),
        ("prior temporary plan",read("trip",9,10,"personal"),"Hangzhou|note:v1"),
        ("unresolved conflict",read("x",10,10,"personal"),"CONFLICT"),
        ("unsupported fact",read("orphan",10,10,"personal"),"UNKNOWN"),
        ("no evidence from future",read("future",1,5,"personal"),"UNKNOWN"),
        ("never drop citation for budget",read("meeting",9,9,"personal",budget=4),"BUDGET"),
        ("empty query result",read("absent",9,9,"personal"),"UNKNOWN")
    ]
    for name,actual,expected in checks:
        if actual!=expected:raise AssertionError((name,actual,expected))
        print("PASS",name,actual)
    print("TOTAL",len(checks))
if __name__=="__main__":run()

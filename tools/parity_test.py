# 서버(SQL) battle_sim 과 tools/battle_sim.py 결과가 같은지 확인
# 실행: py tools/parity_test.py
import json, random, sys, urllib.request
sys.path.insert(0, __file__.rsplit("\\", 1)[0].rsplit("/", 1)[0])
from battle_sim import simulate

URL = "https://sbvybwweyjfmqizfqtyt.supabase.co/rest/v1/rpc/battle_sim"
KEY = "sb_publishable_lU6V1ZBGH4GoeLp0x7GEOw_9Owyf4F1"


def rand_mon():
    cut = sorted(random.randrange(0, 1001) for _ in range(3))
    a, d, t, r = cut[0], cut[1] - cut[0], cut[2] - cut[1], 1000 - cut[2]
    return {"name": "m", "type": random.randrange(18), "atk": a, "def": d, "tec": t, "rage": r}


random.seed(int(sys.argv[1]) if len(sys.argv) > 1 else 7)
ok = 0
N = 40
for i in range(N):
    ta = [rand_mon() for _ in range(3)]
    tb = [rand_mon() for _ in range(3)]
    if i % 5 == 0:   # 극단 빌드도 섞기
        ta[0].update({"atk": 1000, "def": 0, "tec": 0, "rage": 0})
        tb[1].update({"atk": 0, "def": 0, "tec": 0, "rage": 1000})
    seed = random.randrange(1, 2**31 - 1)
    w, log = simulate(ta, tb, seed)
    req = urllib.request.Request(URL, data=json.dumps({"p_a": ta, "p_b": tb, "p_seed": seed}).encode(),
                                 headers={"apikey": KEY, "Content-Type": "application/json"})
    srv = json.load(urllib.request.urlopen(req))
    same = srv["w"] == w and srv["log"] == log
    ok += same
    if not same:
        print("다름!", i, seed, w, srv["w"], len(log), len(srv["log"]))
        for k, (x, y) in enumerate(zip(log, srv["log"])):
            if x != y:
                print("  첫 차이", k, x, y); break
print(f"{ok}/{N} 일치")

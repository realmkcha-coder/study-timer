# 배틀 엔진 (SQL 의 battle_sim 과 똑같은 계산) + 밸런스 시뮬레이션
# 실행: py tools/battle_sim.py
import json, random, sys

TYPES = ["무은재", "수학", "물리", "화학", "생명", "기계", "산경", "전전", "컴공",
         "화공", "지섭 더 비스트", "반도체", "와인사회", "노벨이", "ㅈ규", "샤코세민", "빡빡용준", "포닉스"]
# 노말 격투 독 땅 비행 벌레 바위 고스트 강철 불꽃 물 전기 풀 얼음 에스퍼 드래곤 악 페어리
N, F, PO, GR, FL, BU, RO, GH, ST, FI, WA, EL, GS, IC, PS, DR, DA, FA = range(18)
SE = {N: [], F: [N, RO, ST, IC, DA], PO: [GS, FA], GR: [PO, RO, ST, FI, EL], FL: [F, BU, GS],
      BU: [GS, PS, DA], RO: [FL, BU, FI, IC], GH: [GH, PS], ST: [RO, IC, FA], FI: [BU, ST, GS, IC],
      WA: [GR, RO, FI], EL: [FL, WA], GS: [GR, RO, WA], IC: [GR, FL, GS, DR], PS: [F, PO],
      DR: [DR], DA: [GH, PS], FA: [F, DR, DA]}
NVE = {N: [RO, ST], F: [PO, FL, BU, PS, FA], PO: [PO, GR, RO, GH], GR: [BU, GS], FL: [RO, ST, EL],
       BU: [F, PO, FL, GH, ST, FI, FA], RO: [F, GR, ST], GH: [DA], ST: [ST, FI, WA, EL],
       FI: [RO, FI, WA, DR], WA: [WA, GS, DR], EL: [EL, GS, DR], GS: [PO, FL, BU, ST, FI, GS, DR],
       IC: [ST, FI, WA, IC], PS: [ST, PS], DR: [ST], DA: [F, DA, FA], FA: [PO, ST, FI]}
IMM = {N: [GH], F: [GH], PO: [ST], GR: [FL], EL: [GR], GH: [N], PS: [DA], DR: [FA]}

# CHART[공격][방어] = 배율x2 (0, 1=0.5배, 2=1배, 4=2배)
CHART = [[2] * 18 for _ in range(18)]
for a in range(18):
    for d in SE.get(a, []): CHART[a][d] = 4
    for d in NVE.get(a, []): CHART[a][d] = 1
    for d in IMM.get(a, []): CHART[a][d] = 0
CHART_STR = "".join(str(CHART[a][d]) for a in range(18) for d in range(18))

# ----- 밸런스 상수 -----
import os
_P = json.loads(os.environ.get("BP", "{}"))
# 네 스탯 모두 (스탯 + K) 에 비례하는 효과 → 어느 한쪽 몰빵이 무조건 이기지 않음
K = _P.get("K", 500)
HP = _P.get("HP", 600)
NORM_POW, NORM_ACC = 40, 95          # 일반 공격 (상성 없음)
SK_ACC = 90                          # 타입 기술 명중
CRIT = 6                             # 치명타 % (1.5배)
G_ACT, G_HIT = 25, 10                # 폭주 게이지: 행동할 때 +25, 맞을 때 +10, 100 이면 폭주기
SPEED = 1000000                      # 행동 간격 = SPEED / (폭주 + K)
MAX_ACTIONS = 160


class Rng:
    def __init__(self, seed): self.s = seed % 2147483647 or 1
    def __call__(self, n):
        self.s = self.s * 48271 % 2147483647
        return self.s % n


# 배틀은 "누가 쓰러질 때까지" 단위로 진행 → 쓰러진 쪽이 다음 몬스터를 고르면 이어서 진행
# state: s(난수), hp[6], g[6](폭주 게이지), cur[2](나와 있는 몬스터 번호), nt[2](다음 행동 시각),
#        n(행동 수), wait(고를 차례인 쪽 또는 None), t(쓰러진 시각), w(승자 또는 None)
# 몬스터 번호: A팀 0~2 → 0~2, B팀 0~2 → 3~5
def gap(m): return SPEED // (m["rage"] + K)


def new_state(ta, tb, seed):
    return {"s": seed % 2147483647 or 1, "hp": [HP] * 6, "g": [0] * 6, "cur": [0, 0],
            "nt": [gap(ta[0]), gap(tb[0])], "n": 0, "wait": None, "t": 0, "w": None}


def step(st, ta, tb):
    teams = (ta, tb)
    hp, g, cur, nt = st["hp"], st["g"], st["cur"], st["nt"]

    def rnd(n):
        st["s"] = st["s"] * 48271 % 2147483647
        return st["s"] % n
    ev = []
    while st["n"] < MAX_ACTIONS:
        st["n"] += 1
        if nt[0] < nt[1]: s = 0
        elif nt[1] < nt[0]: s = 1
        else: s = rnd(2)
        o = 1 - s
        mi, ti = s * 3 + cur[s], o * 3 + cur[o]
        me, tg = teams[s][cur[s]], teams[o][cur[o]]
        mult = CHART[me["type"]][tg["type"]]
        skp = NORM_POW * (me["tec"] + K) // K          # 타입 기술 위력: 40 ~ 120
        if g[mi] >= 100:
            mv, acc = "b", 100
            pw, m2 = (skp, mult) if mult > 0 else (NORM_POW, 2)
            pw = pw * 5 // 2
            g[mi] = 0
        elif skp * mult * SK_ACC > NORM_POW * 2 * NORM_ACC:
            mv, pw, acc, m2 = "s", skp, SK_ACC, mult
        else:
            mv, pw, acc, m2 = "n", NORM_POW, NORM_ACC, 2
        hit = rnd(100) < acc
        crit = 0
        dmg = 0
        if hit:
            crit = int(rnd(100) < CRIT)
            num = pw * (me["atk"] + K) * m2 * (85 + rnd(16)) * (3 if crit else 2)
            den = (tg["def"] + K) * 2 * 100 * 2
            dmg = max(num // den, 1)
            hp[ti] = max(0, hp[ti] - dmg)
            g[ti] += G_HIT
        if mv != "b": g[mi] += G_ACT
        nt[s] += gap(me)
        e = {"s": s, "m": mv, "h": int(hit), "c": crit, "x": m2, "d": dmg, "hp": hp[ti]}
        ev.append(e)
        if hp[ti] == 0:
            e["ko"] = 1
            if sum(hp[o * 3:o * 3 + 3]) == 0:
                st["w"] = s
            else:
                st["wait"] = o
                st["t"] = nt[s]
            return ev
    # 시간 초과: 남은 HP 합이 큰 쪽 (같으면 도전자)
    st["w"] = 0 if sum(hp[0:3]) >= sum(hp[3:6]) else 1
    ev.append({"to": 1})
    return ev


def choose(st, side, idx, ta, tb):
    assert st["wait"] == side and st["hp"][side * 3 + idx] > 0
    st["cur"][side] = idx
    st["nt"][side] = st["t"] + gap((ta, tb)[side][idx]) // 2
    st["wait"] = None
    return [{"sw": 1, "s": side, "i": idx}] + step(st, ta, tb)


def auto_idx(st, ta, tb):
    """시간 안에 안 고르면: 상대 몬스터에게 상성이 가장 유리한 몬스터 (같으면 앞 번호)"""
    side = st["wait"]
    mine, opp = (ta, tb)[side], (ta, tb)[1 - side][st["cur"][1 - side]]["type"]
    best, bs = None, None
    for i in range(3):
        if st["hp"][side * 3 + i] == 0: continue
        sc = CHART[mine[i]["type"]][opp] - CHART[opp][mine[i]["type"]]
        if bs is None or sc > bs: best, bs = i, sc
    return best


def simulate(team_a, team_b, seed):
    """양쪽 모두 자동 선택으로 끝까지. 반환: (winner 0/1, log)"""
    st = new_state(team_a, team_b, seed)
    log = step(st, team_a, team_b)
    while st["w"] is None:
        log += choose(st, st["wait"], auto_idx(st, team_a, team_b), team_a, team_b)
    return st["w"], log


# ----- 밸런스 테스트 -----
def mk(a, d, t, r, ty=0, name="?"):
    assert a + d + t + r == 1000
    return {"name": name, "type": ty, "atk": a, "def": d, "tec": t, "rage": r}


def duel(sa, sb, n=4000, typed=False):
    w = 0; ev = 0; to = 0
    for i in range(n):
        if typed:
            ta = [mk(*sa, ty=random.randrange(18)) for _ in range(3)]
            tb = [mk(*sb, ty=random.randrange(18)) for _ in range(3)]
        else:
            ta = [mk(*sa) for _ in range(3)]; tb = [mk(*sb) for _ in range(3)]
        a_first = i % 2 == 0
        win, log = simulate(ta, tb, random.randrange(1, 2**31 - 1)) if a_first else simulate(tb, ta, random.randrange(1, 2**31 - 1))
        if (win == 0) == a_first: w += 1
        ev += len(log); to += any("to" in e for e in log)
    return w / n, ev / n, to / n


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "chart":
        print(CHART_STR); sys.exit()
    random.seed(1)
    builds = {"균형": (250, 250, 250, 250), "공격몰빵": (1000, 0, 0, 0), "방어몰빵": (0, 1000, 0, 0),
              "기술몰빵": (0, 0, 1000, 0), "폭주몰빵": (0, 0, 0, 1000), "공방": (500, 500, 0, 0),
              "공기": (500, 0, 500, 0), "공폭": (500, 0, 0, 500), "방기": (0, 500, 500, 0),
              "기폭": (0, 0, 500, 500), "방폭": (0, 500, 0, 500), "공400": (400, 200, 200, 200)}
    names = list(builds)
    print("행 vs 열 승률 (%)")
    print("        " + " ".join(f"{n[:4]:>5}" for n in names))
    avg = {}
    for a in names:
        row = []
        for b in names:
            wr, ev, to = duel(builds[a], builds[b], 600, typed=True)
            row.append(wr)
        avg[a] = sum(row) / len(row)
        print(f"{a:>6} " + " ".join(f"{x*100:5.0f}" for x in row) + f"   평균 {avg[a]*100:4.0f}")
    wr, ev, to = duel(builds["균형"], builds["균형"], 3000, typed=True)
    print(f"\n균형 vs 균형: 평균 행동 {ev:.1f}회, 시간초과 {to*100:.1f}%")
    # 랜덤 빌드 중 최강 찾기
    rs = []
    for _ in range(300):
        cut = sorted(random.randrange(0, 21) for _ in range(3))
        p = [cut[0], cut[1] - cut[0], cut[2] - cut[1], 20 - cut[2]]
        rs.append(tuple(x * 50 for x in p))
    sc = []
    pool = rs[:60]
    for b in rs[:120]:
        s = sum(duel(b, o, 40, typed=True)[0] for o in pool) / len(pool)
        sc.append((s, b))
    sc.sort(reverse=True)
    print("\n랜덤 빌드 상위:", [(round(s * 100), b) for s, b in sc[:8]])
    print("랜덤 빌드 하위:", [(round(s * 100), b) for s, b in sc[-5:]])

// 공부 타이머 웹앱
"use strict";

const SUPABASE_URL = "https://sbvybwweyjfmqizfqtyt.supabase.co";
const SUPABASE_KEY = "sb_publishable_lU6V1ZBGH4GoeLp0x7GEOw_9Owyf4F1"; // 공개용 키 (비밀 아님)

const STUDY_LEVEL_SEC = 30 * 60;   // 공부몬: 오늘 공부 30분마다 1레벨
const STUDY_MAX_LEVEL = 10;        // 10레벨 = 최종진화
const DEMON_LEVEL_CNT = 100;       // 집중요괴: 누적 집중깨기 100회마다 1레벨
const LONG_GAP_MS = 2 * 3600e3;    // 이만큼 자리를 비웠다 돌아오면 "계속 공부했나요?" 확인
const REFRESH_MS = 30e3;           // 서버에서 최신 상태 다시 받아오는 주기
const STATUS_MS = 15e3;            // 배틀 신청·결과 확인 주기
const DEMO = new URLSearchParams(location.search).has("demo");
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

// ---------- 공통 도우미 ----------
const $ = id => document.getElementById(id);
let timeOffset = 0, serverTimeOk = false;
const now = () => Date.now() + timeOffset;
const DAY_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
const seoulDay = ms => DAY_FMT.format(new Date(ms));                 // "2026-12-09"
// 공부 하루는 한국 시간 새벽 6시에 바뀜 (서버 study_day 와 같은 기준)
const DAY_SHIFT_MS = 6 * 3600e3;
const studyDay = ms => seoulDay(ms - DAY_SHIFT_MS);
const dayStart = day => Date.parse(day + "T06:00:00+09:00");
const pad = n => String(n).padStart(2, "0");
function fmt(sec) {
  sec = Math.max(0, Math.floor(sec));
  return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec % 3600 / 60))}:${pad(sec % 60)}`;
}
const hm = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $("toast");
  t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), ms);
}

function errText(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/Invalid login credentials/i.test(m)) return "닉네임 또는 비밀번호가 틀렸어요";
  if (/already registered|already been registered/i.test(m)) return "이미 가입된 이메일이에요. 로그인해 주세요";
  if (/Email not confirmed/i.test(m)) return "이메일 인증이 아직 안 됐어요. 메일함을 확인해 주세요";
  if (/Password should be/i.test(m)) return "비밀번호는 6자 이상으로 해주세요";
  if (/rate limit/i.test(m)) return "요청이 너무 많아요. 잠시 후 다시 해주세요";
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "인터넷 연결을 확인해 주세요";
  return m;
}

// ---------- 서버 통신 ----------
function realApi() {
  const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  const rpc = async (fn, args) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw error;
    return data;
  };
  let token = null;     // 화면을 나갈 때 오프라인 신호를 바로 보내려고 보관
  sb.auth.onAuthStateChange((ev, s) => { token = s ? s.access_token : null; });
  return {
    ping: () => rpc("ping", { p_on: true }),
    // 페이지가 닫혀도 전송되도록 keepalive 요청
    pingOff() {
      if (!token) return;
      fetch(`${SUPABASE_URL}/rest/v1/rpc/ping`, { method: "POST", keepalive: true,
        headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ p_on: false }) }).catch(() => {});
    },
    async session() { const { data } = await sb.auth.getSession(); return data.session; },
    onAuth(cb) { sb.auth.onAuthStateChange((ev, s) => cb(ev, s)); },
    // 닉네임 + PIN 가입: 이메일은 앱이 내부용으로 임의로 만듦 (메일은 보내지 않음)
    async signUp(nickname, pin, bio, ref) {
      if (await rpc("nickname_taken", { p_nick: nickname })) throw new Error("이미 있는 닉네임이에요");
      if (ref && !(await rpc("friend_code_exists", { p_code: ref }))) throw new Error("추천인 친구 코드를 찾을 수 없어요. 비워 두거나 다시 확인해 주세요");
      const rand = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, "0")).join("");
      const { data, error } = await sb.auth.signUp({ email: `u${rand}@studytimer.app`, password: pin,
        options: { data: ref ? { nickname, bio, ref } : { nickname, bio } } });
      if (error) throw error;
      return data;
    },
    async signIn(id, password) {
      let email = id;
      if (!id.includes("@")) {
        email = await rpc("login_email", { p_nick: id });
        if (!email) throw new Error("없는 닉네임이에요 (예전 이메일 가입이면 이메일을 넣어 주세요)");
      }
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data;
    },
    async signOut() { await rpc("ping", { p_on: false }).catch(() => {}); await sb.auth.signOut(); },
    serverNow: () => rpc("server_now"),
    ensureProfile: (nick, bio) => rpc("ensure_profile", { p_nickname: nick || null, p_bio: bio || "" }),
    setBio: b => rpc("set_bio", { p_bio: b }),
    deleteAccount: () => rpc("delete_account"),
    status: () => rpc("my_status"),
    async monsters() {
      const { data, error } = await sb.from("monsters").select("*").order("id");
      if (error) throw error;
      return data;
    },
    createMonster: m => rpc("create_monster", { p_name: m.name, p_type: m.type, p_atk: m.atk, p_def: m.def, p_tec: m.tec, p_rage: m.rage }),
    deleteMonster: id => rpc("delete_monster", { p_id: id }),
    challenge: (uid, team) => rpc("challenge", { p_target: uid, p_team: team }),
    respond: (id, ok, team) => rpc("respond_challenge", { p_id: id, p_accept: ok, p_team: team || null }),
    cancelChallenge: id => rpc("cancel_challenge", { p_id: id }),
    markSeen: id => rpc("mark_seen", { p_id: id }),
    async battle(id) {
      const b = await rpc("get_battle", { p_id: id });
      if (!b) throw new Error("배틀 기록을 찾을 수 없어요");
      return b;
    },
    chooseNext: (id, idx) => rpc("choose_next", { p_id: id, p_idx: idx }),
    advanceBattle: id => rpc("advance_battle", { p_id: id }),
    advanceOverdue: () => rpc("advance_overdue"),
    setReferrer: code => rpc("set_referrer", { p_code: code }),
    setTitle: t => rpc("set_title", { p_title: t }),
    friendMonsters: uid => rpc("friend_monsters", { p_uid: uid }),
    gachaPull: n => rpc("gacha_pull", { p_n: n }),
    enhance: (id, star) => rpc("enhance", { p_monster: id, p_star: star }),
    referralCount: uid => rpc("referral_count", { p_uid: uid }),
    exchange: (kind, n) => rpc("exchange", { p_kind: kind, p_n: n }),
    wallet: () => rpc("my_wallet"),
    richRanking: () => rpc("rich_ranking"),
    quickJoin: team => rpc("quick_join", { p_team: team }),
    quickPoll: () => rpc("quick_poll"),
    quickLeave: () => rpc("quick_leave"),
    myAuto: () => rpc("my_auto"),
    autoLeft: uid => rpc("auto_left", { p_target: uid }),
    setAuto: (on, team) => rpc("set_auto", { p_on: on, p_team: team || null }),
    ranking: () => rpc("ranking"),
    recentBattles: uid => rpc("recent_battles", { p_uid: uid }),
    friendRequest: uid => rpc("send_friend_request", { p_to: uid }),
    respondFriend: (uid, ok) => rpc("respond_friend_request", { p_from: uid, p_accept: ok }),
    listPosts: before => rpc("list_posts", { p_before: before || null }),
    getPost: id => rpc("get_post", { p_id: id }),
    createPost: (t, b) => rpc("create_post", { p_title: t, p_body: b }),
    createComment: (p, b) => rpc("create_comment", { p_post: p, p_body: b }),
    deletePost: id => rpc("delete_post", { p_id: id }),
    deleteComment: id => rpc("delete_comment", { p_id: id }),
    report: (k, id) => rpc("report", { p_kind: k, p_id: id }),
    summary: () => rpc("friend_summary"),
    start: () => rpc("start_timer"),
    stop: end => rpc("stop_timer", { p_end: end || null }),
    addBreak: n => rpc("add_break", { p_n: n }),
    useCombo: () => rpc("use_combo"),
    claimGifts: () => rpc("claim_gifts"),
    macroBan: () => rpc("macro_ban"),
    addFriend: code => rpc("add_friend", { p_code: code }),
    removeFriend: id => rpc("remove_friend", { p_friend: id }),
    setNickname: n => rpc("set_nickname", { p_nickname: n }),
    importDays: rows => rpc("import_days", { p_rows: rows }),
    async year(uid, y) {
      const { data, error } = await sb.from("daily").select("day,study_sec,break_cnt")
        .eq("user_id", uid).gte("day", `${y}-01-01`).lte("day", `${y}-12-31`);
      if (error) throw error;
      return data;
    },
  };
}

// ?demo 로 열면 서버 없이 가짜 데이터로 화면 확인
function demoApi() {
  const today = studyDay(Date.now());
  const users = [
    { id: "me", nickname: "나", friend_code: "AB12CD", running_since: null, is_me: true, rating: 1562, online: true },
    { id: "f1", nickname: "민지", rating: 1684, title: "인싸", running_since: new Date(Date.now() - 50 * 60e3).toISOString(), online: true, last_seen: new Date().toISOString() },
    { id: "f2", nickname: "준호", running_since: null, online: false, last_seen: new Date(Date.now() - 23 * 60e3).toISOString() },
  ];
  const days = {};
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const u of users) {
    days[u.id] = {};
    for (let i = 1; i < 340; i++) {
      const d = seoulDay(Date.now() - i * 86400e3);
      if (rnd() < .7) days[u.id][d] = { study_sec: Math.floor(1800 + rnd() * 6 * 3600), break_cnt: Math.floor(rnd() * 4) };
    }
  }
  days.me[today] = { study_sec: 4 * 3600 - 70, break_cnt: 3 };
  days.f1[today] = { study_sec: 5.2 * 3600, break_cnt: 1 };
  days.f2[today] = { study_sec: 1.1 * 3600, break_cnt: 12 };
  const total = id => Object.values(days[id]).reduce((a, r) => a + r.break_cnt, 0) + (id === "f2" ? 300 : 0);
  return {
    async session() { return { user: { id: "me", user_metadata: {} } }; },
    onAuth() {}, async signOut() { location.search = ""; }, async ping() {}, pingOff() {},
    async serverNow() { return new Date().toISOString(); },
    async summary() {
      return users.map(u => ({ ...u, today_sec: days[u.id][today]?.study_sec || 0,
        today_cnt: days[u.id][today]?.break_cnt || 0, total_cnt: total(u.id), is_me: u.id === "me" }));
    },
    async start() { return users[0].running_since = users[0].running_since || new Date().toISOString(); },
    async stop() {
      const s = Date.parse(users[0].running_since);
      days.me[today].study_sec += Math.floor((Date.now() - s) / 1000);
      users[0].running_since = null;
    },
    async addBreak(n) { days.me[today].break_cnt += n; },
    async addFriend() { throw new Error("데모 모드에서는 친구 추가가 안 돼요"); },
    async removeFriend() {}, async setNickname(n) { users[0].nickname = n; },
    async importDays(rows) { return rows.length; },
    async year(uid, y) {
      return Object.entries(days[uid]).filter(([d]) => d.startsWith(y + "-"))
        .map(([day, r]) => ({ day, ...r }));
    },
    ...demoGame(),
  };
}

function demoGame() {
  const mons = [
    { id: 1, name: "불꽃화공이", type: 9, atk: 400, def: 200, tec: 250, rage: 150 },
    { id: 2, name: "물비스트", type: 10, atk: 250, def: 350, tec: 200, rage: 200, star: 3 },
    { id: 3, name: "샤코드래곤", type: 15, atk: 300, def: 200, tec: 300, rage: 200 },
    { id: 4, name: "냥벨", type: 13, atk: 200, def: 250, tec: 250, rage: 300, star: 5 },
    { id: 5, name: "포닉스", type: 17, atk: 250, def: 250, tec: 250, rage: 250 },
  ];
  const foe = [
    { name: "번개칩", type: 11, atk: 350, def: 200, tec: 250, rage: 200 },
    { name: "와인킹", type: 12, atk: 250, def: 400, tec: 150, rage: 200 },
    { name: "빡준", type: 16, atk: 450, def: 150, tec: 200, rage: 200 },
  ];
  const snap = m => ({ name: m.name, type: m.type, star: m.star || 1, atk: m.atk, def: m.def, tec: m.tec, rage: m.rage });
  const res = simulateBattle(mons.slice(0, 3).map(snap), foe, 12345);
  const battles = { 9: { id: 9, a: "me", b: "f1", status: "done", a_team: mons.slice(0, 3).map(snap), b_team: foe.map((m, i) => ({ name: m.name, type: m.type, star: [4, 2, 1][i] })), winner: res.w, log: res.log, a_rating: 1562, a_delta: res.w === 0 ? 14 : -9, a_reward: res.w === 0 ? 5 : -1, b_rating: 1684, b_delta: res.w === 0 ? -14 : 9 } };
  // 진행 중 배틀 (내가 다음 몬스터를 고를 차례가 되는 시드)
  const myTeam = [mons[0], mons[3], mons[4]].map(snap);
  let seed = 1, lst;
  for (; ; seed++) { lst = battleNew(myTeam, foe, seed); battleStep(lst, myTeam, foe); if (lst.wait === 0) break; }
  lst = battleNew(myTeam, foe, seed);
  const live = { id: 11, a: "me", b: "f1", status: "live", a_team: myTeam, b_team: foe.map((m, i) => ({ name: m.name, type: m.type, star: [4, 2, 1][i] })), log: battleStep(lst, myTeam, foe) };
  const liveView = () => ({ ...live, log: [...live.log], wait: lst.wait, winner: lst.w, status: lst.w === null ? "live" : "done",
    deadline: new Date(Date.now() + 20e3).toISOString(), now: new Date().toISOString() });
  battles[11] = live;
  const auto = { on: false, ids: [] };
  const wal = { tickets: 23, rice: 4, hetban: 1, gacha: 100, enh: { 2: 2, 3: 1, 4: 0, 5: 0 }, combo: 2, combo_until: null };
  const posts = [
    { id: 3, title: "배틀 너무 재밌어요", body: "타입 상성 공부하게 됨ㅋㅋ", nickname: "민지", created_at: new Date(Date.now() - 3600e3).toISOString(), comment_cnt: 2, mine: false },
    { id: 2, title: "다크모드 말고 라이트모드도 있으면 좋겠어요", body: "밤에는 좋은데 낮에 잘 안 보여요", nickname: "준호", created_at: new Date(Date.now() - 86400e3).toISOString(), comment_cnt: 0, mine: false },
    { id: 1, title: "[건의] 공부몬 이름 바꾸기 기능", body: "내 공부몬 이름 짓고 싶어요!", nickname: "나", created_at: new Date(Date.now() - 2 * 86400e3).toISOString(), comment_cnt: 1, mine: true },
  ];
  return {
    async ensureProfile() { return { id: "me", nickname: "나", bio: "하루 6시간 목표!" }; },
    async setBio() {}, async deleteAccount() {},
    async status() {
      return { tickets: wal.tickets, monsters: mons.length,
        rating: 1562, incoming: [{ id: 7, from: "민지", from_rating: 1684, from_id: "f1", at: new Date().toISOString() }],
        outgoing: [{ id: 8, to: "준호", to_id: "f2", at: new Date().toISOString() }],
        auto: auto.on, results: [], auto_results: [], live: [], friend_reqs: [{ id: "u9", nickname: "지섭" }] };
    },
    async monsters() { return mons; },
    async createMonster(m) { mons.push({ ...m, id: mons.length + 10 }); return mons.length + 10; },
    async deleteMonster(id) { const i = mons.findIndex(m => m.id === id); if (i >= 0) mons.splice(i, 1); },
    async challenge() { return 10; }, async respond() { return 9; },
    async cancelChallenge() {}, async markSeen() {},
    async battle(id) { return id === 11 ? liveView() : battles[9]; },
    async chooseNext(id, idx) {
      live.log.push(...battleChoose(lst, 0, idx, myTeam, foe));
      while (lst.wait === 1) live.log.push(...battleChoose(lst, 1, battleAutoIdx(lst, myTeam, foe), myTeam, foe));
    },
    async advanceBattle() { return false; }, async advanceOverdue() { return 0; },
    async exchange(kind, n) {
      if (kind === "rice") { if (wal.tickets < n * 10) throw new Error("파이트권이 부족해요 (쌀 1개 = 파이트권 10장)"); wal.tickets -= n * 10; wal.rice += n; }
      else if (kind === "gacha") { if (wal.hetban < n) throw new Error("햇반이 부족해요 (가챠권 50장 = 햇반 1개)"); wal.hetban -= n; wal.gacha += n * 50; }
      else { if (wal.rice < n * 10) throw new Error("쌀이 부족해요 (햇반 1개 = 쌀 10개)"); wal.rice -= n * 10; wal.hetban += n; }
      return { ...wal };
    },
    async wallet() { return { ...wal, referral_cnt: 4, referral_hetban: 1, referred_by: "민지", title: wal.title || null,
      titles: ["뉴비"], newbie_until: new Date(Date.now() + 9 * 86400e3).toISOString() }; },
    async setReferrer() { return { ok: true }; }, async referralCount() { return 4; },
    async friendMonsters() {
      return [{ id: 31, name: "번개칩", type: 11, star: 4 }, { id: 32, name: "와인킹", type: 12, star: 2 },
        { id: 33, name: "빡준", type: 16, star: 1 }, { id: 34, name: "유령전전", type: 7, star: 1 }];
    },
    async macroBan() { return { ...wal, ban_until: new Date(Date.now() + 3600e3).toISOString() }; },
    async useCombo() { if (!wal.combo) throw new Error("콤보권이 없어요"); wal.combo--; wal.combo_until = new Date(Math.max(Date.now(), Date.parse(wal.combo_until || 0) || 0) + 3600e3).toISOString(); return { ...wal }; },
    async gachaPull(n) {
      if (wal.gacha < n) throw new Error("가챠권이 부족해요");
      wal.gacha -= n;
      const results = Array.from({ length: n }, () => { const r = Math.random(); return r < 0.001 ? 5 : r < 0.011 ? 4 : r < 0.041 ? 3 : r < 0.091 ? 2 : r < 0.191 ? 1 : 0; });
      wal.combo += results.filter(s => s === 1).length;
      for (const s of results) if (s > 1) wal.enh[s]++;
      return { results, wallet: { ...wal, enh: { ...wal.enh } } };
    },
    async enhance(id, s) { const m = mons.find(x => x.id === id); if (!wal.enh[s]) throw new Error(`${s}성 강화권이 없어요`); wal.enh[s]--; m.star = s; },
    async setTitle(t) { wal.title = t; if (typeof me !== "undefined" && me) me.title = t; },
    async richRanking() {
      return [
        { id: "u9", nickname: "지섭", rating: 1503, rice: 3, hetban: 5, wealth: 53, last_seen: new Date(Date.now() - 3 * 3600e3).toISOString() },
        { id: "f1", nickname: "민지", rating: 1684, rice: 12, hetban: 2, wealth: 32, online: true },
        { id: "me", nickname: "나", rating: 1562, rice: wal.rice, hetban: wal.hetban, wealth: wal.hetban * 10 + wal.rice, is_me: true },
        { id: "f2", nickname: "준호", rating: 1391, rice: 8, hetban: 0, wealth: 8, last_seen: new Date(Date.now() - 23 * 60e3).toISOString() },
      ];
    },
    async quickJoin() { return { on: true, since: new Date().toISOString(), waiting: 0 }; },
    async quickPoll() { return { on: true, since: new Date(Date.now() - 42e3).toISOString(), waiting: 0 }; },
    async quickLeave() {},
    async autoLeft() { return 2; },
    async myAuto() { return { on: auto.on, team: auto.ids.map(id => mons.find(m => m.id === id)).filter(Boolean) }; },
    async setAuto(on, team) { if (team) auto.ids = team; if (on && auto.ids.length < 3) throw new Error("자동 배틀에 낼 3마리를 먼저 골라 주세요"); auto.on = on; return this.myAuto(); },
    async ranking() {
      return [
        { id: "f1", nickname: "민지", bio: "의대 가자", rating: 1684, title: "인싸", auto: true, wins: 12, losses: 3, monsters: 6, can_fight: true, is_friend: true, online: true },
        { id: "me", nickname: "나", bio: "하루 6시간 목표!", rating: 1562, wins: 8, losses: 5, monsters: 5, can_fight: true, is_me: true, online: true },
        { id: "u9", nickname: "지섭", bio: "비스트 모드", rating: 1503, wins: 6, losses: 6, monsters: 3, can_fight: true, req_got: true, last_seen: new Date(Date.now() - 3 * 3600e3).toISOString() },
        { id: "f2", nickname: "준호", bio: "", rating: 1391, wins: 2, losses: 7, monsters: 4, can_fight: false, is_friend: true, last_seen: new Date(Date.now() - 23 * 60e3).toISOString() },
        { id: "u8", nickname: "세민", bio: "샤코샤코", rating: 1438, title: "뉴비", provisional: true, wins: 0, losses: 1, monsters: 1, can_fight: true, req_sent: true },
      ];
    },
    async recentBattles() { return [{ id: "f1", opponent: "민지", opp_rating: 1684, delta: res.w === 0 ? 14 : -9, reward: res.w === 0 ? 5 : -1, won: res.w === 0, at: new Date().toISOString(), battle_id: 9, mine: true }]; },
    async friendRequest() { return "sent"; }, async respondFriend() {},
    async listPosts() { return posts; },
    async getPost(id) {
      const p = posts.find(x => x.id === id);
      return { ...p, reported: false, comments: [
        { id: 1, body: "인정합니다", nickname: "준호", created_at: new Date().toISOString(), mine: false },
        { id: 2, body: "저도요!", nickname: "나", created_at: new Date().toISOString(), mine: true }] };
    },
    async createPost() { return 4; }, async createComment() { return 3; },
    async deletePost() {}, async deleteComment() {}, async report() { return "reported"; },
  };
}

const api = DEMO ? demoApi() : realApi();

// ---------- 상태 ----------
let me = null;            // friend_summary 의 내 행
let profile = null;       // 내 프로필 (자기소개 등)
let friends = [];         // 친구들 행
let summaryDay = null;    // summary 를 받아온 날짜
let summaryAt = 0;
let pendingBreaks = +localStorage.getItem("pendingBreaks") || 0;
// 🔥 콤보권: 쓰면 1시간 동안 집중깨기 1번 = 10회 (끝나는 시각은 서버 기준, 꺼져 있어도 기억)
let comboUntil = +localStorage.getItem("comboUntil") || 0;
const COMBO_MULT = 10;
function setComboUntil(iso) {
  comboUntil = iso ? Date.parse(iso) : 0;
  localStorage.setItem("comboUntil", comboUntil);
}
function comboLeft() { return Math.max(0, comboUntil - now()); }
// 🚫 매크로 방지: 최근 20번 누른 간격이 기계처럼 똑같으면 1시간 동안 집중깨기 금지 (서버에도 기록)
let banUntil = +localStorage.getItem("banUntil") || 0;
function setBanUntil(iso) {
  banUntil = iso ? Date.parse(iso) : 0;
  localStorage.setItem("banUntil", banUntil);
}
function banLeft() { return Math.max(0, banUntil - now()); }
const mmss = ms => `${Math.floor(ms / 60e3)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const MACRO_N = 30;                 // 연속 간격 몇 개를 볼지
let pressTimes = [];
function looksLikeMacro(e) {
  if (e && e.isTrusted === false) return true;           // 스크립트로 만든 가짜 클릭
  const t = performance.now();
  if (pressTimes.length && t - pressTimes[pressTimes.length - 1] > 3000) pressTimes = [];  // 3초 쉬면 새로 셈
  pressTimes.push(t);
  if (pressTimes.length > MACRO_N + 1) pressTimes.shift();
  if (pressTimes.length < MACRO_N + 1) return false;
  const gaps = pressTimes.slice(1).map((x, i) => x - pressTimes[i]);
  const mean = gaps.reduce((s, x) => s + x, 0) / gaps.length;
  const sd = Math.sqrt(gaps.reduce((s, x) => s + (x - mean) ** 2, 0) / gaps.length);
  // 사람은 아무리 일정하게 눌러도 간격이 10ms 넘게 흔들림. 1초에 22번 넘게 20번 연속도 사람 손으로는 불가능
  // 손가락 여러 개로 빠르게 눌러도 걸리지 않게 느슨하게 (2026-12-14): 거의 완벽히 같은 간격 30번, 또는 1초에 50번 넘게
  return sd <= Math.max(4, mean * 0.02) || mean < 20;
}
async function macroDetected() {
  pressTimes = [];
  // 아직 서버에 안 보낸 횟수는 버림 (매크로로 쌓인 것)
  me.today_cnt = Math.max(0, me.today_cnt - pendingBreaks); me.total_cnt = Math.max(0, +me.total_cnt - pendingBreaks);
  pendingBreaks = 0; localStorage.setItem("pendingBreaks", 0);
  clearTimeout(breakSendTimer);
  banUntil = now() + 3600e3; localStorage.setItem("banUntil", banUntil);
  localStorage.setItem("banReported", "0");      // 서버에 알렸는지 (알린 뒤 서버가 풀면 앱도 풂)
  render();
  openModal(`<div class="dlg"><h2>🚫 매크로가 감지됐어요</h2>
    <p>기계처럼 똑같은 간격으로 집중깨기가 계속 눌렸어요. <b>1시간 동안 집중깨기를 쓸 수 없어요.</b></p>
    <p class="sub small">방금 매크로로 쌓인 횟수는 기록되지 않았어요. 직접 누른 거라면 조금 불규칙하게 눌러 주세요 🙏</p>
    <button class="btn gray" data-close>확인</button></div>`);
  try {
    const w = await api.macroBan();
    localStorage.setItem("banReported", "1");
    if (w && w.ban_until) setBanUntil(w.ban_until);
  } catch { /* 다음 상태 갱신 때 다시 알림 */ }
}
function cntText() {
  const ban = banLeft();
  if (ban) return `오늘 집중깨기 ${me.today_cnt}회 · <span class="ban-on">🚫 매크로 감지 · ${mmss(ban)} 후 다시</span>`;
  const left = comboLeft();
  return `오늘 집중깨기 ${me.today_cnt}회` + (left ? ` · <span class="combo-on">🔥 콤보 ×${COMBO_MULT} ${mmss(left)}</span>` : "");
}
let comboBoxKey = "";
function renderComboBox() {
  const n = gameStatus?.combo || 0, on = comboLeft() > 0;
  const key = `${n}|${on}`;
  if (key === comboBoxKey) return;
  comboBoxKey = key;
  const box = $("comboBox");
  box.innerHTML = n > 0 ? `<button class="btn combo sm" id="comboUse">🔥 콤보권 ${on ? "1시간 연장" : "쓰기"} (${n}장)</button>` : "";
  if (n > 0) $("comboUse").onclick = useComboTicket;
}
async function useComboTicket() {
  const on = comboLeft() > 0;
  if (!confirm(on ? "콤보권을 1장 더 써서 1시간 연장할까요?" : "콤보권을 쓸까요? 1시간 동안 집중깨기 1번이 10회로 카운트돼요")) return;
  try {
    const w = await api.useCombo();
    setComboUntil(w.combo_until);
    if (gameStatus) gameStatus.combo = w.combo;
    comboBoxKey = "";
    toast(on ? "🔥 콤보 1시간 연장!" : "🔥 콤보 시작! 1시간 동안 집중깨기 ×10", 3500);
    if (typeof demonPet !== "undefined") demonPet.levelUp("콤보 ×10!", "#ffb74d", "#ff7043");
    render();
  } catch (err) { toast(errText(err)); }
}
let busy = false;
let dragonPet, demonPet;
let liveUpdaters = [];    // 모달 안의 실시간 갱신 함수들

// 온라인(앱 화면을 보는 중) / 최근 접속 표시 — 공부 중 표시와는 별개
// 칭호 (뉴비 / 인싸)
const TITLES = {
  "뉴비": { cls: "newbie", icon: "🌱", how: "가입하고 14일 동안 달 수 있어요" },
  "인싸": { cls: "insa", icon: "✨", how: "친구 추천 10명 이상이면 달 수 있어요" },
  "최초의 매크로 유저": { cls: "macro", icon: "🤖", forced: true, how: "집중깨기 매크로를 써서 붙은 칭호예요 (뗄 수 없어요)" },
  "매크로 유저": { cls: "macro", icon: "🤖", forced: true, how: "집중깨기 매크로를 써서 붙은 칭호예요 (뗄 수 없어요)" },
};
// 앱에 아직 없는 칭호(서버에서 새로 붙인 것)도 기본 모양으로 보이게
const titleTag = t => !t ? "" : TITLES[t] ? `<span class="ttl-tag ${TITLES[t].cls}">${TITLES[t].icon}${esc(t)}</span>`
  : `<span class="ttl-tag other">🏷️${esc(t)}</span>`;
const presenceTag = u => !u ? "" : (u.is_me || u.online) ? `<span class="pres on">온라인</span>`
  : u.last_seen ? `<span class="pres">${ago(u.last_seen)} 접속</span>` : "";
const runStartMs = u => (u && u.running_since ? Date.parse(u.running_since) : null);
function todaySecOf(u, t = now()) {
  if (!u) return 0;
  let s = u.today_sec;
  const rs = runStartMs(u);
  if (rs) s += Math.max(0, (t - Math.max(rs, dayStart(studyDay(t)))) / 1000);
  return s;
}
const dragonLevel = sec => Math.min(Math.floor(sec / STUDY_LEVEL_SEC), STUDY_MAX_LEVEL);
const demonLevel = total => Math.floor(total / DEMON_LEVEL_CNT);

// ---------- 시작 ----------
async function boot() {
  syncServerTime();
  const s = await api.session().catch(() => null);
  if (s) await enterApp(s); else showAuth();
  api.onAuth((ev, sess) => {
    if (ev === "SIGNED_OUT") { me = null; showAuth(); }
  });
}

async function syncServerTime() {
  try {
    const t0 = Date.now();
    const iso = await api.serverNow();
    const t1 = Date.now();
    timeOffset = Date.parse(iso) - (t0 + t1) / 2;
    serverTimeOk = true;
  } catch { serverTimeOk = false; }
}

function showScreen(id) {
  for (const s of ["loading", "auth", "main"]) $(s).classList.toggle("hidden", s !== id);
}

// ---------- 로그인 / 회원가입 ----------
let authMode = "login";
function showAuth() {
  showScreen("auth");
  closeModal(true);
}
$("authTabs").addEventListener("click", e => {
  const tab = e.target.dataset.tab;
  if (!tab) return;
  authMode = tab;
  const su = tab === "signup";
  for (const b of $("authTabs").children) b.classList.toggle("on", b.dataset.tab === tab);
  $("bio").classList.toggle("hidden", !su);
  $("pw2").classList.toggle("hidden", !su);
  $("refNick").classList.toggle("hidden", !su);
  $("nick").placeholder = su ? "닉네임 (모두에게 보이는 이름, 20자까지)" : "닉네임";
  $("pw").autocomplete = su ? "new-password" : "current-password";
  $("pw").maxLength = su ? 6 : 100;
  $("authBtn").textContent = su ? "가입하기" : "로그인";
  $("authMsg").textContent = "";
});
// 공유 링크(?ref=닉네임)로 들어오면 회원가입 탭 + 추천인 자동 입력
{
  const ref = new URLSearchParams(location.search).get("ref");
  if (ref) {
    $("refNick").value = ref.toUpperCase().slice(0, 6);
    $("refNick").insertAdjacentHTML("beforebegin", `<p class="sub small" style="margin:2px 0 -4px">🎉 추천인이 자동으로 입력됐어요</p>`);
    setTimeout(() => $("authTabs").querySelector('[data-tab="signup"]').click(), 0);
  }
}
$("authForm").addEventListener("submit", async e => {
  e.preventDefault();
  const nick = $("nick").value.trim(), pw = $("pw").value, bio = $("bio").value.trim();
  $("authMsg").textContent = "";
  if (authMode === "signup") {
    if (!nick || nick.length > 20 || nick.includes("@")) { $("authMsg").textContent = "닉네임은 1~20자로 해주세요 (@ 빼고)"; return; }
    if (!/^\d{6}$/.test(pw)) { $("authMsg").textContent = "비밀번호는 숫자 6자리로 해주세요"; return; }
    if (pw !== $("pw2").value) { $("authMsg").textContent = "비밀번호가 서로 달라요"; return; }
  }
  $("authBtn").disabled = true;
  try {
    if (authMode === "signup") {
      const ref = $("refNick").value.trim().toUpperCase();
      if (ref && !/^[A-Z0-9]{6}$/.test(ref)) { $("authMsg").textContent = "추천인 친구 코드는 6자리예요 (없으면 비워 두세요)"; return; }
      const data = await api.signUp(nick, pw, bio, ref);
      if (!data.session) { $("authMsg").textContent = "가입은 됐는데 로그인이 안 됐어요. 로그인 탭에서 다시 해주세요"; return; }
      await enterApp(data.session);
      setTimeout(() => toast("🌱 설정 및 설치 → 칭호 달기에서 '뉴비' 칭호를 달 수 있어요 (14일)", 5000), 4500);
    } else {
      const data = await api.signIn(nick, pw);
      await enterApp(data.session);
    }
  } catch (err) {
    $("authMsg").textContent = errText(err);
  } finally {
    $("authBtn").disabled = false;
  }
});

async function enterApp(session) {
  showScreen("loading");
  try {
    const md = session.user.user_metadata || {};
    profile = await api.ensureProfile(md.nickname, md.bio);
    // 가입할 때 넣은 추천인 → 추천인에게 햇반 (한 번만)
    const refKey = "refDone:" + session.user.id;
    if (md.ref && !localStorage.getItem(refKey)) {
      api.setReferrer(md.ref).then(r => {
        localStorage.setItem(refKey, "1");
        if (r && r.ok) {
          toast(`🎉 추천인 ${r.nickname}님과 친구가 됐어요! ${r.hetban ? "추천인에게 🍚 햇반 1개를 보냈어요" : ""}`, 4000);
          refreshSummary().catch(() => {});
        }
      }, err => {
        const m = errText(err);
        if (!/인터넷/.test(m)) { localStorage.setItem(refKey, "1"); toast(m, 4000); }   // 연결 문제면 다음에 다시
      });
    }
    await refreshSummary();
    refreshStatus();
  } catch (err) {
    showAuth();
    $("authMsg").textContent = "서버 연결 실패: " + errText(err);
    return;
  }
  showScreen("main");
  if (!dragonPet) {
    dragonPet = new Pet($("dragonCv"), "dragon");
    demonPet = new Pet($("demonCv"), "demon");
  }
  render(true);
  checkLongGap();
  maybeShowGuide();
  maybeShowEvent();     // 사용법을 띄웠으면 건너뜀 (다음 접속 때 표시)
  if (DEMO) demoOpen(new URLSearchParams(location.search).get("open"));
}

// 데모 화면 확인용: ?demo&open=records|year|friends|friend|run|end
function demoOpen(what) {
  if (what === "run") { $("startBtn").click(); setTimeout(() => $("breakBtn").click(), 1200); }
  if (what === "records") openRecords({ id: me.id, nickname: me.nickname, isMe: true });
  if (what === "year") { openRecords({ id: me.id, nickname: me.nickname, isMe: true }); setTimeout(() => $("recTabs").children[1].click(), 50); }
  if (what === "friends") openFriends();
  if (what === "friend") openRecords({ id: "f1", nickname: "민지", isMe: false });
  if (what === "end") $("endBtn").click();
  if (what === "notes") openNotes();
  if (what === "menu") openMenu();
  if (what) setTimeout(() => demoOpenGame(what), 300);
}

// ---------- 서버 상태 ----------
async function refreshSummary() {
  await flushBreaks();
  const rows = await api.summary();
  me = rows.find(r => r.is_me) || null;
  friends = rows.filter(r => !r.is_me);
  if (typeof rememberPresence === "function") rememberPresence(friends, false);
  summaryDay = studyDay(now());
  summaryAt = Date.now();
  // 아직 서버에 못 보낸 집중깨기는 화면에 더해서 보여줌
  if (me && pendingBreaks) { me.today_cnt += pendingBreaks; me.total_cnt = +me.total_cnt + pendingBreaks; }
}

// 파이트권 표시: 공부 끝 시각을 앞당겨서 이미 쓴 만큼 빚이 생기면 음수 대신 "0장 (빚 N장)"
function tixHtml(t) {
  return t < 0 ? `<b>0</b>장 <span class="sub small">(빚 ${-t}장)</span>` : `<b>${t}</b>장`;
}

let flushing = null;
async function flushBreaks() {
  if (flushing) return flushing;
  if (!pendingBreaks) return true;
  flushing = (async () => {
    try {
      // 서버는 한 번에 1000회까지만 받으므로 나눠서 보냄 (콤보 ×10 으로 금방 넘음)
      while (pendingBreaks > 0) {
        const n = Math.min(pendingBreaks, 1000);
        await api.addBreak(n);
        pendingBreaks -= n;
        localStorage.setItem("pendingBreaks", pendingBreaks);
      }
      return true;
    } catch (err) {
      // 서버가 매크로 금지 중이라고 거부 → 쌓인 횟수는 버림 (계속 다시 보내지 않게)
      if (/매크로/.test(errText(err))) {
        const lost = pendingBreaks;
        pendingBreaks = 0; localStorage.setItem("pendingBreaks", 0);
        if (me) { me.today_cnt = Math.max(0, me.today_cnt - lost); me.total_cnt = Math.max(0, +me.total_cnt - lost); }
        toast(errText(err), 4000);
        return true;
      }
      return false; /* 다음에 다시 시도 */
    }
    finally { flushing = null; }
  })();
  return flushing;
}

let refreshing = false;
async function softRefresh() {
  if (refreshing || !me) return;
  refreshing = true;
  try { await refreshSummary(); render(); } catch { /* 오프라인이면 다음에 */ }
  refreshing = false;
}

// ---------- 메인 화면 ----------
let prevDragon = null, prevDemon = null;
function render(first = false) {
  if (!me) return;
  const t = now();
  const day = seoulDay(t);
  const [y, m, d] = day.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  $("date").textContent = `${y}년 ${m}월 ${d}일 (${WEEKDAYS[wd]})`;
  $("dateSrc").textContent = serverTimeOk ? "인터넷(서버) 시간 기준" : "기기 시간 기준";

  const running = !!me.running_since;
  const sec = todaySecOf(me, t);
  $("bigTime").textContent = fmt(sec);
  $("subTime").textContent = running
    ? `🔥 공부 중 · 이번 집중 ${fmt((t - runStartMs(me)) / 1000)}`
    : "오늘 총 공부 · 시작을 누르면 기록돼요";
  const sb = $("startBtn");
  sb.textContent = running ? "⏸ 정지" : "▶ 시작";
  sb.className = "btn " + (running ? "blue" : "green");
  $("cntLbl").innerHTML = cntText();
  renderComboBox();
  $("breakBtn").classList.toggle("combo-glow", comboLeft() > 0 && !banLeft());
  $("breakBtn").classList.toggle("banned", banLeft() > 0);

  // 공부몬
  const lv = dragonLevel(sec);
  dragonPet.level = lv; dragonPet.running = running;
  if (!first && prevDragon !== null && lv > prevDragon)
    dragonPet.levelUp(lv === STUDY_MAX_LEVEL ? "최종진화!!" : "LEVEL UP!", "#fff176", GOLD);
  prevDragon = lv;
  $("dragonName").textContent = `공부몬 Lv.${lv} · ${studyStage(lv)}`;
  if (lv >= STUDY_MAX_LEVEL) {
    $("dragonBar").style.width = "100%";
    $("dragonNext").textContent = "최종진화 완료! 대단해요";
  } else {
    const into = sec - lv * STUDY_LEVEL_SEC;
    $("dragonBar").style.width = (into / STUDY_LEVEL_SEC * 100) + "%";
    $("dragonNext").textContent = `다음 레벨까지 ${fmt(STUDY_LEVEL_SEC - into)}`;
  }

  // 집중요괴
  const total = +me.total_cnt;
  const dlv = demonLevel(total);
  demonPet.level = dlv;
  if (!first && prevDemon !== null && dlv > prevDemon) demonPet.levelUp("요괴가 커졌다!", "#ef9a9a", PURPLE);
  prevDemon = dlv;
  const into = total % DEMON_LEVEL_CNT;
  $("demonName").textContent = `집중요괴 Lv.${dlv}`;
  $("demonBar").style.width = (into / DEMON_LEVEL_CNT * 100) + "%";
  $("demonNext").textContent = `누적 ${total}회 · 다음까지 ${DEMON_LEVEL_CNT - into}회`;

  // 파이트권
  if (gameStatus) {
    const tk = tixHtml(gameStatus.tickets);
    const toNext = STUDY_LEVEL_SEC - Math.floor(sec) % STUDY_LEVEL_SEC;
    const brk = 100 - me.today_cnt % 100;
    $("ticketLbl").innerHTML = `🎫 파이트권 ${tk}${gameStatus.rice != null
        ? ` · 🌾 쌀 <b>${gameStatus.rice}</b> · 🍚 햇반 <b>${gameStatus.hetban}</b>` : ""}${gameStatus.gacha != null
        ? ` · 🎟️ 가챠권 <b>${gameStatus.gacha}</b>` : ""}
      <span class="sub small">· 공부 ${Math.ceil(toNext / 60)}분 더 → +10장 · 집중깨기 ${brk}회 더 → +1장</span>`
      + (quickWanted() ? `<div class="qline">⚡ 빠른 배틀 상대 찾는 중… <span class="sub small">앱을 켜 두세요</span></div>` : "");
  }
  for (const f of liveUpdaters) f(t);
}

function tick() {
  if (me && document.visibilityState === "visible") {
    const t = now();
    // 잠들었다 깨어난 경우(폰 화면 꺼짐 등) 오래 비웠는지 확인
    const last = +localStorage.getItem("lastSeen") || 0;
    if (last && Date.now() - last > 60e3) checkLongGap(last);
    localStorage.setItem("lastSeen", Date.now());
    if (studyDay(t) !== summaryDay || Date.now() - summaryAt > REFRESH_MS) softRefresh();
    if (Date.now() - statusAt > (statusFast ? 5e3 : STATUS_MS)) refreshStatus();
    if (Date.now() - pingAt > PING_MS) { pingAt = Date.now(); api.ping().catch(() => { pingAt = 0; }); }
    render();
  }
}
// 온라인 신호: 화면을 보는 동안 30초마다, 화면을 나가면 바로 오프라인
const PING_MS = 30e3;
let pingAt = 0;
setInterval(tick, 250);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") { pingAt = 0; tick(); }
  else if (me) api.pingOff();
});
window.addEventListener("pagehide", () => { if (me) api.pingOff(); });

// ---------- 버튼 ----------
$("startBtn").addEventListener("click", async () => {
  if (!me || busy) return;
  busy = true;
  const wasRunning = !!me.running_since;
  const backup = { ...me };
  try {
    if (wasRunning) {
      me.today_sec = todaySecOf(me);     // 화면 먼저 반영
      me.running_since = null;
      render();
      await api.stop();
      await refreshSummary();
    } else {
      me.running_since = new Date(now()).toISOString();
      localStorage.removeItem("confirmedAt");
      render();
      me.running_since = await api.start();
    }
  } catch (err) {
    Object.assign(me, backup);
    toast("저장 실패: " + errText(err));
  } finally {
    busy = false;
    render();
  }
});

// 연타가 씹히지 않도록: 손가락이 닿는 순간(pointerdown) 바로 처리, 서버 전송은 모아서 한 번에
let breakSendTimer = null;
function pressBreak(e) {
  if (!me) return;
  const ban = banLeft();
  if (ban) { toast(`🚫 매크로 감지로 집중깨기 금지 중이에요 (${mmss(ban)} 남음)`); return; }
  if (looksLikeMacro(e)) { macroDetected(); return; }
  const n = comboLeft() > 0 ? COMBO_MULT : 1;
  me.today_cnt += n; me.total_cnt = +me.total_cnt + n;
  demonPet.burst(n > 1 ? "#ff7043" : PURPLE, n > 1 ? 20 : 12, "+" + n);
  demonPet.shake();
  if (navigator.vibrate) navigator.vibrate(12);
  pendingBreaks += n;
  localStorage.setItem("pendingBreaks", pendingBreaks);
  $("cntLbl").innerHTML = cntText();
  clearTimeout(breakSendTimer);
  breakSendTimer = setTimeout(sendBreaks, 600);
}
async function sendBreaks() {
  await flushing;                       // 보내는 중인 게 있으면 끝난 뒤
  if (!(await flushBreaks())) toast("인터넷이 연결되면 집중깨기 기록을 다시 보낼게요");
  else if (pendingBreaks) breakSendTimer = setTimeout(sendBreaks, 300);
}
$("breakBtn").addEventListener("pointerdown", e => {
  if (e.button > 0) return;
  e.preventDefault();
  pressBreak(e);
});
// iOS Safari: 연타를 '두 번 탭 확대'로 인식하지 않게 터치 기본 동작을 막음 (pointerdown 은 그대로 옴)
for (const ev of ["touchstart", "touchend", "dblclick"])
  $("breakBtn").addEventListener(ev, e => e.preventDefault(), { passive: false });
$("breakBtn").addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) pressBreak(e); } });

$("endBtn").addEventListener("click", async () => {
  if (!me) return;
  if (me.running_since) {
    try {
      me.today_sec = todaySecOf(me); me.running_since = null;
      await api.stop();
      await refreshSummary();
    } catch (err) { toast("저장 실패: " + errText(err)); return; }
  }
  render();
  const sec = todaySecOf(me);
  openModal(`<div class="dlg">
    <h2>오늘의 기록</h2>
    <p>${esc(studyDay(now()))} (새벽 6시 기준)<br>
    공부시간: <b>${fmt(sec)}</b><br>
    집중깨기: <b>${me.today_cnt}회</b><br>
    공부몬 Lv.${dragonLevel(sec)} · 집중요괴 Lv.${demonLevel(+me.total_cnt)}</p>
    <p>기록되었습니다. 수고했어요! 이제 창을 닫아도 돼요.</p>
    <button class="btn gray" data-close>확인</button></div>`);
});

$("recBtn").addEventListener("click", () => me && openRecords({ id: me.id, nickname: me.nickname, isMe: true }));
$("friendBtn").addEventListener("click", () => me && openFriends());
$("menuBtn").addEventListener("click", () => me && openMenu());
$("dexBtn").addEventListener("click", () => me && openDex());
$("arenaBtn").addEventListener("click", () => me && openArena());
$("boardBtn").addEventListener("click", () => me && openBoard());
$("notice").addEventListener("click", () => openNotes());

// ---------- 모달 ----------
// 진행 중인 배틀 화면은 잠금: 닫기·다른 창 열기 불가, 배틀이 끝나면 자동으로 나감
let battleLock = null;
function setBattleLock(id) {
  battleLock = id;
  $("modalClose").classList.toggle("hidden", !!id);
}
function openModal(html, opts = {}) {
  if (battleLock && !opts.battle) {
    toast("⚔️ 배틀 중이에요. 배틀이 끝나면 자동으로 나가요");
    return document.createElement("div");      // 화면에 안 붙는 빈 상자 (호출한 쪽은 그냥 무시됨)
  }
  liveUpdaters = [];
  $("modalBody").innerHTML = html;
  $("modal").classList.remove("hidden");
  return $("modalBody");
}
function closeModal(force) {
  if (battleLock && force !== true) { toast("⚔️ 배틀 중에는 나갈 수 없어요. 끝나면 자동으로 나가요"); return; }
  setBattleLock(null);
  liveUpdaters = [];
  gapOpen = false;
  $("modal").classList.add("hidden");
  $("modalBody").innerHTML = "";
}
$("modalClose").addEventListener("click", () => closeModal());
$("modal").addEventListener("click", e => {
  if (e.target === $("modal") || e.target.hasAttribute("data-close")) closeModal();
});

// ---------- 오래 비웠을 때 확인 ----------
let gapOpen = false;
function checkLongGap(lastSeen) {
  if (!me || !me.running_since || gapOpen || battleLock) return;   // 배틀 중엔 확인 창을 띄우지 않음
  const rs = runStartMs(me);
  const confirmed = +localStorage.getItem("confirmedAt") || 0;
  const ref = Math.max(rs, lastSeen || +localStorage.getItem("lastSeen") || 0, confirmed);
  if (now() - ref < LONG_GAP_MS) return;
  gapOpen = true;
  const mins = Math.floor((now() - rs) / 60e3);
  const body = openModal(`<div class="dlg">
    <h2>계속 공부 중이었나요?</h2>
    <p>${hm(rs)}에 시작해서 <b>${Math.floor(mins / 60)}시간 ${mins % 60}분</b>째 공부 중으로 되어 있어요.</p>
    <button class="btn green" id="gapYes">네, 계속 공부 중이에요</button>
    <button class="btn gray" id="gapNo">아니요, 끝난 시각을 입력할게요</button>
    <div id="gapForm" class="hidden">
      <p class="sub">실제로 공부를 끝낸 시각</p>
      <input type="datetime-local" id="gapEnd" class="field">
      <button class="btn indigo" id="gapSave">이 시각으로 기록</button>
    </div></div>`);
  const toLocalInput = ms => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60e3); return d.toISOString().slice(0, 16); };
  const end = $("gapEnd");
  end.min = toLocalInput(rs); end.max = toLocalInput(now());
  end.value = toLocalInput(Math.max(rs, Math.min(now(), lastSeen || now())));
  const done = () => { gapOpen = false; closeModal(); };
  $("gapYes").onclick = () => { localStorage.setItem("confirmedAt", Date.now()); done(); };
  $("gapNo").onclick = () => $("gapForm").classList.remove("hidden");
  $("gapSave").onclick = async () => {
    const ms = new Date(end.value).getTime();
    if (!ms) return;
    try {
      await api.stop(new Date(Math.min(Math.max(ms, rs), now())).toISOString());
      await refreshSummary();
      render();
      toast("기록을 고쳤어요");
      done();
    } catch (err) { toast("저장 실패: " + errText(err)); }
  };
}

// ---------- 기록 (그래프) ----------
const yearCache = new Map();
async function loadYear(uid, y, force) {
  const key = uid + ":" + y;
  if (!force && yearCache.has(key)) return yearCache.get(key);
  const rows = await api.year(uid, y);
  const map = {};
  for (const r of rows) map[r.day] = [r.study_sec, r.break_cnt];
  yearCache.set(key, map);
  return map;
}

function openRecords(owner) {
  const today = studyDay(now());
  let year = +today.slice(0, 4), month = +today.slice(5, 7), mode = "month";
  const isMe = owner.isMe;
  const fr = isMe ? null : friends.find(f => f.id === owner.id);
  const body = openModal(`
    <h2>${isMe ? "내 공부 기록" : esc(owner.nickname) + "님의 기록"}</h2>
    ${fr ? `<div class="hero-pets"><div class="pet"><canvas class="pet-cv" id="hd"></canvas><div class="pname" id="hdn"></div></div>
      <div class="pet"><canvas class="pet-cv" id="hm"></canvas><div class="pname" id="hmn"></div></div></div>
      <p class="summary" id="frNow"></p>` : ""}
    <div class="tabs" id="recTabs" style="margin:6px 0">
      <button data-mode="month" class="on">월별</button><button data-mode="year">연도별</button></div>
    <div class="nav"><button id="prev">◀</button><div class="ttl" id="ttl"></div><button id="next">▶</button></div>
    <canvas class="chart" id="chart"></canvas>
    <div class="summary" id="sum"></div>
    <div class="detail" id="det"></div>
    ${fr ? `<button class="btn purple wide" id="frDex" style="margin-top:16px">📖 ${esc(owner.nickname)}님의 도감 보기</button>
      <button class="btn gray wide" id="unfriend" style="margin-top:8px">친구 삭제</button>` : ""}`);

  if (fr) {
    const pd = new Pet($("hd"), "dragon"), pm = new Pet($("hm"), "demon");
    const upd = t => {
      const f = friends.find(x => x.id === owner.id) || fr;
      const s = todaySecOf(f, t);
      pd.level = dragonLevel(s); pd.running = !!f.running_since;
      pm.level = demonLevel(+f.total_cnt);
      $("hdn").textContent = `공부몬 Lv.${pd.level} · ${studyStage(pd.level)}`;
      $("hmn").textContent = `집중요괴 Lv.${pm.level}`;
      $("frNow").innerHTML = `${presenceTag(f)} <span class="dot ${f.running_since ? "on" : "off"}"></span>${f.running_since ? "지금 공부 중" : "쉬는 중"} · 오늘 ${fmt(s)} · 집중깨기 ${f.today_cnt}회`;
    };
    upd(now());
    liveUpdaters.push(upd);
    $("frDex").onclick = () => openFriendDex(owner.id, owner.nickname, () => openRecords(owner));
    $("unfriend").onclick = async () => {
      if (!confirm(`${owner.nickname}님을 친구에서 삭제할까요?`)) return;
      try { await api.removeFriend(owner.id); await refreshSummary(); toast("친구를 삭제했어요"); openFriends(); }
      catch (err) { toast(errText(err)); }
    };
  }

  const chart = $("chart");
  let hitTest = () => -1, hover = () => {}, click = () => {};

  async function draw() {
    for (const b of $("recTabs").children) b.classList.toggle("on", b.dataset.mode === mode);
    $("ttl").textContent = mode === "month" ? `${year}년 ${month}월` : `${year}년`;
    $("det").textContent = "불러오는 중…";
    let map;
    try { map = { ...(await loadYear(owner.id, year, isMe)) }; }
    catch (err) { $("det").textContent = "불러오기 실패: " + errText(err); return; }
    if (!body.isConnected) return;
    // 오늘 실시간 값 반영
    const who = isMe ? me : friends.find(f => f.id === owner.id);
    if (who && today.startsWith(year + "-")) map[today] = [Math.floor(todaySecOf(who)), who.today_cnt];

    let labels, secs, cnts, hi, valueText, days = null;
    if (mode === "month") {
      const n = new Date(year, month, 0).getDate();
      const keys = Array.from({ length: n }, (_, i) => `${year}-${pad(month)}-${pad(i + 1)}`);
      secs = keys.map(k => (map[k] || [0, 0])[0]);
      cnts = keys.map(k => (map[k] || [0, 0])[1]);
      labels = keys.map((_, i) => String(i + 1));
      hi = keys.indexOf(today);
      valueText = h => h.toFixed(1);
      hover = i => { $("det").textContent = `${month}월 ${i + 1}일 — 공부 ${fmt(secs[i])} · 집중깨기 ${cnts[i]}회`; };
      click = hover;
    } else {
      secs = Array(12).fill(0); cnts = Array(12).fill(0); days = Array(12).fill(0);
      for (const [k, [s, c]] of Object.entries(map)) {
        const i = +k.slice(5, 7) - 1;
        secs[i] += s; cnts[i] += c; if (s > 0) days[i]++;
      }
      labels = Array.from({ length: 12 }, (_, i) => `${i + 1}월`);
      hi = today.startsWith(year + "-") ? +today.slice(5, 7) - 1 : -1;
      valueText = h => h >= 10 ? `${Math.round(h)}h` : `${h.toFixed(1)}h`;
      hover = i => { $("det").textContent = `${i + 1}월 — 공부 ${fmt(secs[i])} · ${days[i]}일 · 집중깨기 ${cnts[i]}회 (누르면 일별 보기)`; };
      click = i => { month = i + 1; mode = "month"; draw(); };
    }
    const total = secs.reduce((a, b) => a + b, 0);
    const studied = mode === "month" ? secs.filter(s => s > 0).length : days.reduce((a, b) => a + b, 0);
    $("sum").innerHTML = `${mode === "month" ? "이번 달" : "올해"} 총 공부 <b>${fmt(total)}</b> · 공부한 날 ${studied}일<br>`
      + `하루 평균 ${fmt(studied ? total / studied : 0)} · 집중깨기 ${cnts.reduce((a, b) => a + b, 0)}회`;
    $("det").textContent = "막대를 누르면 자세히 볼 수 있어요";
    hitTest = drawBars(chart, labels, secs, hi, valueText);
  }

  const xOf = e => e.clientX - chart.getBoundingClientRect().left;
  chart.addEventListener("pointermove", e => { const i = hitTest(xOf(e)); if (i >= 0) hover(i); });
  chart.addEventListener("click", e => { const i = hitTest(xOf(e)); if (i >= 0) click(i); });
  $("recTabs").addEventListener("click", e => { if (e.target.dataset.mode) { mode = e.target.dataset.mode; draw(); } });
  $("prev").onclick = () => { if (mode === "month") { if (--month < 1) { month = 12; year--; } } else year--; draw(); };
  $("next").onclick = () => { if (mode === "month") { if (++month > 12) { month = 1; year++; } } else year++; draw(); };
  draw();
}

// ---------- 친구 ----------
function openFriends() {
  const body = openModal(`
    <h2>친구</h2>
    <div class="mycode">
      <div class="sub small">내 친구 코드 (친구에게 알려주세요)</div>
      <div class="code" id="myCode">${esc(me.friend_code || "------")}</div>
      <button class="btn gray" id="copyCode" style="padding:8px 14px;font-size:14px;margin-top:6px">코드 복사</button>
      <button class="btn teal" id="shareApp" style="padding:8px 14px;font-size:14px;margin-top:6px">📤 앱 공유하기</button>
    </div>
    <div class="addrow">
      <input id="fcode" class="field" maxlength="6" placeholder="친구 코드 입력" autocomplete="off">
      <button class="btn teal" id="addF">추가</button>
    </div>
    <div class="flist" id="flist"></div>`);

  $("copyCode").onclick = async () => {
    try { await navigator.clipboard.writeText(me.friend_code); toast("복사했어요"); }
    catch { toast("코드: " + me.friend_code); }
  };
  $("shareApp").onclick = shareApp;
  $("addF").onclick = async () => {
    const code = $("fcode").value.trim().toUpperCase();
    if (code.length !== 6) { toast("친구 코드 6자리를 입력해 주세요"); return; }
    try {
      const nick = await api.addFriend(code);
      await refreshSummary();
      toast(`${nick}님과 친구가 됐어요!`);
      openFriends();
    } catch (err) { toast(errText(err)); }
  };

  const list = $("flist");
  if (!friends.length) {
    list.innerHTML = `<div class="empty">아직 친구가 없어요.<br>친구에게 앱 링크와 내 코드를 보내 보세요!</div>`;
    return;
  }
  const sorted = [...friends].sort((a, b) => (!!b.running_since - !!a.running_since) || (!!b.online - !!a.online)
    || todaySecOf(b) - todaySecOf(a));
  for (const f of sorted) {
    const card = document.createElement("div");
    card.className = "fcard";
    card.innerHTML = `<canvas></canvas><canvas></canvas>
      <div><div class="fname">${esc(f.nickname)}${titleTag(f.title)}${ratingTag(f.rating, f.provisional)}<span class="prs"></span></div><div class="sub small st"></div><div class="small lv"></div></div>`;
    list.appendChild(card);
    const [c1, c2] = card.querySelectorAll("canvas");
    const pd = new Pet(c1, "dragon"), pm = new Pet(c2, "demon");
    const st = card.querySelector(".st"), lvEl = card.querySelector(".lv"), prs = card.querySelector(".prs");
    let prsHtml = null;
    const upd = t => {
      const cur = friends.find(x => x.id === f.id) || f;
      const ph = presenceTag(cur);
      if (ph !== prsHtml) prs.innerHTML = prsHtml = ph;
      const s = todaySecOf(cur, t);
      pd.level = dragonLevel(s); pd.running = !!cur.running_since;
      pm.level = demonLevel(+cur.total_cnt);
      st.innerHTML = `<span class="dot ${cur.running_since ? "on" : "off"}"></span>${cur.running_since ? "공부 중" : "쉬는 중"} · 오늘 ${fmt(s)}`;
      lvEl.textContent = `공부몬 Lv.${pd.level} · 요괴 Lv.${pm.level} · 깨기 ${cur.today_cnt}회`;
    };
    upd(now());
    liveUpdaters.push(upd);
    card.onclick = () => openRecords({ id: f.id, nickname: f.nickname, isMe: false });
  }
}

// ---------- 메뉴 ----------
let installEvt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; });

// 앱 링크 + 내 친구 코드 공유 (폰은 공유 창, PC는 복사)
const APP_URL = "https://realmkcha-coder.github.io/study-timer/";
async function shareApp() {
  const code = me.friend_code || "";
  const url = code ? `${APP_URL}?ref=${code}` : APP_URL;
  const text = `공부 타이머 같이 해요! 공부하고 공부몬 배틀도 해요 ⚔️\n가입할 때 추천인 친구 코드에 ${code} 넣어 주세요 (링크로 들어오면 자동 입력, 가입하면 바로 친구가 돼요)`;
  if (navigator.share) {
    try { await navigator.share({ title: "공부 타이머", text, url }); return; }
    catch (err) { if (err && err.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); toast("초대 메시지와 링크를 복사했어요. 카톡에 붙여넣어 보내세요", 3500); }
  catch { prompt("이 링크를 복사해서 보내세요", url); }
}

function openMenu() {
  openModal(`
    <h2>설정 및 설치</h2>
    <p class="sub">${esc(me.nickname)}${titleTag(me.title)}${ratingTag(me.rating, me.provisional)}님 · ${esc(profile?.bio || "자기소개가 없어요")}</p>
    <div class="menu-list">
      <button class="btn indigo" id="mInstall">📲 앱으로 설치하기 (홈 화면 / 바탕화면)</button>
      <button class="btn teal" id="mShare">📤 앱 공유하기 (친구 초대)</button>
      <button class="btn gray" id="mGuide">📘 앱 사용법</button>
      <button class="btn gray" id="mProfile">👤 내 프로필 · 전적 보기</button>
      <button class="btn gray" id="mTitle">🏷️ 칭호 달기 (뉴비 · 인싸)</button>
      <button class="btn gray" id="mNick">닉네임 바꾸기</button>
      <button class="btn gray" id="mBio">자기소개 바꾸기</button>
      <button class="btn gray" id="mNotes">📢 패치노트 (업데이트 내역)</button>
      <button class="btn gray" id="mImport">예전 PC 프로그램 기록 가져오기 (CSV)</button>
      <input type="file" id="csvFile" accept=".csv,text/csv" class="hidden">
      <button class="btn red" id="mLogout">로그아웃</button>
      <button class="btn gray" id="mDelete" style="color:#ef9a9a">회원 탈퇴</button>
    </div>
    <div class="help hidden" id="installHelp">
      <p><b>아이폰</b>: Safari로 이 페이지를 열고 아래 공유 버튼 → <b>홈 화면에 추가</b></p>
      <p><b>안드로이드</b>: Chrome 오른쪽 위 ⋮ → <b>앱 설치</b> 또는 <b>홈 화면에 추가</b></p>
      <p><b>PC</b>: Chrome/Edge 주소창 오른쪽의 설치 아이콘 → <b>설치</b> (바탕화면 바로가기가 생겨요)</p>
    </div>`);
  $("mInstall").onclick = async () => {
    if (installEvt) { installEvt.prompt(); installEvt = null; }
    else $("installHelp").classList.remove("hidden");
  };
  $("mNick").onclick = async () => {
    const n = prompt("새 닉네임 (1~20자)", me.nickname);
    if (!n || !n.trim()) return;
    try { await api.setNickname(n.trim()); await refreshSummary(); toast("닉네임을 바꿨어요"); closeModal(); }
    catch (err) { toast(errText(err)); }
  };
  $("mBio").onclick = async () => {
    const b = prompt("자기소개 (100자까지, 모두에게 보여요)", profile?.bio || "");
    if (b === null) return;
    try { await api.setBio(b.trim().slice(0, 100)); profile.bio = b.trim().slice(0, 100); toast("자기소개를 바꿨어요"); closeModal(); }
    catch (err) { toast(errText(err)); }
  };
  $("mProfile").onclick = () => openProfile({ id: me.id, nickname: me.nickname, bio: profile?.bio });
  $("mShare").onclick = shareApp;
  $("mTitle").onclick = openTitles;
  $("mNotes").onclick = () => openNotes();
  $("mGuide").onclick = () => openGuide(false);
  $("mDelete").onclick = async () => {
    if (!confirm("정말 탈퇴할까요? 공부 기록, 도감, 배틀 기록, 글이 모두 지워지고 되돌릴 수 없어요.")) return;
    if (prompt("탈퇴하려면 '탈퇴'라고 입력하세요") !== "탈퇴") return;
    try { await api.deleteAccount(); await api.signOut(); me = null; toast("탈퇴했어요"); showAuth(); }
    catch (err) { toast(errText(err)); }
  };
  $("mImport").onclick = () => $("csvFile").click();
  $("csvFile").onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    const text = (await file.text()).replace(/^﻿/, "");
    const rows = [];
    for (const line of text.split(/\r?\n/).slice(1)) {
      const f = line.split(",");
      if (/^\d{4}-\d{2}-\d{2}$/.test(f[0]) && f.length >= 4)
        rows.push({ day: f[0], study_sec: parseInt(f[2], 10) || 0, break_cnt: parseInt(f[3], 10) || 0 });
    }
    if (!rows.length) { toast("기록을 찾지 못했어요. study_log.csv 파일이 맞나요?"); return; }
    try {
      const n = await api.importDays(rows);
      yearCache.clear();
      await refreshSummary();
      render();
      toast(`${n}일치 기록을 가져왔어요`);
      closeModal();
    } catch (err) { toast("가져오기 실패: " + errText(err)); }
  };
  $("mLogout").onclick = async () => {
    if (!confirm("로그아웃할까요?")) return;
    if (me.running_since && !confirm("공부 타이머가 켜져 있어요. 그래도 로그아웃할까요? (타이머는 계속 돌아가요)")) return;
    await api.signOut();
    me = null; yearCache.clear();
    showAuth();
  };
}

// ---------- 앱 설치 / 자동 업데이트 ----------
if ("serviceWorker" in navigator && location.protocol === "https:" && !DEMO) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

window.addEventListener("error", e => { if (DEMO) toast("오류: " + e.message, 8000); });
// boot() 는 game.js 끝에서 호출

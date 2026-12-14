// 도감 · 배틀 · 랭킹 · 게시판 · 공지 (app.js 다음에 로드)
"use strict";

let gameStatus = null;     // my_status 결과
let statusAt = 0;
let statusBusy = false;
let statusFast = false;    // 도전 대기 중이거나 배틀 중이면 5초마다 확인
let quickState = null;     // 빠른 배틀 대기 상태 {on, since, waiting, busy}
const quickWanted = () => localStorage.getItem("quickOn") === "1";
const MAX_MONSTERS = 50;
const ago = iso => {
  const s = Math.max(0, (now() - Date.parse(iso)) / 1000);
  if (s < 60) return "방금";
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}일 전`;
  return seoulDay(Date.parse(iso));
};
const typeName = t => `${MON_TYPES[t]}`;
// 닉네임 옆 레이팅 (판 수가 적으면 ? 표시, chess.com 처럼)
const ratingTag = (r, prov) => r == null ? "" : `<span class="rating" title="레이팅">${r}${prov ? "?" : ""}</span>`;
const deltaTag = d => d == null ? "" : `<span class="delta ${d >= 0 ? "up" : "down"}">${d >= 0 ? "+" : ""}${d}</span>`;
// 배틀 보상 (서버 reward_battle 과 같은 계산): 이기면 4장 × 배율(0.5~3배, 최소 2장), 지면 1장(큰 업셋이면 2장) 차감
const rewardMult = (myR, oppR) => Math.min(Math.max(Math.pow(10, (oppR - myR) / 800), 0.5), 3);
function rewardInfo(myR, oppR) {
  const m = rewardMult(myR ?? 1500, oppR ?? 1500);
  return { mult: m, win: Math.max(Math.round(4 * m), 2), lose: rewardMult(oppR ?? 1500, myR ?? 1500) >= 1.5 ? 2 : 1 };
}
const rewardPreview = (myR, oppR) => {
  const r = rewardInfo(myR, oppR);
  const tag = r.mult >= 1.15 ? ` <b style="color:#ffd54f">언더독 ×${r.mult.toFixed(2)}</b>` : r.mult <= 0.87 ? ` <span class="sub">(강자 ×${r.mult.toFixed(2)})</span>` : "";
  return `🎫 이기면 <b style="color:#69f0ae">+${r.win}장</b>${tag} · 지면 <b style="color:#ef9a9a">-${r.lose}장</b> <span class="sub small">(참가비 1장 별도)</span>`;
};
const rewardTag = n => n == null ? "" : `<span class="delta ${n >= 0 ? "up" : "down"}">🎫${n >= 0 ? "+" : ""}${n}</span>`;
const strongVs = t => [...Array(18).keys()].filter(d => typeMult(t, d) === 4);
const weakTo = t => [...Array(18).keys()].filter(a => typeMult(a, t) === 4);
const modalOpen = () => !$("modal").classList.contains("hidden");

// ---------- 공지 배너 / 패치노트 ----------
function renderNotice() {
  const n = PATCH_NOTES[0];
  const isNew = localStorage.getItem("notesSeen") !== n.ver;
  $("notice").innerHTML = `<span class="nt-tag">📢 ${esc(n.ver)} 업데이트</span>
    <span class="nt-txt">${esc(n.title)}</span>${isNew ? '<span class="new">NEW</span>' : ""}<span class="nt-more">›</span>`;
}
function openNotes() {
  localStorage.setItem("notesSeen", PATCH_NOTES[0].ver);
  renderNotice();
  openModal(`<h2>📢 패치노트</h2>
    ${PATCH_NOTES.map(n => `<div class="note">
      <div class="note-h"><b>${esc(n.ver)}</b> · ${esc(n.title)} <span class="sub small">${esc(n.date)}</span></div>
      <ul>${n.items.map(i => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("")}`);
}

// ---------- 이벤트 배너 ----------
function renderEvent() {
  const ev = EVENTS[0], bar = $("eventBar");
  bar.classList.toggle("hidden", !ev);
  if (!ev) return;
  const isNew = localStorage.getItem("eventSeen") !== ev.id;
  bar.innerHTML = `<span class="nt-tag">🎉 이벤트</span><span class="nt-txt">${esc(ev.title)}</span>${isNew ? '<span class="new">NEW</span>' : ""}<span class="nt-more">›</span>`;
}
async function openEvent() {
  const ev = EVENTS[0];
  if (!ev) return;
  localStorage.setItem("eventSeen", ev.id);
  renderEvent();
  const body = openModal(`<h2>🎉 ${esc(ev.title)}</h2>
    <ul class="ev-list">${ev.desc.map(d => `<li>${d}</li>`).join("")}</ul>
    <div class="ev-me" id="evMe">불러오는 중…</div>
    <button class="btn teal wide" id="evShare">📤 친구에게 앱 공유하기 (추천인 자동 입력)</button>`);
  $("evShare").onclick = shareApp;
  try {
    const w = await api.wallet();
    if (!body.isConnected) return;
    $("evMe").innerHTML = `<div>내 친구 코드(추천인 코드): <b class="code-sm">${esc(me.friend_code || "------")}</b></div>
      <div class="ev-stat"><div><b>${w.referral_cnt ?? 0}</b>명<span>추천받은 횟수</span></div>
        <div><b>${w.referral_hetban ?? 0}</b>개<span>받은 햇반</span></div></div>
      <div class="sub small">다음 햇반까지 ${3 - (w.referral_cnt ?? 0) % 3}명 · 인싸 칭호까지 ${Math.max(10 - (w.referral_cnt ?? 0), 0) || "달성!"}${(w.referral_cnt ?? 0) >= 10 ? "" : "명"}</div>
      ${w.referred_by ? `<div class="sub small">나를 초대한 사람: ${esc(w.referred_by)}</div>` : ""}`;
  } catch { if (body.isConnected) $("evMe").textContent = ""; }
}
// 칭호 고르기
async function openTitles() {
  const body = openModal(`<h2>🏷️ 칭호 달기</h2><div class="empty">불러오는 중…</div>`);
  let w;
  try { w = await api.wallet(); } catch (err) { body.innerHTML = `<h2>🏷️ 칭호 달기</h2><div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  const have = new Set(w.titles || []);
  const until = w.newbie_until ? seoulDay(Date.parse(w.newbie_until)) : "";
  const note = { "뉴비": have.has("뉴비") ? `${until}까지 달 수 있어요` : "가입 후 14일이 지나서 달 수 없어요",
                 "인싸": have.has("인싸") ? "추천 10명 달성!" : `친구 추천 10명 이상 (지금 ${w.referral_cnt ?? 0}명)` };
  body.innerHTML = `<h2>🏷️ 칭호 달기</h2>
    <p class="sub small">고른 칭호는 닉네임 옆에 모두에게 보여요. 지금: ${w.title ? titleTag(w.title) : "없음"}</p>
    ${Object.keys(TITLES).filter(t => !TITLES[t].forced || have.has(t)).map(t => `<div class="exrow"><div>${titleTag(t)}<div class="sub small">${TITLES[t].how}<br>${note[t] ?? ""}</div></div>
      ${w.title === t ? `<span class="tag">사용 중</span>` : `<button class="btn teal sm" data-t="${t}" ${have.has(t) ? "" : "disabled"}>${have.has(t) ? "달기" : "🔒"}</button>`}</div>`).join("")}
    <button class="btn gray wide" data-t="" ${w.title ? "" : "disabled"}>칭호 떼기</button>`;
  body.querySelectorAll("[data-t]").forEach(b => b.onclick = async () => {
    const t = b.dataset.t || null;
    try { await api.setTitle(t); toast(t ? `${t} 칭호를 달았어요!` : "칭호를 뗐어요"); await refreshSummary(); openTitles(); }
    catch (err) { toast(errText(err)); }
  });
}

function maybeShowEvent() {
  const ev = EVENTS[0];
  if (ev && localStorage.getItem("eventSeen") !== ev.id && !modalOpen()) openEvent();
}

// ---------- 앱 사용법 (처음 들어오면 표시) ----------
const GUIDE = [
  ["⏱", "공부 타이머", "<b>▶ 시작</b>을 누르면 공부 시간이 기록돼요. 폰 화면을 꺼도, 앱을 닫아도 시간은 정확히 계산돼요. 끝나면 <b>⏸ 정지</b>."],
  ["☕", "집중깨기", "공부가 안 될 때 눌러요. 누를 때마다 집중요괴가 반응하고, 누적 100회마다 요괴가 1레벨씩 커져요."],
  ["🐉", "공부몬", "오늘 공부 30분마다 1레벨. 10레벨이 되면 최종진화 <b>용왕</b>! (매일 알부터 다시 시작)"],
  ["🎫", "파이트권", "처음 <b>10장</b> + 매일 공부 30분마다 <b>10장</b>, 집중깨기 100회마다 <b>1장</b>. 받은 파이트권은 계속 남아요."],
  ["📖", "도감", "타입(학과) 고르기 → 공격·방어·기술·폭주에 1000포인트 나누기 → 이름 짓기. 최대 50마리까지 만들 수 있어요."],
  ["⚔️", "배틀", "<b>배틀 · 랭킹</b>에서 상대에게 도전 → 상대가 10분 안에 수락하면 서로 3마리씩 골라 자동 배틀! 둘 다 파이트권 1장을 써요. 도감에 3마리 이상 있어야 해요."],
  ["⚡", "빠른 배틀", "<b>배틀 · 랭킹</b>에서 빠른 배틀을 켜면, 켜 둔 사람끼리 레이팅이 비슷한 순서로 자동 매칭돼 바로 배틀이 시작돼요."],
  ["🔥", "상성", "타입 기술은 상성에 따라 2배·0.5배·0배. 도감의 <b>상성표</b>에서 확인하세요."],
  ["🎰", "가챠 · 강화", "집중요괴 레벨업마다 5% 확률로 가챠권! <b>도감 → 가챠</b>에서 강화권(2~5성)을 뽑아 몬스터에 쓰면 스탯이 최대 ×2. 10% 확률로 <b>🔥 콤보권</b>: 1시간 동안 집중깨기 1번 = 10회!"],
  ["🎫", "배틀 보상", "이기면 파이트권 +4장! 나보다 레이팅이 높은 상대를 이기면 <b>언더독 배율</b>로 최대 +12장. 지면 1~2장 차감."],
  ["🏪", "교환소", "파이트권 10장 → 🌾 쌀 1개, 쌀 10개 → 🍚 햇반 1개. 햇반·쌀이 많을수록 <b>💰 부자 랭킹</b> 위로!"],
  ["🏆", "랭킹 · 친구", "모든 사용자의 전적이 랭킹에 나와요. 랭킹에서 바로 친구 신청, <b>👥 친구</b>에서 친구 코드로도 추가할 수 있어요."],
  ["📋", "게시판", "건의사항을 남겨 주세요. 신고가 5개 쌓인 글·댓글은 자동으로 삭제돼요."],
  ["📲", "설치", "오른쪽 위 <b>설정 및 설치</b> → 앱으로 설치하기. 아이폰은 Safari 공유 → <b>홈 화면에 추가</b>."],
];
function openGuide(auto) {
  openModal(`<h2>📘 앱 사용법</h2>
    <div class="guide">${GUIDE.map(([i, t, d]) =>
      `<div class="gitem"><div class="gicon">${i}</div><div><b>${t}</b><div class="small gdesc">${d}</div></div></div>`).join("")}</div>
    <div class="row" style="margin-top:12px">
      <button class="btn gray" id="gdHide">다시 안 보기</button>
      <button class="btn indigo" id="gdOk">시작하기</button>
    </div>
    <p class="sub small" style="text-align:center">사용법은 <b>설정 및 설치</b>에서 언제든 다시 볼 수 있어요</p>`);
  $("gdHide").onclick = () => { localStorage.setItem("guideHidden", "1"); toast("다음부터 사용법을 띄우지 않을게요"); closeModal(); };
  $("gdOk").onclick = () => closeModal();
  if (!auto) $("gdHide").textContent = localStorage.getItem("guideHidden") ? "계속 안 보기" : "다시 안 보기";
}
function maybeShowGuide() {
  if (!localStorage.getItem("guideHidden") && !modalOpen()) openGuide(true);
}

// ---------- 상태 확인 (배틀 신청 알림) ----------
async function refreshStatus() {
  if (statusBusy || !me) return;
  statusBusy = true; statusAt = Date.now();
  try {
    api.advanceOverdue().catch(() => {});      // 고를 시간이 지난 내 배틀은 자동 진행
    if (quickWanted()) await quickCheck(await api.quickPoll());
    // 🎁 선물함: 접속 후 한 번 확인 (지갑보다 먼저 받아서 바로 반영)
    let gifts = [];
    if (!giftChecked && api.claimGifts) { giftChecked = true; gifts = await api.claimGifts().catch(() => []) || []; }
    const [st, w] = await Promise.all([api.status(), api.wallet().catch(() => null)]);
    if (w) {
      st.rice = w.rice; st.hetban = w.hetban; st.gacha = w.gacha; st.combo = w.combo || 0;
      if ("combo_until" in w) setComboUntil(w.combo_until);
      if ("ban_until" in w) {
        // 금지를 서버에 못 알렸으면 다시 알림. 이미 알렸는데 서버가 없다고 하면 → 관리자가 풀어준 것 → 앱도 풂
        if (!w.ban_until && banLeft() > 0 && localStorage.getItem("banReported") === "0")
          api.macroBan().then(x => { localStorage.setItem("banReported", "1"); if (x?.ban_until) setBanUntil(x.ban_until); }).catch(() => {});
        else setBanUntil(w.ban_until);
      }
      // 집중요괴 레벨업으로 가챠권을 얻었으면 알림
      if (!gifts.length && gameStatus?.gacha != null && w.gacha > gameStatus.gacha && !document.querySelector(".gres, #dxGacha"))
        toast(`🎟️ 집중요괴 레벨업 보너스! 가챠권 +${w.gacha - gameStatus.gacha}장`, 4000);
    }
    gameStatus = st;
    statusFast = st.outgoing.length > 0 || (st.live || []).length > 0 || quickWanted();
    // 진행 중인 배틀이 있으면 바로 배틀 화면으로 (보고 있지 않을 때)
    const viewing = document.getElementById("btCv")?.dataset.bid;
    const lv = (st.live || []).find(x => String(x.id) !== viewing && !x.auto);
    // 자동 배틀로 누가 나에게 도전함 → 화면은 그대로 두고 알림만
    const seenAuto = new Set(JSON.parse(sessionStorage.getItem("seenAutoLive") || "[]"));
    for (const x of (st.live || []).filter(x => x.auto && !seenAuto.has(x.id))) {
      seenAuto.add(x.id);
      toast(`🤖 ${x.vs}님이 자동 배틀을 걸었어요! 등록한 3마리가 싸우는 중`, 4000);
    }
    sessionStorage.setItem("seenAutoLive", JSON.stringify([...seenAuto].slice(-100)));
    if (lv && !battleLock && battleOpening !== lv.id) {
      if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
      toast(`⚔️ ${lv.vs}님과 배틀이 시작됐어요! 배틀 화면으로 들어가요`, 3500);
      playBattle(lv.id, lv.vs);
    }
    const badge = st.incoming.length + st.friend_reqs.length;
    $("arenaBadge").textContent = badge;
    $("arenaBadge").classList.toggle("hidden", !badge);
    // 새 배틀 신청 → 알림
    const seen = new Set(JSON.parse(sessionStorage.getItem("seenIncoming") || "[]"));
    const fresh = st.incoming.filter(c => !seen.has(c.id));
    for (const c of fresh) seen.add(c.id);
    sessionStorage.setItem("seenIncoming", JSON.stringify([...seen]));
    if (fresh.length) {
      if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
      if (!modalOpen()) showChallengePopup(fresh[0]);
      else toast(`⚔️ ${fresh[0].from}님이 배틀을 신청했어요!`, 4000);
    }
    // 내가 보낸 도전의 결과
    // 내가 건 도전의 결과: 한 번만 알림 (✕로 닫아도 다시 뜨지 않게, 띄우는 순간 확인 처리)
    const seenRes = new Set(JSON.parse(localStorage.getItem("seenResults") || "[]"));
    const newRes = st.results.filter(r => !seenRes.has(r.id));
    for (const r of st.results) api.markSeen(r.id).catch(() => {});
    if (newRes.length) {
      for (const r of newRes) seenRes.add(r.id);
      localStorage.setItem("seenResults", JSON.stringify([...seenRes].slice(-200)));
      if (!modalOpen()) showResultPopup(newRes[newRes.length - 1]);
      else toast(`⚔️ ${newRes[0].vs}님과의 배틀 결과가 나왔어요`, 3500);
    }
    // 자동 배틀 결과 (내가 수비): 한 번만 알림
    const autoRes = st.auto_results || [];
    for (const r of autoRes) api.markSeen(r.id).catch(() => {});
    if (autoRes.length) {
      const won = autoRes.filter(r => r.won).length, last = autoRes[autoRes.length - 1];
      if (autoRes.length === 1 && !modalOpen()) showAutoResultPopup(last);
      else toast(`🤖 자동 배틀 ${autoRes.length}판: ${won}승 ${autoRes.length - won}패 (내 레이팅 ${last.rating ?? "-"})`, 4500);
    }
    render();
    if (gifts.length) showGiftPopup(gifts);
  } catch { /* 다음에 다시 */ }
  statusBusy = false;
}

let giftChecked = false;
function showGiftPopup(gifts) {
  const total = gifts.reduce((s, g) => s + (+g.gacha || 0), 0);
  openModal(`<div class="dlg">
    ${gifts.map(g => `<h2>${esc(g.title)}</h2><p>${esc(g.msg)}</p>`).join("")}
    ${total ? `<p class="gift-amt">🎟️ 가챠권 <b>+${total}</b>장</p>` : ""}
    <button class="btn crimson" data-close>고마워요!</button></div>`);
}

// ---------- 빠른 배틀 (켠 사람끼리 자동 매칭) ----------
function quickCheck(r) {
  quickState = r;
  if (r.on) { renderQuickBox(); return; }
  localStorage.removeItem("quickOn");
  if (r.battle) {
    const seenLive = new Set(JSON.parse(sessionStorage.getItem("seenLive") || "[]"));
    seenLive.add(String(r.battle));
    sessionStorage.setItem("seenLive", JSON.stringify([...seenLive]));
    if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
    toast(`⚡ 빠른 배틀 상대를 찾았어요! vs ${r.vs || "상대"}`, 3500);
    playBattle(r.battle, r.vs || "상대");
  } else if (r.reason === "tickets") {
    toast("파이트권이 없어서 빠른 배틀을 껐어요", 3500);
  }
  if (document.getElementById("qBox")) renderQuickBox();
}

function startQuick() {
  if (gameStatus && gameStatus.tickets < 1) { toast("파이트권이 없어요. 공부하거나 집중깨기로 모아 보세요"); return; }
  pickTeam("⚡ 빠른 배틀에 낼 3마리 고르기", async team => {
    try {
      const r = await api.quickJoin(team);
      localStorage.setItem("quickOn", "1");
      statusFast = true;
      if (r.on) { toast("⚡ 빠른 배틀을 켰어요. 켠 사람이 있으면 바로 잡혀요", 3500); openArena(); }
      quickCheck(r);
      render();
    } catch (err) { toast(errText(err)); }
  });
}

async function stopQuick() {
  try { await api.quickLeave(); } catch (err) { toast(errText(err)); return; }
  localStorage.removeItem("quickOn");
  quickState = null;
  toast("빠른 배틀을 껐어요");
  renderQuickBox(); render();
}

function renderQuickBox() {
  const box = document.getElementById("qBox");
  if (!box) return;
  const q = quickState || {};
  if (quickWanted()) {
    const sec = q.since ? Math.max(0, Math.floor((now() - Date.parse(q.since)) / 1000)) : 0;
    box.className = "quick on";
    box.innerHTML = `<div><b>⚡ 빠른 배틀 상대 찾는 중…</b> <span class="sub small">${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}</span>
        <div class="sub small">${q.busy ? "진행 중인 배틀이 끝나면 이어서 찾아요" : q.waiting ? `지금 ${q.waiting}명이 기다리는 중` : "빠른 배틀을 켠 다른 사람을 기다리는 중이에요. 앱을 켜 두세요"}</div></div>
      <button class="btn gray sm" id="qStop">끄기</button>`;
    $("qStop").onclick = stopQuick;
  } else {
    box.className = "quick";
    box.innerHTML = `<div><b>⚡ 빠른 배틀</b><div class="sub small">켠 사람끼리 레이팅이 비슷한 순서로 자동 매칭! 수락 없이 바로 시작해요 (파이트권 1장)</div></div>
      <button class="btn crimson sm" id="qGo">켜기</button>`;
    $("qGo").onclick = startQuick;
  }
}

// ---------- 자동 배틀 (켜 두면 누가 도전해도 수락 없이 바로 배틀) ----------
async function renderAutoBox() {
  const box = document.getElementById("aBox");
  if (!box) return;
  let a;
  try { a = await api.myAuto(); } catch { box.innerHTML = ""; return; }
  if (!box.isConnected) return;
  const team = (a.team || []).map(m => `${typeBadge(m.type)}${esc(m.name)}${(m.star || 1) > 1 ? `<span class="auto-st">${m.star}★</span>` : ""}`).join(" · ");
  box.className = "quick auto" + (a.on ? " on" : "");
  box.innerHTML = `<div><b>🤖 자동 배틀 ${a.on ? "<span class='auto-on'>ON</span>" : "<span class='sub'>OFF</span>"}</b>
      <div class="sub small">${a.on ? "누가 도전하면 수락 없이 바로 배틀! 쓰러지면 상성이 유리한 몬스터가 자동으로 나가요" : "켜 두면 도전 신청을 수락하지 않아도 등록한 3마리로 자동 배틀 (파이트권 1장)"}</div>
      ${team ? `<div class="small auto-team">${team}</div>` : ""}</div>
    <span class="auto-btns">${team ? `<button class="btn gray sm" id="aTeam">3마리 바꾸기</button>` : ""}
      <button class="btn ${a.on ? "gray" : "crimson"} sm" id="aTog">${a.on ? "끄기" : "켜기"}</button></span>`;
  const pick = on => pickTeam("🤖 자동 배틀에 낼 3마리 등록", async t => {
    try { await api.setAuto(on, t); toast(on ? "🤖 자동 배틀을 켰어요!" : "3마리를 바꿨어요"); openArena(); }
    catch (err) { toast(errText(err)); }
  }, "첫 몬스터는 도전자의 첫 몬스터에게 상성이 가장 유리한 것으로, 쓰러지면 남은 몬스터 중 상성이 유리한 것으로 자동으로 나가요.", true);
  $("aTog").onclick = async () => {
    if (!a.on && !(a.team || []).length) return pick(true);
    try { const r = await api.setAuto(!a.on); toast(r.on ? "🤖 자동 배틀을 켰어요!" : "자동 배틀을 껐어요"); renderAutoBox(); }
    catch (err) { toast(errText(err)); if (!a.on) pick(true); }
  };
  if ($("aTeam")) $("aTeam").onclick = () => pick(a.on);
}

function showChallengePopup(c) {
  openModal(`<div class="dlg">
    <h2>⚔️ 배틀 신청!</h2>
    <p><b>${esc(c.from)}</b>${ratingTag(c.from_rating)}<span id="pcPres">${presenceOf(c.from_id)}</span>님이 배틀을 신청했어요.<br><span class="sub">10분 안에 수락하지 않으면 사라져요. 수락하면 양쪽 모두 파이트권 1장을 써요.</span></p>
    <p class="small">${rewardPreview(me.rating, c.from_rating)}</p>
    <button class="btn crimson" id="pcOk">수락하고 3마리 고르기</button>
    <button class="btn gray" id="pcNo">거절</button>
    <button class="btn gray" data-close>나중에</button></div>`);
  $("pcOk").onclick = () => acceptChallenge(c);
  refreshPresence().then(() => { if ($("pcPres")) $("pcPres").innerHTML = presenceOf(c.from_id); });
  $("pcNo").onclick = async () => {
    try { await api.respond(c.id, false); toast("거절했어요"); closeModal(); refreshStatus(); }
    catch (err) { toast(errText(err)); }
  };
}

function showLivePopup(lv) {
  openModal(`<div class="dlg">
    <h2>⚔️ 배틀 진행 중!</h2>
    <p><b>${esc(lv.vs)}</b>님과의 배틀이 시작됐어요.${lv.my_turn ? "<br><b style='color:#ffd54f'>내 몬스터가 쓰러졌어요. 다음 몬스터를 골라 주세요!</b>" : ""}
    <br><span class="sub small">시간 안에 안 고르면 상성이 가장 좋은 몬스터가 자동으로 나가요.</span></p>
    <button class="btn crimson" id="lvGo">배틀 보러 가기</button>
    <button class="btn gray" data-close>나중에</button></div>`);
  $("lvGo").onclick = () => playBattle(lv.id, lv.vs);
}

function showAutoResultPopup(r) {
  openModal(`<div class="dlg">
    <h2>🤖 자동 배틀 결과</h2>
    <p><b>${esc(r.vs)}</b>님이 자동 배틀을 걸어왔어요. 등록한 3마리가 <b>${r.won ? "이겼어요! 🎉" : "졌어요 😢"}</b></p>
    ${r.rating != null ? `<p>내 레이팅 <b>${r.rating}</b> ${deltaTag(r.delta)} ${rewardTag(r.reward)}</p>` : ""}
    <button class="btn crimson" id="arView">배틀 다시 보기</button>
    <button class="btn gray" data-close>확인</button></div>`);
  $("arView").onclick = () => playBattle(r.id, r.vs);
}

function showResultPopup(r) {
  const done = r.status === "done";
  openModal(`<div class="dlg">
    <h2>${done ? "⚔️ 배틀 결과가 나왔어요" : "배틀 신청 거절"}</h2>
    <p><b>${esc(r.vs)}</b>님이 ${done ? "도전을 수락했어요!" : "도전을 거절했어요. 파이트권은 쓰지 않았어요."}</p>
    ${done && r.rating != null ? `<p>내 레이팅 <b>${r.rating}</b> ${deltaTag(r.delta)} ${rewardTag(r.reward)}</p>` : ""}
    ${done ? `<button class="btn crimson" id="rpView">배틀 보기</button>` : ""}
    <button class="btn gray" id="rpOk">${done ? "결과만 확인" : "확인"}</button></div>`);
  if (done) $("rpView").onclick = () => playBattle(r.id, r.vs);
  $("rpOk").onclick = () => {
    if (done) toast(r.won ? `🎉 ${r.vs}님에게 이겼어요!` : `😢 ${r.vs}님에게 졌어요`, 3500);
    closeModal();
  };
}

// ---------- 도감 ----------
let dexCache = null;
async function loadDex(force) {
  if (!dexCache || force) dexCache = await api.monsters();
  return dexCache;
}

// 강화(별): 서버 star_mult 와 같은 배율. 배틀에서는 스탯 × 배율(소수점 버림)
const STAR_MULT = { 1: 1, 2: 1.2, 3: 1.3, 4: 1.4, 5: 2 };
const STAR_PROB = { 2: "5%", 3: "3%", 4: "1%", 5: "0.1%" };
const starTag = s => `<span class="stars s${s || 1}">${"★".repeat(s || 1)}</span>`;
const boosted = (m, k) => Math.floor(m[k] * (STAR_MULT[m.star || 1] || 1) + 1e-9);

function statBars(m) {
  const up = (m.star || 1) > 1;
  return `<div class="sbars">${STAT_NAMES.map(([k, n, c]) => {
    const v = boosted(m, k);
    return `<div class="sbar"><span>${n}</span><i><b style="width:${Math.min(v / 10, 100)}%;background:${c}"></b></i><em${up ? ' class="up"' : ""}>${v}</em></div>`;
  }).join("")}</div>`;
}

async function openDex() {
  const body = openModal(`<h2>📖 내 도감</h2><div class="empty">불러오는 중…</div>`);
  let mons;
  try { mons = await loadDex(true); } catch (err) { body.innerHTML = `<h2>📖 내 도감</h2><div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  body.innerHTML = `<h2>📖 내 도감 <span class="sub">${mons.length}/${MAX_MONSTERS}</span></h2>
    <div class="row" style="margin-bottom:12px">
      <button class="btn purple" id="dxNew" ${mons.length >= MAX_MONSTERS ? "disabled" : ""}>＋ 새 몬스터 만들기</button>
      <button class="btn gray" id="dxChart">상성표</button>
    </div>
    <button class="btn gacha wide" id="dxGacha" style="margin-bottom:12px">🎰 가챠 · 강화권${gameStatus?.gacha != null ? ` (가챠권 ${gameStatus.gacha}장)` : ""}</button>
    ${mons.length < 3 ? `<p class="hint">배틀하려면 몬스터가 3마리 이상 있어야 해요.</p>` : ""}
    <div class="dex" id="dxList"></div>`;
  $("dxNew").onclick = () => openCreate();
  $("dxChart").onclick = () => openChart(openDex);
  $("dxGacha").onclick = () => openGacha();
  const list = $("dxList");
  if (!mons.length) list.innerHTML = `<div class="empty">아직 몬스터가 없어요.<br>첫 몬스터를 만들어 보세요!</div>`;
  for (const m of mons) {
    const card = document.createElement("div");
    card.className = "mcard";
    card.innerHTML = `<canvas></canvas><div class="mname">${esc(m.name)}</div>${starTag(m.star)}
      <div class="mtype">${typeBadge(m.type)} ${esc(typeName(m.type))}</div>${statBars(m)}`;
    if ((m.star || 1) > 1) card.classList.add("star" + m.star);
    list.appendChild(card);
    monIcon(card.querySelector("canvas"), m.type);
    card.onclick = () => openMonster(m);
  }
}

// ---------- 가챠 ----------
async function openGacha() {
  const body = openModal(`<h2>🎰 가챠</h2><div class="empty">불러오는 중…</div>`);
  let w;
  try { w = await api.wallet(); } catch (err) { body.innerHTML = `<h2>🎰 가챠</h2><div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  const draw = (results) => {
    const enh = w.enh || {};
    const all = Math.min(w.gacha, 100);
    body.innerHTML = `<h2>🎰 가챠</h2>
      <div class="wallet-big"><div><span>🎟️</span><b>${w.gacha}</b>가챠권</div>
        ${[2, 3, 4, 5].map(s => `<div>${starTag(s)}<b>${enh[s] || 0}</b>${s}성 강화권</div>`).join("")}
        <div><span>🔥</span><b>${w.combo || 0}</b>콤보권${w.combo ? `<button class="btn combo sm" id="gcCombo" style="margin-top:4px">쓰기</button>` : ""}</div></div>
      ${results ? `<div class="gres">${results.map((s, i) => `<div class="gcell ${s > 1 ? "s" + s : s === 1 ? "combo" : "miss"}" style="animation-delay:${Math.min(i, 30) * 60}ms">${s > 1 ? starTag(s) : s === 1 ? "🔥콤보" : "꽝"}</div>`).join("")}</div>
        <p class="center-t small">${results.some(s => s) ? `🎉 ${[5, 4, 3, 2, 1].filter(s => results.includes(s)).map(s => `${s === 1 ? "🔥콤보권" : s + "성"} ${results.filter(x => x === s).length}장`).join(" · ")} 획득!` : "아쉽게도 모두 꽝…"}</p>` : ""}
      <div class="row" style="margin:10px 0">
        <button class="btn gacha" data-n="1" ${w.gacha < 1 ? "disabled" : ""}>1번 뽑기</button>
        <button class="btn gacha" data-n="10" ${w.gacha < 10 ? "disabled" : ""}>10번 뽑기</button>
        <button class="btn gray" data-n="${all}" ${all < 2 ? "disabled" : ""}>${all > 1 ? `${all}번 한꺼번에` : "한꺼번에"}</button>
      </div>
      <div class="note small"><b>확률</b> · 2성 ${STAR_PROB[2]} · 3성 ${STAR_PROB[3]} · 4성 ${STAR_PROB[4]} · 5성 ${STAR_PROB[5]} · 🔥콤보권 10% · 나머지 꽝<br>
        <b>🔥 콤보권</b> · 쓰면 1시간 동안 집중깨기 1번 = 10회 (콤보 중에 또 쓰면 1시간 연장)<br>
        <b>강화 배율</b> · 2성 ×1.2 · 3성 ×1.3 · 4성 ×1.4 · 5성 ×2 (모든 스탯)<br>
        강화권은 도감에서 몬스터를 눌러 써요. 되돌릴 수 없고, 놓아주면 강화도 사라져요.<br>
        가챠권은 집중요괴가 1레벨 오를 때마다(집중깨기 100회마다) 5% 확률로 얻어요.</div>
      <button class="btn gs wide" id="gcGs" style="margin-bottom:8px">🏪 GS25에서 가챠권 사기 (햇반 1개 → 50장)</button>
      <button class="btn gray wide" id="gcBack">← 도감으로</button>`;
    $("gcBack").onclick = () => openDex();
    if ($("gcCombo")) $("gcCombo").onclick = async () => { await useComboTicket(); try { w = await api.wallet(); } catch {} draw(results); };
    $("gcGs").onclick = () => openGS25(openGacha);
    body.querySelectorAll("[data-n]").forEach(b => b.onclick = async () => {
      const n = +b.dataset.n;
      if (n < 1) return;
      body.querySelectorAll("[data-n]").forEach(x => x.disabled = true);
      try {
        const r = await api.gachaPull(n);
        w = r.wallet;
        if (gameStatus) { gameStatus.gacha = w.gacha; gameStatus.combo = w.combo || 0; }
        const best = Math.max(...r.results);
        if (best >= 4 && navigator.vibrate) navigator.vibrate([100, 50, 100, 50, 300]);
        if (best === 5) toast("🌟🌟 5성 강화권 당첨!! 🌟🌟", 5000);
        draw(r.results); render();
      } catch (err) { toast(errText(err)); draw(results); }
    });
  };
  draw(null);
}

// 친구 도감: 이름 · 타입 · 별만 (스탯은 비공개)
async function openFriendDex(uid, nick, back) {
  const body = openModal(`<h2>📖 ${esc(nick)}님의 도감</h2><div class="empty">불러오는 중…</div>`);
  let mons;
  try { mons = await api.friendMonsters(uid); }
  catch (err) { body.innerHTML = `<h2>📖 ${esc(nick)}님의 도감</h2><div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  body.innerHTML = `<h2>📖 ${esc(nick)}님의 도감 <span class="sub">${mons.length}마리</span></h2>
    <p class="sub small">🔒 몬스터 스탯은 비공개예요. 이름 · 타입 · 강화 별만 보여요.</p>
    <div class="dex" id="fdList"></div>
    ${back ? `<button class="btn gray wide" id="fdBack" style="margin-top:12px">← 돌아가기</button>` : ""}`;
  if (back) $("fdBack").onclick = back;
  const list = $("fdList");
  if (!mons.length) list.innerHTML = `<div class="empty">아직 몬스터가 없어요</div>`;
  for (const m of mons) {
    const card = document.createElement("div");
    card.className = "mcard" + ((m.star || 1) > 1 ? " star" + m.star : "");
    card.innerHTML = `<canvas></canvas><div class="mname">${esc(m.name)}</div>${starTag(m.star)}
      <div class="mtype">${typeBadge(m.type)} ${esc(typeName(m.type))}</div>
      <div class="sub small" style="margin-top:6px">🔒 스탯 비공개</div>`;
    list.appendChild(card);
    monIcon(card.querySelector("canvas"), m.type);
  }
}

function typeLine(label, arr) {
  return `<div class="tline"><span class="sub small">${label}</span> ${arr.length
    ? arr.map(t => `<span class="tchip">${typeBadge(t)}${esc(MON_TYPES[t])}</span>`).join("") : "<span class='sub small'>없음</span>"}</div>`;
}

function openMonster(m) {
  const star = m.star || 1;
  openModal(`<h2>${esc(m.name)} ${starTag(star)}</h2>
    <canvas class="mon-big" id="mbCv"></canvas>
    <div class="mtype center-t">${typeBadge(m.type, true)} <b>${esc(MON_TYPES[m.type])}</b> <span class="sub">(${TYPE_KIND[m.type]} 타입)</span></div>
    ${statBars(m)}
    ${star > 1 ? `<p class="sub small center-t">${star}성 강화: 처음 스탯(공${m.atk} 방${m.def} 기${m.tec} 폭${m.rage}) × ${STAR_MULT[star]}</p>` : ""}
    <div class="enh" id="mbEnh"></div>
    ${typeLine("내 기술이 잘 통함 →", strongVs(m.type))}
    ${typeLine("이 타입에게 약함 ←", weakTo(m.type))}
    <div class="row" style="margin-top:14px">
      <button class="btn gray" id="mbBack">도감으로</button>
      <button class="btn red" id="mbDel">놓아주기(삭제)</button>
    </div>`);
  monIcon($("mbCv"), m.type);
  $("mbBack").onclick = () => openDex();
  // 강화: 지금보다 높은 별의 강화권만
  api.wallet().then(w => {
    const el = $("mbEnh");
    if (!el || !w || !w.enh) return;
    const opts = [2, 3, 4, 5].filter(s => s > star);
    if (!opts.length) { el.innerHTML = `<div class="sub small center-t">최고 등급(5성)이에요!</div>`; return; }
    el.innerHTML = `<div class="sub small">⭐ 강화 (되돌릴 수 없어요)</div>` + opts.map(s =>
      `<button class="btn ${w.enh[s] > 0 ? "gacha" : "gray"} sm" data-s="${s}" ${w.enh[s] > 0 ? "" : "disabled"}>${starTag(s)} ×${STAR_MULT[s]} (${w.enh[s]}장)</button>`).join("");
    el.querySelectorAll("[data-s]").forEach(b => b.onclick = async () => {
      const s = +b.dataset.s;
      if (!confirm(`${m.name}에게 ${s}성 강화권을 쓸까요?\n스탯 ×${STAR_MULT[s]}\n\n⚠️ 되돌릴 수 없고, 나중에 놓아주면 강화도 같이 사라져요.`)) return;
      try {
        await api.enhance(m.id, s);
        toast(`✨ ${m.name}이(가) ${s}성이 됐어요!`, 3500);
        dexCache = null;
        const mons = await loadDex(true);
        openMonster(mons.find(x => x.id === m.id) || { ...m, star: s });
      } catch (err) { toast(errText(err)); }
    });
  }, () => {});
  $("mbDel").onclick = async () => {
    if (!confirm(`${m.name}을(를) 도감에서 삭제할까요? (지난 배틀 기록은 남아요)${star > 1 ? `\n\n⚠️ ${star}성 강화도 같이 사라져요!` : ""}`)) return;
    try { await api.deleteMonster(m.id); dexCache = null; toast("삭제했어요"); openDex(); refreshStatus(); }
    catch (err) { toast(errText(err)); }
  };
}

function openChart(back) {
  openModal(`<h2>상성표</h2>
    <p class="sub small">타입 기술과 폭주기에만 상성이 적용돼요. 2배 = 효과가 굉장함, 0.5배 = 별로, 0배 = 효과 없음</p>
    <div class="chart-list">${MON_TYPES.map((n, t) => {
      const half = [...Array(18).keys()].filter(d => typeMult(t, d) === 1);
      const zero = [...Array(18).keys()].filter(d => typeMult(t, d) === 0);
      return `<div class="crow"><div class="cname">${typeBadge(t)} <b>${esc(n)}</b> <span class="sub small">${TYPE_KIND[t]}</span></div>
        <div class="small">⚔️ 2배: ${strongVs(t).map(d => esc(MON_TYPES[d])).join(", ") || "-"}</div>
        <div class="small sub">0.5배: ${half.map(d => esc(MON_TYPES[d])).join(", ") || "-"}${zero.length ? ` · 0배: ${zero.map(d => esc(MON_TYPES[d])).join(", ")}` : ""}</div>
        <div class="small" style="color:#ef9a9a">🛡 약점: ${weakTo(t).map(a => esc(MON_TYPES[a])).join(", ") || "-"}</div></div>`;
    }).join("")}</div>
    ${back ? `<button class="btn gray wide" id="chBack" style="margin-top:12px">돌아가기</button>` : ""}`);
  if (back) $("chBack").onclick = back;
}

function openCreate() {
  const st = { type: null, atk: 250, def: 250, tec: 250, rage: 250 };
  openModal(`<h2>새 몬스터 만들기</h2>
    <h3 class="step">1. 타입(학과) 고르기</h3>
    <div class="tgrid" id="crTypes">${MON_TYPES.map((n, t) =>
      `<button class="tbtn" data-t="${t}" style="--tc:${TYPE_COLOR[t]}">${typeBadge(t)}<span>${esc(n)}</span><em>${TYPE_KIND[t]}</em></button>`).join("")}</div>
    <div id="crInfo" class="crinfo sub small">타입을 고르면 상성이 보여요</div>
    <h3 class="step">2. 스탯 배분 <span class="sub small">(합계 1000)</span></h3>
    <canvas class="mon-big" id="crCv"></canvas>
    <div id="crStats"></div>
    <div class="left" id="crLeft"></div>
    <div class="row" style="margin:6px 0 4px">
      <button class="btn gray sm" id="crEven">250씩 균형</button>
      <button class="btn gray sm" id="crZero">모두 0으로</button>
    </div>
    <p class="sub small stat-help">공격: 모든 공격의 데미지 · 방어: 받는 데미지 감소 · 기술: 타입 기술 위력(상성 적용) · 폭주: 행동 속도(더 자주 공격)</p>
    <h3 class="step">3. 이름 짓기</h3>
    <input class="field" id="crName" maxlength="12" placeholder="몬스터 이름 (12자까지)">
    <button class="btn purple wide" id="crGo" style="margin-top:8px">도감에 등록</button>
    <button class="btn gray wide" id="crBack" style="margin-top:8px">취소</button>`);
  const cv = $("crCv");
  cv.classList.add("hidden");
  const stats = $("crStats");
  stats.innerHTML = STAT_NAMES.map(([k, n, c]) => `<div class="srow">
    <span style="color:${c}">${n}</span>
    <input type="range" min="0" max="1000" step="10" data-k="${k}" style="accent-color:${c}">
    <input type="number" min="0" max="1000" step="10" class="snum" data-k="${k}"></div>`).join("");
  const sum = () => st.atk + st.def + st.tec + st.rage;
  const sync = () => {
    for (const el of stats.querySelectorAll("input")) el.value = st[el.dataset.k];
    const left = 1000 - sum();
    $("crLeft").innerHTML = left === 0 ? `<span style="color:#81c784">✔ 1000포인트 배분 완료</span>`
      : `남은 포인트 <b style="color:#ffb74d">${left}</b>`;
    $("crGo").disabled = !(st.type !== null && left === 0 && $("crName").value.trim());
  };
  stats.addEventListener("input", e => {
    const k = e.target.dataset.k; if (!k) return;
    let v = Math.max(0, Math.min(1000, Math.round(+e.target.value || 0)));
    v = Math.min(v, st[k] + (1000 - sum()));          // 남은 포인트를 넘지 않게
    st[k] = v; sync();
  });
  $("crTypes").addEventListener("click", e => {
    const b = e.target.closest(".tbtn"); if (!b) return;
    st.type = +b.dataset.t;
    for (const x of $("crTypes").children) x.classList.toggle("on", x === b);
    $("crInfo").innerHTML = `<b>${esc(MON_TYPES[st.type])}</b> (${TYPE_KIND[st.type]})` +
      typeLine("잘 통함 →", strongVs(st.type)) + typeLine("약함 ←", weakTo(st.type));
    cv.classList.remove("hidden");
    monIcon(cv, st.type);
    sync();
  });
  $("crEven").onclick = () => { Object.assign(st, { atk: 250, def: 250, tec: 250, rage: 250 }); sync(); };
  $("crZero").onclick = () => { Object.assign(st, { atk: 0, def: 0, tec: 0, rage: 0 }); sync(); };
  $("crName").addEventListener("input", sync);
  $("crBack").onclick = () => openDex();
  $("crGo").onclick = async () => {
    $("crGo").disabled = true;
    try {
      await api.createMonster({ ...st, name: $("crName").value.trim() });
      dexCache = null;
      toast("도감에 등록했어요!");
      openDex(); refreshStatus();
    } catch (err) { toast(errText(err)); sync(); }
  };
  sync();
}

// 배틀에 낼 3마리 고르기 (누른 순서 = 나가는 순서)
async function pickTeam(title, onPick, note = "", auto = false) {
  const body = openModal(`<h2>${esc(title)}</h2><div class="empty">불러오는 중…</div>`);
  const mons = await loadDex(true).catch(() => []);
  if (!body.isConnected) return;
  if (mons.length < 3) {
    body.innerHTML = `<h2>${esc(title)}</h2><div class="empty">도감에 몬스터가 3마리 이상 있어야 배틀할 수 있어요.<br>(지금 ${mons.length}마리)</div>
      <button class="btn purple wide" id="ptNew">몬스터 만들러 가기</button>`;
    $("ptNew").onclick = () => openCreate();
    return;
  }
  const sel = [];
  body.innerHTML = `<h2>${esc(title)}</h2>
    ${note ? `<p class="small reward-note">${note}</p>` : ""}
    <p class="sub small">3마리를 고르세요. ${auto ? "나가는 순서는 상성에 따라 자동으로 정해져요." : "<b>1번으로 고른 몬스터가 먼저 나가요.</b> 쓰러지면 남은 몬스터 중에서 다음 몬스터를 직접 골라요."}</p>
    <div class="dex" id="ptList"></div>
    <button class="btn crimson wide" id="ptGo" disabled style="margin-top:12px">이 3마리로 결정</button>`;
  const cards = [];
  for (const m of mons) {
    const card = document.createElement("div");
    card.className = "mcard";
    card.innerHTML = `<span class="pick hidden"></span><canvas></canvas><div class="mname">${esc(m.name)}</div>${starTag(m.star)}
      <div class="mtype">${typeBadge(m.type)} ${esc(typeName(m.type))}</div>${statBars(m)}`;
    $("ptList").appendChild(card);
    monIcon(card.querySelector("canvas"), m.type);
    cards.push([m, card]);
    card.onclick = () => {
      const i = sel.indexOf(m.id);
      if (i >= 0) sel.splice(i, 1); else if (sel.length < 3) sel.push(m.id);
      for (const [mm, cc] of cards) {
        const k = sel.indexOf(mm.id);
        cc.classList.toggle("on", k >= 0);
        const p = cc.querySelector(".pick");
        p.classList.toggle("hidden", k < 0); p.textContent = k + 1;
      }
      $("ptGo").disabled = sel.length !== 3;
    };
  }
  $("ptGo").onclick = async () => { $("ptGo").disabled = true; await onPick([...sel]); if ($("ptGo")) $("ptGo").disabled = false; };
}

// ---------- 배틀 · 랭킹 ----------
async function acceptChallenge(c) {
  pickTeam(`${c.from}님과 배틀! 내 3마리 고르기`, async team => {
    try {
      const id = await api.respond(c.id, true, team);
      refreshStatus();
      playBattle(id, c.from);
    } catch (err) { toast(errText(err)); }
  }, rewardPreview(me.rating, c.from_rating));
}

async function challengeUser(u) {
  if (u.is_me) return;
  if (gameStatus && gameStatus.tickets < 1) { toast("파이트권이 없어요. 공부하거나 집중깨기로 모아 보세요"); return; }
  if (u.can_fight === false) { toast(`${u.nickname}님은 파이트권이 없어서 도전할 수 없어요`); return; }
  if (u.monsters !== undefined && u.monsters < 3) { toast(`${u.nickname}님 도감에 몬스터가 3마리 미만이에요`); return; }
  const left = u.auto ? await api.autoLeft(u.id).catch(() => null) : null;
  pickTeam(`${u.nickname}님에게 도전! 내 3마리 고르기`, async team => {
    try {
      const id = await api.challenge(u.id, team);
      const st = await api.status().catch(() => null);
      if (st && (st.live || []).some(x => x.id === id)) {      // 상대가 자동 배틀 켜 둠 → 바로 시작
        toast(`🤖 ${u.nickname}님은 자동 배틀 중! 바로 배틀을 시작해요`, 3500);
        playBattle(id, u.nickname);
        refreshStatus();
        return;
      }
      toast(u.auto && left === 0 ? `🤖 오늘 ${u.nickname}님과 자동 배틀 3번을 다 해서 일반 도전장으로 보냈어요. 10분 안에 수락하면 시작돼요`
        : `도전장을 보냈어요! ${u.nickname}님이 10분 안에 수락하면 배틀이 시작돼요`, 4500);
      refreshStatus();
      openArena();
    } catch (err) { toast(errText(err)); }
  }, (u.auto ? (left === 0 ? `🤖 오늘 <b>${esc(u.nickname)}</b>님과 자동 배틀 3번을 다 했어요. 일반 도전장(수락 대기)으로 보내져요.<br>`
      : `🤖 <b>${esc(u.nickname)}</b>님은 자동 배틀을 켜 뒀어요. 수락 없이 바로 시작해요!${left != null ? ` (오늘 남은 자동 배틀 <b>${left}</b>/3번)` : ""}<br>`) : "")
    + rewardPreview(me.rating, u.rating));
}

async function sendFriendReq(u, btn) {
  try {
    const r = await api.friendRequest(u.id);
    toast(r === "friends" ? `${u.nickname}님과 친구가 됐어요!` : r === "already" ? "이미 친구예요" : "친구 신청을 보냈어요");
    if (btn) { btn.textContent = r === "sent" ? "신청됨" : "친구"; btn.disabled = true; }
    if (r === "friends") refreshSummary().catch(() => {});
  } catch (err) { toast(errText(err)); }
}

async function openArena() {
  const body = openModal(`<h2>⚔️ 배틀 · 랭킹</h2><div class="empty">불러오는 중…</div>`);
  let st, rank, mine;
  let w;
  try { [st, rank, mine, w] = await Promise.all([api.status(), api.ranking(), api.recentBattles(me.id), api.wallet().catch(() => null)]); }
  catch (err) { body.innerHTML = `<h2>⚔️ 배틀 · 랭킹</h2><div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  if (w) { st.rice = w.rice; st.hetban = w.hetban; st.gacha = w.gacha; st.combo = w.combo || 0; }
  gameStatus = st; render();
  rememberPresence(rank);
  body.innerHTML = `<h2>⚔️ 배틀 · 랭킹</h2>
    <div class="arena-top">🎫 파이트권 ${tixHtml(st.tickets)} · 📖 도감 <b>${st.monsters}</b>마리
      ${w ? `<div class="wallet">🌾 쌀 <b>${w.rice}</b> · 🍚 햇반 <b>${w.hetban}</b>
        <button class="btn teal sm" id="arEx">🏪 교환소</button><button class="btn gs sm" id="arGs">🏪 GS25</button></div>` : ""}
      ${st.monsters < 3 ? `<div class="hint">배틀하려면 도감에 3마리 이상 필요해요</div>` : ""}</div>
    <div id="qBox"></div>
    <div id="aBox"></div>
    <div id="arIn"></div>
    <div class="tabs rtabs" id="arTabs"><button class="on" data-r="battle">🏆 배틀 랭킹</button><button data-r="rich">💰 부자 랭킹</button></div>
    <div class="sub small" id="arRankHint" style="margin-bottom:6px">레이팅 순 · 이름을 누르면 프로필</div>
    <div class="rank" id="arRank"></div>
    <div class="rank hidden" id="arRich"></div>
    <h3 class="step">📜 내 배틀 기록</h3>
    <div id="arMine"></div>`;
  renderQuickBox();
  renderAutoBox();
  // 받은 신청 / 보낸 신청 / 친구 신청
  const inbox = $("arIn");
  for (const c of st.incoming) {
    const d = document.createElement("div"); d.className = "inbox";
    d.innerHTML = `<span>⚔️ <b>${esc(c.from)}</b>${ratingTag(c.from_rating)}님의 도전!${presenceOf(c.from_id)} <span class="sub small">${ago(c.at)}</span></span>
      <span><button class="btn crimson sm">수락</button><button class="btn gray sm">거절</button></span>`;
    const [ok, no] = d.querySelectorAll("button");
    ok.onclick = () => acceptChallenge(c);
    no.onclick = async () => { try { await api.respond(c.id, false); toast("거절했어요"); openArena(); refreshStatus(); } catch (err) { toast(errText(err)); } };
    inbox.appendChild(d);
  }
  for (const c of st.outgoing) {
    const d = document.createElement("div"); d.className = "inbox";
    d.innerHTML = `<span>⏳ <b>${esc(c.to)}</b>님의 수락 기다리는 중${presenceOf(c.to_id)} <span class="sub small">${ago(c.at)}</span></span>
      <span><button class="btn gray sm">취소</button></span>`;
    d.querySelector("button").onclick = async () => { try { await api.cancelChallenge(c.id); toast("도전을 취소했어요"); openArena(); } catch (err) { toast(errText(err)); } };
    inbox.appendChild(d);
  }
  for (const f of st.friend_reqs) {
    const d = document.createElement("div"); d.className = "inbox";
    d.innerHTML = `<span>👥 <b>${esc(f.nickname)}</b>${ratingTag(f.rating)}님의 친구 신청</span>
      <span><button class="btn teal sm">수락</button><button class="btn gray sm">거절</button></span>`;
    const [ok, no] = d.querySelectorAll("button");
    const answer = async yes => {
      try { await api.respondFriend(f.id, yes); toast(yes ? `${f.nickname}님과 친구가 됐어요!` : "거절했어요"); await refreshSummary(); openArena(); refreshStatus(); }
      catch (err) { toast(errText(err)); }
    };
    ok.onclick = () => answer(true); no.onclick = () => answer(false);
    inbox.appendChild(d);
  }
  // 랭킹
  const rk = $("arRank");
  rank.forEach((u, i) => {
    const d = document.createElement("div");
    d.className = "rrow" + (u.is_me ? " me" : "");
    const medal = ["🥇", "🥈", "🥉"][i] || `${i + 1}`;
    const fbtn = u.is_me ? "" : u.is_friend ? `<span class="tag">친구</span>`
      : u.req_got ? `<button class="btn teal sm" data-a="acc">친구 수락</button>`
      : u.req_sent ? `<span class="tag">신청됨</span>` : `<button class="btn gray sm" data-a="fr">＋친구</button>`;
    d.innerHTML = `<div class="rk">${medal}</div>
      <div class="rinfo" data-a="pf"><div class="rname">${esc(u.nickname)}${titleTag(u.title)}${ratingTag(u.rating, u.provisional)}${u.auto ? `<span class="auto-tag" title="자동 배틀: 수락 없이 바로 배틀">🤖자동</span>` : ""}${u.is_me ? " (나)" : ""}${u.is_me ? "" : presenceTag(u)}</div>
        <div class="sub small">${esc(u.bio || "")}</div></div>
      <div class="rwl"><b>${u.wins}</b>승 ${u.losses}패</div>
      <div class="ract">${u.is_me ? "" : `<button class="btn crimson sm" data-a="ch" ${u.can_fight ? "" : "disabled title='파이트권 없음'"}>⚔️</button>`}${fbtn}</div>`;
    d.onclick = e => {
      const a = e.target.closest("[data-a]")?.dataset.a;
      if (a === "ch") challengeUser(u);
      else if (a === "fr") sendFriendReq(u, e.target);
      else if (a === "acc") api.respondFriend(u.id, true).then(() => { toast(`${u.nickname}님과 친구가 됐어요!`); refreshSummary(); openArena(); refreshStatus(); }, err => toast(errText(err)));
      else openProfile(u);
    };
    rk.appendChild(d);
  });
  battleList($("arMine"), mine, me.nickname);
  if ($("arEx")) $("arEx").onclick = openExchange;
  if ($("arGs")) $("arGs").onclick = () => openGS25(openArena);
  // 배틀 랭킹 / 부자 랭킹 탭
  let richLoaded = false;
  $("arTabs").onclick = async e => {
    const r = e.target.closest("[data-r]")?.dataset.r;
    if (!r) return;
    for (const b of $("arTabs").children) b.classList.toggle("on", b.dataset.r === r);
    $("arRank").classList.toggle("hidden", r !== "battle");
    $("arRich").classList.toggle("hidden", r !== "rich");
    $("arRankHint").textContent = r === "battle" ? "레이팅 순 · 이름을 누르면 프로필"
      : "재산 순 (햇반 1개 = 쌀 10개, 파이트권은 안 셈) · 이름을 누르면 프로필";
    if (r === "rich" && !richLoaded) {
      richLoaded = true;
      const el = $("arRich");
      el.innerHTML = `<div class="empty small">불러오는 중…</div>`;
      try { renderRich(el, await api.richRanking()); }
      catch (err) { richLoaded = false; el.innerHTML = `<div class="empty small">${esc(errText(err))}</div>`; }
    }
  };
}

function renderRich(el, rows) {
  el.innerHTML = "";
  rows.forEach((u, i) => {
    const d = document.createElement("div");
    d.className = "rrow" + (u.is_me ? " me" : "");
    d.innerHTML = `<div class="rk">${["🥇", "🥈", "🥉"][i] || i + 1}</div>
      <div class="rinfo"><div class="rname">${esc(u.nickname)}${titleTag(u.title)}${ratingTag(u.rating, u.provisional)}${u.is_me ? " (나)" : presenceTag(u)}</div>
        <div class="sub small">🍚 햇반 ${u.hetban} · 🌾 쌀 ${u.rice}</div></div>
      <div class="rwl"><b>${Number(u.wealth).toLocaleString()}</b><div class="sub small">쌀 환산</div></div>`;
    d.onclick = () => openProfile(u);
    el.appendChild(d);
  });
}

// 교환소: 파이트권 10장 → 쌀 1개, 쌀 10개 → 햇반 1개
async function openExchange() {
  const body = openModal(`<h2>🏪 교환소</h2><div class="empty">불러오는 중…</div>`);
  let w;
  try { w = await api.wallet(); } catch (err) { body.innerHTML = `<h2>🏪 교환소</h2><div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  const draw = () => {
    const maxRice = Math.floor(Math.max(w.tickets, 0) / 10), maxHet = Math.floor(w.rice / 10);
    body.innerHTML = `<h2>🏪 교환소</h2>
      <div class="wallet-big"><div><span>🎫</span><b>${Math.max(w.tickets, 0)}</b>파이트권${w.tickets < 0 ? ` <span class="sub small">(빚 ${-w.tickets})</span>` : ""}</div><div><span>🌾</span><b>${w.rice}</b>쌀</div><div><span>🍚</span><b>${w.hetban}</b>햇반</div></div>
      <div class="exrow"><div><b>🎫 파이트권 10장 → 🌾 쌀 1개</b><div class="sub small">지금 최대 ${maxRice}개</div></div>
        <span><button class="btn teal sm" data-k="rice" data-n="1" ${maxRice < 1 ? "disabled" : ""}>1개</button><button class="btn gray sm" data-k="rice" data-n="${maxRice}" ${maxRice < 2 ? "disabled" : ""}>전부</button></span></div>
      <div class="exrow"><div><b>🌾 쌀 10개 → 🍚 햇반 1개</b><div class="sub small">지금 최대 ${maxHet}개</div></div>
        <span><button class="btn teal sm" data-k="hetban" data-n="1" ${maxHet < 1 ? "disabled" : ""}>1개</button><button class="btn gray sm" data-k="hetban" data-n="${maxHet}" ${maxHet < 2 ? "disabled" : ""}>전부</button></span></div>
      <p class="sub small">⚠️ 바꾼 쌀·햇반은 다시 파이트권으로 되돌릴 수 없어요. 부자 랭킹은 햇반·쌀로만 매겨요 (햇반 1개 = 쌀 10개).</p>
      <button class="btn gray wide" id="exBack">← 배틀 · 랭킹으로</button>`;
    body.querySelectorAll("[data-k]").forEach(b => b.onclick = async () => {
      const k = b.dataset.k, n = +b.dataset.n;
      const what = k === "rice" ? `파이트권 ${n * 10}장을 쌀 ${n}개로` : `쌀 ${n * 10}개를 햇반 ${n}개로`;
      if (!confirm(`${what} 바꿀까요? 되돌릴 수 없어요.`)) return;
      try {
        w = await api.exchange(k, n);
        toast(k === "rice" ? `🌾 쌀 ${n}개를 받았어요!` : `🍚 햇반 ${n}개를 받았어요!`);
        if (gameStatus) Object.assign(gameStatus, w);
        render(); draw();
      } catch (err) { toast(errText(err)); }
    });
    $("exBack").onclick = openArena;
  };
  draw();
}

// GS25 편의점: 햇반 1개 → 가챠권 50장 교환권
async function openGS25(back) {
  const head = `<div class="gs-head"><span class="gs-logo">GS25</span><span class="sub small">요괴마을점 · 24시간 영업</span></div>`;
  const body = openModal(`${head}<div class="empty">불러오는 중…</div>`);
  let w;
  try { w = await api.wallet(); } catch (err) { body.innerHTML = `${head}<div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  const draw = () => {
    const max = Math.min(w.hetban, 1000);
    body.innerHTML = `${head}
      <div class="wallet-big"><div><span>🍚</span><b>${w.hetban}</b>햇반</div><div><span>🎟️</span><b>${w.gacha ?? 0}</b>가챠권</div></div>
      <div class="exrow gs-item"><div><b>🎟️ 가챠권 50장 교환권</b><div class="sub small">🍚 햇반 1개 · 지금 최대 ${max}개</div></div>
        <span><button class="btn gs sm" data-n="1" ${max < 1 ? "disabled" : ""}>1개</button><button class="btn gray sm" data-n="${max}" ${max < 2 ? "disabled" : ""}>전부</button></span></div>
      <p class="sub small">⚠️ 바꾼 햇반은 돌려받을 수 없고, 부자 랭킹 재산도 그만큼 줄어요. 햇반은 교환소에서 쌀 10개로 만들 수 있어요.</p>
      <button class="btn gray wide" id="gsBack">← 돌아가기</button>`;
    body.querySelectorAll("[data-n]").forEach(b => b.onclick = async () => {
      const n = +b.dataset.n;
      if (n < 1 || !confirm(`햇반 ${n}개를 가챠권 ${n * 50}장으로 바꿀까요? 되돌릴 수 없어요.`)) return;
      try {
        w = await api.exchange("gacha", n);
        toast(`🎟️ 가챠권 ${n * 50}장을 받았어요!`);
        if (gameStatus) Object.assign(gameStatus, w);
        render(); draw();
      } catch (err) { toast(errText(err)); }
    });
    $("gsBack").onclick = () => back();
  };
  draw();
}

function battleList(el, rows, myName) {
  if (!rows.length) { el.innerHTML = `<div class="empty small">아직 배틀 기록이 없어요</div>`; return; }
  for (const b of rows) {
    const d = document.createElement("div"); d.className = "brow";
    d.innerHTML = `<span class="${b.won ? "win" : "lose"}">${b.won ? "승" : "패"}</span>
      <span>vs <b>${esc(b.opponent)}</b>${ratingTag(b.opp_rating)}${presenceOf(b.id)} ${deltaTag(b.delta)} ${rewardTag(b.reward)} <span class="sub small">${ago(b.at)}</span></span>
      ${b.mine ? `<button class="btn gray sm">다시 보기</button>` : ""}`;
    if (b.mine) d.querySelector("button").onclick = () => playBattle(b.battle_id, b.opponent);
    el.appendChild(d);
  }
}

async function openProfile(u) {
  const body = openModal(`<h2>👤 ${esc(u.nickname)}</h2><div class="empty">불러오는 중…</div>`);
  let rows, rank;
  try { [rows, rank] = await Promise.all([api.recentBattles(u.id), api.ranking()]); }
  catch (err) { body.innerHTML = `<h2>👤 ${esc(u.nickname)}</h2><div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  rememberPresence(rank);
  const r = rank.find(x => x.id === u.id) || u;
  const pos = rank.findIndex(x => x.id === u.id) + 1;
  const total = (+r.wins || 0) + (+r.losses || 0);
  body.innerHTML = `<h2>👤 ${esc(r.nickname)}${titleTag(r.title)}${ratingTag(r.rating, r.provisional)}${presenceTag(r)}</h2>
    <div class="pf-bio">${esc(r.bio || "자기소개가 없어요")}</div>
    <div class="sub small" id="pfRef" style="text-align:center;margin:-4px 0 8px"></div>
    <div class="pf-stat"><div><b>${r.rating ?? 1500}${r.provisional ? "?" : ""}</b><span>레이팅</span></div>
      <div><b>${r.wins || 0}승 ${r.losses || 0}패</b><span>전적</span></div>
      <div><b>${total ? Math.round(r.wins / total * 100) : 0}%</b><span>승률</span></div><div><b>${pos || "-"}</b><span>랭킹</span></div></div>
    ${r.provisional ? `<p class="sub small" style="text-align:center">레이팅 뒤의 ?는 아직 판 수가 적어 정확하지 않다는 뜻이에요</p>` : ""}
    ${r.is_me ? "" : `<div class="row" style="margin:10px 0">
      ${pos ? `<button class="btn crimson" id="pfCh" ${r.can_fight ? "" : "disabled"}>⚔️ 도전하기</button>`
            : `<div class="empty" style="flex:1;padding:8px">⛔ 배틀할 수 없는 사용자예요</div>`}
      ${r.is_friend ? "" : `<button class="btn teal" id="pfFr" ${r.req_sent ? "disabled" : ""}>${r.req_sent ? "신청됨" : r.req_got ? "친구 수락" : "＋ 친구 신청"}</button>`}</div>
      ${pos ? `<p class="small" style="text-align:center">${rewardPreview(me.rating, r.rating)}</p>` : ""}
      ${r.is_friend ? `<button class="btn purple wide" id="pfDex" style="margin-bottom:8px">📖 ${esc(r.nickname)}님의 도감 보기</button>` : ""}`}
    <h3 class="step">최근 배틀</h3><div id="pfList"></div>`;
  if (!r.is_me) {
    if ($("pfCh")) $("pfCh").onclick = () => challengeUser(r);
    if ($("pfDex")) $("pfDex").onclick = () => openFriendDex(r.id, r.nickname, () => openProfile(r));
    if ($("pfFr")) $("pfFr").onclick = e => r.req_got
      ? api.respondFriend(r.id, true).then(() => { toast("친구가 됐어요!"); refreshSummary(); openProfile(r); }, err => toast(errText(err)))
      : sendFriendReq(r, e.target);
  }
  battleList($("pfList"), rows, r.nickname);
  api.referralCount(r.id).then(n => { if ($("pfRef") && n) $("pfRef").textContent = `🎉 친구 추천 ${n}명`; }, () => {});
}

// 접속 상태 캐시 (랭킹·친구 목록에서 받아 둠) → 배틀장 곳곳에 온라인/최근 접속 표시
const presence = new Map();
let presenceAt = 0;
function rememberPresence(rows, all = true) {
  for (const u of rows || []) if (u && u.id) presence.set(u.id, u);
  if (all) presenceAt = Date.now();     // 랭킹(전체)을 받았을 때만 갱신 시각 기록
}
const presenceOf = id => presenceTag(presence.get(id));
// 오래됐으면 랭킹을 다시 받아 표시 갱신
async function refreshPresence(force) {
  if (!force && Date.now() - presenceAt < 20e3) return;
  try { rememberPresence(await api.ranking()); } catch { /* 다음에 */ }
}

let battleOpening = null;     // 배틀 화면을 불러오는 중인 배틀 id (중복으로 열지 않게)
async function playBattle(id, oppName) {
  if (battleLock && battleLock !== id) return;
  battleOpening = id;
  const body = openModal(`<h2>⚔️ 배틀</h2><div class="empty">불러오는 중…</div>`, { battle: true });
  let b;
  try { b = await api.battle(id); } catch (err) { battleOpening = null; body.innerHTML = `<div class="empty">${esc(errText(err))}</div>`; return; }
  battleOpening = null;
  if (!body.isConnected) return;
  // 진행 중인 배틀: 끝날 때까지 창 잠금
  const liveBattle = b.status !== "done";
  if (liveBattle) setBattleLock(id);
  const mySide = b.a === me.id ? 0 : b.b === me.id ? 1 : null;
  const names = mySide === 0 ? [me.nickname, oppName] : [oppName, me.nickname];
  const oppId = mySide === 0 ? b.b : b.a;
  const updPres = () => refreshPresence().then(() => { if ($("btPres")) $("btPres").innerHTML = presenceOf(oppId); });
  updPres();
  const presTimer = setInterval(() => { if (!document.getElementById("btPres")) clearInterval(presTimer); else updPres(); }, 20e3);
  body.innerHTML = `<h2>⚔️ ${esc(names[0])} vs ${esc(names[1])}<span id="btPres">${presenceOf(oppId)}</span></h2>
    <canvas class="arena" id="btCv" data-bid="${id}"></canvas>
    <div class="bmsg" id="btMsg"></div>
    <div id="btChoose" class="choose hidden"></div>
    <div class="row"><button class="btn gray" id="btFast">⏩ 2배속</button><button class="btn gray" id="btSkip">${b.status === "done" ? "결과 바로 보기" : "건너뛰기"}</button></div>
    ${liveBattle ? `<p class="sub small center-t" id="btLockNote">🔒 배틀이 끝나면 자동으로 나가요</p>` : ""}
    <div id="btTeams" class="bteams hidden"></div>`;
  const cv = $("btCv");
  const alive = () => cv.isConnected;
  let polling = false, chooserFor = -1, countdown = null;

  const showTeams = () => {
    $("btChoose").classList.add("hidden");
    $("btFast").classList.add("hidden");
    $("btSkip").textContent = "닫기";
    $("btSkip").onclick = () => closeModal(true);
    if (liveBattle) {
      // 끝난 배틀: 잠금 풀고 결과를 잠깐 보여 준 뒤 자동으로 나가기
      if (battleLock === id) setBattleLock(null);
      let left = 10;
      const note = $("btLockNote");
      const upd = () => {
        if (!alive()) return clearInterval(exitTimer);
        if (note) note.textContent = `${left}초 후 자동으로 나가요`;
        $("btSkip").textContent = `나가기 (${left})`;
        if (left-- <= 0) { clearInterval(exitTimer); closeModal(true); }
      };
      const exitTimer = setInterval(upd, 1000); upd();
    }
    const tm = $("btTeams");
    tm.classList.remove("hidden");
    const rt = [[b.a_rating, b.a_delta, b.a_reward], [b.b_rating, b.b_delta, b.b_reward]];
    // 스탯은 내 몬스터만 (상대 스탯은 서버가 보내지 않음)
    tm.innerHTML = [0, 1].map(s => `<div><div class="sub small">${esc(names[s])}의 팀 ${b.winner === s ? "🏆" : ""}</div>
      ${rt[s][0] != null ? `<div class="small">레이팅 ${rt[s][0]} ${deltaTag(rt[s][1])} ${s === mySide ? rewardTag(rt[s][2]) : ""}</div>` : ""}
      ${(s ? b.b_team : b.a_team).map(m => `<div class="tm">${typeBadge(m.type)} <b>${esc(m.name)}</b> ${starTag(m.star)}
        ${m.atk != null ? `<span class="sub small">공${m.atk} 방${m.def} 기${m.tec} 폭${m.rage}</span>` : `<span class="sub small">스탯 비공개</span>`}</div>`).join("")}</div>`).join("");
    if (mySide !== null && navigator.vibrate) navigator.vibrate(b.winner === mySide ? [60, 40, 120] : 200);
    if (mySide === 0) api.markSeen(id).catch(() => {});
    refreshStatus();
  };

  // 남은 시간 표시 (서버 시간 기준)
  const tick = el => {
    clearInterval(countdown);
    const upd = () => {
      if (!alive()) return clearInterval(countdown);
      const left = Math.max(0, Math.ceil((Date.parse(b.deadline) - now()) / 1000));
      el.textContent = left > 0 ? `${left}초` : "시간 초과 → 자동 선택";
    };
    upd(); countdown = setInterval(upd, 500);
  };

  // 내가 고를 차례: 남은 몬스터 + 상대 몬스터 대비 유리/불리
  const showChooser = () => {
    const box = $("btChoose");
    const opp = view.mon(1 - mySide);
    const team = mySide ? b.b_team : b.a_team;
    box.classList.remove("hidden");
    view.say(`<b>${esc(view.mon(mySide).name)}</b>이(가) 쓰러졌다! 다음 몬스터를 골라요`);
    box.innerHTML = `<div class="ch-head">다음 몬스터를 골라요! <span class="sub small">상대: ${typeBadge(opp.type)} ${esc(opp.name)}</span>
        <b class="ch-time" id="chTime"></b></div>
      <div class="ch-list">${view.alive(mySide).map(k => {
        const m = team[k], mu = matchup(m.type, opp.type);
        return `<button class="ch-btn" data-k="${k}">${typeBadge(m.type, true)}
          <span class="ch-name"><b>${esc(m.name)} ${starTag(m.star)}</b><span class="sub small">${esc(MON_TYPES[m.type])}</span></span>
          <span class="ch-mu ${mu.cls}"><b>${mu.label}</b><span>${mu.text}</span></span></button>`;
      }).join("")}</div>
      <p class="sub small">시간 안에 안 고르면 상성이 가장 좋은 몬스터가 자동으로 나가요</p>`;
    tick($("chTime"));
    box.onclick = async e => {
      const bt = e.target.closest(".ch-btn"); if (!bt) return;
      box.querySelectorAll(".ch-btn").forEach(x => x.disabled = true);
      try { await api.chooseNext(id, +bt.dataset.k); box.classList.add("hidden"); clearInterval(countdown); await poll(); }
      catch (err) { toast(errText(err)); box.querySelectorAll(".ch-btn").forEach(x => x.disabled = false); poll(); }
    };
  };
  const showWaiting = () => {
    const box = $("btChoose");
    box.classList.remove("hidden");
    view.say(`상대 몬스터가 쓰러졌다!`);
    box.innerHTML = `<div class="ch-head">⏳ ${esc(names[1 - (mySide ?? 0)])}님이 다음 몬스터를 고르는 중… <b class="ch-time" id="chTime"></b></div>`;
    tick($("chTime"));
  };

  // 서버에서 다음 장면 받아오기 (배틀이 끝날 때까지)
  async function poll() {
    if (polling || !alive()) return;
    polling = true;
    try {
      const nb = await api.battle(id);
      if (nb.log.length > view.log.length) {
        Object.assign(b, nb);
        chooserFor = -1;
        $("btChoose").classList.add("hidden"); clearInterval(countdown);
        view.append(nb.log.slice(view.log.length).map(e => ({ ...e })), nb.status === "done", nb.winner);
      } else {
        Object.assign(b, nb);
        if (nb.status === "done") view.append([], true, nb.winner);
        else if (view.idle) {
          if (nb.wait === mySide) { if (chooserFor !== view.log.length) { chooserFor = view.log.length; showChooser(); } }
          else if (chooserFor !== view.log.length) { chooserFor = view.log.length; showWaiting(); }
          if (Date.parse(nb.deadline) < now()) await api.advanceBattle(id).catch(() => {});
        }
      }
    } catch { /* 다음에 다시 */ }
    polling = false;
  }

  const view = new BattleView(cv, $("btMsg"), [b.a_team, b.b_team], names, b.log.map(e => ({ ...e })), b.winner, mySide, {
    final: b.status === "done",
    onIdle: () => poll(),
    onEnd: showTeams,
  });
  if (b.status !== "done") {
    let seenLen = view.log.length, lastProg = Date.now();
    const iv = setInterval(() => {
      if (!alive() || view.done) return clearInterval(iv);
      if (view.idle) poll();
      if (b.log.length !== seenLen) { seenLen = b.log.length; lastProg = Date.now(); }
      // 안전장치: 3분 넘게 아무 진행이 없으면(연결 문제 등) 잠금 해제
      if (battleLock === id && Date.now() - lastProg > 180e3) {
        setBattleLock(null);
        if ($("btLockNote")) $("btLockNote").textContent = "연결이 오래 멈췄어요. 닫고 나중에 다시 들어올 수 있어요";
      }
    }, 2000);
  }
  $("btFast").onclick = () => { view.speed = view.speed === 1 ? 2 : view.speed === 2 ? 4 : 1; $("btFast").textContent = `⏩ ${view.speed === 1 ? 2 : view.speed * 2}배속`; toast(`${view.speed}배속`); };
  $("btSkip").onclick = () => view.skip();
}

// ---------- 게시판 ----------
async function openBoard() {
  const body = openModal(`<h2>📋 건의 게시판</h2><div class="empty">불러오는 중…</div>`);
  let posts;
  try { posts = await api.listPosts(); } catch (err) { body.innerHTML = `<h2>📋 건의 게시판</h2><div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  body.innerHTML = `<h2>📋 건의 게시판</h2>
    <p class="sub small">건의사항이나 하고 싶은 말을 남겨 주세요. 신고가 5개 쌓이면 글·댓글이 자동으로 삭제돼요.</p>
    <button class="btn indigo wide" id="bdNew">✏️ 글쓰기</button>
    <div class="posts" id="bdList"></div>
    <button class="btn gray wide hidden" id="bdMore" style="margin-top:8px">더 보기</button>`;
  $("bdNew").onclick = () => openCompose();
  const list = $("bdList");
  const add = rows => {
    for (const p of rows) {
      const d = document.createElement("div"); d.className = "post";
      d.innerHTML = `<div class="ptitle">${esc(p.title)}${p.comment_cnt ? ` <span class="ccnt">💬${p.comment_cnt}</span>` : ""}</div>
        <div class="sub small">${esc(p.nickname)}${p.mine ? " (나)" : ""} · ${ago(p.created_at)}</div>`;
      d.onclick = () => openPost(p.id);
      list.appendChild(d);
    }
    $("bdMore").classList.toggle("hidden", rows.length < 30);
    if (rows.length) $("bdMore").onclick = async () => { try { add(await api.listPosts(rows[rows.length - 1].id)); } catch (err) { toast(errText(err)); } };
  };
  if (!posts.length) list.innerHTML = `<div class="empty">아직 글이 없어요. 첫 건의를 남겨 보세요!</div>`;
  add(posts);
}

function openCompose() {
  openModal(`<h2>✏️ 글쓰기</h2>
    <input class="field" id="cpT" maxlength="60" placeholder="제목 (60자까지)">
    <textarea class="field" id="cpB" maxlength="2000" rows="8" placeholder="내용 (2000자까지)"></textarea>
    <div class="row"><button class="btn gray" id="cpBack">취소</button><button class="btn indigo" id="cpGo">올리기</button></div>`);
  $("cpBack").onclick = () => openBoard();
  $("cpGo").onclick = async () => {
    const t = $("cpT").value.trim(), b = $("cpB").value.trim();
    if (!t || !b) { toast("제목과 내용을 써 주세요"); return; }
    $("cpGo").disabled = true;
    try { const id = await api.createPost(t, b); toast("글을 올렸어요"); openPost(id); }
    catch (err) { toast(errText(err)); $("cpGo").disabled = false; }
  };
}

async function doReport(kind, id, after) {
  if (!confirm("신고할까요? 신고가 5개 쌓이면 자동으로 삭제돼요.")) return;
  try {
    const r = await api.report(kind, id);
    toast(r === "deleted" ? "신고가 5개 쌓여서 삭제됐어요" : "신고했어요");
    after(r === "deleted");
  } catch (err) { toast(errText(err)); }
}

async function openPost(id) {
  const body = openModal(`<div class="empty">불러오는 중…</div>`);
  let p;
  try { p = await api.getPost(id); } catch (err) { body.innerHTML = `<div class="empty">${esc(errText(err))}</div>`; return; }
  if (!body.isConnected) return;
  if (!p) { body.innerHTML = `<div class="empty">삭제된 글이에요</div><button class="btn gray wide" id="poBack">목록으로</button>`; $("poBack").onclick = openBoard; return; }
  body.innerHTML = `<h2>${esc(p.title)}</h2>
    <div class="sub small">${esc(p.nickname)}${p.mine ? " (나)" : ""} · ${ago(p.created_at)}</div>
    <div class="pbody">${esc(p.body)}</div>
    <div class="pact">${p.mine ? `<button class="btn gray sm" id="poDel">삭제</button>`
      : `<button class="btn gray sm" id="poRep" ${p.reported ? "disabled" : ""}>${p.reported ? "신고함" : "🚨 신고"}</button>`}</div>
    <h3 class="step">댓글 ${p.comments.length}</h3>
    <div id="poCm"></div>
    <div class="addrow" style="margin-top:8px">
      <input class="field cm-in" id="poIn" maxlength="500" placeholder="댓글 쓰기 (500자까지)">
      <button class="btn indigo" id="poGo">등록</button></div>
    <button class="btn gray wide" id="poBack">목록으로</button>`;
  $("poBack").onclick = openBoard;
  if (p.mine) $("poDel").onclick = async () => {
    if (!confirm("이 글을 삭제할까요?")) return;
    try { await api.deletePost(id); toast("삭제했어요"); openBoard(); } catch (err) { toast(errText(err)); }
  };
  else if (!p.reported) $("poRep").onclick = () => doReport("p", id, gone => gone ? openBoard() : openPost(id));
  const cm = $("poCm");
  if (!p.comments.length) cm.innerHTML = `<div class="empty small">첫 댓글을 남겨 보세요</div>`;
  for (const c of p.comments) {
    const d = document.createElement("div"); d.className = "cmt";
    d.innerHTML = `<div><b>${esc(c.nickname)}</b>${c.mine ? " (나)" : ""} <span class="sub small">${ago(c.created_at)}</span></div>
      <div class="cbody">${esc(c.body)}</div>
      <div class="cact">${c.mine ? `<button data-a="del">삭제</button>` : c.reported ? `<span class="sub small">신고함</span>` : `<button data-a="rep">신고</button>`}</div>`;
    d.onclick = async e => {
      const a = e.target.dataset.a;
      if (a === "del") {
        if (!confirm("댓글을 삭제할까요?")) return;
        try { await api.deleteComment(c.id); openPost(id); } catch (err) { toast(errText(err)); }
      } else if (a === "rep") doReport("c", c.id, () => openPost(id));
    };
    cm.appendChild(d);
  }
  $("poGo").onclick = async () => {
    const t = $("poIn").value.trim();
    if (!t) return;
    $("poGo").disabled = true;
    try { await api.createComment(id, t); openPost(id); } catch (err) { toast(errText(err)); $("poGo").disabled = false; }
  };
}

// 데모 화면 확인용
function demoOpenGame(what) {
  if (what === "guide") openGuide(true);
  if (what === "dex") openDex();
  if (what === "create") { openCreate(); setTimeout(() => { $("crTypes").children[9].click(); $("crName").value = "불꽃화공이"; }, 100); }
  if (what === "types") openCreate();
  if (what === "chart") openChart();
  if (what === "arena") openArena();
  if (what === "rich") openArena().then(() => $("arTabs").children[1].click());
  if (what === "exchange") openExchange();
  if (what === "gs") openGS25(openArena);
  if (what === "event") openEvent();
  if (what === "titles") openTitles();
  if (what === "fdex") openFriendDex("f1", "민지");
  if (what === "gacha") openGacha().then(() => setTimeout(() => document.querySelector('[data-n="10"]').click(), 200));
  if (what === "monster5") loadDex().then(ms => openMonster(ms[1]));
  if (what === "macro") setTimeout(() => {
    localStorage.setItem("guideHidden", "1"); closeModal(true);
    // 사람처럼 불규칙한 간격은 통과, 그다음 기계처럼 일정한 간격 → 감지
    let t = 0;
    for (let i = 0; i < 25; i++) { t += 40 + Math.random() * 50; setTimeout(() => pressBreak({ isTrusted: true }), t); }
    for (let i = 0; i < 32; i++) setTimeout(() => pressBreak({ isTrusted: true }), t + 500 + i * 80);
  }, 0);
  if (what === "combo") setTimeout(() => api.useCombo().then(w => {
    localStorage.setItem("guideHidden", "1"); closeModal(true);
    setComboUntil(w.combo_until); if (gameStatus) gameStatus.combo = w.combo;
    for (let i = 0; i < 3; i++) pressBreak();
    render();
  }), 0);
  if (what === "auto")api.setAuto(true, [1, 2, 3]).then(() => openArena());
  if (what === "autopick") openArena().then(() => setTimeout(() => $("aTog").click(), 300));
  if (what === "gift") showGiftPopup([{ gacha: 500, title: "🐞 버그 제보 감사 선물", msg: "집중깨기 기록이 안 올라가던 버그와 파이트권이 음수가 되던 버그를 알려줘서 정말 고마워요! 덕분에 고칠 수 있었어요. 감사의 의미로 가챠권 500장을 드려요 🎁" }]);
  if (what === "autores") showAutoResultPopup({ id: 9, vs: "민지", won: true, rating: 1576, delta: 14, reward: 5 });
  if (what === "quick") { localStorage.setItem("quickOn", "1"); quickState = { on: true, since: new Date(Date.now() - 42e3).toISOString(), waiting: 0 }; render(); openArena(); }
  if (what === "battle") playBattle(9, "민지");
  if (what === "live") playBattle(11, "민지");
  if (what === "liveChoose") playBattle(11, "민지").then(() => setTimeout(() => $("btSkip").click(), 300));
  if (what === "battleEnd") playBattle(9, "민지").then(() => setTimeout(() => $("btSkip").click(), 400));
  if (what === "pick") pickTeam("민지님에게 도전! 내 3마리 고르기", async () => {});
  if (what === "board") openBoard();
  if (what === "post") openPost(3);
  if (what === "profile") openProfile({ id: "f1", nickname: "민지" });
  if (what === "challenge") showChallengePopup({ id: 7, from: "민지" });
  if (what === "monster") loadDex().then(m => openMonster(m[2]));
}

renderNotice();
renderEvent();
$("eventBar").addEventListener("click", () => openEvent());
boot();

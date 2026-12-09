// 도감 몬스터 그림 + 배틀 연출 (배틀 계산은 서버가 하고, 여기서는 결과를 보여주기만 함)
"use strict";

const MON_TYPES = ["무은재", "수학", "물리", "화학", "생명", "기계", "산경", "전전", "컴공",
  "화공", "지섭 더 비스트", "반도체", "와인사회", "노벨이", "ㅈ규", "샤코세민", "빡빡용준", "포닉스"];
const TYPE_KIND = ["노말", "격투", "독", "땅", "비행", "벌레", "바위", "고스트", "강철",
  "불꽃", "물", "전기", "풀", "얼음", "에스퍼", "드래곤", "악", "페어리"];
const TYPE_COLOR = ["#9a9da1", "#e0306a", "#a33ea1", "#c8952f", "#48b5c8", "#3c9950", "#8a7f75", "#9d53c4", "#6f93a5",
  "#f08a24", "#3d8fe0", "#e3b62c", "#6cb33a", "#4cc0d6", "#e5508a", "#4a6bd1", "#6b4fa0", "#b0459c"];
// TYPE_CHART[공격*18 + 방어] = 배율x2 (0, 1=0.5배, 2=1배, 4=2배)
const TYPE_CHART = "222222101222222222421211404222241241221122110222422224224201424424122222242224121221422222211212211122424241212144221422242222022222242222224212222222421111242224222224124112442122222422422412122122222042222241122122221411421142122122222442221112412422244222221222221202222222221222222420212222242222224211241222221122222442";
const typeMult = (a, d) => +TYPE_CHART[a * 18 + d];
// 타입 아이콘 (직접 만든 기호. 공식 로고·실제 인물 사진은 쓰지 않음)
const TYPE_EMBLEM = ["📜", "∑", "⚛", "⚗", "🧬", "⚙", "📈", "Ω", "</>",
  "🏭", "지", "▣", "🍷", "🐱", "ㅈ", "샤", "빡", "🐦"];
// 친구 4명 타입은 캐릭터 얼굴 아이콘 (본인 동의, 사진 대신 특징만 살린 그림)
const FACE_TYPES = { 10: 0, 14: 1, 15: 2, 16: 3 };
function drawFace(c, v, x, y, r) {
  c.save();
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.clip();
  c.fillStyle = "#eef0f4"; c.fillRect(x - r, y - r, 2 * r, 2 * r);
  const u = r / 50;                       // 지름 100 기준 좌표
  const X = a => x + a * u, Y = b => y + b * u;
  const E = (a, b, rx, ry, fill) => { c.beginPath(); c.ellipse(X(a), Y(b), rx * u, ry * u, 0, 0, 7); c.fillStyle = fill; c.fill(); };
  const P = (pts, fill) => { c.beginPath(); pts.forEach(([a, b], i) => i ? c.lineTo(X(a), Y(b)) : c.moveTo(X(a), Y(b))); c.closePath(); c.fillStyle = fill; c.fill(); };
  const skin = "#f6d5bf", hair = "#1b1b1f";
  // 옷
  const cloth = ["#d9d9dc", "#ffffff", "#f3ecdc", "#1f1f22"][v];
  c.beginPath(); c.ellipse(X(0), Y(62), 46 * u, 30 * u, 0, 0, 7); c.fillStyle = cloth; c.fill();
  if (v === 2) {                         // 흰 셔츠 깃 + 남색 테두리 V넥 니트
    P([[-14, 34], [0, 52], [14, 34], [8, 32], [0, 42], [-8, 32]], "#ffffff");
    c.beginPath(); c.moveTo(X(-20), Y(36)); c.lineTo(X(0), Y(60)); c.lineTo(X(20), Y(36));
    c.strokeStyle = "#1c2541"; c.lineWidth = 3 * u; c.stroke();
  }
  if (v === 3) { P([[-12, 34], [-2, 46], [-16, 44]], "#2c2c30"); P([[12, 34], [2, 46], [16, 44]], "#2c2c30"); }
  // 목, 귀, 얼굴
  c.fillStyle = skin; c.fillRect(X(-8), Y(22), 16 * u, 14 * u);
  E(-25, 2, 5, 8, skin); E(25, 2, 5, 8, skin);
  E(0, -2, 24, 29, skin);
  // 머리카락
  c.fillStyle = hair; c.beginPath();
  if (v === 0) {        // 숱 많은 둥근 머리, 앞머리 내림
    c.moveTo(X(-30), Y(4)); c.bezierCurveTo(X(-34), Y(-46), X(34), Y(-46), X(30), Y(4));
    c.lineTo(X(26), Y(-6)); c.quadraticCurveTo(X(0), Y(-20), X(-26), Y(-6)); c.closePath();
  } else if (v === 1) { // 앞머리 일자
    c.moveTo(X(-27), Y(0)); c.bezierCurveTo(X(-30), Y(-42), X(30), Y(-42), X(27), Y(0));
    c.lineTo(X(24), Y(-10)); c.lineTo(X(-24), Y(-12)); c.closePath();
  } else if (v === 2) { // 가르마 앞머리
    c.moveTo(X(-28), Y(2)); c.bezierCurveTo(X(-32), Y(-44), X(32), Y(-44), X(28), Y(2));
    c.quadraticCurveTo(X(14), Y(-14), X(2), Y(-18)); c.quadraticCurveTo(X(-14), Y(-14), X(-28), Y(2)); c.closePath();
  } else {              // 옆으로 넘긴 머리
    c.moveTo(X(-27), Y(-2)); c.bezierCurveTo(X(-30), Y(-46), X(34), Y(-46), X(27), Y(-2));
    c.quadraticCurveTo(X(20), Y(-16), X(-6), Y(-14)); c.quadraticCurveTo(X(-18), Y(-12), X(-27), Y(-2)); c.closePath();
  }
  c.fill();
  // 눈썹, 눈, 입
  c.strokeStyle = "#2a2020"; c.lineWidth = 2.4 * u; c.lineCap = "round";
  c.beginPath(); c.moveTo(X(-15), Y(-5)); c.lineTo(X(-5), Y(-5)); c.moveTo(X(5), Y(-5)); c.lineTo(X(15), Y(-5)); c.stroke();
  E(-10, 3, 3.2, 2.6, "#2a2020"); E(10, 3, 3.2, 2.6, "#2a2020");
  E(-9, 2, 1, 1, "#fff"); E(11, 2, 1, 1, "#fff");
  c.strokeStyle = "#c97b6d"; c.lineWidth = 2 * u;
  c.beginPath(); c.moveTo(X(-5), Y(16)); c.quadraticCurveTo(X(0), Y(18), X(5), Y(16)); c.stroke();
  if (v === 1) {        // 동그란 금테 안경
    c.strokeStyle = "#b8955a"; c.lineWidth = 1.6 * u;
    c.beginPath(); c.arc(X(-10), Y(3), 8 * u, 0, 7); c.moveTo(X(18), Y(3)); c.arc(X(10), Y(3), 8 * u, 0, 7);
    c.moveTo(X(-2), Y(2)); c.lineTo(X(2), Y(2)); c.stroke();
  }
  c.restore();
}
const _faceUrl = {};
function faceUrl(v) {
  if (!_faceUrl[v]) {
    const cv = document.createElement("canvas"); cv.width = cv.height = 96;
    drawFace(cv.getContext("2d"), v, 48, 48, 48);
    _faceUrl[v] = cv.toDataURL();
  }
  return _faceUrl[v];
}
const typeBadge = (t, big) => t in FACE_TYPES
  ? `<span class="tbadge face${big ? " big" : ""}" style="border-color:${TYPE_COLOR[t]}"><img src="${faceUrl(FACE_TYPES[t])}" alt=""></span>`
  : `<span class="tbadge${big ? " big" : ""}" style="background:${TYPE_COLOR[t]}">${esc(TYPE_EMBLEM[t])}${t === 17 ? "<i>🔥</i>" : ""}</span>`;
function drawEmblem(c, t, x, y, r) {
  c.save();
  if (t in FACE_TYPES) {
    drawFace(c, FACE_TYPES[t], x, y, r);
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
    c.lineWidth = Math.max(1.5, r * .16); c.strokeStyle = TYPE_COLOR[t]; c.stroke();
    c.restore(); return;
  }
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = TYPE_COLOR[t]; c.fill();
  c.lineWidth = Math.max(1.5, r * .14); c.strokeStyle = "#fff"; c.stroke();
  const e = TYPE_EMBLEM[t];
  c.fillStyle = "#fff"; c.textAlign = "center"; c.textBaseline = "middle";
  const px = Math.round(r * (e.length > 2 ? .8 : 1.15));
  c.font = `bold ${px}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", ${FONT}`;
  c.fillText(e, x, y + r * .05);
  if (t === 17) { c.font = `${Math.round(r * .7)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`; c.fillText("🔥", x + r * .6, y - r * .55); }
  c.restore();
}
const STAT_NAMES = [["atk", "공격", "#ef5350"], ["def", "방어", "#42a5f5"], ["tec", "기술", "#ab47bc"], ["rage", "폭주", "#ffa726"]];

function shade(hex, k) {          // k>0 밝게, k<0 어둡게
  const n = parseInt(hex.slice(1), 16);
  const f = v => Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k));
  return `rgb(${f(n >> 16)},${f(n >> 8 & 255)},${f(n & 255)})`;
}

// ---------- 몬스터 그림 ----------
// (cx, gy) = 발 위치, S = 크기, face = 1 오른쪽 / -1 왼쪽
function drawMonster(c, type, cx, gy, S, face = 1, t = 0, alpha = 1) {
  const col = TYPE_COLOR[type], dark = shade(col, -.45), light = shade(col, .55);
  c.save();
  c.globalAlpha = alpha * (type === 7 ? .85 : 1);
  c.translate(cx, gy);
  c.scale(face * S / 50, S / 50);           // 이제부터 몸 크기 약 100x100, 발이 (0,0)
  const by = -48 + 2.5 * Math.sin(t / 380);
  const E = (x, y, rx, ry, fill, stroke, w = 3) => {
    c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = w; c.stroke(); }
  };
  const P = (pts, fill, stroke, w = 3) => {
    c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = w; c.lineJoin = "round"; c.stroke(); }
  };
  // 그림자
  if (type !== 7) E(0, 2, 34, 6, "rgba(0,0,0,.35)");
  // 뒤쪽 장식: 꼬리, 날개
  if (type === 9) {        // 불꽃: 불꽃 꼬리
    c.beginPath(); c.moveTo(-30, by + 25); c.quadraticCurveTo(-55, by + 20, -58, by - 5);
    c.strokeStyle = col; c.lineWidth = 9; c.lineCap = "round"; c.stroke();
    const f = 1 + .15 * Math.sin(t / 90);
    P([[-66, by - 4], [-58, by - 30 * f], [-50, by - 6]], "#ffd54f", "#e65100", 2);
  } else if (type !== 7 && type !== 4 && type !== 15) {
    c.beginPath(); c.moveTo(-28, by + 28); c.quadraticCurveTo(-52, by + 30, -50, by + 8);
    c.strokeStyle = dark; c.lineWidth = 8; c.lineCap = "round"; c.stroke();
  }
  if (type === 4 || type === 15) {   // 비행/드래곤: 날개
    const fl = Math.sin(t / 160) * 6;
    const wc = type === 4 ? "#f5f5f5" : dark;
    P([[-14, by - 8], [-62, by - 38 - fl], [-54, by - 10], [-66, by + 4 - fl / 2], [-20, by + 12]], wc, shade(col, -.6), 2.5);
  }
  if (type === 3) for (let i = 0; i < 4; i++)   // 땅: 등 가시
    P([[-34 + i * 9, by - 20 + i * 4], [-44 + i * 9, by - 40 + i * 5], [-26 + i * 9, by - 26 + i * 4]], "#8d6e63", "#4e342e", 2);
  // 발
  if (type !== 7) { E(-14, -5, 11, 7, dark); E(16, -5, 11, 7, dark); }
  // 몸
  if (type === 7) {        // 고스트: 아래가 물결
    c.beginPath(); c.moveTo(-36, by);
    c.bezierCurveTo(-36, by - 52, 38, by - 52, 38, by);
    c.lineTo(38, by + 30);
    for (let i = 0; i < 4; i++) c.quadraticCurveTo(29 - i * 19, by + 42 + 4 * Math.sin(t / 200 + i), 19 - i * 19, by + 30);
    c.closePath(); c.fillStyle = col; c.fill(); c.strokeStyle = dark; c.lineWidth = 3; c.stroke();
  } else {
    E(0, by, 38, 36, col, dark);
    E(6, by + 12, 22, 19, light);
  }
  if (type === 6) {        // 바위: 돌 갑옷
    P([[-30, by - 18], [-16, by - 38], [4, by - 34], [-6, by - 18]], "#bcaaa4", "#5d4037", 2);
    P([[8, by - 32], [26, by - 30], [30, by - 14], [12, by - 16]], "#a1887f", "#5d4037", 2);
  }
  if (type === 2) for (const [x, y] of [[-20, by - 8], [-8, by + 22], [-26, by + 14]]) E(x, y, 5, 4, "#e1bee7");
  if (type === 8) {        // 강철: 금속 뿔 + 볼트
    P([[2, by - 32], [12, by - 58], [20, by - 30]], "#cfd8dc", "#455a64", 2.5);
    E(-24, by + 2, 5, 5, "#cfd8dc", "#455a64", 2);
  }
  // 머리 장식
  if (type === 0) { E(-16, by - 34, 9, 12, col, dark); E(16, by - 34, 9, 12, col, dark); }
  if (type === 5) for (const s of [-1, 1]) {
    c.beginPath(); c.moveTo(6 + s * 8, by - 32); c.quadraticCurveTo(6 + s * 14, by - 54, 6 + s * 22, by - 58);
    c.strokeStyle = dark; c.lineWidth = 2.5; c.stroke(); E(6 + s * 22, by - 58, 4, 4, "#fff176");
  }
  if (type === 10) P([[-6, by - 32], [8, by - 60], [20, by - 30]], shade(col, .25), dark, 2.5);
  if (type === 11) for (const s of [-1, 1])
    P([[4 + s * 10, by - 30], [4 + s * 22, by - 50], [4 + s * 14, by - 50], [4 + s * 26, by - 68], [4 + s * 6, by - 46], [4 + s * 13, by - 46]], col, "#5d4037", 2.5);
  if (type === 12) {
    c.beginPath(); c.moveTo(4, by - 34); c.lineTo(4, by - 44); c.strokeStyle = "#33691e"; c.lineWidth = 3; c.stroke();
    c.save(); c.translate(4, by - 44); c.rotate(-.6 + .1 * Math.sin(t / 300)); E(9, 0, 11, 5, "#8bc34a", "#33691e", 2); c.restore();
    c.save(); c.translate(4, by - 44); c.rotate(-2.4); E(8, 0, 9, 4, "#8bc34a", "#33691e", 2); c.restore();
  }
  if (type === 13) for (const [x, h] of [[-14, 18], [2, 26], [18, 16]])
    P([[x - 6, by - 30], [x, by - 30 - h], [x + 6, by - 30]], "#e0f7fa", "#4dd0e1", 2);
  if (type === 15 || type === 16) for (const s of [-1, 1]) {
    c.beginPath(); c.moveTo(6 + s * 12, by - 30);
    c.quadraticCurveTo(6 + s * 18, by - 52, 6 + s * (type === 16 ? 30 : 10), by - 58);
    c.strokeStyle = type === 16 ? "#212121" : "#fff3e0"; c.lineWidth = 5; c.lineCap = "round"; c.stroke();
  }
  if (type === 17) {       // 페어리: 리본
    P([[-4, by - 34], [-20, by - 46], [-18, by - 26]], "#f8bbd0", "#ad1457", 2);
    P([[-4, by - 34], [10, by - 48], [12, by - 28]], "#f8bbd0", "#ad1457", 2);
    E(-4, by - 34, 4, 4, "#ec407a");
  }
  // 얼굴
  const angry = type === 1 || type === 16;
  E(8, by - 8, 8, 9, "#fff"); E(26, by - 8, 7, 8, "#fff");
  E(11, by - 7, 4, 5, "#212121"); E(28, by - 7, 3.5, 4.5, "#212121");
  E(12, by - 9, 1.5, 1.5, "#fff"); E(29, by - 9, 1.3, 1.3, "#fff");
  if (angry) {
    c.beginPath(); c.moveTo(0, by - 22); c.lineTo(16, by - 15); c.moveTo(34, by - 20); c.lineTo(21, by - 15);
    c.strokeStyle = "#212121"; c.lineWidth = 3; c.stroke();
  }
  c.beginPath(); c.arc(18, by + 6, 5, .15 * Math.PI, .85 * Math.PI);
  c.strokeStyle = "#3e2723"; c.lineWidth = 2.2; c.stroke();
  if (type === 11) { E(-2, by + 6, 5, 4, "#ef5350"); E(34, by + 4, 4, 3.5, "#ef5350"); }
  if (type === 1) {        // 격투: 머리띠
    c.beginPath(); c.moveTo(-34, by - 18); c.quadraticCurveTo(0, by - 28, 36, by - 22);
    c.strokeStyle = "#fff"; c.lineWidth = 6; c.stroke();
    c.beginPath(); c.moveTo(-32, by - 18); c.lineTo(-46, by - 10 + 3 * Math.sin(t / 150)); c.stroke();
  }
  if (type === 14) { P([[16, by - 30], [21, by - 24], [16, by - 18], [11, by - 24]], "#ff4081", "#880e4f", 2); }
  // 배에 타입 아이콘
  const er = type in FACE_TYPES ? 16 : 11;
  if (face < 0) { c.scale(-1, 1); drawEmblem(c, type, -6, by + 14, er); }
  else drawEmblem(c, type, 6, by + 14, er);
  c.restore();
  // 에스퍼/페어리 주변 반짝임
  if (type === 14 || type === 17) {
    c.save(); c.globalAlpha = alpha * (.5 + .5 * Math.sin(t / 250));
    c.fillStyle = type === 14 ? "#ff80ab" : "#fff59d";
    c.font = `${Math.round(S * .3)}px sans-serif`; c.textAlign = "center";
    c.fillText("✦", cx - face * S * .8, gy - S * 1.6); c.fillText("✦", cx + face * S * .9, gy - S * 2.1);
    c.restore();
  }
}

// 작은 캔버스에 몬스터 하나 (도감 카드용, 계속 움직임)
const MON_ICONS = new Set();
function monIcon(canvas, type) {
  canvas._type = type;
  MON_ICONS.add(canvas);
}
function monIconLoop(t) {
  for (const cv of MON_ICONS) {
    if (!cv.isConnected) { MON_ICONS.delete(cv); continue; }
    if (cv.offsetParent === null) continue;
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w) continue;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const c = cv.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const S = Math.min(w, h) * .36;
    drawMonster(c, cv._type, w / 2 - S * .1, h - 6, S, 1, t);
  }
  requestAnimationFrame(monIconLoop);
}
requestAnimationFrame(monIconLoop);

// ---------- 배틀 연출 ----------
const MOVE_NAME = { n: "몸통박치기", s: "타입 기술", b: "🔥 폭주기" };

class BattleView {
  // teams: [팀A, 팀B] (각 3마리 {name,type,...}), names: [닉A, 닉B], mySide: 0/1/null
  // opts: { final: 기록이 끝까지 있으면 true, onIdle: 기록을 다 보여줬는데 배틀이 안 끝났을 때, onEnd }
  constructor(canvas, msgEl, teams, names, log, winner, mySide, opts = {}) {
    Object.assign(this, { canvas, msgEl, teams, names, log, winner, mySide });
    this.final = !!opts.final;
    this.onIdle = opts.onIdle; this.onEnd = opts.onEnd;
    this.ctx = canvas.getContext("2d");
    this.W = 360; this.H = 250;
    this.cur = [0, 0];
    this.hp = [[600, 600, 600], [600, 600, 600]];
    this.shownHp = [600, 600];
    this.i = -1;
    this.evStart = 0;
    // 진행 중인 배틀은 행동당 2.2초 (서버가 고를 시간을 이 기준으로 줌)
    this.dur = this.final ? Math.max(1600, Math.min(3400, 150000 / Math.max(log.length, 1))) : 2200;
    this.speed = 1;
    this.parts = [];
    this.floats = [];
    this.flash = 0;
    this.done = false;
    this.idle = false;
    this.enterAt = [0, 0];
    this.say(`${esc(names[0])} vs ${esc(names[1])} — 배틀 시작!`);
    this.last = performance.now();
    this.clock = 0;
    this.nextAt = 1800;
    requestAnimationFrame(t => this.loop(t));
  }
  say(html) { if (this.msgEl) this.msgEl.innerHTML = html; }
  mon(side) { return this.teams[side][this.cur[side]]; }
  pos(side) { return side === 0 ? [95, 200] : [265, 200]; }
  alive(side) { return [0, 1, 2].filter(k => this.hp[side][k] > 0); }
  // 서버에서 새로 받은 장면 이어 붙이기
  append(evs, final, winner) {
    if (final) { this.final = true; this.winner = winner; }
    this.log.push(...evs);
    if (this.idle) {
      this.idle = false;
      if (this.i < this.log.length) this.start(this.i);
      else this.reachEnd();
    }
  }
  skip() {
    if (this.done) return;
    for (let i = Math.max(this.i, 0); i < this.log.length; i++) this.apply(this.log[i]);
    for (const s of [0, 1]) { this.shownHp[s] = this.hp[s][this.cur[s]]; this.enterAt[s] = 0; }
    this.i = this.log.length;
    this.reachEnd();
  }
  apply(ev) {
    if (ev.to) return;
    if (ev.sw) { this.cur[ev.s] = ev.i; return; }
    this.hp[1 - ev.s][this.cur[1 - ev.s]] = ev.hp;
  }
  reachEnd() {
    this.i = this.log.length;
    if (this.final) this.finish();
    else if (!this.idle) { this.idle = true; if (this.onIdle) this.onIdle(); }
  }
  finish() {
    if (this.done) return;
    this.done = true;
    const w = this.winner;
    const mine = this.mySide === null ? "" : (w === this.mySide ? " 🎉 승리!" : " 😢 패배…");
    this.say(`<b>${esc(this.names[w])}</b> 님이 이겼어요!${mine}`);
    if (this.onEnd) this.onEnd();
  }
  start(i) {
    const ev = this.log[i];
    this.i = i; this.evStart = this.clock;
    if (ev.to) { this.say("시간 초과! 남은 체력으로 승부를 가려요"); return; }
    if (ev.sw) {
      this.cur[ev.s] = ev.i; this.shownHp[ev.s] = this.hp[ev.s][ev.i]; this.enterAt[ev.s] = this.clock;
      const m = this.mon(ev.s);
      this.say(`${esc(this.names[ev.s])}: 가라, <b style="color:${TYPE_COLOR[m.type]}">${esc(m.name)}</b>!`);
      return;
    }
    const a = this.mon(ev.s), d = this.mon(1 - ev.s);
    let msg = `<b style="color:${TYPE_COLOR[a.type]}">${esc(a.name)}</b>의 ${ev.m === "s" ? MON_TYPES[a.type] + " 기술" : MOVE_NAME[ev.m]}!`;
    if (!ev.h) msg += " 하지만 빗나갔다!";
    else {
      if (ev.c) msg += " 급소에 맞았다!";
      if (ev.m !== "n" && ev.x === 4) msg += " <span style='color:#ffd54f'>효과가 굉장했다!</span>";
      if (ev.m !== "n" && ev.x === 1) msg += " 효과가 별로인 듯하다…";
      if (ev.ko) msg += ` <b>${esc(d.name)}</b> 쓰러졌다!`;
    }
    this.say(msg);
  }
  burst(x, y, color, n, big) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, sp = (big ? 2 : 1) * (1.5 + Math.random() * 3.5);
      this.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1, life: 26 + Math.random() * 14, max: 40, color, r: 2 + Math.random() * (big ? 5 : 3) });
    }
  }
  loop(t) {
    if (!this.canvas.isConnected) return;
    const dt = Math.min(t - this.last, 100) * this.speed; this.last = t;
    this.clock += dt;
    if (!this.done && !this.idle) {
      if (this.i < 0) { if (this.clock >= this.nextAt) { if (this.log.length) this.start(0); else this.reachEnd(); } }
      else if (this.i < this.log.length) {
        const ev = this.log[this.i];
        const len = ev.sw ? this.dur * .6 : this.dur;
        const p = (this.clock - this.evStart) / len;
        if (!ev._hit && p >= .35 && !ev.to && !ev.sw) {
          ev._hit = true;
          const o = 1 - ev.s, [x, y] = this.pos(o);
          if (ev.h) {
            const col = ev.m === "n" ? "#fff" : TYPE_COLOR[this.mon(ev.s).type];
            this.burst(x, y - 45, col, ev.m === "b" ? 40 : 16, ev.m === "b");
            this.floats.push({ x, y: y - 95, text: "-" + ev.d, life: 50, color: ev.x === 4 ? "#ffd54f" : "#fff" });
            this.shakeSide = o; this.shakeUntil = this.clock + 280;
            if (ev.m === "b") this.flash = 1;
          } else this.floats.push({ x, y: y - 95, text: "MISS", life: 45, color: "#9aa0a6" });
          this.hp[o][this.cur[o]] = ev.hp;
        }
        if (p >= 1) {
          if (this.i + 1 < this.log.length) this.start(this.i + 1);
          else this.reachEnd();
        }
      }
    }
    this.draw(t);
    requestAnimationFrame(tt => this.loop(tt));
  }
  draw(t) {
    const cv = this.canvas, c = this.ctx, dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth; if (!w) return;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(w * this.H / this.W * dpr); }
    const sc = cv.width / this.W;
    c.setTransform(sc, 0, 0, sc, 0, 0);
    // 배경
    const g = c.createLinearGradient(0, 0, 0, this.H);
    g.addColorStop(0, "#2a2d3e"); g.addColorStop(.6, "#33384f"); g.addColorStop(1, "#262833");
    c.fillStyle = g; c.fillRect(0, 0, this.W, this.H);
    c.fillStyle = "#3d4260"; c.beginPath(); c.ellipse(95, 205, 70, 14, 0, 0, 7); c.fill();
    c.beginPath(); c.ellipse(265, 205, 70, 14, 0, 0, 7); c.fill();

    const ev = this.i >= 0 && this.i < this.log.length ? this.log[this.i] : null;
    const p = ev ? (this.clock - this.evStart) / this.dur : 0;
    for (const s of [0, 1]) {
      const m = this.mon(s);
      let [x, y] = this.pos(s);
      let alpha = 1;
      // 공격할 때 앞으로 돌진
      if (ev && !ev.to && ev.s === s && p < .5) x += (s === 0 ? 1 : -1) * 38 * Math.sin(Math.min(p / .5, 1) * Math.PI);
      if (this.shakeSide === s && this.clock < this.shakeUntil) x += 6 * Math.sin(this.clock / 20);
      // 쓰러짐
      const fainted = this.hp[s][this.cur[s]] === 0;
      if (fainted && ev && ev.ko && ev.s !== s) { if (p > .5) { alpha = Math.max(0, 1 - (p - .5) * 2.5); y += (p - .5) * 40; } }
      else if (fainted) alpha = 0;
      // 등장
      const ent = this.clock - this.enterAt[s];
      if (this.enterAt[s] && ent < 500) x += (s === 0 ? -1 : 1) * (500 - ent) * .25;
      drawMonster(c, m.type, x, y, 34, s === 0 ? 1 : -1, t, alpha);
      // 체력바
      const target = this.hp[s][this.cur[s]];
      this.shownHp[s] += (target - this.shownHp[s]) * .12;
      const bx = s === 0 ? 12 : 192, by = s === 0 ? 14 : 14;
      c.fillStyle = "rgba(20,21,28,.85)";
      if (c.roundRect) { c.beginPath(); c.roundRect(bx, by, 156, 50, 8); c.fill(); } else c.fillRect(bx, by, 156, 50);
      c.fillStyle = "#fff"; c.font = `bold 13px ${FONT}`; c.textAlign = "left"; c.textBaseline = "alphabetic";
      c.fillText(m.name, bx + 8, by + 17);
      c.fillStyle = TYPE_COLOR[m.type]; c.font = `11px ${FONT}`; c.textAlign = "right";
      c.fillText(MON_TYPES[m.type], bx + 148, by + 17);
      const r = Math.max(0, this.shownHp[s]) / 600;
      c.fillStyle = "#3a3d4d"; c.fillRect(bx + 8, by + 24, 140, 7);
      c.fillStyle = r > .5 ? "#66bb6a" : r > .2 ? "#ffca28" : "#ef5350"; c.fillRect(bx + 8, by + 24, 140 * r, 7);
      c.fillStyle = "#9aa0a6"; c.font = `10px ${FONT}`; c.textAlign = "left";
      const pn = String(this.names[s]).slice(0, 8);
      c.fillText(pn, bx + 8, by + 44);
      // 강화 별 (몇 성인지)
      const st = m.star || 1;
      c.fillStyle = ["#9aa0b4", "#9aa0b4", "#81d4fa", "#b39ddb", "#ffb74d", "#ffd54f"][st];
      c.font = `bold 10px ${FONT}`;
      c.fillText(`${st}성★`, bx + 12 + c.measureText(pn).width, by + 44);
      for (let k = 0; k < 3; k++) {
        const dead = this.hp[s][k] === 0;
        c.fillStyle = dead ? "#555" : TYPE_COLOR[this.teams[s][k].type];
        c.beginPath(); c.arc(bx + 116 + k * 13, by + 40, 5, 0, 7); c.fill();
      }
    }
    // 파티클
    const alive = [];
    for (const q of this.parts) {
      q.life -= 1; if (q.life <= 0) continue;
      q.x += q.vx; q.y += q.vy; q.vy += .06;
      c.globalAlpha = q.life / q.max; c.fillStyle = q.color;
      c.beginPath(); c.arc(q.x, q.y, q.r, 0, 7); c.fill();
      alive.push(q);
    }
    this.parts = alive; c.globalAlpha = 1;
    const fl = [];
    for (const f of this.floats) {
      f.life -= 1; if (f.life <= 0) continue;
      f.y -= .6;
      c.globalAlpha = Math.min(1, f.life / 20); c.fillStyle = f.color; c.font = `bold 18px ${FONT}`; c.textAlign = "center";
      c.fillText(f.text, f.x, f.y);
      fl.push(f);
    }
    this.floats = fl; c.globalAlpha = 1;
    if (this.flash > 0) { c.fillStyle = `rgba(255,200,80,${this.flash * .45})`; c.fillRect(0, 0, this.W, this.H); this.flash -= .04; }
    if (this.done) {
      c.fillStyle = "rgba(0,0,0,.45)"; c.fillRect(0, 100, this.W, 44);
      c.fillStyle = "#ffd54f"; c.font = `bold 20px ${FONT}`; c.textAlign = "center";
      c.fillText(`🏆 ${this.names[this.winner]} 승리!`, this.W / 2, 129);
    }
  }
}

// 데모 모드에서 쓰는 배틀 계산 (서버 battle_step / battle_choose 와 같은 규칙)
const B_K = 500, bGap = m => Math.floor(1000000 / (m.rage + B_K));
function battleNew(ta, tb, seed) {
  return { s: seed % 2147483647 || 1, hp: [600, 600, 600, 600, 600, 600], g: [0, 0, 0, 0, 0, 0], cur: [0, 0],
    nt: [bGap(ta[0]), bGap(tb[0])], n: 0, wait: null, t: 0, w: null };
}
function battleStep(st, ta, tb) {
  const teams = [ta, tb], { hp, g, cur, nt } = st, ev = [];
  const rnd = n => (st.s = st.s * 48271 % 2147483647) % n;
  while (st.n < 160) {
    st.n++;
    const sd = nt[0] < nt[1] ? 0 : nt[1] < nt[0] ? 1 : rnd(2), o = 1 - sd;
    const mi = sd * 3 + cur[sd], ti = o * 3 + cur[o];
    const me = teams[sd][cur[sd]], tg = teams[o][cur[o]];
    const mult = typeMult(me.type, tg.type), skp = Math.floor(40 * (me.tec + B_K) / B_K);
    let mv, pw, acc, m2;
    if (g[mi] >= 100) { mv = "b"; acc = 100; [pw, m2] = mult > 0 ? [skp, mult] : [40, 2]; pw = Math.floor(pw * 5 / 2); g[mi] = 0; }
    else if (skp * mult * 90 > 40 * 2 * 95) { mv = "s"; pw = skp; acc = 90; m2 = mult; }
    else { mv = "n"; pw = 40; acc = 95; m2 = 2; }
    const hit = rnd(100) < acc;
    let crit = 0, dmg = 0;
    if (hit) {
      crit = rnd(100) < 6 ? 1 : 0;
      dmg = Math.max(Math.floor(pw * (me.atk + B_K) * m2 * (85 + rnd(16)) * (crit ? 3 : 2) / ((tg.def + B_K) * 400)), 1);
      hp[ti] = Math.max(0, hp[ti] - dmg); g[ti] += 10;
    }
    if (mv !== "b") g[mi] += 25;
    nt[sd] += bGap(me);
    const e = { s: sd, m: mv, h: hit ? 1 : 0, c: crit, x: m2, d: dmg, hp: hp[ti] };
    ev.push(e);
    if (hp[ti] === 0) {
      e.ko = 1;
      if (hp[o * 3] + hp[o * 3 + 1] + hp[o * 3 + 2] === 0) st.w = sd;
      else { st.wait = o; st.t = nt[sd]; }
      return ev;
    }
  }
  st.w = hp[0] + hp[1] + hp[2] >= hp[3] + hp[4] + hp[5] ? 0 : 1;
  ev.push({ to: 1 });
  return ev;
}
function battleChoose(st, side, idx, ta, tb) {
  if (st.wait !== side || !st.hp[side * 3 + idx]) throw new Error("고를 수 없어요");
  st.cur[side] = idx;
  st.nt[side] = st.t + Math.floor(bGap([ta, tb][side][idx]) / 2);
  st.wait = null;
  return [{ sw: 1, s: side, i: idx }, ...battleStep(st, ta, tb)];
}
function battleAutoIdx(st, ta, tb) {
  const side = st.wait, mine = [ta, tb][side], opp = [ta, tb][1 - side][st.cur[1 - side]].type;
  let best = null, bs = null;
  for (let i = 0; i < 3; i++) {
    if (!st.hp[side * 3 + i]) continue;
    const sc = typeMult(mine[i].type, opp) - typeMult(opp, mine[i].type);
    if (bs === null || sc > bs) { best = i; bs = sc; }
  }
  return best;
}
function simulateBattle(ta, tb, seed) {
  const st = battleNew(ta, tb, seed);
  const log = battleStep(st, ta, tb);
  while (st.w === null) log.push(...battleChoose(st, st.wait, battleAutoIdx(st, ta, tb), ta, tb));
  return { w: st.w, log };
}
// 고르기 화면용: 내 몬스터(t)가 상대(o)에게 유리한지
function matchup(t, o) {
  const mine = typeMult(t, o), theirs = typeMult(o, t);
  const x = v => ["×0", "×0.5", "×1", "", "×2"][v];
  return { label: mine > theirs ? "유리" : mine < theirs ? "불리" : "보통", cls: mine > theirs ? "good" : mine < theirs ? "bad" : "even",
    text: `내 기술 ${x(mine)} · 상대 기술 ${x(theirs)}` };
}

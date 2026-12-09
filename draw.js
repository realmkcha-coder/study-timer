// 공부몬(드래곤), 집중요괴, 이펙트, 막대그래프 그리기
"use strict";

const PANEL = "#262833";
const FIRE = ["#fffde7", "#fff59d", "#ffd54f", "#ffb74d", "#ff8a65", "#e5603d", "#a8432f", "#5e3530", "#3a2c30"];
const GOLD = ["#ffffff", "#fff9c4", "#fff176", "#ffd54f", "#c9a640", "#7a6a3a", "#3a3530"];
const PURPLE = ["#f3e5f5", "#ea80fc", "#ce93d8", "#b388ff", "#7c4dff", "#5e35b1", "#45306e", "#30293f"];
const PINK = ["#ffffff", "#ffcdd2", "#ef9a9a", "#e57373", "#b05a5a", "#5a3a40"];
const FONT = '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

// ---------- 기본 도형 ----------
function paint(c, fill, stroke, width) {
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke && width) { c.lineWidth = width; c.strokeStyle = stroke; c.lineJoin = "round"; c.stroke(); }
}

function tracePath(c, pts, closed, smooth) {
  c.beginPath();
  const n = pts.length;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (!smooth || n < 3) {
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n; i++) c.lineTo(pts[i][0], pts[i][1]);
    if (closed) c.closePath();
    return;
  }
  if (closed) {
    const m = mid(pts[n - 1], pts[0]);
    c.moveTo(m[0], m[1]);
    for (let i = 0; i < n; i++) {
      const e = mid(pts[i], pts[(i + 1) % n]);
      c.quadraticCurveTo(pts[i][0], pts[i][1], e[0], e[1]);
    }
    c.closePath();
  } else {
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n - 1; i++) {
      const e = i === n - 2 ? pts[n - 1] : mid(pts[i], pts[i + 1]);
      c.quadraticCurveTo(pts[i][0], pts[i][1], e[0], e[1]);
    }
  }
}

function ell(c, x, y, rx, ry, fill, stroke, w) {
  c.beginPath();
  c.ellipse(x, y, Math.abs(rx), Math.abs(ry), 0, 0, Math.PI * 2);
  paint(c, fill, stroke, w);
}

// 단위 좌표(x 오른쪽, y 위쪽, 바닥 y=0)로 그리는 도우미. S = 몸집 배율
class Pen {
  constructor(c, cx, gy, S) { Object.assign(this, { c, cx, gy, S }); }
  X(x) { return this.cx + x * this.S; }
  Y(y) { return this.gy - y * this.S; }
  pts(p) { return p.map(([x, y]) => [this.X(x), this.Y(y)]); }
  oval(x, y, rx, ry, fill, stroke, w) { ell(this.c, this.X(x), this.Y(y), rx * this.S, ry * this.S, fill, stroke, w); }
  poly(p, fill, stroke, w, smooth) { tracePath(this.c, this.pts(p), true, smooth); paint(this.c, fill, stroke, w); }
  line(p, stroke, w, smooth, cap) {
    tracePath(this.c, this.pts(p), false, smooth);
    this.c.lineCap = cap || "butt";
    paint(this.c, null, stroke, w);
    this.c.lineCap = "butt";
  }
  text(x, y, t, color, px) {
    const c = this.c;
    c.fillStyle = color; c.font = `${px}px "Segoe UI Symbol", ${FONT}`;
    c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText(t, this.X(x), this.Y(y));
  }
}

function shadow(c, cx, gy, rx) { ell(c, cx, gy + 1, rx, 6, "#15161b"); }

// ---------- 공부몬 (드래곤) ----------
function studyStage(level) {
  if (level === 0) return "알";
  if (level <= 3) return "아기용";
  if (level <= 6) return "꼬마용";
  if (level <= 9) return "어른용";
  return "최종진화 · 용왕 ★";
}

const DRAGON = {
  //       몸,        테두리,    배,        날개막,    뿔
  baby: ["#80cbc4", "#00695c", "#fff3c4", "#b2dfdb", "#fff8e1"],
  teen: ["#4fc3f7", "#01579b", "#fff3c4", "#b3e5fc", "#fff8e1"],
  adult: ["#5c6bc0", "#1a237e", "#ffe082", "#9fa8da", "#eeeeee"],
  final: ["#d32f2f", "#4a0d0d", "#ffd54f", "#ff8a65", "#ffca28"],
};
const SHAPE = {
  baby: { body: [.4, .4, .4], head: [1.0, .42, .36], snout: [.87, .22, .13], wing: [.6, .32],
    tail: [[.3, .22], [.6, .1], [.78, .25]], tw: .13, flame: [.8, .36, .55],
    leg: [.2, .06, .16, .09], arm: [.33, .45, .08, .12], height: 1.4 },
  teen: { body: [.45, .38, .45], head: [1.08, .34, .29], snout: [.97, .2, .12], wing: [.75, .6],
    tail: [[.3, .22], [.65, .08], [.9, .28], [.95, .48]], tw: .13, flame: [.95, .6, .75],
    leg: [.22, .07, .16, .09], arm: [.36, .52, .08, .14], height: 1.6 },
  adult: { body: [.55, .44, .52], head: [1.36, .3, .24], snout: [1.24, .21, .13], wing: [.95, 1.0],
    tail: [[.32, .25], [.75, .08], [1.0, .32], [1.02, .62]], tw: .15, flame: [1.02, .76, 1.0],
    leg: [.26, .09, .18, .1], arm: [.4, .65, .09, .17], height: 1.9 },
};

function flame(p, x, y, f) {
  p.poly([[x, y + .32 * f], [x + .12 * f, y + .08 * f], [x + .1 * f, y - .06 * f], [x, y - .12 * f],
    [x - .1 * f, y - .06 * f], [x - .12 * f, y + .08 * f]], "#ff7043", "#e64a19", 2, true);
  p.poly([[x, y + .17 * f], [x + .06 * f, y + .01 * f], [x, y - .07 * f], [x - .06 * f, y + .01 * f]],
    "#fff176", null, 0, true);
}

function wing(p, side, sh, ws, fill, dark) {
  const base = [[.15, sh], [.15 + .4 * ws, sh + .8 * ws], [.15 + 1.0 * ws, sh + .62 * ws],
    [.15 + .82 * ws, sh + .32 * ws], [.15 + .62 * ws, sh + .12 * ws],
    [.15 + .42 * ws, sh - .05 * ws], [.15 + .22 * ws, sh - .12 * ws]];
  const pts = base.map(([x, y]) => [side * x, y]);
  p.poly(pts, fill, dark, 2);
  for (const k of [3, 4, 5]) p.line([pts[1], pts[k]], dark, 1);
  p.line([pts[0], pts[1], pts[2]], dark, 3);
}

// 반환: 이펙트용 [중심x, 중심y, 반너비, 반높이]
function drawDragon(c, level, W, H, bob = 0, shakeX = 0, t = 0) {
  const gy = H - 14;
  const S = 30 + level * 5.8;
  const cx = W / 2 - (level ? 0.12 * S : 0);
  shadow(c, cx, gy, S * .6);
  c.save();
  c.translate(shakeX, bob);
  const p = new Pen(c, cx, gy, S);
  let geom;

  if (level === 0) { // 용의 알
    p.oval(0, .62, .48, .62, "#e0f2f1", "#4db6ac", 2);
    for (const [x, y, rx, ry] of [[-.2, .85, .12, .1], [.18, .55, .1, .09], [-.08, .28, .09, .07], [.22, 1.0, .07, .06]])
      p.oval(x, y, rx, ry, "#4db6ac");
    p.line([[-.36, .9], [-.2, .8], [-.08, .93], [.06, .8], [.2, .92], [.34, .82]], "#00695c", 2);
    geom = [cx, p.Y(.62), .48 * S, .62 * S];
  } else {
    const stage = level <= 3 ? "baby" : level <= 6 ? "teen" : level <= 9 ? "adult" : "final";
    const [body, dark, belly, wingc, hornc] = DRAGON[stage];
    const sh = SHAPE[stage === "final" ? "adult" : stage];
    const [by, brx, bry] = sh.body, [hy, hrx, hry] = sh.head, [sy, srx, sry] = sh.snout;
    const big = stage === "adult" || stage === "final";

    if (stage === "final") { // 용왕의 오라
      p.oval(.1, .95, 1.25, 1.0, "#3b2020", "#ffca28", 2);
      for (const [x, y] of [[-1.0, 1.7], [1.05, 1.6], [-1.05, .4], [.6, 1.85]]) p.text(x, y, "✦", "#fff176", 19);
    }
    for (const s of [-1, 1]) wing(p, s, sh.wing[0], sh.wing[1], wingc, dark);
    p.line(sh.tail, dark, sh.tw * S + 4, true, "round");
    p.line(sh.tail, body, sh.tw * S, true, "round");
    const [fx, fy, ff] = sh.flame;
    const flick = 1 + 0.07 * Math.sin(t / 70) + 0.04 * Math.sin(t / 37);
    flame(p, fx, fy, ff * (stage === "final" ? 1.3 : 1) * flick);

    const [lx, ly, lrx, lry] = sh.leg;
    for (const s of [-1, 1]) {
      p.oval(s * lx, ly, lrx, lry, body, dark, 2);
      if (big) for (const k of [-1, 0, 1]) p.oval(s * lx + k * .07, ly - .07, .025, .025, "white");
    }
    p.oval(0, by, brx, bry, body, dark, 3);
    const bey = by - .05, berx = brx * .62, bery = bry * .78;
    p.oval(0, bey, berx, bery, belly);
    if (stage !== "baby") { // 배 줄무늬
      for (const k of [1, 2, 3]) {
        const yy = bey - bery + k * (2 * bery / 4);
        const w = berx * Math.sqrt(Math.max(0, 1 - ((yy - bey) / bery) ** 2)) * .9;
        p.line([[-w, yy], [w, yy]], "#d7b65a", 2);
      }
    }
    const [ax, ay, arx, ary] = sh.arm;
    for (const s of [-1, 1]) p.oval(s * ax, ay, arx, ary, body, dark, 2);
    if (big) p.oval(0, 1.05, .2, .25, body, dark, 2); // 목

    const horn = stage === "baby" ? [[.12, hy + .22], [.24, hy + .19], [.22, hy + .4]]
      : stage === "teen" ? [[.08, hy + .17], [.2, hy + .17], [.28, hy + .47]]
        : [[.08, hy + .12], [.22, hy + .09], [.4, hy + .52]];
    for (const s of [-1, 1]) p.poly(horn.map(([x, y]) => [s * x, y]), hornc, dark, 2);

    p.oval(0, hy, hrx, hry, body, dark, 3);
    p.oval(0, sy, srx, sry, body, dark, 2);
    for (const s of [-1, 1]) p.oval(s * .06, sy + .03, .02, .015, dark);

    if (stage === "baby") {
      for (const s of [-1, 1]) {
        p.oval(s * .17, hy + .07, .1, .1, "white", dark, 1);
        p.oval(s * .17, hy + .05, .07, .075, "#222");
        p.oval(s * .17 + .03, hy + .09, .025, .025, "white");
        p.oval(s * .3, hy - .1, .06, .035, "#f48fb1");
      }
      p.line([[-.08, sy - .05], [0, sy - .08], [.08, sy - .05]], dark, 2, true);
    } else if (stage === "teen") {
      for (const s of [-1, 1]) {
        p.oval(s * .14, hy + .06, .075, .075, "white", dark, 1);
        p.oval(s * .14, hy + .05, .05, .055, "#222");
        p.oval(s * .14 + .02, hy + .08, .018, .018, "white");
      }
      p.line([[-.1, sy - .06], [0, sy - .08], [.1, sy - .06]], dark, 2, true);
    } else {
      const pupil = stage === "final" ? "#b71c1c" : "#111";
      for (const s of [-1, 1]) {
        p.oval(s * .13, hy + .05, .07, .05, "#fff59d", dark, 1);
        p.oval(s * .13, hy + .05, .016, .045, pupil);
        p.line([[s * .04, hy + .09], [s * .23, hy + .15]], dark, 3);
      }
      p.line([[-.14, sy - .07], [.14, sy - .07]], dark, 2);
      for (const s of [-1, 1]) p.poly([[s * .1, sy - .07], [s * .05, sy - .07], [s * .075, sy - .14]], "white");
    }
    const h = sh.height;
    geom = [cx, p.Y(h / 2), .6 * S, h / 2 * S];
  }
  c.restore();
  return geom;
}

// ---------- 집중요괴 ----------
function drawDemon(c, level, W, H, bob = 0, shakeX = 0) {
  const gy = H - 14;
  const r = 18 + Math.min(level, 10) * 6.5;
  const cx = W / 2, cy = gy - r;
  shadow(c, cx, gy, r * .9);
  c.save();
  c.translate(shakeX, bob);
  const shades = ["#9575cd", "#7e57c2", "#673ab7", "#5e35b1", "#512da8", "#4527a0", "#311b92"];
  const body = shades[Math.min(level, shades.length - 1)];

  if (level >= 10) ell(c, cx, cy - r * .075, r * 1.3, r * 1.175, "#3a1d24", "#e53935", 2); // 붉은 기운
  for (const s of [-1, 1]) { // 뿔
    tracePath(c, [[cx + s * r * .65, cy - r * .55], [cx + s * r * .3, cy - r * .85], [cx + s * r * .8, cy - r * 1.25]], true);
    paint(c, "#eeeeee", "#9e9e9e", 1);
  }
  // 유령 같은 몸통 (아래가 물결 모양)
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const a = Math.PI + Math.PI * i / 12;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a) * .95]);
  }
  pts.push([cx + r, cy + r * .85]);
  const waves = 4;
  for (let i = 0; i <= waves * 2; i++) {
    pts.push([cx + r - (2 * r) * i / (waves * 2), i % 2 === 0 ? cy + r : cy + r * .72]);
  }
  pts.push([cx - r, cy + r * .85]);
  tracePath(c, pts, true, true);
  paint(c, body, "#1a0f3a", 3);

  const ex = r * .36, ey = cy - r * .15, er = Math.max(3, r * .16);
  const pupil = level >= 3 ? "#e53935" : "#222";
  for (const s of [-1, 1]) {
    const x = cx + s * ex;
    ell(c, x, ey, er, er, "#fff59d");
    ell(c, x, ey, er * .5, er * .5, pupil);
    tracePath(c, [[x - s * er * 1.2, ey - er * 1.9], [x + s * er * 1.1, ey - er * 1.1]], false);
    paint(c, null, "#1a0f3a", Math.max(2, Math.floor(r / 14)));
  }
  if (level >= 5) { // 이마의 세 번째 눈
    const er3 = er * .7;
    ell(c, cx, cy - r * .55, er3, er3, "#fff59d");
    ell(c, cx, cy - r * .55, er3 * .5, er3 * .5, "#e53935");
  }
  const my = cy + r * .3;
  c.beginPath();
  c.ellipse(cx, my + r * .125, r * .4, r * .225, 0, 0, Math.PI, true);
  c.closePath();
  paint(c, "#1a0f3a");
  for (const s of [-1, 1]) { // 송곳니
    tracePath(c, [[cx + s * r * .25, my + r * .02], [cx + s * r * .12, my + r * .02], [cx + s * r * .18, my + r * .2]], true);
    paint(c, "white");
  }
  c.restore();
  return [cx, cy, r, r];
}

// ---------- 캐릭터 + 이펙트 (애니메이션) ----------
const PETS = new Set();
const rand = (a, b) => a + Math.random() * (b - a);

class Pet {
  constructor(canvas, kind) {
    this.canvas = canvas; this.kind = kind;
    this.ctx = canvas.getContext("2d");
    this.level = 0; this.running = false;
    this.particles = []; this.flash = null; this.shakeUntil = 0;
    this.fxAcc = 0; this.fxTick = 0;
    this.phase = kind === "demon" ? Math.PI : 0;
    this.W = 240; this.H = 230;
    this.geom = [120, 115, 40, 40];
    PETS.add(this);
  }
  spawn(kind, x, y, o = {}) {
    const life = o.life || 30;
    this.particles.push({ kind, x, y, vx: o.vx || 0, vy: o.vy || 0, size: o.size || 4, life, max: life,
      colors: o.colors || FIRE, text: o.text || "✦" });
  }
  burst(colors, n = 18, text = null) {
    const [cx, cy, hw, hh] = this.geom;
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n + rand(-.15, .15), sp = rand(2.5, 5.5);
      this.spawn("dot", cx, cy, { vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, size: rand(3, 6), life: rand(14, 22), colors });
    }
    this.spawn("ring", cx, cy, { vx: 4, size: hw * .5, life: 14, colors });
    if (text) this.spawn("text", cx + hw * .9, cy - hh * .6, { vy: -1.5, size: 16, life: 26, colors: PINK, text });
  }
  shake() { this.shakeUntil = performance.now() + 220; }
  levelUp(text, color, colors) {
    this.flash = { text, color, until: performance.now() + 2000 };
    this.burst(colors, 30);
  }
  frame(t, dt) {
    const cv = this.canvas, c = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const cssW = cv.clientWidth;
    if (!cssW) return;
    const pxW = Math.round(cssW * dpr), pxH = Math.round(cssW * this.H / this.W * dpr);
    if (cv.width !== pxW || cv.height !== pxH) { cv.width = pxW; cv.height = pxH; }
    const k = Math.min(dt / 40, 3);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, pxW, pxH);
    const sc = pxW / this.W;
    c.setTransform(sc, 0, 0, sc, 0, 0);

    const bob = 3 * Math.sin(t / 600 * Math.PI + this.phase);
    const shakeX = t < this.shakeUntil ? 6 * Math.sin(t / 18) : 0;
    this.geom = this.kind === "dragon"
      ? drawDragon(c, this.level, this.W, this.H, bob, shakeX, t)
      : drawDemon(c, this.level, this.W, this.H, bob, shakeX);

    // 공부 중이면 드래곤에게서 불꽃 기운이 피어오름
    if (this.running && this.kind === "dragon") {
      const [cx, cy, hw, hh] = this.geom;
      this.fxAcc += k;
      while (this.fxAcc >= 1) {
        this.fxAcc -= 1; this.fxTick++;
        if (Math.random() < .7)
          this.spawn("dot", cx + rand(-hw, hw), cy + rand(0, hh),
            { vx: rand(-.4, .4), vy: -rand(1.5, 3.2), size: rand(2.5, 5.5), life: rand(22, 38), colors: FIRE });
        if (Math.random() < .1)
          this.spawn("text", cx + rand(-hw * 1.3, hw * 1.3), cy + rand(-hh, hh),
            { vy: -1, size: rand(9, 14), life: 30, colors: GOLD });
        if (this.fxTick % 30 === 0)
          this.spawn("ring", cx, cy, { vx: 2.2, size: hw * .8, life: 28, colors: FIRE.slice(1) });
      }
    }

    const alive = [];
    for (const p of this.particles) {
      p.life -= k;
      if (p.life <= 0) continue;
      const tt = 1 - p.life / p.max;
      const col = p.colors[Math.min(Math.floor(tt * p.colors.length), p.colors.length - 1)];
      if (p.kind === "ring") {
        p.size += p.vx * k;
        c.beginPath(); c.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        c.lineWidth = 2; c.strokeStyle = col; c.stroke();
      } else {
        p.x += p.vx * k; p.y += p.vy * k;
        if (p.kind === "dot") {
          ell(c, p.x, p.y, p.size * (.35 + .65 * (1 - tt)), p.size * (.35 + .65 * (1 - tt)), col);
        } else {
          c.fillStyle = col; c.font = `bold ${Math.round(p.size * 1.33)}px "Segoe UI Symbol", ${FONT}`;
          c.textAlign = "center"; c.textBaseline = "middle";
          c.fillText(p.text, p.x, p.y);
        }
      }
      alive.push(p);
    }
    this.particles = alive;

    if (this.flash && t < this.flash.until) {
      c.fillStyle = this.flash.color; c.font = `bold 19px ${FONT}`;
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(this.flash.text, this.W / 2, 18);
    }
  }
}

let lastFrame = performance.now();
function petLoop(t) {
  const dt = t - lastFrame; lastFrame = t;
  for (const pet of PETS) {
    if (!pet.canvas.isConnected) { PETS.delete(pet); continue; }
    if (pet.canvas.offsetParent !== null) pet.frame(t, dt);
  }
  requestAnimationFrame(petLoop);
}
requestAnimationFrame(petLoop);

// ---------- 막대그래프 ----------
function drawBars(canvas, labels, secs, hi, valueText) {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  const c = canvas.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = PANEL; c.fillRect(0, 0, W, H);
  const L = 40, R = 8, T = 22, B = 26, pw = W - L - R, ph = H - T - B;
  const hours = secs.map(s => s / 3600);
  const mx = Math.max(1, ...hours);
  const step = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find(s => mx / s <= 5);
  const top = Math.ceil(mx / step) * step;

  c.font = `10px ${FONT}`; c.textBaseline = "middle"; c.textAlign = "right";
  for (let i = 0; i <= Math.round(top / step); i++) {
    const v = i * step, y = T + ph - v / top * ph;
    c.strokeStyle = "#3a3d4d"; c.lineWidth = 1;
    c.beginPath(); c.moveTo(L, y); c.lineTo(L + pw, y); c.stroke();
    c.fillStyle = "#9aa0a6"; c.fillText(`${+v.toFixed(1)}h`, L - 6, y);
  }
  const n = secs.length, slot = pw / n, bw = slot * .66;
  const every = slot >= 16 ? 1 : 5;
  c.textAlign = "center";
  hours.forEach((h, i) => {
    const x0 = L + i * slot + (slot - bw) / 2;
    if (h > 0) {
      const y0 = T + ph - h / top * ph;
      c.fillStyle = i === hi ? "#ffb74d" : "#4fc3f7";
      c.beginPath();
      if (c.roundRect) c.roundRect(x0, y0, bw, T + ph - y0, [Math.min(3, bw / 2), Math.min(3, bw / 2), 0, 0]);
      else c.rect(x0, y0, bw, T + ph - y0);
      c.fill();
      if (slot >= 18) {
        c.fillStyle = "#f2f2f2"; c.font = `${n > 12 ? 9 : 11}px ${FONT}`;
        c.fillText(valueText(h), x0 + bw / 2, y0 - 8);
      }
    }
    if (i === hi || every === 1 || (i + 1) % every === 0 || i === 0) {
      c.fillStyle = i === hi ? "#ffb74d" : "#9aa0a6"; c.font = `10px ${FONT}`;
      c.fillText(labels[i], L + i * slot + slot / 2, T + ph + 14);
    }
  });
  c.strokeStyle = "#9aa0a6";
  c.beginPath(); c.moveTo(L, T + ph); c.lineTo(L + pw, T + ph); c.stroke();
  return x => { const i = Math.floor((x - L) / slot); return i >= 0 && i < n ? i : -1; };
}

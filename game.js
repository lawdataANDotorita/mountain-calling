'use strict';

// ============================================================
// roundRect polyfill
// ============================================================
if (!CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    this.beginPath();
    this.moveTo(x + r, y);
    this.lineTo(x + w - r, y);
    this.quadraticCurveTo(x + w, y, x + w, y + r);
    this.lineTo(x + w, y + h - r);
    this.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    this.lineTo(x + r, y + h);
    this.quadraticCurveTo(x, y + h, x, y + h - r);
    this.lineTo(x, y + r);
    this.quadraticCurveTo(x, y, x + r, y);
    this.closePath();
  };
}

// ============================================================
// 1. CONFIG
// ============================================================
const CONFIG = {
  gravity: 0.54,
  playerSpeed: 5.0,
  playerJump: -13.0,
  playerW: 14,
  playerH: 22,

  parentBaseSpeed: 0.62,
  parentSpeedGrowth: 0.00011,

  stripHeight: 100,
  platformMinW: 70,
  platformMaxW: 128,
  platformH: 13,

  connectionSafe: 240,
  connectionDanger: 440,
  meterDrain: 0.18,
  meterFill: 0.20,

  voiceMax: 100,
  voiceRecharge: 0.14,
  callCost: 32,
  callSlowFrames: 210,
  callSlowFactor: 0.18,

  rockBaseInterval: 300,
  rockIntervalMin: 130,

  livesStart: 3,
  invincibleFrames: 90,
  preGenStrips: 28,
};

// ============================================================
// 2. AUDIO (Web Audio API — no external files)
// ============================================================
let audioCtx = null;
function getAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}
function playTone({ freq = 440, type = 'sine', dur = 0.12, gain = 0.25, detune = 0 } = {}) {
  try {
    const ctx = getAudio();
    const osc = ctx.createOscillator();
    const g   = ctx.createGain();
    osc.connect(g); g.connect(ctx.destination);
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = detune;
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + dur);
  } catch (_) {}
}

function sfxJump() {
  playTone({ freq: 310, type: 'triangle', dur: 0.13, gain: 0.18 });
  playTone({ freq: 520, type: 'triangle', dur: 0.08, gain: 0.09 });
}
function sfxLand() {
  playTone({ freq: 140, type: 'square', dur: 0.07, gain: 0.14 });
}
function sfxCall() {
  playTone({ freq: 450, type: 'sine', dur: 0.45, gain: 0.28 });
  setTimeout(() => playTone({ freq: 380, type: 'sine', dur: 0.35, gain: 0.14 }), 200);
  setTimeout(() => playTone({ freq: 300, type: 'sine', dur: 0.25, gain: 0.06 }), 480);
}
function sfxHit() {
  playTone({ freq: 180, type: 'sawtooth', dur: 0.22, gain: 0.28 });
}
function sfxDeath() {
  [420, 310, 210, 150].forEach((f, i) =>
    setTimeout(() => playTone({ freq: f, type: 'sine', dur: 0.35, gain: 0.22 }), i * 130)
  );
}
function sfxNewBest() {
  [523, 659, 784, 1047].forEach((f, i) =>
    setTimeout(() => playTone({ freq: f, type: 'sine', dur: 0.18, gain: 0.2 }), i * 90)
  );
}

// ============================================================
// Canvas + resize
// ============================================================
const canvas = document.getElementById('gameCanvas');
const ctx    = canvas.getContext('2d');
let W = 0, H = 0;

function resize() {
  const maxW = Math.min(window.innerWidth,  520);
  const maxH = Math.min(window.innerHeight, 700);
  const aspect = 0.72; // width / height
  if (maxW / maxH < aspect) {
    W = Math.floor(maxW * 0.97);
    H = Math.floor(W / aspect);
  } else {
    H = Math.floor(maxH * 0.97);
    W = Math.floor(H * aspect);
  }
  canvas.width  = W;
  canvas.height = H;
}
window.addEventListener('resize', resize);
resize();

// ============================================================
// 3. STATE
// ============================================================
let gameState  = 'start';   // 'start' | 'playing' | 'gameover'
let frame      = 0;
let score      = 0;
let highScore  = parseInt(localStorage.getItem('mtncalling_hs') || '0', 10);

let player, parents;
let platforms    = [];
let genFrontierY = 0;
let startWorldY  = 0;
let lastMainPlatX = 0;

let rocks    = [];
let nextRock = 0;

let connectionMeter = 100;
let voice           = CONFIG.voiceMax;
let callActive      = false;
let callFramesLeft  = 0;

let invincible = 0;
let lives      = CONFIG.livesStart;

let cameraY    = 0;
let particles  = [];
let stars      = [];

let gameOverReason = '';
let newBest        = false;

// ============================================================
// 4. INPUT (keyboard + touch)
// ============================================================
const keys = { left: false, right: false, up: false };
let callKeyDown = false;

document.addEventListener('keydown', e => {
  if (['ArrowLeft',  'a', 'A'].includes(e.key)) keys.left  = true;
  if (['ArrowRight', 'd', 'D'].includes(e.key)) keys.right = true;
  if (['ArrowUp', 'w', 'W', ' '].includes(e.key)) { keys.up = true; e.preventDefault(); }
  if (['z', 'Z'].includes(e.key)) {
    if (!callKeyDown) { callKeyDown = true; tryCall(); }
  }
  if ([' ', 'Enter'].includes(e.key)) {
    e.preventDefault();
    handleAction();
  }
});
document.addEventListener('keyup', e => {
  if (['ArrowLeft',  'a', 'A'].includes(e.key)) keys.left  = false;
  if (['ArrowRight', 'd', 'D'].includes(e.key)) keys.right = false;
  if (['ArrowUp', 'w', 'W', ' '].includes(e.key)) keys.up  = false;
  if (['z', 'Z'].includes(e.key)) callKeyDown = false;
});

if ('ontouchstart' in window) {
  document.getElementById('touch-controls').style.display = 'flex';
}
function addTouch(id, key) {
  const btn = document.getElementById(id);
  if (!btn) return;
  btn.addEventListener('touchstart', e => { e.preventDefault(); keys[key] = true; handleAction(); }, { passive: false });
  btn.addEventListener('touchend',   e => { e.preventDefault(); keys[key] = false; }, { passive: false });
}
function addCallTouch(id) {
  const btn = document.getElementById(id);
  if (!btn) return;
  btn.addEventListener('touchstart', e => { e.preventDefault(); tryCall(); handleAction(); }, { passive: false });
}
addTouch('btn-left',  'left');
addTouch('btn-right', 'right');
addTouch('btn-jump',  'up');
addCallTouch('btn-call');

canvas.addEventListener('click',      handleAction);
canvas.addEventListener('touchstart', e => { e.preventDefault(); handleAction(); }, { passive: false });

function handleAction() {
  if (gameState === 'start')    startGame();
  else if (gameState === 'gameover') startGame();
}

// ============================================================
// 5. ENTITIES
// ============================================================
function createPlayer(x, y) {
  return { x, y, vx: 0, vy: 0, onGround: false, prevY: y, walkFrame: 0 };
}
function createParents(x, y) {
  return { x, y, walkFrame: 0 };
}
function createPlatform(x, y, w, crumble) {
  return { x, y, w, h: CONFIG.platformH, crumble: !!crumble, crumbleTimer: 0 };
}
function createRock(x, y) {
  return {
    x, y,
    vx: (Math.random() - 0.5) * 1.8,
    vy: 2.0 + Math.random() * 2.5,
    r:  6 + Math.random() * 5,
  };
}

// ============================================================
// Platform generation
// ============================================================
function generateStrips(count) {
  for (let i = 0; i < count; i++) {
    genFrontierY -= CONFIG.stripHeight;
    const maxDrift = W * 0.28;
    const w1  = rnd(CONFIG.platformMinW, CONFIG.platformMaxW);
    const cx1 = clamp(lastMainPlatX + rnd(-maxDrift, maxDrift), 30 + w1 / 2, W - 30 - w1 / 2);
    platforms.push(createPlatform(cx1 - w1 / 2, genFrontierY, w1, Math.random() < 0.11));
    lastMainPlatX = cx1;

    if (Math.random() < 0.5) {
      const w2 = rnd(CONFIG.platformMinW, CONFIG.platformMaxW);
      const x2 = rnd(20, W - w2 - 20);
      platforms.push(createPlatform(x2, genFrontierY - rnd(8, 32), w2, Math.random() < 0.08));
    }
  }
}

function rnd(a, b)       { return a + Math.random() * (b - a); }
function clamp(v, a, b)  { return Math.max(a, Math.min(b, v)); }
function lerp(a, b, t)   { return a + (b - a) * t; }

// ============================================================
// Stars
// ============================================================
function initStars() {
  stars = [];
  for (let i = 0; i < 110; i++) {
    stars.push({
      x:  Math.random() * W,
      y:  Math.random() * H,        // screen-relative (parallax layer)
      r:  Math.random() * 1.4 + 0.3,
      b:  Math.random(),
    });
  }
}

// ============================================================
// GAME START
// ============================================================
function startGame() {
  gameState       = 'playing';
  frame           = 0;
  score           = 0;
  lives           = CONFIG.livesStart;
  connectionMeter = 100;
  voice           = CONFIG.voiceMax;
  callActive      = false;
  callFramesLeft  = 0;
  invincible      = 0;
  particles       = [];
  rocks           = [];
  platforms       = [];
  gameOverReason  = '';
  newBest         = false;
  keys.left = keys.right = keys.up = false;

  startWorldY     = 5000;
  genFrontierY    = startWorldY;
  lastMainPlatX   = W / 2;

  // Starting ground platform
  platforms.push(createPlatform(W / 2 - 60, startWorldY + 10, 120, false));
  generateStrips(CONFIG.preGenStrips);

  player  = createPlayer(W / 2 - CONFIG.playerW / 2, startWorldY - CONFIG.playerH);
  parents = createParents(W / 2, startWorldY - 230);

  cameraY  = player.y - H * 0.72;
  nextRock = CONFIG.rockBaseInterval;
  initStars();
}

// ============================================================
// 6. GAME LOGIC (update)
// ============================================================
function tryCall() {
  if (gameState !== 'playing') return;
  if (voice < CONFIG.callCost)  return;
  if (callActive)               return;
  voice          -= CONFIG.callCost;
  callActive      = true;
  callFramesLeft  = CONFIG.callSlowFrames;
  sfxCall();
  spawnRings(player.x + CONFIG.playerW / 2, player.y + CONFIG.playerH / 2);
}

function spawnRings(wx, wy) {
  for (let i = 0; i < 5; i++) {
    particles.push({ type: 'ring', wx, wy, r: i * 10, maxR: 60 + i * 18, alpha: 0.75, speed: 2.2 + i * 0.3 });
  }
}
function spawnDust(wx, wy) {
  for (let i = 0; i < 5; i++) {
    particles.push({ type: 'dust', wx, wy: wy + rnd(-4, 4), vx: rnd(-1.8, 1.8), vy: rnd(-2.5, -0.5), alpha: 0.7, r: rnd(2, 5) });
  }
}
function spawnHitBurst(wx, wy) {
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const s = rnd(1.5, 5);
    particles.push({ type: 'shard', wx, wy, vx: Math.cos(a) * s, vy: Math.sin(a) * s, alpha: 1.0, r: rnd(2, 5) });
  }
}

function updateParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    if (p.type === 'ring') {
      p.r     += p.speed;
      p.alpha -= 0.016;
      if (p.alpha <= 0 || p.r >= p.maxR) { particles.splice(i, 1); }
    } else if (p.type === 'dust') {
      p.wx    += p.vx;
      p.wy    += p.vy;
      p.vy    += 0.12;
      p.alpha -= 0.028;
      if (p.alpha <= 0) { particles.splice(i, 1); }
    } else if (p.type === 'shard') {
      p.wx    += p.vx;
      p.wy    += p.vy;
      p.vy    += 0.18;
      p.alpha -= 0.022;
      if (p.alpha <= 0) { particles.splice(i, 1); }
    }
  }
}

function update() {
  // --- Parent movement ---
  const rawSpeed    = CONFIG.parentBaseSpeed + frame * CONFIG.parentSpeedGrowth;
  const parentSpeed = callActive ? rawSpeed * CONFIG.callSlowFactor : rawSpeed;
  parents.y        -= parentSpeed;
  parents.x         = W / 2 + Math.sin(frame * 0.038) * 22;
  parents.x         = clamp(parents.x, 35, W - 35);
  parents.walkFrame += parentSpeed * 0.18;

  if (callActive) {
    callFramesLeft--;
    if (callFramesLeft <= 0) callActive = false;
  }

  // Voice recharge
  voice = Math.min(CONFIG.voiceMax, voice + CONFIG.voiceRecharge);

  // --- Player input ---
  player.vx = 0;
  if (keys.left)  player.vx = -CONFIG.playerSpeed;
  if (keys.right) player.vx =  CONFIG.playerSpeed;
  if (keys.up && player.onGround) {
    player.vy       = CONFIG.playerJump;
    player.onGround = false;
    sfxJump();
    spawnDust(player.x + CONFIG.playerW / 2, player.y + CONFIG.playerH);
  }

  // Gravity + movement
  player.vy    += CONFIG.gravity;
  player.prevY  = player.y;
  player.y     += player.vy;
  player.x     += player.vx;
  player.x      = clamp(player.x, 0, W - CONFIG.playerW);

  if (player.vx !== 0 && player.onGround) player.walkFrame += 0.28;

  // --- Platform collision (land on top only) ---
  player.onGround = false;
  for (let i = platforms.length - 1; i >= 0; i--) {
    const plat = platforms[i];
    if (
      player.x + CONFIG.playerW > plat.x &&
      player.x               < plat.x + plat.w &&
      player.prevY + CONFIG.playerH <= plat.y + 1 &&
      player.y     + CONFIG.playerH >= plat.y &&
      player.vy >= 0
    ) {
      player.y        = plat.y - CONFIG.playerH;
      player.vy       = 0;
      if (!player.onGround) {
        sfxLand();
        spawnDust(player.x + CONFIG.playerW / 2, plat.y);
      }
      player.onGround = true;

      if (plat.crumble) {
        plat.crumbleTimer++;
        if (plat.crumbleTimer >= 42) platforms.splice(i, 1);
      }
      break;
    }
  }

  // --- Camera smooth follow ---
  const targetCam = player.y - H * 0.72;
  cameraY += (targetCam - cameraY) * 0.09;

  // --- Generate platforms ahead ---
  if (genFrontierY > cameraY - H * 0.6) generateStrips(5);
  // Prune far-below platforms
  platforms = platforms.filter(p => p.y < cameraY + H + 250);

  // --- Score (altitude) ---
  score = Math.max(score, Math.floor((startWorldY - player.y) / 8));

  // --- Connection meter ---
  const dist = player.y - parents.y; // positive = player below parents
  if (dist > CONFIG.connectionDanger) {
    connectionMeter -= CONFIG.meterDrain;
  } else if (dist < CONFIG.connectionSafe) {
    connectionMeter += CONFIG.meterFill;
  }
  connectionMeter = clamp(connectionMeter, 0, 100);

  // --- Rock spawning ---
  nextRock--;
  if (nextRock <= 0) {
    const interval = Math.max(CONFIG.rockIntervalMin, CONFIG.rockBaseInterval - frame * 0.038);
    nextRock = Math.floor(interval * rnd(0.8, 1.2));
    rocks.push(createRock(rnd(20, W - 20), cameraY - 40));
  }

  // --- Update rocks ---
  for (let i = rocks.length - 1; i >= 0; i--) {
    const rock = rocks[i];
    rock.x += rock.vx;
    rock.y += rock.vy;
    rock.vy += 0.12;

    // Player collision
    if (invincible <= 0) {
      const cx = player.x + CONFIG.playerW / 2;
      const cy = player.y + CONFIG.playerH / 2;
      const dx = rock.x - cx, dy = rock.y - cy;
      if (Math.sqrt(dx * dx + dy * dy) < rock.r + 10) {
        lives--;
        invincible = CONFIG.invincibleFrames;
        sfxHit();
        spawnHitBurst(rock.x, rock.y);
        rocks.splice(i, 1);
        if (lives <= 0) { endGame('rock'); return; }
        continue;
      }
    }
    if (rock.y > cameraY + H + 100) rocks.splice(i, 1);
  }

  if (invincible > 0) invincible--;

  // --- Player falls below camera ---
  if (player.y > cameraY + H + 60) {
    lives--;
    if (lives <= 0) { endGame('fall'); return; }
    sfxHit();
    player.y  = parents.y + 180;
    player.x  = clamp(parents.x - CONFIG.playerW / 2, 0, W - CONFIG.playerW);
    player.vy = 0;
    player.vx = 0;
    invincible = CONFIG.invincibleFrames * 2;
    connectionMeter = Math.max(connectionMeter, 25);
  }

  // --- Bond broken ---
  if (connectionMeter <= 0) { endGame('lost'); return; }

  updateParticles();
}

function endGame(reason) {
  gameState      = 'gameover';
  gameOverReason = reason;
  newBest        = score > highScore;
  if (newBest) {
    highScore = score;
    localStorage.setItem('mtncalling_hs', highScore);
    sfxNewBest();
  } else {
    sfxDeath();
  }
}

// ============================================================
// 7. RENDERER (draw)
// ============================================================

function drawBackground() {
  const altitude   = Math.max(0, startWorldY - player.y);
  const dark       = Math.min(1, altitude / 2800);
  const topR = Math.floor(lerp(14, 4,  dark));
  const topG = Math.floor(lerp(18, 6,  dark));
  const topB = Math.floor(lerp(55, 18, dark));
  const botR = Math.floor(lerp(38, 15, dark));
  const botG = Math.floor(lerp(48, 22, dark));
  const botB = Math.floor(lerp(105, 50, dark));

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, `rgb(${topR},${topG},${topB})`);
  grad.addColorStop(1, `rgb(${botR},${botG},${botB})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Stars (parallax: scroll at 10% of world speed)
  const starAlpha = Math.min(1, dark * 1.8);
  if (starAlpha > 0.05) {
    ctx.save();
    const starOffset = cameraY * 0.1;
    for (const s of stars) {
      const sy = ((s.y - starOffset % H) + H * 4) % H;
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(frame * 0.018 + s.b * 9));
      ctx.globalAlpha = starAlpha * tw * (0.4 + 0.6 * s.b);
      ctx.fillStyle   = '#ffffff';
      ctx.beginPath();
      ctx.arc(s.x, sy, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Distant mountain silhouette
  ctx.save();
  ctx.globalAlpha = 0.12 + dark * 0.08;
  ctx.fillStyle   = '#3355aa';
  ctx.beginPath();
  const mpts = [
    0, H,
    W * 0.08, H * 0.52,
    W * 0.18, H * 0.7,
    W * 0.32, H * 0.22,
    W * 0.48, H * 0.58,
    W * 0.60, H * 0.18,
    W * 0.75, H * 0.52,
    W * 0.88, H * 0.32,
    W, H * 0.62,
    W, H,
  ];
  ctx.moveTo(mpts[0], mpts[1]);
  for (let i = 2; i < mpts.length; i += 2) ctx.lineTo(mpts[i], mpts[i + 1]);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPlatforms() {
  for (const plat of platforms) {
    const sy = plat.y - cameraY;
    if (sy < -20 || sy > H + 20) continue;

    const fade = plat.crumble && plat.crumbleTimer > 0
      ? 1 - plat.crumbleTimer / 42
      : 1;

    ctx.save();
    ctx.globalAlpha = fade;

    // Rock body
    const grad = ctx.createLinearGradient(plat.x, sy, plat.x, sy + plat.h);
    grad.addColorStop(0, '#8c8ca2');
    grad.addColorStop(1, '#565668');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(plat.x, sy, plat.w, plat.h, 3);
    ctx.fill();

    // Snow cap at altitude
    const alt = startWorldY - plat.y;
    if (alt > 900) {
      const snowA = Math.min(0.95, (alt - 900) / 1800);
      ctx.globalAlpha = fade * snowA;
      ctx.fillStyle   = '#dce8ff';
      ctx.fillRect(plat.x + 3, sy, plat.w - 6, 4);
    }

    // Crumble crack outline
    if (plat.crumble && plat.crumbleTimer > 10) {
      ctx.globalAlpha = 0.55 * fade;
      ctx.strokeStyle = '#ff7755';
      ctx.lineWidth   = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.roundRect(plat.x, sy, plat.w, plat.h, 3);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();
  }
}

function drawHumanoid(cx, footWorldY, color, alpha, walkPhase, scale, ghostly) {
  const sy = footWorldY - cameraY;
  if (sy < -80 || sy > H + 40) return;
  const s = scale;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle   = color;
  if (ghostly) { ctx.shadowColor = color; ctx.shadowBlur = 12; }

  const leg = Math.sin(walkPhase) * 0.38;
  const arm = Math.sin(walkPhase + Math.PI) * 0.28;

  // Head
  ctx.beginPath();
  ctx.arc(cx, sy - 19 * s, 5 * s, 0, Math.PI * 2);
  ctx.fill();

  // Torso
  ctx.fillRect(cx - 3.5 * s, sy - 14 * s, 7 * s, 10 * s);

  // Left leg
  ctx.save(); ctx.translate(cx - 1.5 * s, sy - 4 * s); ctx.rotate(leg);
  ctx.fillRect(-1.8 * s, 0, 3.2 * s, 8 * s); ctx.restore();
  // Right leg
  ctx.save(); ctx.translate(cx + 1.5 * s, sy - 4 * s); ctx.rotate(-leg);
  ctx.fillRect(-1.5 * s, 0, 3.2 * s, 8 * s); ctx.restore();
  // Left arm
  ctx.save(); ctx.translate(cx - 4 * s, sy - 13 * s); ctx.rotate(arm);
  ctx.fillRect(-1.2 * s, 0, 2.4 * s, 7 * s); ctx.restore();
  // Right arm
  ctx.save(); ctx.translate(cx + 4 * s, sy - 13 * s); ctx.rotate(-arm);
  ctx.fillRect(-1.2 * s, 0, 2.4 * s, 7 * s); ctx.restore();

  ctx.restore();
}

function drawParents() {
  const walk = parents.walkFrame;

  // Father — ghostly, warm amber, translucent
  drawHumanoid(parents.x - 14, parents.y, '#d4a870', 0.48, walk, 1.08, true);

  // Mother — solid, warm peach
  drawHumanoid(parents.x + 12, parents.y, '#e8a888', 0.92, walk + 0.6, 1.0, false);

  // "..." speech bubble when call is active
  if (callActive) {
    const sy  = parents.y - cameraY;
    const px  = Math.sin(frame * 0.12) * 2;
    ctx.save();
    ctx.globalAlpha = 0.75 + 0.2 * Math.sin(frame * 0.16);
    ctx.fillStyle   = '#ffe8a0';
    ctx.font        = `bold ${Math.floor(W * 0.038)}px Georgia, serif`;
    ctx.textAlign   = 'center';
    ctx.fillText('...', parents.x - 4 + px, sy - 42);
    ctx.restore();
  }
}

function drawPlayer() {
  const alpha = invincible > 0 ? (Math.floor(invincible / 5) % 2 === 0 ? 0.25 : 1.0) : 1.0;
  drawHumanoid(
    player.x + CONFIG.playerW / 2,
    player.y + CONFIG.playerH,
    '#88b8e8', alpha, player.walkFrame, 0.92, false
  );
}

function drawConnectionLine() {
  const px  = player.x + CONFIG.playerW / 2;
  const psy = player.y + CONFIG.playerH / 2 - cameraY;
  const fsy = parents.y - cameraY;
  const a   = Math.max(0, (connectionMeter / 100) * 0.38);
  const rr  = Math.floor(lerp(80,  210, 1 - connectionMeter / 100));
  const gg  = Math.floor(lerp(200, 80,  1 - connectionMeter / 100));

  ctx.save();
  ctx.globalAlpha = a;
  ctx.strokeStyle = `rgb(${rr},${gg},100)`;
  ctx.lineWidth   = 1.5;
  ctx.setLineDash([4, 9]);
  ctx.beginPath();
  ctx.moveTo(px, psy);
  ctx.lineTo(parents.x - 4, fsy);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawRocks() {
  for (const rock of rocks) {
    const sy = rock.y - cameraY;
    if (sy < -20 || sy > H + 20) continue;
    ctx.save();
    ctx.fillStyle   = '#7a7a92';
    ctx.strokeStyle = '#aaaacc';
    ctx.lineWidth   = 1;
    ctx.beginPath();
    ctx.arc(rock.x, sy, rock.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawParticles() {
  for (const p of particles) {
    const sy = p.wy !== undefined ? p.wy - cameraY : p.y - cameraY;
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.alpha);
    if (p.type === 'ring') {
      ctx.strokeStyle = '#ffe090';
      ctx.lineWidth   = 2;
      ctx.beginPath();
      ctx.arc(p.wx, p.wy - cameraY, p.r, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.type === 'dust') {
      ctx.fillStyle = '#b8a890';
      ctx.beginPath();
      ctx.arc(p.wx, sy, p.r, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.type === 'shard') {
      ctx.fillStyle = '#dd8844';
      ctx.fillRect(p.wx - p.r / 2, sy - p.r / 2, p.r, p.r);
    }
    ctx.restore();
  }
}

function drawHUD() {
  const fs = Math.floor(W * 0.038);

  // Altitude score — center top
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,15,0.48)';
  ctx.beginPath(); ctx.roundRect(W / 2 - 52, 8, 104, 28, 6); ctx.fill();
  ctx.fillStyle   = '#d8ecff';
  ctx.font        = `bold ${fs}px Georgia, serif`;
  ctx.textAlign   = 'center';
  ctx.fillText(`${score}m`, W / 2, 30);
  ctx.restore();

  // Bond meter (top left)
  drawBar(10, 10, 100, 14, connectionMeter, 100, '#dd5577', '#330e18', 'Bond');

  // Voice meter (top right)
  drawBar(W - 112, 10, 100, 14, voice, CONFIG.voiceMax, '#6699ee', '#101838', 'Voice');

  // Wave indicator (bottom right)
  const wave = Math.floor(frame / 1800) + 1;
  ctx.save();
  ctx.fillStyle = 'rgba(160,180,220,0.45)';
  ctx.font      = `${Math.floor(W * 0.03)}px Georgia, serif`;
  ctx.textAlign = 'right';
  ctx.fillText(`Wave ${wave}`, W - 10, H - 12);
  ctx.restore();

  // Lives (bottom left)
  drawLives();

  // Voice low hint
  if (voice < CONFIG.callCost && !callActive) {
    ctx.save();
    ctx.globalAlpha = 0.4 + 0.3 * Math.sin(frame * 0.08);
    ctx.fillStyle   = '#aabbdd';
    ctx.font        = `italic ${Math.floor(W * 0.03)}px Georgia, serif`;
    ctx.textAlign   = 'center';
    ctx.fillText('(voice recharging)', W / 2, H - 12);
    ctx.restore();
  }
}

function drawBar(x, y, w, h, val, max, fillCol, bgCol, label) {
  const fs = Math.floor(W * 0.028);
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,15,0.48)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h + fs + 4, 4); ctx.fill();
  ctx.fillStyle = bgCol;
  ctx.fillRect(x + 2, y + fs + 2, w - 4, h - 2);
  const ratio = Math.max(0, Math.min(1, val / max));
  ctx.fillStyle = fillCol;
  ctx.fillRect(x + 2, y + fs + 2, (w - 4) * ratio, h - 2);
  ctx.fillStyle = 'rgba(230,235,255,0.75)';
  ctx.font      = `${fs}px Georgia, serif`;
  ctx.textAlign = 'left';
  ctx.fillText(label, x + 4, y + fs);
  ctx.restore();
}

function drawLives() {
  const sz = Math.floor(W * 0.026);
  for (let i = 0; i < CONFIG.livesStart; i++) {
    ctx.save();
    ctx.globalAlpha = i < lives ? 0.95 : 0.22;
    ctx.fillStyle   = '#e03060';
    drawHeart(10 + i * (sz * 2 + 5), H - sz * 2 - 10, sz);
    ctx.restore();
  }
}

function drawHeart(x, y, s) {
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.35);
  ctx.bezierCurveTo(x, y,           x - s, y,           x - s, y + s * 0.35);
  ctx.bezierCurveTo(x - s, y + s * 0.7, x, y + s * 1.05, x, y + s * 1.1);
  ctx.bezierCurveTo(x, y + s * 1.05, x + s, y + s * 0.7, x + s, y + s * 0.35);
  ctx.bezierCurveTo(x + s, y,        x, y,                x, y + s * 0.35);
  ctx.fill();
}

// ============================================================
// 9. SCREENS (start / game over)
// ============================================================
function drawStartScreen() {
  // Background
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#050812');
  grad.addColorStop(1, '#131c3c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Stars
  ctx.save();
  for (const s of stars) {
    ctx.globalAlpha = s.b * (0.5 + 0.4 * Math.abs(Math.sin(frame * 0.02 + s.b * 8)));
    ctx.fillStyle   = '#ffffff';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  // Mountain silhouette
  ctx.save();
  ctx.globalAlpha = 0.18;
  ctx.fillStyle   = '#3355aa';
  ctx.beginPath();
  const mp = [0,H, W*0.1,H*0.5, W*0.2,H*0.68, W*0.36,H*0.2, W*0.5,H*0.55, W*0.64,H*0.16, W*0.78,H*0.5, W*0.9,H*0.3, W,H*0.6, W,H];
  ctx.moveTo(mp[0], mp[1]);
  for (let i = 2; i < mp.length; i += 2) ctx.lineTo(mp[i], mp[i+1]);
  ctx.closePath(); ctx.fill();
  ctx.restore();

  // Title
  ctx.save();
  ctx.textAlign   = 'center';
  ctx.fillStyle   = '#e0d8cc';
  ctx.shadowColor = '#8899ee';
  ctx.shadowBlur  = 22;
  ctx.font        = `bold ${Math.floor(W * 0.12)}px Georgia, serif`;
  ctx.fillText('Mountain', W / 2, H * 0.27);
  ctx.fillText('Calling',  W / 2, H * 0.38);
  ctx.shadowBlur  = 0;

  ctx.globalAlpha = 0.72;
  ctx.fillStyle   = '#b8c8dc';
  ctx.font        = `italic ${Math.floor(W * 0.042)}px Georgia, serif`;
  ctx.fillText('Chase those who walk ahead', W / 2, H * 0.50);
  ctx.restore();

  // Controls
  ctx.save();
  ctx.textAlign   = 'center';
  ctx.fillStyle   = 'rgba(150,170,200,0.78)';
  ctx.font        = `${Math.floor(W * 0.034)}px Georgia, serif`;
  const ctrls = [
    '\u2190 \u2192 / A D   move',
    '\u2191 / W / Space   jump',
    'Z   call out  \u2014  slows them briefly',
  ];
  ctrls.forEach((ln, i) => ctx.fillText(ln, W / 2, H * 0.63 + i * H * 0.058));
  ctx.restore();

  // Prompt (blink)
  const blink = Math.floor(frame / 28) % 2 === 0;
  ctx.save();
  ctx.globalAlpha = blink ? 0.92 : 0.35;
  ctx.fillStyle   = '#ffe090';
  ctx.font        = `bold ${Math.floor(W * 0.042)}px Georgia, serif`;
  ctx.textAlign   = 'center';
  ctx.fillText('Press Space or Tap to Begin', W / 2, H * 0.88);
  ctx.restore();
}

function drawGameOverScreen() {
  ctx.fillStyle = 'rgba(2, 4, 18, 0.80)';
  ctx.fillRect(0, 0, W, H);

  const msgs = {
    lost: ['They disappeared',   'into the clouds\u2026'],
    rock: ['The mountain',       'was unforgiving.'],
    fall: ['You lost the path.', 'The dream ended.'],
  };
  const [l1, l2] = msgs[gameOverReason] || msgs.lost;

  ctx.save();
  ctx.textAlign   = 'center';
  ctx.shadowColor = '#5566aa';
  ctx.shadowBlur  = 16;
  ctx.fillStyle   = '#ccc0dc';
  ctx.font        = `italic bold ${Math.floor(W * 0.07)}px Georgia, serif`;
  ctx.fillText(l1, W / 2, H * 0.24);
  ctx.fillText(l2, W / 2, H * 0.33);
  ctx.shadowBlur  = 0;

  ctx.fillStyle   = '#e0d4b8';
  ctx.font        = `${Math.floor(W * 0.056)}px Georgia, serif`;
  ctx.fillText(`Altitude: ${score}m`, W / 2, H * 0.50);

  ctx.fillStyle   = 'rgba(195,185,215,0.78)';
  ctx.font        = `${Math.floor(W * 0.04)}px Georgia, serif`;
  ctx.fillText(`Best: ${highScore}m`, W / 2, H * 0.60);

  if (newBest && score > 0) {
    ctx.globalAlpha = 0.7 + 0.28 * Math.sin(frame * 0.14);
    ctx.fillStyle   = '#ffe080';
    ctx.font        = `bold ${Math.floor(W * 0.042)}px Georgia, serif`;
    ctx.fillText('New Record \u2605', W / 2, H * 0.70);
  }

  ctx.globalAlpha = Math.floor(frame / 28) % 2 === 0 ? 0.9 : 0.32;
  ctx.fillStyle   = '#ffd880';
  ctx.font        = `bold ${Math.floor(W * 0.038)}px Georgia, serif`;
  ctx.fillText('Press Space or Tap to Try Again', W / 2, H * 0.84);
  ctx.restore();
}

// ============================================================
// 8. GAME LOOP
// ============================================================
function draw() {
  frame++;
  ctx.clearRect(0, 0, W, H);

  if (gameState === 'start') {
    drawStartScreen();
    return;
  }

  if (gameState === 'gameover') {
    drawBackground();
    drawConnectionLine();
    drawPlatforms();
    drawParents();
    drawPlayer();
    drawRocks();
    drawParticles();
    drawHUD();
    drawGameOverScreen();
    return;
  }

  // playing
  update();
  drawBackground();
  drawConnectionLine();
  drawPlatforms();
  drawParents();
  drawPlayer();
  drawRocks();
  drawParticles();
  drawHUD();
}

function loop() {
  draw();
  requestAnimationFrame(loop);
}

// ============================================================
// 10. INIT
// ============================================================
initStars();
loop();

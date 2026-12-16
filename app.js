const $ = (id) => document.getElementById(id);
const $$ = (sel, ctx = document) => ctx.querySelectorAll(sel);

const state = {
  running: false,
  tab: 'airspace',
  wave: 1,
  hull: 100,
  maxHull: 100,
  flares: 3,
  maxFlares: 3,
  soundOn: true,
  score: 0,
  audioCtx: null,
  unlocked: false,
  player: { x: 0, y: 0, vx: 0, vy: 0, angle: 0, speed: 0, maxSpeed: 4, accel: 0.15, drag: 0.96, turnRate: 0.08 },
  input: { dx: 0, dy: 0, firing: false, flaring: false, joystickActive: false, joystickId: null, joystickStart: { x: 0, y: 0 } },
  enemies: [],
  missiles: [],
  flaresList: [],
  particles: [],
  clouds: [],
  upgrades: {
    engine: { level: 1, max: 5, cost: [0, 100, 250, 500, 1000, 2000], stat: 'maxSpeed', base: 4, perLevel: 0.6 },
    radar: { level: 1, max: 5, cost: [0, 150, 300, 600, 1200, 2400], stat: 'range', base: 300, perLevel: 80 },
    missiles: { level: 1, max: 5, cost: [0, 200, 400, 800, 1600, 3200], stat: 'damage', base: 1, perLevel: 1 },
    flares: { level: 1, max: 5, cost: [0, 100, 200, 400, 800, 1600], stat: 'count', base: 3, perLevel: 1 },
    armor: { level: 1, max: 5, cost: [0, 150, 350, 700, 1400, 2800], stat: 'maxHull', base: 100, perLevel: 30 }
  },
  wingmen: [
    { name: 'רז', seed: 'raz-101', callsign: 'נץ' },
    { name: 'תמר', seed: 'tamar-101', callsign: 'בז' },
    { name: 'יואב', seed: 'yoav-101', callsign: 'עיט' }
  ],
  currentWingman: 0,
  calloutTimer: 0,
  callouts: [
    'מרחב אווירי נקי, המפקד.',
    'זיהיתי מטרות עוינות בכיוון 040.',
    'מערכות נשק מוכנות לשיגור.',
    'מכ"ם מזהה נעילה על מטרה.',
    'שמור על גובה, אני מכסה אותך.',
    'טילים עוינים מתקרבים — הפעל נורים!',
    'גל הבא מתקרב, היכון.',
    'תדלוק אווירי זמין על פי דרישה.'
  ]
};

const canvas = $('canvas');
const ctx = canvas.getContext('2d');
let lastTime = 0;
let frameId = 0;

function resizeCanvas() {
  const container = $('canvas-container') || canvas.parentElement;
  const rect = container.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, rect.width * dpr);
  canvas.height = Math.max(1, rect.height * dpr);
  canvas.style.width = rect.width + 'px';
  canvas.style.height = rect.height + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  state.player.x = rect.width / 2;
  state.player.y = rect.height / 2;
  initClouds(rect.width, rect.height);
}
window.addEventListener('resize', resizeCanvas);

function initClouds(w, h) {
  state.clouds = [];
  for (let i = 0; i < 12; i++) {
    state.clouds.push({
      x: Math.random() * w,
      y: Math.random() * h,
      w: 80 + Math.random() * 120,
      h: 40 + Math.random() * 60,
      speed: 0.05 + Math.random() * 0.1,
      opacity: 0.08 + Math.random() * 0.12
    });
  }
}

function unlockAudio() {
  if (state.unlocked) return;
  state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  state.unlocked = true;
  const btn = $('sound-toggle');
  if (btn) btn.textContent = '🔊';
}

function playTone(freq, dur, type = 'sine', vol = 0.1, start = 0) {
  if (!state.soundOn || !state.audioCtx) return;
  const t = state.audioCtx.currentTime + start;
  const osc = state.audioCtx.createOscillator();
  const gain = state.audioCtx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(vol, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(gain).connect(state.audioCtx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function playRadarPing() {
  playTone(1200, 0.15, 'sine', 0.08);
  playTone(800, 0.15, 'sine', 0.05, 0.05);
}

function playMissileLaunch() {
  playTone(200, 0.3, 'sawtooth', 0.15);
  playTone(150, 0.5, 'sawtooth', 0.1, 0.05);
  playTone(100, 0.7, 'sawtooth', 0.08, 0.1);
}

function playExplosion() {
  playTone(80, 0.4, 'square', 0.2);
  playTone(60, 0.6, 'square', 0.15, 0.05);
  playTone(40, 0.8, 'square', 0.1, 0.1);
  for (let i = 0; i < 6; i++) {
    playTone(200 + Math.random() * 300, 0.1 + Math.random() * 0.2, 'noise', 0.05, Math.random() * 0.3);
  }
}

function playFlareDeploy() {
  playTone(600, 0.1, 'triangle', 0.1);
  playTone(800, 0.08, 'triangle', 0.08, 0.05);
}

function playHit() {
  playTone(300, 0.15, 'square', 0.12);
  playTone(200, 0.2, 'square', 0.1, 0.05);
}

function playUpgrade() {
  playTone(523, 0.1, 'sine', 0.1);
  playTone(659, 0.1, 'sine', 0.1, 0.08);
  playTone(784, 0.15, 'sine', 0.1, 0.16);
}

function spawnEnemy() {
  const w = canvas.width / (window.devicePixelRatio || 1);
  const h = canvas.height / (window.devicePixelRatio || 1);
  const side = Math.floor(Math.random() * 4);
  let x, y;
  const margin = 80;
  if (side === 0) { x = Math.random() * w; y = -margin; }
  else if (side === 1) { x = w + margin; y = Math.random() * h; }
  else if (side === 2) { x = Math.random() * w; y = h + margin; }
  else { x = -margin; y = Math.random() * h; }
  const speed = 1.2 + state.wave * 0.15 + Math.random() * 0.5;
  state.enemies.push({
    x, y, vx: 0, vy: 0, angle: 0,
    speed, maxSpeed: speed,
    hp: 1 + Math.floor(state.wave / 3),
    maxHp: 1 + Math.floor(state.wave / 3),
    turnRate: 0.02 + Math.random() * 0.02,
    lastShot: 0,
    shootInterval: 2000 + Math.random() * 3000 - state.upgrades.radar.level * 200
  });
}

function spawnMissile(x, y, angle, target, owner = 'player', damage = 1) {
  state.missiles.push({
    x, y, vx: 0, vy: 0, angle,
    speed: 8, maxSpeed: 8,
    turnRate: 0.12,
    target,
    owner,
    damage,
    trail: [],
    life: 8000,
    spawned: performance.now()
  });
}

function spawnFlare(x, y, angle) {
  state.flaresList.push({
    x, y, vx: Math.cos(angle) * 2, vy: Math.sin(angle) * 2,
    angle, life: 3000, spawned: performance.now(),
    trail: []
  });
  state.flares--;
  updateHUD();
  playFlareDeploy();
}

function addParticle(x, y, vx, vy, life, color, size) {
  state.particles.push({ x, y, vx, vy, life, maxLife: life, color, size });
}

function updatePlayer(dt) {
  const p = state.player;
  const input = state.input;
  if (input.dx !== 0 || input.dy !== 0) {
    const targetAngle = Math.atan2(input.dy, input.dx);
    let diff = targetAngle - p.angle;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    p.angle += Math.sign(diff) * Math.min(Math.abs(diff), p.turnRate);
    p.speed = Math.min(p.maxSpeed, p.speed + p.accel);
  } else {
    p.speed *= p.drag;
  }
  p.vx = Math.cos(p.angle) * p.speed;
  p.vy = Math.sin(p.angle) * p.speed;
  p.x += p.vx * dt * 60;
  p.y += p.vy * dt * 60;

  const w = canvas.width / (window.devicePixelRatio || 1);
  const h = canvas.height / (window.devicePixelRatio || 1);
  const margin = 40;
  p.x = Math.max(margin, Math.min(w - margin, p.x));
  p.y = Math.max(margin, Math.min(h - margin, p.y));

  if (input.firing && state.unlocked) {
    const now = performance.now();
    if (!p.lastFire || now - p.lastFire > 800 / state.upgrades.missiles.level) {
      const range = state.upgrades.radar.base + (state.upgrades.radar.level - 1) * state.upgrades.radar.perLevel;
      let target = null;
      let bestDist = range;
      for (const e of state.enemies) {
        const dx = e.x - p.x, dy = e.y - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist < bestDist) { bestDist = dist; target = e; }
      }
      if (target) {
        spawnMissile(p.x, p.y, p.angle, target, 'player', state.upgrades.missiles.base + (state.upgrades.missiles.level - 1) * state.upgrades.missiles.perLevel);
        playMissileLaunch();
        p.lastFire = now;
      }
    }
  }
}

function updateEnemies(dt) {
  const p = state.player;
  const now = performance.now();
  for (let i = state.enemies.length - 1; i >= 0; i--) {
    const e = state.enemies[i];
    const dx = p.x - e.x, dy = p.y - e.y;
    const dist = Math.hypot(dx, dy);
    const targetAngle = Math.atan2(dy, dx);
    let diff = targetAngle - e.angle;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    e.angle += Math.sign(diff) * Math.min(Math.abs(diff), e.turnRate);
    e.vx = Math.cos(e.angle) * e.speed;
    e.vy = Math.sin(e.angle) * e.speed;
    e.x += e.vx * dt * 60;
    e.y += e.vy * dt * 60;

    if (now - e.lastShot > e.shootInterval && dist < 400) {
      spawnMissile(e.x, e.y, e.angle, p, 'enemy', 1);
      e.lastShot = now;
    }

    if (dist < 30) {
      state.hull = Math.max(0, state.hull - 5);
      updateHUD();
      playHit();
      for (let j = 0; j < 8; j++) addParticle(e.x, e.y, (Math.random()-0.5)*4, (Math.random()-0.5)*4, 500, '#ff6b35', 3);
      state.enemies.splice(i, 1);
      checkWaveClear();
    }
  }
}

function updateMissiles(dt) {
  const now = performance.now();
  for (let i = state.missiles.length - 1; i >= 0; i--) {
    const m = state.missiles[i];
    if (now - m.spawned > m.life) { state.missiles.splice(i, 1); continue; }
    if (m.target && (m.target.hp === undefined || m.target.hp > 0)) {
      const dx = m.target.x - m.x, dy = m.target.y - m.y;
      const targetAngle = Math.atan2(dy, dx);
      let diff = targetAngle - m.angle;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      m.angle += Math.sign(diff) * Math.min(Math.abs(diff), m.turnRate);
    }
    m.vx = Math.cos(m.angle) * m.speed;
    m.vy = Math.sin(m.angle) * m.speed;
    m.x += m.vx * dt * 60;
    m.y += m.vy * dt * 60;

    m.trail.unshift({ x: m.x, y: m.y, life: 1 });
    if (m.trail.length > 20) m.trail.pop();

    if (m.target && m.target.hp !== undefined && m.target.hp > 0) {
      const dx = m.target.x - m.x, dy = m.target.y - m.y;
      if (Math.hypot(dx, dy) < 18) {
        m.target.hp -= m.damage;
        playExplosion();
        for (let j = 0; j < 12; j++) addParticle(m.x, m.y, (Math.random()-0.5)*6, (Math.random()-0.5)*6, 600, '#ffaa00', 4);
        if (m.target.hp <= 0) {
          state.score += 10 * state.wave;
          checkWaveClear();
        }
        state.missiles.splice(i, 1);
        continue;
      }
    }

    if (m.owner === 'enemy') {
      const dx = state.player.x - m.x, dy = state.player.y - m.y;
      if (Math.hypot(dx, dy) < 16) {
        state.hull = Math.max(0, state.hull - 10);
        updateHUD();
        playHit();
        for (let j = 0; j < 10; j++) addParticle(m.x, m.y, (Math.random()-0.5)*5, (Math.random()-0.5)*5, 500, '#ff3300', 3);
        state.missiles.splice(i, 1);
        continue;
      }
      for (const f of state.flaresList) {
        const fdx = f.x - m.x, fdy = f.y - m.y;
        if (Math.hypot(fdx, fdy) < 40) {
          m.target = null;
          m.turnRate = 0.02;
        }
      }
    }
  }
}

function updateFlares(dt) {
  const now = performance.now();
  for (let i = state.flaresList.length - 1; i >= 0; i--) {
    const f = state.flaresList[i];
    if (now - f.spawned > f.life) { state.flaresList.splice(i, 1); continue; }
    f.vy += 0.02 * dt * 60;
    f.x += f.vx * dt * 60;
    f.y += f.vy * dt * 60;
    f.trail.unshift({ x: f.x, y: f.y, life: 1 });
    if (f.trail.length > 15) f.trail.pop();
  }
}

function updateParticles(dt) {
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.life -= dt * 1000;
    if (p.life <= 0) { state.particles.splice(i, 1); continue; }
    p.x += p.vx * dt * 60;
    p.y += p.vy * dt * 60;
    p.vx *= 0.98;
    p.vy *= 0.98;
  }
}

function updateClouds(dt, w, h) {
  for (const c of state.clouds) {
    c.x -= c.speed * dt * 60;
    if (c.x + c.w < 0) { c.x = w + c.w; c.y = Math.random() * h; }
  }
}

function checkWaveClear() {
  if (state.enemies.length === 0) {
    state.wave++;
    state.hull = Math.min(state.maxHull, state.hull + 15);
    state.flares = Math.min(state.maxFlares, state.flares + 1);
    updateHUD();
    playUpgrade();
    setTimeout(() => {
      for (let i = 0; i < 3 + state.wave; i++) spawnEnemy();
    }, 1500);
  }
}

function updateHUD() {
  const waveEl = $('wave');
  const hullEl = $('hull');
  const flaresEl = $('flares');
  if (waveEl) waveEl.textContent = `גל ${state.wave}`;
  if (hullEl) hullEl.style.width = `${(state.hull / state.maxHull) * 100}%`;
  if (flaresEl) flaresEl.textContent = `נורים: ${state.flares}/${state.maxFlares}`;
}

function render() {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.width / dpr;
  const h = canvas.height / dpr;
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = '#0a1418';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#1a2a30';
  ctx.lineWidth = 1;
  const gridSize = 50;
  for (let x = 0; x <= w; x += gridSize) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = 0; y <= h; y += gridSize) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  const sweepAngle = (performance.now() / 2000) % (Math.PI * 2);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(sweepAngle);
  ctx.strokeStyle = 'rgba(0, 255, 136, 0.15)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -Math.max(w, h)); ctx.stroke();
  ctx.restore();

  for (const c of state.clouds) {
    ctx.fillStyle = `rgba(60, 90, 100, ${c.opacity})`;
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, c.w * 0.5, c.h * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const m of state.missiles) {
    ctx.strokeStyle = m.owner === 'player' ? '#00ff88' : '#ff4444';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < m.trail.length; i++) {
      const t = m.trail[i];
      const alpha = 1 - i / m.trail.length;
      ctx.globalAlpha = alpha * 0.6;
      if (i === 0) ctx.moveTo(t.x, t.y);
      else ctx.lineTo(t.x, t.y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.fillStyle = m.owner === 'player' ? '#00ff88' : '#ff4444';
    ctx.beginPath();
    ctx.moveTo(m.x + Math.cos(m.angle) * 10, m.y + Math.sin(m.angle) * 10);
    ctx.lineTo(m.x + Math.cos(m.angle + 2.5) * 6, m.y + Math.sin(m.angle + 2.5) * 6);
    ctx.lineTo(m.x + Math.cos(m.angle - 2.5) * 6, m.y + Math.sin(m.angle - 2.5) * 6);
    ctx.closePath();
    ctx.fill();
  }

  for (const f of state.flaresList) {
    ctx.strokeStyle = '#ffaa00';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < f.trail.length; i++) {
      const t = f.trail[i];
      const alpha = 1 - i / f.trail.length;
      ctx.globalAlpha = alpha * 0.8;
      if (i === 0) ctx.moveTo(t.x, t.y);
      else ctx.lineTo(t.x, t.y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.fillStyle = '#ffaa00';
    ctx.beginPath();
    ctx.arc(f.x, f.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = '#ffaa00';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(f.x, f.y, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  for (const e of state.enemies) {
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.rotate(e.angle);
    ctx.fillStyle = '#ff4444';
    ctx.beginPath();
    ctx.moveTo(18, 0);
    ctx.lineTo(-12, -8);
    ctx.lineTo(-8, 0);
    ctx.lineTo(-12, 8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ff8888';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    const hpRatio = e.hp / e.maxHp;
    ctx.fillStyle = '#1a2a30';
    ctx.fillRect(e.x - 16, e.y - 24, 32, 4);
    ctx.fillStyle = hpRatio > 0.5 ? '#00ff88' : hpRatio > 0.25 ? '#ffaa00' : '#ff4444';
    ctx.fillRect(e.x - 16, e.y - 24, 32 * hpRatio, 4);
  }

  ctx.save();
  ctx.translate(state.player.x, state.player.y);
  ctx.rotate(state.player.angle);
  ctx.fillStyle = '#00ff88';
  ctx.beginPath();
  ctx.moveTo(20, 0);
  ctx.lineTo(-14, -10);
  ctx.lineTo(-10, 0);
  ctx.lineTo(-14, 10);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#00ffcc';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#00cc66';
  ctx.beginPath();
  ctx.moveTo(-10, -4);
  ctx.lineTo(-18, -8);
  ctx.lineTo(-18, 8);
  ctx.lineTo(-10, 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  for (const p of state.particles) {
    const alpha = p.life / p.maxLife;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (state.hull <= 0) {
    ctx.fillStyle = 'rgba(10, 20, 24, 0.9)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ff4444';
    ctx.font = 'bold 28px Heebo';
    ctx.textAlign = 'center';
    ctx.fillText('המשחק נגמר', w / 2, h / 2 - 20);
    ctx.font = '18px Heebo';
    ctx.fillStyle = '#aaa';
    ctx.fillText(`גל אחרון: ${state.wave} | ניקוד: ${state.score}`, w / 2, h / 2 + 20);
    ctx.fillText('הקש על המסך כדי להתחיל מחדש', w / 2, h / 2 + 60);
  }
}

function gameLoop(time) {
  if (!lastTime) lastTime = time;
  const dt = (time - lastTime) / 1000;
  lastTime = time;

  const dpr = window.devicePixelRatio || 1;
  const w = canvas.width / dpr;
  const h = canvas.height / dpr;

  if (state.running && state.tab === 'airspace' && state.hull > 0) {
    updatePlayer(dt);
    updateEnemies(dt);
    updateMissiles(dt);
    updateFlares(dt);
    updateParticles(dt);
    updateClouds(dt, w, h);

    state.calloutTimer += dt * 1000;
    if (state.calloutTimer > 15000 + Math.random() * 20000) {
      state.calloutTimer = 0;
      showCallout();
    }
  }

  render();
  frameId = requestAnimationFrame(gameLoop);
}

function showCallout() {
  const wm = state.wingmen[state.currentWingman];
  state.currentWingman = (state.currentWingman + 1) % state.wingmen.length;
  const callout = state.callouts[Math.floor(Math.random() * state.callouts.length)];
  const portrait = $('wingman-portrait');
  const calloutEl = $('wingman-callout');
  if (portrait) portrait.src = `https://api.dicebear.com/9.x/notionists/svg?seed=${wm.seed}`;
  if (calloutEl) {
    calloutEl.textContent = callout;
    calloutEl.setAttribute('data-callsign', wm.callsign);
  }
}

function switchTab(tab) {
  state.tab = tab;
  const tabAir = $('tab-airspace');
  const tabHang = $('tab-hangar');
  const airspace = $('airspace');
  const hangar = $('hangar');
  if (tabAir) tabAir.classList.toggle('nav-tab-active', tab === 'airspace');
  if (tabHang) tabHang.classList.toggle('nav-tab-active', tab === 'hangar');
  if (airspace) airspace.style.display = tab === 'airspace' ? 'block' : 'none';
  if (hangar) hangar.style.display = tab === 'hangar' ? 'block' : 'none';
  resizeCanvas();
  if (tab === 'hangar') renderHangar();
}

function renderHangar() {
  const grid = $('loadout-grid');
  if (!grid) return;
  grid.innerHTML = '';
  const upgrades = [
    { key: 'engine', name: 'מנוע סילון', desc: 'מהירות מרבית', icon: 'https://api.dicebear.com/9.x/shapes/svg?seed=fighter-jet' },
    { key: 'radar', name: 'מכ"ם טקטי', desc: 'טווח נעילה', icon: './assets/asset-ae0c5028.jpg' },
    { key: 'missiles', name: 'טילים מונחים', desc: 'כוח הרס', icon: 'https://api.dicebear.com/9.x/shapes/svg?seed=fighter-jet' },
    { key: 'flares', name: 'מערכת נורים', desc: 'מלאי נורים', icon: './assets/asset-9774a7bf.jpg' },
    { key: 'armor', name: 'שריון מחוזק', desc: 'עמידות גוף', icon: './assets/asset-ae0c5028.jpg' }
  ];
  for (const u of upgrades) {
    const up = state.upgrades[u.key];
    const card = document.createElement('div');
    card.className = 'loadout-card';
    card.innerHTML = `
      <img class="loadout-photo" src="${u.icon}" alt="${u.name}" loading="lazy">
      <div class="loadout-info">
        <div class="loadout-name">${u.name}</div>
        <div class="loadout-desc">${u.desc}</div>
        <div class="loadout-level">רמה ${up.level}/${up.max}</div>
      </div>
      <button class="btn-primary ${up.level >= up.max ? 'btn-disabled' : ''}" id="btn-upgrade-${u.key}" data-upgrade="${u.key}" ${up.level >= up.max ? 'disabled' : ''}>
        ${up.level >= up.max ? 'מקסימום' : `שדרוג (${up.cost[up.level]} נקודות)`}
      </button>
    `;
    grid.appendChild(card);
  }
  const status = $('status');
  if (status) status.textContent = `ניקוד: ${state.score} | גל: ${state.wave}`;
  window.lucide?.createIcons?.();
}

function handleUpgrade(e) {
  const btn = e.target.closest('[data-upgrade]');
  if (!btn || btn.disabled) return;
  const key = btn.dataset.upgrade;
  const up = state.upgrades[key];
  if (state.score >= up.cost[up.level] && up.level < up.max) {
    state.score -= up.cost[up.level];
    up.level++;
    applyUpgrade(key);
    playUpgrade();
    renderHangar();
    updateHUD();
  }
}

function applyUpgrade(key) {
  const up = state.upgrades[key];
  switch (key) {
    case 'engine': state.player.maxSpeed = up.base + (up.level - 1) * up.perLevel; break;
    case 'radar': break;
    case 'missiles': break;
    case 'flares':
      state.maxFlares = up.base + (up.level - 1) * up.perLevel;
      state.flares = Math.min(state.flares, state.maxFlares);
      break;
    case 'armor':
      state.maxHull = up.base + (up.level - 1) * up.perLevel;
      state.hull = Math.min(state.hull, state.maxHull);
      break;
  }
}

function setupInput() {
  const joystick = $('joystick');
  const knob = $('joystick-knob');
  const baseRect = () => joystick.getBoundingClientRect();

  function moveKnob(clientX, clientY) {
    if (!joystick || !knob) return;
    const rect = baseRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const maxR = rect.width / 2 - 30;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) { dx = dx / dist * maxR; dy = dy / dist * maxR; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    state.input.dx = dx / maxR;
    state.input.dy = dy / maxR;
  }

  function resetKnob() {
    if (!knob) return;
    knob.style.transform = 'translate(0, 0)';
    state.input.dx = 0;
    state.input.dy = 0;
  }

  joystick?.addEventListener('pointerdown', (e) => {
    if (!state.unlocked) unlockAudio();
    if (state.input.joystickActive) return;
    state.input.joystickActive = true;
    state.input.joystickId = e.pointerId;
    joystick.setPointerCapture(e.pointerId);
    moveKnob(e.clientX, e.clientY);
  });

  window.addEventListener('pointermove', (e) => {
    if (!state.input.joystickActive || e.pointerId !== state.input.joystickId) return;
    moveKnob(e.clientX, e.clientY);
  });

  window.addEventListener('pointerup', (e) => {
    if (!state.input.joystickActive || e.pointerId !== state.input.joystickId) return;
    state.input.joystickActive = false;
    state.input.joystickId = null;
    joystick.releasePointerCapture(e.pointerId);
    resetKnob();
  });

  window.addEventListener('pointercancel', (e) => {
    if (!state.input.joystickActive || e.pointerId !== state.input.joystickId) return;
    state.input.joystickActive = false;
    state.input.joystickId = null;
    resetKnob();
  });

  const btnFire = $('btn-fire');
  btnFire?.addEventListener('pointerdown', (e) => {
    if (!state.unlocked) unlockAudio();
    state.input.firing = true;
    e.target.setPointerCapture(e.pointerId);
  });
  btnFire?.addEventListener('pointerup', (e) => { state.input.firing = false; });
  btnFire?.addEventListener('pointercancel', (e) => { state.input.firing = false; });

  const btnFlare = $('btn-flare');
  btnFlare?.addEventListener('pointerdown', (e) => {
    if (!state.unlocked) unlockAudio();
    if (state.flares > 0 && state.hull > 0) {
      spawnFlare(state.player.x, state.player.y, state.player.angle + Math.PI);
    }
  });

  const soundToggle = $('sound-toggle');
  soundToggle?.addEventListener('click', () => {
    if (!state.unlocked) unlockAudio();
    state.soundOn = !state.soundOn;
    soundToggle.textContent = state.soundOn ? '🔊' : '🔇';
  });

  const tabAir = $('tab-airspace');
  const tabHang = $('tab-hangar');
  tabAir?.addEventListener('click', () => switchTab('airspace'));
  tabHang?.addEventListener('click', () => switchTab('hangar'));

  const loadoutGrid = $('loadout-grid');
  loadoutGrid?.addEventListener('click', handleUpgrade);

  canvas?.addEventListener('click', () => {
    if (!state.unlocked) unlockAudio();
    if (state.hull <= 0) restartGame();
  });

  window.addEventListener('keydown', (e) => {
    if (!state.unlocked) unlockAudio();
    if (e.code === 'Space' && state.flares > 0 && state.hull > 0) spawnFlare(state.player.x, state.player.y, state.player.angle + Math.PI);
  });

  const btnStart = $('btn-start');
  btnStart?.addEventListener('click', () => {
    if (!state.unlocked) unlockAudio();
    startGame();
  });
}

function startGame() {
  const landing = $('landing');
  const hud = $('hud');
  const nav = $('nav');
  const airspace = $('airspace');
  if (landing) landing.style.display = 'none';
  if (hud) hud.style.display = 'flex';
  if (nav) nav.style.display = 'flex';
  if (airspace) airspace.style.display = 'block';
  state.running = true;
  state.tab = 'airspace';
  state.wave = 1;
  state.hull = state.maxHull;
  state.flares = state.maxFlares;
  state.score = 0;
  state.enemies = [];
  state.missiles = [];
  state.flaresList = [];
  state.particles = [];
  const dpr = window.devicePixelRatio || 1;
  state.player.x = canvas.width / dpr / 2;
  state.player.y = canvas.height / dpr / 2;
  state.player.vx = 0;
  state.player.vy = 0;
  state.player.speed = 0;
  state.player.angle = 0;
  updateHUD();
  setTimeout(() => {
    for (let i = 0; i < 3; i++) spawnEnemy();
  }, 500);
}

function restartGame() {
  state.wave = 1;
  state.hull = state.maxHull;
  state.flares = state.maxFlares;
  state.score = 0;
  state.enemies = [];
  state.missiles = [];
  state.flaresList = [];
  state.particles = [];
  const dpr = window.devicePixelRatio || 1;
  state.player.x = canvas.width / dpr / 2;
  state.player.y = canvas.height / dpr / 2;
  state.player.vx = 0;
  state.player.vy = 0;
  state.player.speed = 0;
  state.player.angle = 0;
  updateHUD();
  setTimeout(() => {
    for (let i = 0; i < 3; i++) spawnEnemy();
  }, 500);
}

function init() {
  resizeCanvas();
  setupInput();
  updateHUD();
  renderHangar();
  showCallout();
  requestAnimationFrame(gameLoop);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
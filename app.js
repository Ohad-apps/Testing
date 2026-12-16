(() => {
  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => document.querySelectorAll(sel);

  const CVS = $("game-canvas");
  const CTX = CVS.getContext("2d");
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  let W = 0, H = 0;
  function resize() {
    W = CVS.clientWidth = innerWidth;
    H = CVS.clientHeight = innerHeight - $("top-hud").offsetHeight - $("tab-bar").offsetHeight;
    CVS.width = W * DPR;
    CVS.height = H * DPR;
    CTX.scale(DPR, DPR);
  }
  addEventListener("resize", resize);
  resize();

  const STATE = {
    tab: "airspace",
    wave: 1,
    score: 0,
    hull: 100,
    maxHull: 100,
    flares: 3,
    maxFlares: 3,
    flareCooldown: 0,
    muted: false,
    audioCtx: null,
    shake: 0,
    hitStop: 0,
    upgrades: { radar: 1, engine: 1, flares: 1, missiles: 1 },
    upgradeCosts: { radar: 100, engine: 150, flares: 80, missiles: 200 },
    player: { x: 0, y: 0, vx: 0, vy: 0, angle: -Math.PI/2, speed: 0, maxSpeed: 3.5, thrust: 0, banking: 0 },
    joystick: { active: false, id: null, startX: 0, startY: 0, dx: 0, dy: 0 },
    fireHeld: false,
    lastFire: 0,
    entities: [],
    particles: [],
    missiles: [],
    flares: [],
    lockLines: [],
    clouds: [],
    radarSweep: 0,
    bossActive: false,
    bossWarning: 0,
    nextWaveReady: false,
  };

  const PLAYER_SPRITE = (() => {
    const c = document.createElement("canvas");
    c.width = 120; c.height = 120;
    const g = c.getContext("2d");
    const cx = 60, cy = 60;
    const grad = g.createLinearGradient(0, 0, 120, 120);
    grad.addColorStop(0, "#2a2f3a");
    grad.addColorStop(0.5, "#1e222c");
    grad.addColorStop(1, "#14171d");
    g.fillStyle = grad;
    g.beginPath();
    g.ellipse(cx, cy, 45, 22, 0, 0, Math.PI*2);
    g.fill();
    g.beginPath();
    g.moveTo(cx, cy - 50);
    g.bezierCurveTo(cx - 18, cy - 20, cx - 28, cy + 15, cx - 35, cy + 25);
    g.bezierCurveTo(cx - 20, cy + 10, cx - 10, cy + 5, cx, cy + 30);
    g.bezierCurveTo(cx + 10, cy + 5, cx + 20, cy + 10, cx + 35, cy + 25);
    g.bezierCurveTo(cx + 28, cy + 15, cx + 18, cy - 20, cx, cy - 50);
    g.fill();
    g.strokeStyle = "#3a4050";
    g.lineWidth = 1.5;
    g.stroke();
    g.beginPath();
    g.moveTo(cx - 35, cy + 25);
    g.lineTo(cx - 48, cy + 40);
    g.lineTo(cx - 30, cy + 30);
    g.closePath();
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(cx + 35, cy + 25);
    g.lineTo(cx + 48, cy + 40);
    g.lineTo(cx + 30, cy + 30);
    g.closePath();
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(cx - 12, cy - 10);
    g.lineTo(cx - 22, cy + 5);
    g.lineTo(cx - 8, cy + 2);
    g.closePath();
    g.fillStyle = "#252a35";
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(cx + 12, cy - 10);
    g.lineTo(cx + 22, cy + 5);
    g.lineTo(cx + 8, cy + 2);
    g.closePath();
    g.fill();
    g.stroke();
    g.beginPath();
    g.ellipse(cx, cy - 8, 14, 9, 0, 0, Math.PI*2);
    const cg = g.createRadialGradient(cx - 3, cy - 11, 2, cx, cy - 8, 14);
    cg.addColorStop(0, "#7fdfff");
    cg.addColorStop(0.5, "#2a5a7a");
    cg.addColorStop(1, "#0d1a26");
    g.fillStyle = cg;
    g.fill();
    g.strokeStyle = "#1a3a4a";
    g.lineWidth = 1;
    g.stroke();
    g.beginPath();
    g.ellipse(cx - 2, cy - 10, 4, 2, 0, 0, Math.PI*2);
    g.fillStyle = "rgba(255,255,255,0.3)";
    g.fill();
    g.fillStyle = "#ff2a2a";
    g.beginPath(); g.arc(cx - 45, cy + 25, 3, 0, Math.PI*2); g.fill();
    g.fillStyle = "#2aff2a";
    g.beginPath(); g.arc(cx + 45, cy + 25, 3, 0, Math.PI*2); g.fill();
    return c;
  })();

  const ENEMY_SPRITES = {
    interceptor: (() => {
      const c = document.createElement("canvas");
      c.width = 80; c.height = 80;
      const g = c.getContext("2d");
      const cx = 40, cy = 40;
      const grad = g.createLinearGradient(0, 0, 80, 80);
      grad.addColorStop(0, "#4a1a1a");
      grad.addColorStop(1, "#1a0a0a");
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(cx, cy - 32);
      g.bezierCurveTo(cx - 14, cy - 10, cx - 22, cy + 12, cx - 28, cy + 20);
      g.bezierCurveTo(cx - 12, cy + 5, cx, cy + 18, cx, cy + 28);
      g.bezierCurveTo(cx, cy + 18, cx + 12, cy + 5, cx + 28, cy + 20);
      g.bezierCurveTo(cx + 22, cy + 12, cx + 14, cy - 10, cx, cy - 32);
      g.fill();
      g.strokeStyle = "#5a2a2a";
      g.lineWidth = 1;
      g.stroke();
      g.fillStyle = "#ff3333";
      g.beginPath(); g.ellipse(cx - 20, cy + 18, 4, 2, 0, 0, Math.PI*2); g.fill();
      g.beginPath(); g.ellipse(cx + 20, cy + 18, 4, 2, 0, 0, Math.PI*2); g.fill();
      return c;
    })(),
    gunship: (() => {
      const c = document.createElement("canvas");
      c.width = 100; c.height = 100;
      const g = c.getContext("2d");
      const cx = 50, cy = 50;
      const grad = g.createLinearGradient(0, 0, 100, 100);
      grad.addColorStop(0, "#2a2a3a");
      grad.addColorStop(1, "#14141e");
      g.fillStyle = grad;
      g.beginPath();
      g.roundRect(cx - 8, cy - 35, 16, 70, 4);
      g.fill();
      g.strokeStyle = "#3a3a5a";
      g.lineWidth = 1.5;
      g.stroke();
      g.beginPath();
      g.roundRect(cx - 35, cy - 10, 28, 20, 3);
      g.fill();
      g.stroke();
      g.beginPath();
      g.roundRect(cx + 7, cy - 10, 28, 20, 3);
      g.fill();
      g.stroke();
      g.fillStyle = "#4a4a7a";
      g.beginPath(); g.arc(cx, cy - 38, 6, 0, Math.PI*2); g.fill();
      g.strokeStyle = "#6a6a9a";
      g.lineWidth = 2;
      g.beginPath(); g.arc(cx, cy - 38, 6, 0, Math.PI*2); g.stroke();
      g.fillStyle = "#ff4444";
      g.beginPath(); g.ellipse(cx - 28, cy + 10, 5, 3, 0, 0, Math.PI*2); g.fill();
      g.beginPath(); g.ellipse(cx + 28, cy + 10, 5, 3, 0, 0, Math.PI*2); g.fill();
      return c;
    })(),
    boss: (() => {
      const c = document.createElement("canvas");
      c.width = 160; c.height = 160;
      const g = c.getContext("2d");
      const cx = 80, cy = 80;
      const grad = g.createLinearGradient(0, 0, 160, 160);
      grad.addColorStop(0, "#1a1a2e");
      grad.addColorStop(0.5, "#0f0f1a");
      grad.addColorStop(1, "#05050a");
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(cx, cy - 55);
      g.bezierCurveTo(cx - 25, cy - 20, cx - 55, cy + 5, cx - 70, cy + 25);
      g.lineTo(cx - 40, cy + 25);
      g.lineTo(cx - 30, cy + 45);
      g.lineTo(cx, cy + 35);
      g.lineTo(cx + 30, cy + 45);
      g.lineTo(cx + 40, cy + 25);
      g.lineTo(cx + 70, cy + 25);
      g.bezierCurveTo(cx + 55, cy + 5, cx + 25, cy - 20, cx, cy - 55);
      g.fill();
      g.strokeStyle = "#2a2a4a";
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = "#00ffaa";
      g.beginPath(); g.ellipse(cx - 15, cy - 5, 8, 4, 0, 0, Math.PI*2); g.fill();
      g.beginPath(); g.ellipse(cx + 15, cy - 5, 8, 4, 0, 0, Math.PI*2); g.fill();
      g.fillStyle = "#ff3366";
      for (let i = -2; i <= 2; i++) {
        g.beginPath(); g.ellipse(cx + i * 18, cy + 30, 4, 2, 0, 0, Math.PI*2); g.fill();
      }
      return c;
    })(),
  };

  function initClouds() {
    STATE.clouds = [];
    for (let i = 0; i < 12; i++) {
      STATE.clouds.push({
        x: Math.random() * W * 2,
        y: Math.random() * H,
        speed: 0.15 + Math.random() * 0.15,
        scale: 0.6 + Math.random() * 0.8,
        alpha: 0.08 + Math.random() * 0.12,
        layer: Math.random() < 0.5 ? 0 : 1,
      });
    }
  }
  initClouds();

  function drawCloud(ctx, x, y, scale, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.ellipse(x, y, 60 * scale, 20 * scale, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 40 * scale, y - 10 * scale, 40 * scale, 18 * scale, 0, 0, Math.PI * 2);
    ctx.ellipse(x - 35 * scale, y + 5 * scale, 35 * scale, 15 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawRadarGrid(ctx) {
    ctx.save();
    ctx.strokeStyle = "rgba(0, 255, 170, 0.04)";
    ctx.lineWidth = 1;
    const grid = 40;
    for (let x = -STATE.player.x % grid; x < W; x += grid) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = -STATE.player.y % grid; y < H; y += grid) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.translate(W - 80, 80);
    ctx.rotate(STATE.radarSweep);
    const sweepGrad = ctx.createLinearGradient(0, 0, 70, 0);
    sweepGrad.addColorStop(0, "rgba(0,255,170,0)");
    sweepGrad.addColorStop(1, "rgba(0,255,170,0.15)");
    ctx.fillStyle = sweepGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 70, -0.4, 0.4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function spawnEnemy(type, wave) {
    const side = Math.random() < 0.5 ? -1 : 1;
    const x = side < 0 ? -100 : W + 100;
    const y = Math.random() * (H * 0.6) + H * 0.1;
    const hpMult = 1 + (wave - 1) * 0.15;
    let enemy;
    if (type === "interceptor") {
      enemy = { type, x, y, vx: 0, vy: 0, angle: side < 0 ? 0 : Math.PI, hp: 30 * hpMult, maxHp: 30 * hpMult, speed: 3.2, turnRate: 0.08, fireCooldown: 60 + Math.random() * 60, score: 50, w: 60, h: 40 };
    } else if (type === "gunship") {
      enemy = { type, x, y, vx: 0, vy: 0, angle: side < 0 ? 0.3 : -0.3, hp: 120 * hpMult, maxHp: 120 * hpMult, speed: 1.8, turnRate: 0.03, fireCooldown: 120, score: 150, w: 80, h: 60, radarAngle: 0 };
    } else if (type === "boss") {
      enemy = { type, x: W/2, y: -120, vx: 0, vy: 0.5, angle: -Math.PI/2, hp: 800 * hpMult, maxHp: 800 * hpMult, speed: 1.2, turnRate: 0.02, fireCooldown: 0, score: 1000, w: 140, h: 100, phase: 1, phaseTimer: 0, missileLock: null, lockTime: 0 };
      STATE.bossActive = true;
      STATE.bossWarning = 180;
      $("boss-banner").classList.add("boss-warning");
      $("boss-hp-bar").style.width = "100%";
      $("boss-hp-text").textContent = `בוס גל ${STATE.wave} — ${enemy.hp}/${enemy.maxHp}`;
    }
    STATE.entities.push(enemy);
    return enemy;
  }

  function waveEnemies(wave) {
    const list = [];
    const interceptorCount = 3 + wave * 2;
    for (let i = 0; i < interceptorCount; i++) list.push("interceptor");
    if (wave >= 2) {
      const gunshipCount = Math.min(2 + Math.floor(wave / 2), 5);
      for (let i = 0; i < gunshipCount; i++) list.push("gunship");
    }
    if (wave % 3 === 0) list.push("boss");
    return list;
  }

  function startWave() {
    STATE.nextWaveReady = false;
    $("btn-next-wave").disabled = true;
    $("btn-next-wave").textContent = "גל פעיל";
    const types = waveEnemies(STATE.wave);
    types.forEach((t, i) => setTimeout(() => spawnEnemy(t, STATE.wave), i * 800));
  }

  function nextWave() {
    STATE.wave++;
    $("wave-counter").textContent = `גל ${STATE.wave}`;
    startWave();
  }

  function createExplosion(x, y, scale = 1, color = "#ffaa00") {
    for (let i = 0; i < 18 * scale; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.5 + Math.random() * 2.5) * scale;
      STATE.particles.push({
        x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
        life: 1, maxLife: 0.4 + Math.random() * 0.4,
        size: 2 + Math.random() * 4 * scale,
        color: color,
        type: "spark",
      });
    }
    for (let i = 0; i < 8 * scale; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.2 + Math.random() * 0.8) * scale;
      STATE.particles.push({
        x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
        life: 1, maxLife: 0.8 + Math.random() * 0.6,
        size: 8 + Math.random() * 12 * scale,
        color: "#ffffff",
        type: "smoke",
      });
    }
    STATE.particles.push({
      x, y, vx: 0, vy: 0, life: 1, maxLife: 0.15,
      size: 10 * scale, color: "#ffffff", type: "flash",
    });
    STATE.shake = Math.max(STATE.shake, 8 * scale);
    STATE.hitStop = Math.max(STATE.hitStop, 0.04 * scale);
    playSound("explosion", scale);
  }

  function createMissileTrail(x, y, angle) {
    STATE.particles.push({
      x, y, vx: Math.cos(angle) * 0.5, vy: Math.sin(angle) * 0.5,
      life: 1, maxLife: 0.3, size: 3, color: "#ff8800", type: "missileTrail",
    });
  }

  function createFlareSmoke(x, y) {
    STATE.particles.push({
      x, y, vx: (Math.random() - 0.5) * 0.5, vy: -0.2 - Math.random() * 0.5,
      life: 1, maxLife: 1.5, size: 4 + Math.random() * 4, color: "#ffffee", type: "flareSmoke",
    });
  }

  function createDamageSmoke(x, y) {
    STATE.particles.push({
      x, y, vx: (Math.random() - 0.5) * 0.3, vy: -0.1 - Math.random() * 0.3,
      life: 1, maxLife: 1, size: 6 + Math.random() * 6, color: "#444455", type: "damageSmoke",
    });
  }

  function playerFire() {
    const now = performance.now();
    if (now - STATE.lastFire < 120) return;
    STATE.lastFire = now;
    const p = STATE.player;
    const spread = 0.08;
    for (let i = -1; i <= 1; i += 2) {
      const ang = p.angle + i * spread;
      STATE.missiles.push({
        x: p.x + Math.cos(ang) * 35,
        y: p.y + Math.sin(ang) * 35,
        vx: Math.cos(ang) * 14,
        vy: Math.sin(ang) * 14,
        angle: ang,
        type: "player",
        damage: 15 + STATE.upgrades.missiles * 5,
        trail: [],
        lockTarget: null,
        lockProgress: 0,
      });
    }
    playSound("fire");
  }

  function enemyFire(enemy) {
    const dx = STATE.player.x - enemy.x;
    const dy = STATE.player.y - enemy.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 500) return;
    const ang = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.3;
    STATE.missiles.push({
      x: enemy.x + Math.cos(ang) * 30,
      y: enemy.y + Math.sin(ang) * 30,
      vx: Math.cos(ang) * 6,
      vy: Math.sin(ang) * 6,
      angle: ang,
      type: "enemy",
      damage: enemy.type === "boss" ? 25 : 12,
      trail: [],
      lockTarget: null,
    });
    playSound("enemyFire");
  }

  function deployFlare() {
    if (STATE.flares <= 0 || STATE.flareCooldown > 0) return;
    STATE.flares--;
    STATE.flareCooldown = 180;
    $("flare-counter").textContent = `נורים: ${STATE.flares}/${STATE.maxFlares}`;
    const p = STATE.player;
    STATE.flares.push({
      x: p.x + (Math.random() - 0.5) * 20,
      y: p.y + (Math.random() - 0.5) * 20,
      vx: p.vx * 0.5,
      vy: p.vy * 0.5,
      life: 300,
      decoy: true,
    });
    for (let i = 0; i < 12; i++) createFlareSmoke(p.x, p.y);
    playSound("flare");
  }

  function takeDamage(amount) {
    STATE.hull = Math.max(0, STATE.hull - amount);
    const pct = STATE.hull / STATE.maxHull * 100;
    $("hull-bar").style.width = `${pct}%`;
    $("hull-text").textContent = `${Math.ceil(pct)}%`;
    if (STATE.hull <= 0) gameOver();
    playSound("hit");
  }

  function gameOver() {
    STATE.tab = "hangar";
    switchTab("hangar");
    alert(`המשחק נגמר! גל ${STATE.wave}, ניקוד: ${STATE.score}`);
    resetGame();
  }

  function resetGame() {
    STATE.wave = 1;
    STATE.score = 0;
    STATE.hull = STATE.maxHull;
    STATE.flares = STATE.maxFlares;
    STATE.entities = [];
    STATE.missiles = [];
    STATE.flares = [];
    STATE.particles = [];
    STATE.player.x = W/2;
    STATE.player.y = H * 0.75;
    STATE.player.vx = STATE.player.vy = 0;
    STATE.player.speed = 0;
    STATE.player.thrust = 0;
    $("wave-counter").textContent = `גל 1`;
    $("hull-bar").style.width = "100%";
    $("hull-text").textContent = "100%";
    $("flare-counter").textContent = `נורים: ${STATE.flares}/${STATE.maxFlares}`;
    $("score-balance").textContent = `נקודות: ${STATE.score}`;
    $("boss-banner").classList.remove("boss-warning");
    STATE.bossActive = false;
    STATE.nextWaveReady = true;
    $("btn-next-wave").disabled = false;
    $("btn-next-wave").textContent = "שיגור גל הבא";
    updateHangarCards();
  }

  function addScore(val) {
    STATE.score += val;
    $("score-balance").textContent = `נקודות: ${STATE.score}`;
  }

  function upgradeSystem(sys) {
    const cost = STATE.upgradeCosts[sys];
    if (STATE.score < cost || STATE.upgrades[sys] >= 5) return;
    STATE.score -= cost;
    STATE.upgrades[sys]++;
    STATE.upgradeCosts[sys] = Math.floor(cost * 1.6);
    applyUpgrade(sys);
    $("score-balance").textContent = `נקודות: ${STATE.score}`;
    updateHangarCards();
    playSound("upgrade");
  }

  function applyUpgrade(sys) {
    switch (sys) {
      case "radar":
        break;
      case "engine":
        STATE.player.maxSpeed = 3.5 + STATE.upgrades.engine * 0.4;
        break;
      case "flares":
        STATE.maxFlares = 3 + STATE.upgrades.flares;
        STATE.flares = Math.min(STATE.flares + 1, STATE.maxFlares);
        $("flare-counter").textContent = `נורים: ${STATE.flares}/${STATE.maxFlares}`;
        break;
      case "missiles":
        break;
    }
  }

  function updateHangarCards() {
    const cards = {
      radar: $("card-radar"),
      engine: $("card-engine"),
      flares: $("card-flares"),
      missiles: $("card-missiles"),
    };
    Object.entries(cards).forEach(([key, card]) => {
      if (!card) return;
      const lvl = STATE.upgrades[key];
      const cost = STATE.upgradeCosts[key];
      const levelEl = card.querySelector(".card-level");
      if (levelEl) levelEl.textContent = `רמה ${lvl}/5`;
      const progressFill = card.querySelector(".progress-fill");
      if (progressFill) progressFill.style.width = `${lvl * 20}%`;
      const btn = card.querySelector("button");
      if (lvl >= 5) {
        btn.textContent = "מקסימום";
        btn.disabled = true;
        btn.classList.remove("btn-primary");
        btn.classList.add("btn-secondary");
      } else {
        btn.textContent = `שדרוג (${cost} נקודות)`;
        btn.disabled = STATE.score < cost;
        btn.classList.toggle("btn-primary", STATE.score >= cost);
        btn.classList.toggle("btn-secondary", STATE.score < cost);
      }
      card.classList.toggle("card-locked", lvl === 1 && STATE.score < cost);
    });
    const briefingText = $("briefing-banner").querySelector("h3");
    if (briefingText) briefingText.textContent = STATE.nextWaveReady ? "גל הבא מתקרב, היכון." : "קרב פעיל — חזור למרחב אווירי";
  }

  function switchTab(tab) {
    STATE.tab = tab;
    $("tab-airspace").classList.toggle("tab-active", tab === "airspace");
    $("tab-hangar").classList.toggle("tab-active", tab === "hangar");
    $("airspace-view").style.display = tab === "airspace" ? "block" : "none";
    $("hangar-view").style.display = tab === "hangar" ? "block" : "none";
    if (tab === "hangar") updateHangarCards();
  }

  function startGame() {
    const landingView = $("landing-view");
    const topHud = $("top-hud");
    const tabBar = $("tab-bar");
    const airspaceView = $("airspace-view");
    
    landingView.classList.remove("active");
    landingView.classList.add("hidden");
    topHud.classList.remove("hidden");
    tabBar.classList.remove("hidden");
    airspaceView.classList.remove("hidden");
    airspaceView.classList.add("active");
    
    STATE.player.x = W/2;
    STATE.player.y = H * 0.75;
    STATE.nextWaveReady = true;
    $("btn-next-wave").disabled = false;
    $("btn-next-wave").textContent = "שיגור גל הבא";
    initAudio();
    playSound("upgrade");
  }

  function initAudio() {
    if (STATE.audioCtx) return;
    STATE.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }

  function playSound(type, scale = 1) {
    if (STATE.muted || !STATE.audioCtx) return;
    const ctx = STATE.audioCtx;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    const osc = ctx.createOscillator();
    osc.connect(gain);
    switch (type) {
      case "fire":
        osc.type = "square";
        osc.frequency.setValueAtTime(400, now);
        osc.frequency.exponentialRampToValueAtTime(150, now + 0.1);
        gain.gain.setValueAtTime(0.15 * scale, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        osc.start(now);
        osc.stop(now + 0.12);
        break;
      case "enemyFire":
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(200, now);
        osc.frequency.exponentialRampToValueAtTime(80, now + 0.15);
        gain.gain.setValueAtTime(0.1 * scale, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.18);
        break;
      case "explosion":
        const noise = ctx.createBufferSource();
        const buffer = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < buffer.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / buffer.length, 2);
        noise.buffer = buffer;
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(300, now);
        filter.frequency.exponentialRampToValueAtTime(50, now + 0.5);
        const expGain = ctx.createGain();
        expGain.gain.setValueAtTime(0.3 * scale, now);
        expGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
        noise.connect(filter).connect(expGain).connect(ctx.destination);
        noise.start(now);
        break;
      case "flare":
        osc.type = "sine";
        osc.frequency.setValueAtTime(800, now);
        osc.frequency.exponentialRampToValueAtTime(200, now + 0.2);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
        break;
      case "hit":
        osc.type = "triangle";
        osc.frequency.setValueAtTime(600, now);
        osc.frequency.exponentialRampToValueAtTime(100, now + 0.1);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.start(now);
        osc.stop(now + 0.1);
        break;
      case "upgrade":
        osc.type = "sine";
        osc.frequency.setValueAtTime(523, now);
        osc.frequency.setValueAtTime(659, now + 0.08);
        osc.frequency.setValueAtTime(784, now + 0.16);
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        osc.start(now);
        osc.stop(now + 0.3);
        break;
      case "lock":
        osc.type = "sine";
        osc.frequency.setValueAtTime(1000, now);
        osc.frequency.setValueAtTime(1500, now + 0.05);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.start(now);
        osc.stop(now + 0.1);
        break;
    }
  }

  function updateJoystick() {
    const js = STATE.joystick;
    if (!js.active) {
      STATE.player.thrust = 0;
      STATE.player.banking *= 0.9;
      return;
    }
    const dist = Math.hypot(js.dx, js.dy);
    const maxDist = 60;
    const clampedDist = Math.min(dist, maxDist);
    const angle = Math.atan2(js.dy, js.dx);
    STATE.player.thrust = clampedDist / maxDist;
    STATE.player.angle = angle;
    const targetBanking = Math.sin(angle - STATE.player.angle) * 0.3;
    STATE.player.banking += (targetBanking - STATE.player.banking) * 0.15;
  }

  function updatePlayer(dt) {
    const p = STATE.player;
    p.speed += (p.thrust * p.maxSpeed - p.speed) * 0.15;
    p.vx = Math.cos(p.angle) * p.speed;
    p.vy = Math.sin(p.angle) * p.speed;
    p.x += p.vx * dt * 60;
    p.y += p.vy * dt * 60;
    p.x = Math.max(40, Math.min(W - 40, p.x));
    p.y = Math.max(40, Math.min(H - 40, p.y));
    if (STATE.flareCooldown > 0) STATE.flareCooldown--;
    if (STATE.hull < STATE.maxHull * 0.4 && Math.random() < 0.03) createDamageSmoke(p.x + (Math.random()-0.5)*20, p.y + (Math.random()-0.5)*20);
  }

  function updateEntities(dt) {
    const p = STATE.player;
    for (let i = STATE.entities.length - 1; i >= 0; i--) {
      const e = STATE.entities[i];
      if (e.type === "boss") {
        updateBoss(e, dt);
      } else {
        const dx = p.x - e.x;
        const dy = p.y - e.y;
        const dist = Math.hypot(dx, dy);
        const targetAngle = Math.atan2(dy, dx);
        let diff = targetAngle - e.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        e.angle += Math.sign(diff) * Math.min(Math.abs(diff), e.turnRate);
        e.vx = Math.cos(e.angle) * e.speed;
        e.vy = Math.sin(e.angle) * e.speed;
        e.x += e.vx * dt * 60;
        e.y += e.vy * dt * 60;
        if (e.type === "gunship") {
          e.radarAngle += 0.02;
        }
        e.fireCooldown--;
        if (e.fireCooldown <= 0 && dist < 450) {
          enemyFire(e);
          e.fireCooldown = e.type === "gunship" ? 180 : 90 + Math.random() * 60;
        }
        if (dist < 50) {
          takeDamage(e.type === "gunship" ? 8 : 5);
          createExplosion(e.x, e.y, 0.8, "#ff6644");
          STATE.entities.splice(i, 1);
          continue;
        }
      }
      if (e.hp <= 0) {
        addScore(e.score);
        createExplosion(e.x, e.y, e.type === "boss" ? 2.5 : 1.2, e.type === "boss" ? "#00ffaa" : "#ffaa00");
        if (e.type === "boss") {
          STATE.bossActive = false;
          $("boss-banner").classList.remove("boss-warning");
          STATE.nextWaveReady = true;
        }
        STATE.entities.splice(i, 1);
      }
    }
    if (STATE.entities.length === 0 && !STATE.bossActive && !STATE.nextWaveReady) {
      STATE.nextWaveReady = true;
      if (STATE.tab === "hangar") {
        $("btn-next-wave").disabled = false;
        $("btn-next-wave").textContent = "שיגור גל הבא";
      }
    }
  }

  function updateBoss(boss, dt) {
    const p = STATE.player;
    const dx = p.x - boss.x;
    const dy = p.y - boss.y;
    const dist = Math.hypot(dx, dy);
    boss.phaseTimer += dt;
    if (boss.phaseTimer > 15 && boss.phase === 1) {
      boss.phase = 2;
      boss.speed = 1.5;
    } else if (boss.phaseTimer > 30 && boss.phase === 2) {
      boss.phase = 3;
      boss.speed = 2;
    }
    const targetAngle = Math.atan2(dy, dx);
    let diff = targetAngle - boss.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    boss.angle += Math.sign(diff) * Math.min(Math.abs(diff), boss.turnRate);
    boss.vx = Math.cos(boss.angle) * boss.speed;
    boss.vy = Math.sin(boss.angle) * boss.speed;
    boss.x += boss.vx * dt * 60;
    boss.y += boss.vy * dt * 60;
    boss.x = Math.max(80, Math.min(W - 80, boss.x));
    boss.y = Math.max(80, Math.min(H * 0.5, boss.y));
    if (boss.phase >= 2) {
      if (!boss.missileLock && Math.random() < 0.015) {
        boss.missileLock = { x: p.x, y: p.y, time: 0 };
        boss.lockTime = 60;
        playSound("lock");
      }
      if (boss.missileLock) {
        boss.lockTime--;
        STATE.lockLines.push({ x1: boss.x, y1: boss.y, x2: boss.missileLock.x, y2: boss.missileLock.y, life: 1, maxLife: 1 });
        if (boss.lockTime <= 0) {
          for (let i = -1; i <= 1; i++) {
            const ang = Math.atan2(p.y - boss.y, p.x - boss.x) + i * 0.15;
            STATE.missiles.push({
              x: boss.x + Math.cos(ang) * 50,
              y: boss.y + Math.sin(ang) * 50,
              vx: Math.cos(ang) * 8,
              vy: Math.sin(ang) * 8,
              angle: ang,
              type: "boss",
              damage: 30,
              trail: [],
              lockTarget: null,
            });
          }
          boss.missileLock = null;
        }
      }
    }
    if (boss.phase >= 3 && Math.random() < 0.01) {
      enemyFire(boss);
    }
    $("boss-hp-bar").style.width = `${boss.hp / boss.maxHp * 100}%`;
    $("boss-hp-text").textContent = `בוס גל ${STATE.wave} — ${Math.ceil(boss.hp)}/${boss.maxHp}`;
  }

  function updateMissiles(dt) {
    const p = STATE.player;
    for (let i = STATE.missiles.length - 1; i >= 0; i--) {
      const m = STATE.missiles[i];
      m.trail.unshift({ x: m.x, y: m.y, life: 0.4 });
      if (m.trail.length > 20) m.trail.pop();
      if (m.type === "player" && STATE.upgrades.missiles >= 3) {
        let bestTarget = null, bestDist = 9999;
        for (const e of STATE.entities) {
          const dx = e.x - m.x, dy = e.y - m.y;
          const d = Math.hypot(dx, dy);
          if (d < 300 && d < bestDist) {
            bestDist = d; bestTarget = e;
          }
        }
        if (bestTarget) {
          m.lockTarget = bestTarget;
          const targetAngle = Math.atan2(bestTarget.y - m.y, bestTarget.x - m.x);
          let diff = targetAngle - m.angle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          m.angle += Math.sign(diff) * Math.min(Math.abs(diff), 0.06);
        }
      }
      m.vx = Math.cos(m.angle) * (m.type === "player" ? 14 : m.type === "boss" ? 10 : 6);
      m.vy = Math.sin(m.angle) * (m.type === "player" ? 14 : m.type === "boss" ? 10 : 6);
      m.x += m.vx * dt * 60;
      m.y += m.vy * dt * 60;
      if (m.type === "player") {
        for (let j = STATE.entities.length - 1; j >= 0; j--) {
          const e = STATE.entities[j];
          if (Math.hypot(m.x - e.x, m.y - e.y) < 30) {
            e.hp -= m.damage;
            createExplosion(m.x, m.y, 0.6, "#ffaa00");
            STATE.missiles.splice(i, 1);
            break;
          }
        }
      } else {
        let hit = false;
        for (const f of STATE.flares) {
          if (f.decoy && Math.hypot(m.x - f.x, m.y - f.y) < 40) {
            hit = true;
            createExplosion(m.x, m.y, 0.5, "#ffffaa");
            break;
          }
        }
        if (!hit && Math.hypot(m.x - p.x, m.y - p.y) < 25) {
          takeDamage(m.damage);
          createExplosion(m.x, m.y, 0.7, "#ff4444");
          hit = true;
        }
        if (hit) {
          STATE.missiles.splice(i, 1);
          continue;
        }
      }
      if (m.x < -50 || m.x > W + 50 || m.y < -50 || m.y > H + 50) {
        STATE.missiles.splice(i, 1);
      }
    }
  }

  function updateFlares(dt) {
    for (let i = STATE.flares.length - 1; i >= 0; i--) {
      const f = STATE.flares[i];
      f.life -= dt * 60;
      f.x += f.vx * dt * 60;
      f.y += f.vy * dt * 60;
      if (Math.random() < 0.3) createFlareSmoke(f.x, f.y);
      if (f.life <= 0) STATE.flares.splice(i, 1);
    }
  }

  function updateParticles(dt) {
    for (let i = STATE.particles.length - 1; i >= 0; i--) {
      const pt = STATE.particles[i];
      pt.life -= dt / pt.maxLife;
      pt.x += pt.vx * dt * 60;
      pt.y += pt.vy * dt * 60;
      pt.vy += 0.02 * dt * 60;
      if (pt.life <= 0) STATE.particles.splice(i, 1);
    }
    for (let i = STATE.lockLines.length - 1; i >= 0; i--) {
      const l = STATE.lockLines[i];
      l.life -= dt * 3;
      if (l.life <= 0) STATE.lockLines.splice(i, 1);
    }
  }

  function updateClouds(dt) {
    for (const c of STATE.clouds) {
      c.x -= c.speed * dt * 60 * (c.layer === 0 ? 1 : 0.6);
      if (c.x < -200) c.x = W + 200;
    }
  }

  function render() {
    const ctx = CTX;
    const shakeX = STATE.shake > 0 ? (Math.random() - 0.5) * STATE.shake : 0;
    const shakeY = STATE.shake > 0 ? (Math.random() - 0.5) * STATE.shake : 0;
    ctx.save();
    ctx.translate(shakeX, shakeY);
    ctx.fillStyle = "#0a0c12";
    ctx.fillRect(0, 0, W, H);
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, "#0d1220");
    skyGrad.addColorStop(0.5, "#0a0e18");
    skyGrad.addColorStop(1, "#080a10");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);
    for (const c of STATE.clouds) {
      drawCloud(ctx, c.x, c.y, c.scale, c.alpha * (c.layer === 0 ? 1 : 0.7));
    }
    drawRadarGrid(ctx);
    ctx.translate(-STATE.player.x + W/2, -STATE.player.y + H/2);
    for (const m of STATE.missiles) {
      ctx.strokeStyle = m.type === "player" ? "#00ffaa" : m.type === "boss" ? "#ff3366" : "#ff6644";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      for (const t of m.trail) {
        ctx.lineTo(t.x, t.y);
      }
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 3, 0, Math.PI*2);
      ctx.fill();
    }
    for (const f of STATE.flares) {
      if (f.decoy) {
        ctx.fillStyle = `rgba(255,255,230,${f.life/300})`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, 8 + Math.sin(performance.now()/50)*3, 0, Math.PI*2);
        ctx.fill();
      }
    }
    for (const e of STATE.entities) {
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.rotate(e.angle + Math.PI/2);
      let spr;
      if (e.type === "interceptor") spr = ENEMY_SPRITES.interceptor;
      else if (e.type === "gunship") spr = ENEMY_SPRITES.gunship;
      else spr = ENEMY_SPRITES.boss;
      const sw = spr.width * 0.7, sh = spr.height * 0.7;
      ctx.drawImage(spr, -sw/2, -sh/2, sw, sh);
      if (e.type === "gunship") {
        ctx.save();
        ctx.rotate(e.radarAngle);
        ctx.strokeStyle = "rgba(0,255,170,0.6)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(60, 0);
        ctx.stroke();
        ctx.restore();
      }
      if (e.hp < e.maxHp) {
        const bw = 50, bh = 5;
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillRect(-bw/2, -sh/2 - 14, bw, bh);
        ctx.fillStyle = e.type === "boss" ? "#00ffaa" : "#ff4444";
        ctx.fillRect(-bw/2, -sh/2 - 14, bw * (e.hp/e.maxHp), bh);
      }
      ctx.restore();
    }
    ctx.save();
    ctx.translate(STATE.player.x, STATE.player.y);
    ctx.rotate(STATE.player.angle + Math.PI/2);
    ctx.scale(1, 1 - Math.abs(STATE.player.banking) * 0.3);
    const thrustScale = 0.5 + STATE.player.thrust * 0.8;
    const abGrad = ctx.createLinearGradient(0, 30, 0, 60 * thrustScale);
    abGrad.addColorStop(0, "#0088ff");
    abGrad.addColorStop(0.4, "#00ccff");
    abGrad.addColorStop(1, "rgba(255,200,100,0)");
    ctx.fillStyle = abGrad;
    ctx.beginPath();
    ctx.moveTo(-8, 30);
    ctx.lineTo(-14 * thrustScale, 45 * thrustScale);
    ctx.lineTo(0, 60 * thrustScale);
    ctx.lineTo(14 * thrustScale, 45 * thrustScale);
    ctx.lineTo(8, 30);
    ctx.closePath();
    ctx.fill();
    ctx.drawImage(PLAYER_SPRITE, -60, -60, 120, 120);
    if (STATE.player.thrust > 0.2) {
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        const cx = side * 35;
        const cy = 25;
        ctx.strokeStyle = `rgba(255,255,255,${0.3 + Math.random()*0.3})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + (Math.random()-0.5)*10, cy - 15 - Math.random()*20);
        ctx.stroke();
      }
    }
    ctx.restore();
    for (const pt of STATE.particles) {
      ctx.save();
      ctx.globalAlpha = pt.life;
      ctx.fillStyle = pt.color;
      if (pt.type === "flash") {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (1 - pt.life), 0, Math.PI*2);
        ctx.fill();
      } else if (pt.type === "smoke" || pt.type === "flareSmoke" || pt.type === "damageSmoke") {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (1 - pt.life * 0.5), 0, Math.PI*2);
        ctx.fill();
      } else if (pt.type === "spark") {
        ctx.fillRect(pt.x - pt.size/2, pt.y - pt.size/2, pt.size, pt.size);
      } else if (pt.type === "missileTrail") {
        ctx.fillRect(pt.x - 1, pt.y - 1, 2, 2);
      }
      ctx.restore();
    }
    for (const l of STATE.lockLines) {
      ctx.save();
      ctx.globalAlpha = l.life * 0.6;
      ctx.strokeStyle = "#ff3366";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 4]);
      ctx.beginPath();
      ctx.moveTo(l.x1, l.y1);
      ctx.lineTo(l.x2, l.y2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    if (STATE.bossWarning > 0) {
      STATE.bossWarning--;
      ctx.save();
      ctx.globalAlpha = 0.5 + Math.sin(performance.now()/100) * 0.3;
      ctx.fillStyle = "#ff2244";
      ctx.fillRect(0, 0, W, 60);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 20px Heebo";
      ctx.textAlign = "center";
      ctx.fillText("⚠️ התראת איום כבד!", W/2, 38);
      ctx.restore();
    }
    if (STATE.hitStop > 0) STATE.hitStop -= 1/60;
    if (STATE.shake > 0) STATE.shake *= 0.9;
  }

  function gameLoop(ts) {
    const dt = Math.min((ts - (gameLoop.last || ts)) / 1000, 1/30);
    gameLoop.last = ts;
    if (STATE.tab === "airspace") {
      STATE.radarSweep += dt * 1.5;
      updateJoystick();
      updatePlayer(dt);
      updateEntities(dt);
      updateMissiles(dt);
      updateFlares(dt);
      updateParticles(dt);
      updateClouds(dt);
      if (STATE.fireHeld) playerFire();
    }
    render();
    requestAnimationFrame(gameLoop);
  }

  function setupInput() {
    const joystickZone = $("joystick-zone");
    const stick = joystickZone.querySelector(".joystick-stick");
    function getTouchPos(e) {
      const t = e.touches?.[0] || e;
      return { x: t.clientX, y: t.clientY };
    }
    joystickZone.addEventListener("pointerdown", (e) => {
      if (STATE.joystick.active) return;
      const rect = joystickZone.getBoundingClientRect();
      const pos = getTouchPos(e);
      STATE.joystick.active = true;
      STATE.joystick.id = e.pointerId;
      STATE.joystick.startX = pos.x;
      STATE.joystick.startY = pos.y;
      joystickZone.setPointerCapture(e.pointerId);
      initAudio();
    });
    joystickZone.addEventListener("pointermove", (e) => {
      if (!STATE.joystick.active || e.pointerId !== STATE.joystick.id) return;
      const pos = getTouchPos(e);
      STATE.joystick.dx = pos.x - STATE.joystick.startX;
      STATE.joystick.dy = pos.y - STATE.joystick.startY;
      const dist = Math.hypot(STATE.joystick.dx, STATE.joystick.dy);
      if (dist > 60) {
        const angle = Math.atan2(STATE.joystick.dy, STATE.joystick.dx);
        STATE.joystick.dx = Math.cos(angle) * 60;
        STATE.joystick.dy = Math.sin(angle) * 60;
      }
      stick.style.transform = `translate(${STATE.joystick.dx}px, ${STATE.joystick.dy}px)`;
    });
    joystickZone.addEventListener("pointerup", (e) => {
      if (e.pointerId !== STATE.joystick.id) return;
      STATE.joystick.active = false;
      STATE.joystick.dx = STATE.joystick.dy = 0;
      stick.style.transform = "translate(0,0)";
      joystickZone.releasePointerCapture(e.pointerId);
    });
    joystickZone.addEventListener("pointerleave", (e) => {
      if (e.pointerId !== STATE.joystick.id) return;
      STATE.joystick.active = false;
      STATE.joystick.dx = STATE.joystick.dy = 0;
      stick.style.transform = "translate(0,0)";
    });
    const btnFire = $("btn-fire");
    const btnFlare = $("btn-flare");
    btnFire.addEventListener("pointerdown", () => { STATE.fireHeld = true; initAudio(); });
    btnFire.addEventListener("pointerup", () => { STATE.fireHeld = false; });
    btnFire.addEventListener("pointerleave", () => { STATE.fireHeld = false; });
    btnFlare.addEventListener("pointerdown", () => { deployFlare(); initAudio(); });
    $("audio-toggle").addEventListener("click", () => {
      STATE.muted = !STATE.muted;
      $("audio-toggle").textContent = STATE.muted ? "🔇" : "🔊";
      if (!STATE.muted) initAudio();
    });
    $("tab-airspace").addEventListener("click", () => switchTab("airspace"));
    $("tab-hangar").addEventListener("click", () => switchTab("hangar"));
    $("btn-next-wave").addEventListener("click", () => {
      if (STATE.nextWaveReady) nextWave();
    });
    $("card-radar").querySelector("button").addEventListener("click", () => upgradeSystem("radar"));
    $("card-engine").querySelector("button").addEventListener("click", () => upgradeSystem("engine"));
    $("card-flares").querySelector("button").addEventListener("click", () => upgradeSystem("flares"));
    $("card-missiles").querySelector("button").addEventListener("click", () => upgradeSystem("missiles"));
    window.addEventListener("keydown", (e) => {
      if (e.code === "Space") { STATE.fireHeld = true; initAudio(); }
      if (e.code === "KeyF") { deployFlare(); initAudio(); }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") STATE.fireHeld = false;
    });
  }

  function init() {
    $("btn-start").addEventListener("click", startGame);
    setupInput();
    updateHangarCards();
    requestAnimationFrame(gameLoop);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
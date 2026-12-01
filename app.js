(() => {
  "use strict";

  // Logical pixel-art resolution (matches 3:4 portrait aspect ratio)
  const W = 180;
  const H = 240;
  const BASE_CX = 90;
  const BASE_CY = 96;
  const STEM_BOTTOM = { x: 90, y: 196 };

  // Palette inspired by the original Pygame sketch
  const COLORS = {
    skyTop: [8, 12, 58],
    skyBottom: [110, 70, 150],
    loves: [255, 143, 192],    // #ff8fc0
    lovesGlow: [255, 196, 224],
    not: [169, 188, 255],      // #a9bcff
    notGlow: [212, 224, 255],
    idle: [255, 224, 102],     // warm golden center
    idleRim: [192, 224, 36],   // #c0e024 accent
    centerDark: [194, 122, 34],
    centerMid: [238, 174, 52],
    centerBright: [255, 230, 118],
    petalFill: [255, 246, 251],
    petalShade: [232, 218, 242],
    petalOutline: [186, 172, 222],
    stemDark: [36, 120, 62],
    stemLight: [82, 194, 98],
    leafDark: [32, 108, 56],
    leafLight: [96, 206, 108],
  };

  const BAYER = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
  ];

  const I18N = {
    es: {
      title: "Me quiere, no me quiere",
      tapPrompt: "Toca un pétalo",
      lovesStep: "Me quiere...",
      notStep: "No me quiere...",
      lovesFinal: "¡Sí me quiere! ♥",
      notFinal: "No me quiere...",
      newFlower: "Plantar otra flor",
      hint: "Toca un pétalo · Espacio para arrancar · R nueva flor",
      langLabel: "ES",
    },
    en: {
      title: "Loves me, loves me not",
      tapPrompt: "Tap a petal",
      lovesStep: "Loves me...",
      notStep: "Loves me not...",
      lovesFinal: "Loves me! ♥",
      notFinal: "Loves me not...",
      newFlower: "Plant another flower",
      hint: "Tap a petal · Space to pluck · R new flower",
      langLabel: "EN",
    },
  };

  // DOM elements
  const canvas = document.getElementById("scene");
  const ctx = canvas.getContext("2d", { alpha: false });
  const titleEl = document.getElementById("app-title");
  const langBtn = document.getElementById("lang-btn");
  const soundBtn = document.getElementById("sound-btn");
  const resetBtn = document.getElementById("reset-btn");
  const petalCountEl = document.getElementById("petal-count");
  const statusPill = document.getElementById("status-pill");
  const statusTextEl = document.getElementById("status-text");
  const newFlowerBtn = document.getElementById("new-flower-btn");
  const hintTextEl = document.getElementById("hint-text");

  // Detect endianness once for fast 32-bit pixel writes
  const testBuf = new ArrayBuffer(4);
  new Uint32Array(testBuf)[0] = 0x0a0b0c0d;
  const isLittleEndian = new Uint8ClampedArray(testBuf)[0] === 0x0d;

  function packRGB(r, g, b, a = 255) {
    return isLittleEndian
      ? ((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)
      : ((r & 255) << 24) | ((g & 255) << 16) | ((b & 255) << 8) | (a & 255);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerpRGB(c1, c2, t) {
    return [
      Math.round(lerp(c1[0], c2[0], t)),
      Math.round(lerp(c1[1], c2[1], t)),
      Math.round(lerp(c1[2], c2[2], t)),
    ];
  }

  // Deterministic PRNG for scenic background details
  function createRNG(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  // Pixel buffer setup
  const bgImageData = ctx.createImageData(W, H);
  const bgPixels = new Uint32Array(bgImageData.data.buffer);
  const frameImageData = ctx.createImageData(W, H);
  const framePixels = new Uint32Array(frameImageData.data.buffer);

  function setPixelBuf(buf, x, y, packedColor) {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= W || iy < 0 || iy >= H) return;
    buf[iy * W + ix] = packedColor;
  }

  function blendPixel(x, y, r, g, b, alpha) {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= W || iy < 0 || iy >= H || alpha <= 0) return;
    if (alpha >= 1) {
      framePixels[iy * W + ix] = packRGB(r, g, b);
      return;
    }
    const idx = (iy * W + ix) * 4;
    const d = frameImageData.data;
    d[idx] = Math.round(d[idx] + (r - d[idx]) * alpha);
    d[idx + 1] = Math.round(d[idx + 1] + (g - d[idx + 1]) * alpha);
    d[idx + 2] = Math.round(d[idx + 2] + (b - d[idx + 2]) * alpha);
  }

  function drawLineBuf(buf, x0, y0, x1, y1, packedColor) {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = -Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;

    while (true) {
      setPixelBuf(buf, ix0, iy0, packedColor);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        ix0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  // Build static dithered background (sky, crescent moon, hills, ground)
  function buildBackground() {
    const bands = 7;
    for (let y = 0; y < H; y++) {
      const t = Math.min(1, y / (H * 0.78));
      const v = t * bands;
      const i = Math.floor(v);
      const frac = v - i;
      for (let x = 0; x < W; x++) {
        const k = i + (frac > BAYER[y & 3][x & 3] / 16 ? 1 : 0);
        const rgb = lerpRGB(COLORS.skyTop, COLORS.skyBottom, Math.min(k, bands) / bands);
        setPixelBuf(bgPixels, x, y, packRGB(rgb[0], rgb[1], rgb[2]));
      }
    }

    // Soft dithered moon glow + crescent moon at (144, 34)
    const mx = 144;
    const my = 34;
    for (let y = my - 20; y <= my + 20; y++) {
      for (let x = mx - 20; x <= mx + 20; x++) {
        const dx = x - mx;
        const dy = y - my;
        const dist = Math.hypot(dx, dy);
        if (dist < 19) {
          const glow = Math.max(0, 1 - dist / 19);
          if (glow * 0.45 > BAYER[y & 3][x & 3] / 16) {
            const idx = (y * W + x) * 4;
            const d = bgImageData.data;
            if (x >= 0 && x < W && y >= 0 && y < H) {
              d[idx] = Math.min(255, d[idx] + 22);
              d[idx + 1] = Math.min(255, d[idx + 1] + 20);
              d[idx + 2] = Math.min(255, d[idx + 2] + 38);
            }
          }
        }
        // Crescent mask: inside circle R=9, outside shifted circle R=8
        const cutDist = Math.hypot(dx - 3.6, dy + 2.2);
        if (dist <= 8.5 && cutDist > 7.4) {
          const shade = dist > 7.2 ? [232, 224, 255] : [255, 248, 220];
          setPixelBuf(bgPixels, x, y, packRGB(shade[0], shade[1], shade[2]));
        }
      }
    }

    // Distant silhouette mountain ridge
    const ridgeFar = packRGB(20, 26, 86);
    for (let x = 0; x < W; x++) {
      const y0 = Math.round(158 + 7 * Math.sin(x * 0.028 + 0.8) + 4 * Math.cos(x * 0.07));
      drawLineBuf(bgPixels, x, y0, x, H - 1, ridgeFar);
    }

    // Mid hills (inspired by user's formula)
    const hillMid = packRGB(28, 38, 110);
    const hillMidTop = packRGB(46, 58, 138);
    for (let x = 0; x < W; x++) {
      const y1 = Math.round(170 + 8 * Math.sin(x * 0.035) + 4.5 * Math.sin(x * 0.09 + 1));
      setPixelBuf(bgPixels, x, y1, hillMidTop);
      drawLineBuf(bgPixels, x, y1 + 1, x, H - 1, hillMid);
    }

    // Closer green hills
    const hillGreen = packRGB(20, 70, 50);
    const hillGreenRim = packRGB(34, 102, 68);
    for (let x = 0; x < W; x++) {
      const y2 = Math.round(186 + 4 * Math.sin(x * 0.06 + 2));
      setPixelBuf(bgPixels, x, y2, hillGreenRim);
      drawLineBuf(bgPixels, x, y2 + 1, x, H - 1, hillGreen);
    }

    // Ground meadow with subtle dithered darkening near bottom for HUD contrast
    for (let y = 195; y < H; y++) {
      const depth = (y - 195) / (H - 195);
      for (let x = 0; x < W; x++) {
        const useDark = depth * 0.9 > BAYER[y & 3][x & 3] / 16;
        const rgb = useDark ? [18, 60, 32] : [30, 90, 42];
        setPixelBuf(bgPixels, x, y, packRGB(rgb[0], rgb[1], rgb[2]));
      }
    }

    // Tiny background wildflowers in the meadow
    const rng = createRNG(42);
    const flowerDots = [
      [255, 143, 192],
      [169, 188, 255],
      [255, 224, 102],
      [226, 210, 255],
    ];
    for (let i = 0; i < 24; i++) {
      const fx = Math.floor(rng() * (W - 8)) + 4;
      const fy = Math.floor(194 + rng() * 24);
      const col = flowerDots[Math.floor(rng() * flowerDots.length)];
      setPixelBuf(bgPixels, fx, fy, packRGB(col[0], col[1], col[2]));
      setPixelBuf(bgPixels, fx, fy + 1, packRGB(24, 78, 40));
    }
  }

  buildBackground();

  // Scenic animated elements
  const sceneRng = createRNG(4);
  const STARS = Array.from({ length: 52 }, () => ({
    x: Math.floor(sceneRng() * (W - 6)) + 3,
    y: Math.floor(sceneRng() * 126) + 3,
    phase: sceneRng() * Math.PI * 2,
    speed: 1.4 + sceneRng() * 2.2,
    warm: sceneRng() > 0.65,
  }));

  const GRASS = Array.from({ length: 68 }, () => {
    const shades = [
      packRGB(58, 148, 62),
      packRGB(40, 118, 52),
      packRGB(88, 178, 72),
    ];
    return {
      x: Math.floor(sceneRng() * W),
      y: Math.floor(192 + sceneRng() * 40),
      h: Math.floor(3 + sceneRng() * 6),
      color: shades[Math.floor(sceneRng() * shades.length)],
      phase: sceneRng() * Math.PI * 2,
    };
  });

  const FIREFLIES = Array.from({ length: 10 }, (_, i) => ({
    baseX: 18 + (i / 9) * (W - 36),
    baseY: 132 + sceneRng() * 62,
    phase: sceneRng() * Math.PI * 2,
    speedX: 0.4 + sceneRng() * 0.45,
    speedY: 0.7 + sceneRng() * 0.6,
    isPink: i % 3 === 0,
  }));

  let shootingStar = null;
  let nextShootingStarAt = 3.5;

  // Gentle Web Audio chiptune synthesizer (no external files required)
  let audioCtx = null;
  let soundEnabled = true;

  function ensureAudio() {
    if (!soundEnabled) return null;
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, duration, type = "triangle", volume = 0.08, delay = 0) {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playPluckSound(isLoves, stepIndex, isFinal) {
    if (!soundEnabled) return;
    if (isFinal) {
      const notes = isLoves ? [523.25, 659.25, 783.99, 1046.5] : [440, 392, 349.23, 329.63];
      notes.forEach((n, idx) => playTone(n, 0.28, "triangle", 0.08, idx * 0.085));
      return;
    }
    const lovesScale = [523.25, 587.33, 659.25, 783.99, 880];
    const notScale = [440, 415.3, 392, 349.23];
    const pool = isLoves ? lovesScale : notScale;
    const freq = pool[stepIndex % pool.length];
    playTone(freq, 0.17, "triangle", 0.075, 0);
    playTone(freq * 1.5, 0.09, "sine", 0.03, 0.02);
  }

  function playPlantSound() {
    if (!soundEnabled) return;
    playTone(392, 0.11, "sine", 0.05, 0);
    playTone(523.25, 0.14, "triangle", 0.06, 0.06);
  }

  // Game state
  const state = {
    lang: (navigator.language || "es").toLowerCase().startsWith("en") ? "en" : "es",
    petals: [],
    fallingPetals: [],
    particles: [],
    pluckedCount: 0,
    lastVerdict: null, // null | 'loves' | 'not'
    finished: false,
    hoveredPetalId: null,
    growProgress: 0,
    recoilX: 0,
    recoilY: 0,
    recoilVX: 0,
    recoilVY: 0,
    blinkTimer: 2.5,
    time: 0,
    lastFrameMs: performance.now(),
  };

  function createFlower(playSound = false) {
    // Random petal count 10..15 so every round holds genuine suspense
    const count = 10 + Math.floor(Math.random() * 6);
    const startOffset = -Math.PI / 2 + (Math.random() - 0.5) * 0.25;

    state.petals = Array.from({ length: count }, (_, idx) => ({
      id: idx,
      baseAngle: startOffset + (idx * Math.PI * 2) / count,
      alive: true,
      flutterOffset: idx * 0.7,
      tint: idx % 2 === 0 ? 0 : 1,
    }));
    state.fallingPetals = [];
    state.particles = [];
    state.pluckedCount = 0;
    state.lastVerdict = null;
    state.finished = false;
    state.hoveredPetalId = null;
    state.growProgress = 0.05;
    state.recoilX = 0;
    state.recoilY = 0;
    state.recoilVX = 0;
    state.recoilVY = 0;

    updateUI(false);
    if (playSound) playPlantSound();
  }

  function setAccentCSS(mode) {
    const root = document.documentElement.style;
    if (mode === "loves") root.setProperty("--accent", "var(--loves)");
    else if (mode === "not") root.setProperty("--accent", "var(--not)");
    else root.setProperty("--accent", "var(--idle)");
  }

  function updateUI(pop = true) {
    const t = I18N[state.lang];
    document.documentElement.lang = state.lang;
    document.title = t.title;
    titleEl.textContent = t.title;
    langBtn.textContent = t.langLabel;
    hintTextEl.textContent = t.hint;
    newFlowerBtn.textContent = t.newFlower;

    const remaining = state.petals.filter((p) => p.alive).length;
    petalCountEl.textContent = String(remaining);

    if (state.finished) {
      statusTextEl.textContent = state.lastVerdict === "loves" ? t.lovesFinal : t.notFinal;
      newFlowerBtn.classList.remove("is-hidden");
      setAccentCSS(state.lastVerdict);
    } else if (state.lastVerdict === "loves") {
      statusTextEl.textContent = t.lovesStep;
      newFlowerBtn.classList.add("is-hidden");
      setAccentCSS("loves");
    } else if (state.lastVerdict === "not") {
      statusTextEl.textContent = t.notStep;
      newFlowerBtn.classList.add("is-hidden");
      setAccentCSS("not");
    } else {
      statusTextEl.textContent = t.tapPrompt;
      newFlowerBtn.classList.add("is-hidden");
      setAccentCSS("idle");
    }

    if (pop) {
      statusPill.classList.remove("is-pop");
      void statusPill.offsetWidth;
      statusPill.classList.add("is-pop");
    }
  }

  function getHeadPosition() {
    const swayX = Math.sin(state.time * 1.35) * 2.2 + state.recoilX;
    const swayY = Math.cos(state.time * 1.8) * 0.8 + state.recoilY;
    const grow = Math.min(1, state.growProgress);
    // Ease out back for sprout pop
    const s = grow < 1
      ? 1 + 2.1 * Math.pow(grow - 1, 3) + 1.1 * Math.pow(grow - 1, 2)
      : 1;
    return {
      x: BASE_CX + swayX,
      y: lerp(STEM_BOTTOM.y - 10, BASE_CY + swayY, Math.max(0.1, s)),
      scale: Math.max(0.1, s),
    };
  }

  function getPetalAnchor(petal, head) {
    const swayAngle = Math.sin(state.time * 1.9 + petal.flutterOffset) * 0.04;
    const angle = petal.baseAngle + swayAngle;
    const dist = 22 * head.scale;
    return {
      x: head.x + Math.cos(angle) * dist,
      y: head.y + Math.sin(angle) * dist,
      angle,
    };
  }

  function spawnPluckEffects(x, y, angle, isLoves) {
    const color = isLoves ? COLORS.loves : COLORS.not;
    const glow = isLoves ? COLORS.lovesGlow : COLORS.notGlow;

    // Falling petal with gentle spin & breeze drift
    state.fallingPetals.push({
      x,
      y,
      vx: Math.cos(angle) * 22 + (Math.random() - 0.5) * 14,
      vy: Math.sin(angle) * 14 - 18,
      angle,
      spin: (Math.random() > 0.5 ? 1 : -1) * (1.8 + Math.random() * 1.8),
      life: 0,
      maxLife: 3.4,
      tint: color,
      flutterPhase: Math.random() * Math.PI * 2,
    });

    // Burst of pixel sparkles
    for (let i = 0; i < 12; i++) {
      const a = angle + (Math.random() - 0.5) * 1.8;
      const spd = 12 + Math.random() * 34;
      state.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 8,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.55,
        color: i % 3 === 0 ? glow : color,
        kind: isLoves && i % 4 === 0 ? "heart" : "spark",
      });
    }
  }

  function spawnFinaleEffects(head, isLoves) {
    const count = isLoves ? 26 : 18;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.3;
      const spd = isLoves ? 18 + Math.random() * 36 : 10 + Math.random() * 20;
      state.particles.push({
        x: head.x + (Math.random() - 0.5) * 12,
        y: head.y + (Math.random() - 0.5) * 12,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - (isLoves ? 24 : 8),
        life: -Math.random() * 0.35,
        maxLife: 1.1 + Math.random() * 1.0,
        color: isLoves
          ? i % 3 === 0
            ? COLORS.idle
            : COLORS.loves
          : COLORS.not,
        kind: isLoves ? (i % 2 === 0 ? "heart" : "spark") : "spark",
      });
    }
  }

  function pluckPetal(petalId) {
    const petal = state.petals.find((p) => p.id === petalId && p.alive);
    if (!petal || state.finished) return;

    const head = getHeadPosition();
    const anchor = getPetalAnchor(petal, head);

    petal.alive = false;
    state.pluckedCount += 1;
    const isLoves = state.pluckedCount % 2 === 1;
    state.lastVerdict = isLoves ? "loves" : "not";

    // Gentle flower recoil opposite to plucked petal
    state.recoilVX -= Math.cos(anchor.angle) * 26;
    state.recoilVY -= Math.sin(anchor.angle) * 18;

    spawnPluckEffects(anchor.x, anchor.y, anchor.angle, isLoves);

    const remaining = state.petals.filter((p) => p.alive).length;
    if (remaining === 0) {
      state.finished = true;
      spawnFinaleEffects(head, isLoves);
    }

    state.hoveredPetalId = null;
    playPluckSound(isLoves, Math.floor((state.pluckedCount - 1) / 2), state.finished);
    updateUI(true);
  }

  function pluckAnyRemainingPetal() {
    if (state.finished) {
      createFlower(true);
      return;
    }
    const alive = state.petals.filter((p) => p.alive);
    if (!alive.length) return;
    // Pluck in a pleasing sequential order around the flower
    pluckPetal(alive[0].id);
  }

  // Coordinate mapping from pointer to 180x240 logical pixel coordinates
  function clientToLogical(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * W;
    const y = ((clientY - rect.top) / rect.height) * H;
    return { x, y };
  }

  function findClosestPetal(lx, ly, maxDist = 48) {
    const head = getHeadPosition();
    const distFromHead = Math.hypot(lx - head.x, ly - head.y);
    if (distFromHead > maxDist) return null;

    let bestId = null;
    let bestScore = Infinity;
    for (const petal of state.petals) {
      if (!petal.alive) continue;
      const anchor = getPetalAnchor(petal, head);
      const d = Math.hypot(lx - anchor.x, ly - anchor.y);
      if (d < bestScore) {
        bestScore = d;
        bestId = petal.id;
      }
    }
    return bestScore <= 30 ? bestId : distFromHead <= 38 ? bestId : null;
  }

  // Pointer events (unified for mouse, touch, stylus)
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" || state.finished) return;
    const pt = clientToLogical(e.clientX, e.clientY);
    state.hoveredPetalId = findClosestPetal(pt.x, pt.y);
  });

  canvas.addEventListener("pointerleave", () => {
    state.hoveredPetalId = null;
  });

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    ensureAudio();
    if (state.finished) return;
    const pt = clientToLogical(e.clientX, e.clientY);
    const hitId = findClosestPetal(pt.x, pt.y, 64);
    if (hitId !== null) {
      pluckPetal(hitId);
    }
  });

  // UI controls
  langBtn.addEventListener("click", () => {
    state.lang = state.lang === "es" ? "en" : "es";
    updateUI(false);
  });

  soundBtn.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    soundBtn.classList.toggle("is-muted", !soundEnabled);
    soundBtn.setAttribute("aria-pressed", String(soundEnabled));
    if (soundEnabled) {
      ensureAudio();
      playTone(659.25, 0.1, "sine", 0.05);
    }
  });

  resetBtn.addEventListener("click", () => createFlower(true));
  newFlowerBtn.addEventListener("click", () => createFlower(true));

  // Keyboard shortcuts for PC
  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (e.code === "Space" || e.code === "Enter") {
      if (document.activeElement && document.activeElement.tagName === "BUTTON") return;
      e.preventDefault();
      ensureAudio();
      pluckAnyRemainingPetal();
    } else if (e.key === "r" || e.key === "R") {
      e.preventDefault();
      createFlower(true);
    } else if (e.key === "m" || e.key === "M") {
      soundBtn.click();
    } else if (e.key === "l" || e.key === "L") {
      langBtn.click();
    }
  });

  // Pixel-art petal rasterizer (crisp 1px rotated teardrop)
  function drawPixelPetal(cx, cy, angle, scale, options = {}) {
    const len = 14.5 * scale;
    const halfW = 5.4 * scale;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const bound = Math.ceil(Math.max(len, halfW)) + 2;

    const {
      isHovered = false,
      hoverColor = COLORS.loves,
      tint = null,
      fade = 1,
    } = options;

    const fillRGB = tint ? lerpRGB(COLORS.petalFill, tint, 0.32) : COLORS.petalFill;
    const shadeRGB = tint ? lerpRGB(COLORS.petalShade, tint, 0.45) : COLORS.petalShade;
    const outlineRGB = isHovered
      ? hoverColor
      : tint
      ? lerpRGB(COLORS.petalOutline, tint, 0.5)
      : COLORS.petalOutline;

    const xMin = Math.floor(cx - bound);
    const xMax = Math.ceil(cx + bound);
    const yMin = Math.floor(cy - bound);
    const yMax = Math.ceil(cy + bound);

    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        const dx = x - cx;
        const dy = y - cy;
        // Rotate into petal local coordinates (u along petal length, v across width)
        const u = dx * cos + dy * sin;
        const v = -dx * sin + dy * cos;

        const nu = u / len; // -1 (inner base) to +1 (outer tip)
        // Teardrop width modulation: narrower near base, fuller near tip
        const taper = 0.72 + 0.34 * nu;
        const nv = v / (halfW * Math.max(0.32, taper));
        const r2 = nu * nu + nv * nv;

        if (r2 <= 1.0) {
          let rgb;
          if (r2 >= 0.74) {
            rgb = outlineRGB;
          } else if (nu < -0.25 || nv > 0.35) {
            rgb = shadeRGB;
          } else if (nu > 0.15 && nv < -0.15) {
            rgb = [255, 255, 255];
          } else {
            rgb = fillRGB;
          }
          blendPixel(x, y, rgb[0], rgb[1], rgb[2], fade);
        }
      }
    }
  }

  function drawPixelHeart(cx, cy, rgb, alpha = 1) {
    const ix = Math.round(cx);
    const iy = Math.round(cy);
    const pts = [
      [-2, -1], [-1, -1], [1, -1], [2, -1],
      [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0],
      [-1, 1], [0, 1], [1, 1],
      [0, 2],
    ];
    for (const [ox, oy] of pts) {
      blendPixel(ix + ox, iy + oy, rgb[0], rgb[1], rgb[2], alpha);
    }
  }

  function drawStemAndLeaves(head) {
    const steps = 28;
    const dark = packRGB(COLORS.stemDark[0], COLORS.stemDark[1], COLORS.stemDark[2]);
    const light = packRGB(COLORS.stemLight[0], COLORS.stemLight[1], COLORS.stemLight[2]);

    let prevX = STEM_BOTTOM.x;
    let prevY = STEM_BOTTOM.y;
    let leaf1Pos = null;
    let leaf2Pos = null;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      // Gentle quadratic curve toward swaying head
      const ctrlX = lerp(STEM_BOTTOM.x, head.x, 0.35) + (head.x - BASE_CX) * 0.25;
      const ctrlY = lerp(STEM_BOTTOM.y, head.y, 0.55);
      const omt = 1 - t;
      const x = omt * omt * STEM_BOTTOM.x + 2 * omt * t * ctrlX + t * t * head.x;
      const y = omt * omt * STEM_BOTTOM.y + 2 * omt * t * ctrlY + t * t * head.y;

      drawLineBuf(framePixels, prevX - 1, prevY, x - 1, y, dark);
      drawLineBuf(framePixels, prevX, prevY, x, y, light);
      drawLineBuf(framePixels, prevX + 1, prevY, x + 1, y, dark);

      if (i === 10) leaf1Pos = { x, y };
      if (i === 16) leaf2Pos = { x, y };

      prevX = x;
      prevY = y;
    }

    // Two pixel-art leaves along the stem
    if (leaf1Pos && head.scale > 0.35) {
      drawLeaf(leaf1Pos.x - 1, leaf1Pos.y, -1, head.scale);
    }
    if (leaf2Pos && head.scale > 0.5) {
      drawLeaf(leaf2Pos.x + 1, leaf2Pos.y, 1, head.scale);
    }
  }

  function drawLeaf(ox, oy, dir, scale) {
    const dark = packRGB(COLORS.leafDark[0], COLORS.leafDark[1], COLORS.leafDark[2]);
    const light = packRGB(COLORS.leafLight[0], COLORS.leafLight[1], COLORS.leafLight[2]);
    const sway = Math.sin(state.time * 1.7 + dir) * 0.12;
    const angle = (dir < 0 ? -2.45 : -0.69) + sway;
    const len = Math.round(13 * scale);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    for (let i = 0; i <= len; i++) {
      const u = i;
      const width = Math.sin((i / len) * Math.PI) * 3.2 * scale;
      for (let v = -Math.ceil(width); v <= Math.ceil(width); v++) {
        const px = Math.round(ox + u * cos - v * sin);
        const py = Math.round(oy + u * sin + v * cos);
        const isEdge = Math.abs(v) >= width - 0.8 || i === len;
        setPixelBuf(framePixels, px, py, isEdge ? dark : v <= 0 ? light : dark);
      }
    }
  }

  function drawFlowerCenter(head) {
    const r = Math.max(4, Math.round(12 * head.scale));
    const dark = packRGB(COLORS.centerDark[0], COLORS.centerDark[1], COLORS.centerDark[2]);
    const mid = packRGB(COLORS.centerMid[0], COLORS.centerMid[1], COLORS.centerMid[2]);
    const bright = packRGB(COLORS.centerBright[0], COLORS.centerBright[1], COLORS.centerBright[2]);
    const rim = packRGB(COLORS.idleRim[0], COLORS.idleRim[1], COLORS.idleRim[2]);

    const xMin = Math.floor(head.x - r);
    const xMax = Math.ceil(head.x + r);
    const yMin = Math.floor(head.y - r);
    const yMax = Math.ceil(head.y + r);

    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        const dx = x - head.x;
        const dy = y - head.y;
        const d = Math.hypot(dx, dy);
        if (d <= r) {
          if (d >= r - 1.2) {
            setPixelBuf(framePixels, x, y, dark);
          } else if (d >= r - 2.4 && dx + dy < 0) {
            setPixelBuf(framePixels, x, y, rim);
          } else if (dx + dy < -r * 0.2) {
            setPixelBuf(framePixels, x, y, bright);
          } else if (d > r * 0.65 && (x + y) % 2 === 0) {
            setPixelBuf(framePixels, x, y, dark);
          } else {
            setPixelBuf(framePixels, x, y, mid);
          }
        }
      }
    }

    // Cute pixel expression once sprouted
    if (head.scale < 0.7) return;
    const cx = Math.round(head.x);
    const cy = Math.round(head.y);
    const eyeCol = packRGB(68, 34, 18);
    const blushCol = packRGB(255, 132, 168);
    const isBlinking = state.blinkTimer < 0.14;

    if (state.finished && state.lastVerdict === "loves") {
      // Happy curved ^ ^ eyes + rosy cheeks
      for (const side of [-4, 4]) {
        setPixelBuf(framePixels, cx + side - 1, cy - 1, eyeCol);
        setPixelBuf(framePixels, cx + side, cy - 2, eyeCol);
        setPixelBuf(framePixels, cx + side + 1, cy - 1, eyeCol);
        setPixelBuf(framePixels, cx + (side < 0 ? -5 : 5), cy + 1, blushCol);
      }
      // Smile
      setPixelBuf(framePixels, cx - 1, cy + 2, eyeCol);
      setPixelBuf(framePixels, cx, cy + 3, eyeCol);
      setPixelBuf(framePixels, cx + 1, cy + 2, eyeCol);
    } else if (state.finished && state.lastVerdict === "not") {
      // Gentle wistful expression
      setPixelBuf(framePixels, cx - 4, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx - 3, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx + 3, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx + 4, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx - 1, cy + 2, eyeCol);
      setPixelBuf(framePixels, cx, cy + 2, eyeCol);
      setPixelBuf(framePixels, cx + 1, cy + 2, eyeCol);
    } else if (isBlinking) {
      setPixelBuf(framePixels, cx - 4, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx - 3, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx + 3, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx + 4, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx - 1, cy + 2, eyeCol);
      setPixelBuf(framePixels, cx, cy + 2, eyeCol);
      setPixelBuf(framePixels, cx + 1, cy + 2, eyeCol);
    } else {
      // Dot eyes + soft blush
      setPixelBuf(framePixels, cx - 4, cy - 2, eyeCol);
      setPixelBuf(framePixels, cx - 4, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx + 4, cy - 2, eyeCol);
      setPixelBuf(framePixels, cx + 4, cy - 1, eyeCol);
      setPixelBuf(framePixels, cx - 5, cy + 1, blushCol);
      setPixelBuf(framePixels, cx + 5, cy + 1, blushCol);
      setPixelBuf(framePixels, cx - 1, cy + 2, eyeCol);
      setPixelBuf(framePixels, cx, cy + 3, eyeCol);
      setPixelBuf(framePixels, cx + 1, cy + 2, eyeCol);
    }
  }

  function update(dt) {
    state.time += dt;
    if (state.growProgress < 1) {
      state.growProgress = Math.min(1, state.growProgress + dt * 2.2);
    }

    // Spring physics for flower recoil
    const springK = 85;
    const damping = 9.5;
    state.recoilVX += (-springK * state.recoilX - damping * state.recoilVX) * dt;
    state.recoilVY += (-springK * state.recoilY - damping * state.recoilVY) * dt;
    state.recoilX += state.recoilVX * dt;
    state.recoilY += state.recoilVY * dt;

    // Blink loop
    state.blinkTimer -= dt;
    if (state.blinkTimer <= 0) {
      state.blinkTimer = 3.2 + Math.random() * 2.4;
    }

    // Shooting star scheduler
    nextShootingStarAt -= dt;
    if (nextShootingStarAt <= 0 && !shootingStar) {
      shootingStar = {
        x: 20 + Math.random() * 90,
        y: 12 + Math.random() * 44,
        vx: 85 + Math.random() * 35,
        vy: 36 + Math.random() * 18,
        life: 0,
        maxLife: 0.75,
      };
      nextShootingStarAt = 5 + Math.random() * 6;
    }
    if (shootingStar) {
      shootingStar.x += shootingStar.vx * dt;
      shootingStar.y += shootingStar.vy * dt;
      shootingStar.life += dt;
      if (shootingStar.life >= shootingStar.maxLife) {
        shootingStar = null;
      }
    }

    // Falling petals physics
    for (let i = state.fallingPetals.length - 1; i >= 0; i--) {
      const fp = state.fallingPetals[i];
      fp.life += dt;
      const breeze = Math.sin(state.time * 2.4 + fp.flutterPhase) * 24;
      fp.vx += (breeze - fp.vx * 1.9) * dt;
      fp.vy += (28 - fp.vy * 1.5) * dt;
      fp.x += fp.vx * dt;
      fp.y += fp.vy * dt;
      fp.angle += fp.spin * dt;
      if (fp.life >= fp.maxLife || fp.y > H + 12) {
        state.fallingPetals.splice(i, 1);
      }
    }

    // Particles physics
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.life += dt;
      if (p.life < 0) continue;
      p.vx *= 1 - 1.4 * dt;
      p.vy += (p.kind === "heart" ? -14 : 18) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.life >= p.maxLife) {
        state.particles.splice(i, 1);
      }
    }
  }

  function render() {
    // 1. Copy static dithered background
    framePixels.set(bgPixels);

    // 2. Twinkling stars
    for (const s of STARS) {
      const b = 0.5 + 0.5 * Math.sin(state.time * s.speed + s.phase);
      const rgb = s.warm
        ? [Math.round(190 + 65 * b), Math.round(180 + 60 * b), Math.round(215 + 40 * b)]
        : [Math.round(145 + 110 * b), Math.round(165 + 90 * b), 255];
      blendPixel(s.x, s.y, rgb[0], rgb[1], rgb[2], 0.35 + 0.65 * b);
      if (b > 0.9) {
        blendPixel(s.x - 1, s.y, rgb[0], rgb[1], rgb[2], 0.45);
        blendPixel(s.x + 1, s.y, rgb[0], rgb[1], rgb[2], 0.45);
        blendPixel(s.x, s.y - 1, rgb[0], rgb[1], rgb[2], 0.45);
        blendPixel(s.x, s.y + 1, rgb[0], rgb[1], rgb[2], 0.45);
      }
    }

    // 3. Shooting star
    if (shootingStar) {
      const p = shootingStar.life / shootingStar.maxLife;
      const alpha = Math.sin(p * Math.PI);
      for (let t = 0; t < 8; t++) {
        const tx = shootingStar.x - shootingStar.vx * 0.012 * t;
        const ty = shootingStar.y - shootingStar.vy * 0.012 * t;
        blendPixel(tx, ty, 240, 244, 255, alpha * (1 - t / 8));
      }
    }

    // 4. Swaying grass blades
    for (const g of GRASS) {
      const lean = Math.round(Math.sin(state.time * 1.6 + g.phase + g.x * 0.04) * 1.4);
      drawLineBuf(framePixels, g.x, g.y, g.x + lean, g.y - g.h, g.color);
    }

    // 5. Flower stem, petals, and center
    const head = getHeadPosition();
    drawStemAndLeaves(head);

    const nextIsLoves = (state.pluckedCount + 1) % 2 === 1;
    const hoverColor = nextIsLoves ? COLORS.loves : COLORS.not;

    for (const petal of state.petals) {
      if (!petal.alive) continue;
      const anchor = getPetalAnchor(petal, head);
      const isHovered = petal.id === state.hoveredPetalId;
      drawPixelPetal(anchor.x, anchor.y, anchor.angle, head.scale, {
        isHovered,
        hoverColor,
      });
    }

    drawFlowerCenter(head);

    // 6. Falling plucked petals
    for (const fp of state.fallingPetals) {
      const fade = Math.max(0, 1 - Math.max(0, fp.life - 2.2) / 1.2);
      drawPixelPetal(fp.x, fp.y, fp.angle, 0.92, {
        tint: fp.tint,
        fade,
      });
    }

    // 7. Drifting fireflies
    for (const f of FIREFLIES) {
      const fx = f.baseX + Math.sin(state.time * f.speedX + f.phase) * 12;
      const fy = f.baseY + Math.cos(state.time * f.speedY + f.phase) * 7;
      const pulse = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(state.time * 2.5 + f.phase));
      const rgb = f.isPink ? COLORS.loves : COLORS.idle;
      blendPixel(fx, fy, 255, 255, 240, pulse);
      blendPixel(fx - 1, fy, rgb[0], rgb[1], rgb[2], pulse * 0.45);
      blendPixel(fx + 1, fy, rgb[0], rgb[1], rgb[2], pulse * 0.45);
      blendPixel(fx, fy - 1, rgb[0], rgb[1], rgb[2], pulse * 0.45);
      blendPixel(fx, fy + 1, rgb[0], rgb[1], rgb[2], pulse * 0.45);
    }

    // 8. Sparkles & pixel hearts
    for (const p of state.particles) {
      if (p.life < 0) continue;
      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      if (p.kind === "heart") {
        drawPixelHeart(p.x, p.y, p.color, alpha);
      } else {
        blendPixel(p.x, p.y, p.color[0], p.color[1], p.color[2], alpha);
        if (alpha > 0.6) {
          blendPixel(p.x + 1, p.y, p.color[0], p.color[1], p.color[2], alpha * 0.4);
          blendPixel(p.x - 1, p.y, p.color[0], p.color[1], p.color[2], alpha * 0.4);
        }
      }
    }

    ctx.putImageData(frameImageData, 0, 0);
  }

  function loop(nowMs) {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - state.lastFrameMs) / 1000));
    state.lastFrameMs = nowMs;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  // Initialize and start
  createFlower(false);
  requestAnimationFrame(loop);
})();

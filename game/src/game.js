// Emberfall — a 2D survival game, written fresh for best-survival-game-20261130-2200.
// Plain canvas + vanilla JS, no libraries, no network. One island, a day/night cycle,
// health + hunger, a small inventory, gathering, building (campfire, shelter) and wolves
// that hunt at night. Survive three nights to win.
//
// ?seed=N fixes the island. ?shot=night|day|build|win (with &seed=N) stages that frozen
// scene instead of running the loop, paints it twice and sets window.__shotReady.

const STEP = 1 / 60;
const VIEW_W = 1280;
const VIEW_H = 720;
const WORLD_W = 2400;
const WORLD_H = 1600;
const DAY_SECONDS = 110; // one full day/night cycle
const WIN_DAY = 4; // dawn of day 4 = survived three nights
const BEST_KEY = 'emberfall-best-days';

const COST_FIRE = { wood: 5, stone: 3 };
const COST_SHELTER = { wood: 10, stone: 5 };

const SCREEN_TITLE = 'title';
const SCREEN_PLAY = 'play';
const SCREEN_PAUSED = 'paused';
const SCREEN_OVER = 'over';
const SCREEN_WIN = 'win';

/** Deterministic RNG (mulberry32): the same seed always grows the same island. */
function createRandom(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function dist(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); }

/** Phase of the day cycle: 'day' | 'dusk' | 'night' | 'dawn'. */
function phaseOf(t) {
  if (t < 0.45) return 'day';
  if (t < 0.55) return 'dusk';
  if (t < 0.9) return 'night';
  return 'dawn';
}

/** 0 = pitch dark, 1 = full daylight, from the cycle fraction. */
function lightOf(t) {
  if (t < 0.45) return 1;
  if (t < 0.55) return 1 - (t - 0.45) / 0.1 * 0.75;
  if (t < 0.9) return 0.25;
  return 0.25 + (t - 0.9) / 0.1 * 0.75;
}

function createWorld(rand) {
  const world = {
    time: 0.08, // cycle fraction, morning of day 1
    day: 1,
    elapsed: 0,
    player: { x: WORLD_W / 2, y: WORLD_H / 2, vx: 0, vy: 0, speed: 175, r: 14, facing: 1, swing: 0 },
    health: 100,
    hunger: 100,
    inv: { wood: 0, stone: 0, berry: 0, meat: 0, cooked: 0 },
    trees: [],
    rocks: [],
    bushes: [],
    tufts: [],
    flowers: [],
    wolves: [],
    fires: [],
    shelters: [],
    wolvesSpawnedTonight: 0,
    nightCount: 0,
    cookTimer: 0,
    starveTimer: 0,
    messages: [],
    kills: 0,
    gathered: 0,
    over: false,
    won: false,
    shake: 0,
  };
  const px = world.player.x, py = world.player.y;
  const farFromSpawn = (x, y) => dist(x, y, px, py) > 130;
  for (let i = 0; i < 78; i += 1) {
    const x = 90 + rand() * (WORLD_W - 180);
    const y = 90 + rand() * (WORLD_H - 180);
    if (farFromSpawn(x, y)) world.trees.push({ x, y, wood: 3, sway: rand() * 6.28 });
  }
  for (let i = 0; i < 38; i += 1) {
    const x = 90 + rand() * (WORLD_W - 180);
    const y = 90 + rand() * (WORLD_H - 180);
    if (farFromSpawn(x, y)) world.rocks.push({ x, y, stone: 3 });
  }
  for (let i = 0; i < 30; i += 1) {
    const x = 90 + rand() * (WORLD_W - 180);
    const y = 90 + rand() * (WORLD_H - 180);
    if (farFromSpawn(x, y)) world.bushes.push({ x, y, berries: 3, regrow: 0 });
  }
  for (let i = 0; i < 260; i += 1) {
    world.tufts.push({ x: 40 + rand() * (WORLD_W - 80), y: 40 + rand() * (WORLD_H - 80), s: 0.6 + rand() * 0.9 });
  }
  for (let i = 0; i < 46; i += 1) {
    world.flowers.push({ x: 60 + rand() * (WORLD_W - 120), y: 60 + rand() * (WORLD_H - 120), c: ['#e86a8a', '#f2c94c', '#ffffff'][i % 3] });
  }
  return world;
}

function say(world, text) {
  world.messages.push({ text, age: 0 });
  if (world.messages.length > 3) world.messages.shift();
}

function nearestTo(x, y, list, maxDist, filter) {
  let best = null, bestD = maxDist;
  for (const e of list) {
    if (filter && !filter(e)) continue;
    const d = dist(x, y, e.x, e.y);
    if (d < bestD) { bestD = d; best = e; }
  }
  return best;
}

function nearest(world, list, maxDist, filter) {
  return nearestTo(world.player.x, world.player.y, list, maxDist, filter);
}

function spawnWolf(world, rand) {
  const p = world.player;
  const ang = rand() * Math.PI * 2;
  const r = 420 + rand() * 160;
  const x = clamp(p.x + Math.cos(ang) * r, 60, WORLD_W - 60);
  const y = clamp(p.y + Math.sin(ang) * r, 60, WORLD_H - 60);
  world.wolves.push({ x, y, hp: 30, attackCd: 0, howl: 0, hitFlash: 0 });
  world.wolvesSpawnedTonight += 1;
}

function update(world, dt, input, rand, sfx) {
  if (world.over || world.won) return;
  world.elapsed += dt;
  const prevPhase = phaseOf(world.time);
  world.time += dt / DAY_SECONDS;
  if (world.time >= 1) {
    world.time -= 1;
    world.day += 1;
    world.wolvesSpawnedTonight = 0;
    for (const b of world.bushes) if (b.berries < 3) { b.berries = 3; b.regrow = 0; }
    if (world.day >= WIN_DAY) {
      world.won = true;
      sfx('win');
      return;
    }
    say(world, `Day ${world.day} — you survived the night!`);
  }
  const phase = phaseOf(world.time);
  if (phase === 'night' && prevPhase !== 'night') {
    world.nightCount += 1;
    say(world, 'Night falls. Something howls in the dark...');
    sfx('howl');
  }

  // Wolves arrive after dark: one per day survived, up to three at once.
  if (phase === 'night') {
    const want = Math.min(world.day, 3);
    if (world.wolvesSpawnedTonight < want && world.wolves.length < want) spawnWolf(world, rand);
  }

  // Movement: keyboard, or a mouse click target.
  const p = world.player;
  let mx = 0, my = 0;
  if (input.left) mx -= 1;
  if (input.right) mx += 1;
  if (input.up) my -= 1;
  if (input.down) my += 1;
  if (mx === 0 && my === 0 && input.target) {
    const d = dist(p.x, p.y, input.target.x, input.target.y);
    if (d > 10) { mx = (input.target.x - p.x) / d; my = (input.target.y - p.y) / d; }
    else input.target = null;
  }
  const len = Math.sqrt(mx * mx + my * my);
  if (len > 0) {
    p.x = clamp(p.x + (mx / len) * p.speed * dt, 40, WORLD_W - 40);
    p.y = clamp(p.y + (my / len) * p.speed * dt, 40, WORLD_H - 40);
    p.facing = mx !== 0 ? Math.sign(mx) : p.facing;
  }
  if (p.swing > 0) p.swing -= dt;

  // Hunger always falls; an empty belly eats health instead.
  world.hunger = Math.max(0, world.hunger - dt * (100 / 190));
  if (world.hunger <= 0) {
    world.starveTimer += dt;
    if (world.starveTimer >= 1) {
      world.starveTimer = 0;
      world.health = Math.max(0, world.health - 2);
      say(world, 'Starving! Eat something!');
      sfx('hurt');
    }
  } else world.starveTimer = 0;

  // A shelter heals through the night; a campfire cooks raw meat nearby.
  const nearShelter = world.shelters.some((s) => dist(p.x, p.y, s.x, s.y) < 110);
  if (nearShelter && phase === 'night' && world.health > 0) world.health = Math.min(100, world.health + dt * 4);
  const nearFire = world.fires.some((f) => dist(p.x, p.y, f.x, f.y) < 120);
  if (nearFire && world.inv.meat > 0) {
    world.cookTimer += dt;
    if (world.cookTimer >= 2.5) {
      world.cookTimer = 0;
      world.inv.meat -= 1;
      world.inv.cooked += 1;
      say(world, 'Cooked meat on the campfire. (+1 cooked meat)');
      sfx('cook');
    }
  } else world.cookTimer = 0;

  // Wolves: afraid of firelight, hungry otherwise.
  for (const w of world.wolves) {
    if (w.attackCd > 0) w.attackCd -= dt;
    if (w.hitFlash > 0) w.hitFlash -= dt;
    const fire = nearestTo(w.x, w.y, world.fires, 170, () => true);
    const d = dist(w.x, w.y, p.x, p.y);
    let tx = p.x, ty = p.y, speed = 132 + Math.min(28, world.day * 6);
    if (fire && dist(w.x, w.y, fire.x, fire.y) < 150) {
      // Firelight holds them off: back away from the flames.
      tx = w.x + (w.x - fire.x);
      ty = w.y + (w.y - fire.y);
      speed = 100;
    }
    const dd = dist(w.x, w.y, tx, ty);
    if (dd > 1) {
      w.x = clamp(w.x + ((tx - w.x) / dd) * speed * dt, 40, WORLD_W - 40);
      w.y = clamp(w.y + ((ty - w.y) / dd) * speed * dt, 40, WORLD_H - 40);
    }
    if (d < 36 && w.attackCd <= 0) {
      w.attackCd = 1.1;
      world.health = Math.max(0, world.health - 12);
      world.shake = 0.35;
      say(world, 'A wolf bites you! (-12 health)');
      sfx('hurt');
    }
  }
  world.wolves = world.wolves.filter((w) => w.hp > 0);
  if (phase === 'day' && world.wolves.length > 0 && world.time < 0.44) {
    // Dawn drives the pack off; the ones you killed stay dead.
    world.wolves = [];
    say(world, 'Dawn breaks. The wolves melt back into the forest.');
  }

  if (world.health <= 0) {
    world.over = true;
    sfx('lose');
    return;
  }
  for (const m of world.messages) m.age += dt;
  world.messages = world.messages.filter((m) => m.age < 5);
  if (world.shake > 0) world.shake -= dt;
}

/** The player's context action: gather what is nearest, or swing at a wolf. */
function doGather(world, sfx) {
  const p = world.player;
  const wolf = nearest(world, world.wolves, 78, () => true);
  if (wolf) {
    wolf.hp -= 15;
    wolf.hitFlash = 0.18;
    const d = dist(p.x, p.y, wolf.x, wolf.y) || 1;
    wolf.x = clamp(wolf.x + ((wolf.x - p.x) / d) * 46, 40, WORLD_W - 40);
    wolf.y = clamp(wolf.y + ((wolf.y - p.y) / d) * 46, 40, WORLD_H - 40);
    p.swing = 0.25;
    sfx('hit');
    if (wolf.hp <= 0) {
      world.inv.meat += 2;
      world.kills += 1;
      say(world, 'Wolf driven off — +2 raw meat. Cook it at a fire!');
      sfx('kill');
    }
    return;
  }
  const tree = nearest(world, world.trees, 62, (t) => t.wood > 0);
  if (tree) {
    tree.wood -= 1;
    world.inv.wood += 2;
    world.gathered += 1;
    p.swing = 0.25;
    say(world, tree.wood > 0 ? 'Chopped wood. (+2 wood)' : 'Tree felled! (+2 wood)');
    sfx('chop');
    return;
  }
  const rock = nearest(world, world.rocks, 62, (r) => r.stone > 0);
  if (rock) {
    rock.stone -= 1;
    world.inv.stone += 2;
    world.gathered += 1;
    p.swing = 0.25;
    say(world, rock.stone > 0 ? 'Mined stone. (+2 stone)' : 'Rock cleared! (+2 stone)');
    sfx('mine');
    return;
  }
  const bush = nearest(world, world.bushes, 62, (b) => b.berries > 0);
  if (bush) {
    const take = Math.min(3, bush.berries);
    bush.berries -= take;
    world.inv.berry += take;
    world.gathered += 1;
    p.swing = 0.25;
    say(world, `Picked ${take} berries. (+${take} berry)`);
    sfx('pick');
    return;
  }
  say(world, 'Nothing to gather here — walk up to a tree, rock or berry bush.');
}

function doEat(world, sfx) {
  if (world.inv.cooked > 0) {
    world.inv.cooked -= 1;
    world.hunger = Math.min(100, world.hunger + 35);
    world.health = Math.min(100, world.health + 6);
    say(world, 'Ate cooked meat. (+35 hunger, +6 health)');
    sfx('eat');
  } else if (world.inv.berry > 0) {
    world.inv.berry -= 1;
    world.hunger = Math.min(100, world.hunger + 12);
    say(world, 'Ate berries. (+12 hunger)');
    sfx('eat');
  } else {
    say(world, 'Nothing to eat — pick berries or cook meat at a fire.');
  }
}

function doBuild(world, kind, sfx) {
  const p = world.player;
  const cost = kind === 'fire' ? COST_FIRE : COST_SHELTER;
  if (world.inv.wood < cost.wood || world.inv.stone < cost.stone) {
    say(world, `Need ${cost.wood} wood + ${cost.stone} stone to build a ${kind === 'fire' ? 'campfire' : 'shelter'}.`);
    return false;
  }
  const spots = kind === 'fire' ? world.fires : world.shelters;
  if (spots.some((s) => dist(p.x, p.y, s.x, s.y) < 70)) {
    say(world, 'Too close to another one — step aside first.');
    return false;
  }
  world.inv.wood -= cost.wood;
  world.inv.stone -= cost.stone;
  spots.push({ x: p.x + 40 * p.facing, y: p.y + 26 });
  say(world, kind === 'fire' ? 'Campfire built! It lights the night, cooks meat and keeps wolves back.' : 'Shelter built! Rest near it at night to heal.');
  sfx('build');
  return true;
}

// ---- sound: tiny procedural WebAudio blips, no files ----
function createSfx() {
  let ctx = null;
  let muted = false;
  function ac() {
    if (!ctx) {
      try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
    }
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  function tone(freq, dur, type, vol, slideTo) {
    if (muted) return;
    const c = ac();
    if (!c) return;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, c.currentTime);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, c.currentTime + dur);
    g.gain.setValueAtTime(vol, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    o.connect(g).connect(c.destination);
    o.start();
    o.stop(c.currentTime + dur);
  }
  const sfx = (name) => {
    switch (name) {
      case 'chop': tone(160, 0.09, 'square', 0.12, 90); break;
      case 'mine': tone(320, 0.07, 'square', 0.1, 240); break;
      case 'pick': tone(660, 0.12, 'sine', 0.12, 880); break;
      case 'eat': tone(440, 0.15, 'sine', 0.12, 330); break;
      case 'hit': tone(220, 0.08, 'sawtooth', 0.14, 140); break;
      case 'kill': tone(520, 0.25, 'triangle', 0.14, 780); break;
      case 'hurt': tone(110, 0.3, 'sawtooth', 0.16, 60); break;
      case 'build': tone(300, 0.2, 'triangle', 0.12, 420); break;
      case 'cook': tone(500, 0.18, 'sine', 0.1, 700); break;
      case 'howl': tone(420, 0.9, 'sawtooth', 0.07, 260); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'triangle', 0.12), i * 130)); break;
      case 'lose': tone(220, 0.8, 'sawtooth', 0.12, 55); break;
      default: break;
    }
  };
  sfx.toggleMute = () => { muted = !muted; return muted; };
  sfx.unlock = () => ac();
  return sfx;
}

// ---- input ----
function createInput(canvas) {
  const keys = new Set();
  const input = { up: false, down: false, left: false, right: false, target: null };
  const actions = [];
  const map = {
    ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
    ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  };
  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys.add(e.code);
    if (map[e.code]) input[map[e.code]] = true;
    if (e.code === 'KeyE' || e.code === 'Space') actions.push('gather');
    if (e.code === 'KeyQ') actions.push('eat');
    if (e.code === 'Digit1') actions.push('fire');
    if (e.code === 'Digit2') actions.push('shelter');
    if (e.code === 'Enter' || e.code === 'Space') actions.push('confirm');
    if (e.code === 'KeyP' || e.code === 'Escape') actions.push('pause');
    if (e.code === 'KeyM') actions.push('mute');
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
    if (map[e.code]) input[map[e.code]] = false;
  });
  canvas.addEventListener('pointerdown', (e) => {
    const rect = canvas.getBoundingClientRect();
    actions.push({ type: 'click', x: e.clientX - rect.left, y: e.clientY - rect.top });
  });
  input.takeActions = () => actions.splice(0, actions.length);
  return input;
}

// ---- rendering ----
function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  function bar(x, y, w, h, frac, fill, label) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = '#20242c';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, Math.max(0, w * clamp(frac, 0, 1)), h);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 6, y + h / 2 + 0.5);
  }

  function draw(world, screen, best) {
    const w = canvas.width, h = canvas.height;
    const scale = Math.min(w / VIEW_W, h / VIEW_H);
    const ox = (w - VIEW_W * scale) / 2;
    const oy = (h - VIEW_H * scale) / 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0c1420';
    ctx.fillRect(0, 0, w, h);
    const shakeX = world.shake > 0 ? (Math.random() - 0.5) * world.shake * 24 : 0;
    const shakeY = world.shake > 0 ? (Math.random() - 0.5) * world.shake * 24 : 0;
    const camX = clamp(world.player.x - VIEW_W / 2 + shakeX, 0, WORLD_W - VIEW_W);
    const camY = clamp(world.player.y - VIEW_H / 2 + shakeY, 0, WORLD_H - VIEW_H);
    ctx.setTransform(scale, 0, 0, scale, ox - camX * scale, oy - camY * scale);

    // Ground: island grass with sand rim and water beyond.
    ctx.fillStyle = '#3f7a37';
    ctx.fillRect(-80, -80, WORLD_W + 160, WORLD_H + 160);
    ctx.fillStyle = '#e8d28a';
    ctx.fillRect(-40, -40, WORLD_W + 80, 40);
    ctx.fillRect(-40, WORLD_H, WORLD_W + 80, 40);
    ctx.fillRect(-40, 0, 40, WORLD_H);
    ctx.fillRect(WORLD_W, 0, 40, WORLD_H);
    ctx.fillStyle = '#2e6f8e';
    ctx.fillRect(-200, -200, WORLD_W + 400, 120);
    ctx.fillRect(-200, WORLD_H + 80, WORLD_W + 400, 120);
    ctx.fillRect(-200, -80, 120, WORLD_H + 160);
    ctx.fillRect(WORLD_W + 80, -80, 120, WORLD_H + 160);
    for (const t of world.tufts) {
      ctx.strokeStyle = '#57a047';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(t.x - 4 * t.s, t.y);
      ctx.lineTo(t.x - 2 * t.s, t.y - 7 * t.s);
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(t.x, t.y - 8 * t.s);
      ctx.moveTo(t.x + 4 * t.s, t.y);
      ctx.lineTo(t.x + 2 * t.s, t.y - 7 * t.s);
      ctx.stroke();
    }
    for (const f of world.flowers) {
      ctx.fillStyle = f.c;
      ctx.beginPath();
      ctx.arc(f.x, f.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Berry bushes.
    for (const b of world.bushes) {
      ctx.fillStyle = '#2c6e2e';
      ctx.beginPath(); ctx.arc(b.x, b.y, 20, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3f9142';
      ctx.beginPath(); ctx.arc(b.x - 6, b.y - 5, 12, 0, Math.PI * 2); ctx.fill();
      if (b.berries > 0) {
        ctx.fillStyle = '#e23b5a';
        for (let i = 0; i < b.berries; i += 1) {
          ctx.beginPath(); ctx.arc(b.x - 10 + i * 10, b.y + 6 - (i % 2) * 8, 4, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    // Rocks.
    for (const r of world.rocks) {
      ctx.fillStyle = '#8b8f96';
      ctx.beginPath(); ctx.arc(r.x, r.y, 20, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#a9adb4';
      ctx.beginPath(); ctx.arc(r.x - 5, r.y - 6, 12, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#6f737a';
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      if (r.stone <= 0) { ctx.fillText('×', r.x, r.y + 5); }
    }
    // Trees.
    for (const t of world.trees) {
      if (t.wood <= 0) {
        ctx.fillStyle = '#7a5230';
        ctx.fillRect(t.x - 4, t.y - 8, 8, 16);
        continue;
      }
      ctx.fillStyle = '#6e4a2a';
      ctx.fillRect(t.x - 5, t.y - 6, 10, 26);
      ctx.fillStyle = '#2e7d32';
      ctx.beginPath(); ctx.arc(t.x, t.y - 16, 24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#43a047';
      ctx.beginPath(); ctx.arc(t.x - 8, t.y - 24, 15, 0, Math.PI * 2); ctx.fill();
    }
    // Shelters (lean-to tents).
    for (const s of world.shelters) {
      ctx.fillStyle = '#8a6b46';
      ctx.beginPath();
      ctx.moveTo(s.x - 34, s.y + 18); ctx.lineTo(s.x, s.y - 30); ctx.lineTo(s.x + 34, s.y + 18);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#5d4630';
      ctx.beginPath();
      ctx.moveTo(s.x - 16, s.y + 18); ctx.lineTo(s.x, s.y - 8); ctx.lineTo(s.x + 16, s.y + 18);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('SHELTER — rest here at night', s.x, s.y + 34);
    }
    // Campfires.
    for (const f of world.fires) {
      ctx.fillStyle = '#7a7d84';
      ctx.beginPath(); ctx.arc(f.x - 12, f.y + 8, 7, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(f.x + 12, f.y + 8, 7, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(f.x, f.y + 10, 7, 0, Math.PI * 2); ctx.fill();
      // Flame flicker is a pure function of elapsed time and position, so a frozen
      // screenshot scene paints the same pixels on every run.
      const flick = 0.85 + 0.3 * Math.abs(Math.sin(world.elapsed * 7 + f.x * 0.13 + f.y * 0.07));
      ctx.fillStyle = '#ff7a1a';
      ctx.beginPath();
      ctx.moveTo(f.x - 13 * flick, f.y + 8);
      ctx.quadraticCurveTo(f.x, f.y - 30 * flick, f.x + 13 * flick, f.y + 8);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffd23e';
      ctx.beginPath();
      ctx.moveTo(f.x - 7 * flick, f.y + 8);
      ctx.quadraticCurveTo(f.x, f.y - 16 * flick, f.x + 7 * flick, f.y + 8);
      ctx.closePath(); ctx.fill();
    }
    // Wolves.
    for (const w of world.wolves) {
      ctx.fillStyle = w.hitFlash > 0 ? '#d8d8d8' : '#5c6068';
      ctx.beginPath(); ctx.arc(w.x, w.y, 17, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(w.x - 12, w.y - 12); ctx.lineTo(w.x - 16, w.y - 26); ctx.lineTo(w.x - 4, w.y - 16);
      ctx.moveTo(w.x + 12, w.y - 12); ctx.lineTo(w.x + 16, w.y - 26); ctx.lineTo(w.x + 4, w.y - 16);
      ctx.fill();
      ctx.fillStyle = '#ff3b30';
      ctx.beginPath(); ctx.arc(w.x - 6, w.y - 3, 3, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(w.x + 6, w.y - 3, 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('WOLF', w.x, w.y - 32);
    }
    // Player.
    const p = world.player;
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath(); ctx.ellipse(p.x, p.y + 13, 14, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ff8c42';
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#7a4a21';
    ctx.beginPath(); ctx.arc(p.x, p.y - 4, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(p.x + p.facing * 4 - 3, p.y - 5, 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(p.x + p.facing * 4 + 3, p.y - 5, 2.2, 0, Math.PI * 2); ctx.fill();
    if (p.swing > 0) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 26, -0.9 + p.facing * 0.4, 0.9 + p.facing * 0.4);
      ctx.stroke();
    }

    // Night darkness + firelight.
    const light = lightOf(world.time);
    if (light < 0.98) {
      ctx.fillStyle = `rgba(8, 12, 40, ${(1 - light) * 0.62})`;
      ctx.fillRect(camX - 20, camY - 20, VIEW_W + 40, VIEW_H + 40);
      for (const f of world.fires) {
        const g = ctx.createRadialGradient(f.x, f.y, 10, f.x, f.y, 190);
        g.addColorStop(0, 'rgba(255, 190, 80, 0.55)');
        g.addColorStop(1, 'rgba(255, 190, 80, 0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(f.x, f.y, 190, 0, Math.PI * 2); ctx.fill();
      }
      const pg = ctx.createRadialGradient(p.x, p.y, 8, p.x, p.y, 90);
      pg.addColorStop(0, 'rgba(255, 220, 140, 0.28)');
      pg.addColorStop(1, 'rgba(255, 220, 140, 0)');
      ctx.fillStyle = pg;
      ctx.beginPath(); ctx.arc(p.x, p.y, 90, 0, Math.PI * 2); ctx.fill();
    }

    // ---- HUD (screen space) ----
    ctx.setTransform(scale, 0, 0, scale, ox, oy);
    ctx.fillStyle = 'rgba(10, 14, 22, 0.72)';
    ctx.fillRect(0, 0, VIEW_W, 64);
    bar(16, 12, 220, 18, world.health / 100, world.health > 30 ? '#e5484d' : '#ff3b30', `HEALTH ${Math.ceil(world.health)}`);
    bar(16, 36, 220, 18, world.hunger / 100, world.hunger > 30 ? '#f2a33c' : '#ff7a1a', `HUNGER ${Math.ceil(world.hunger)}`);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'left';
    const phase = phaseOf(world.time);
    const clock = `Day ${world.day} — ${phase}${phase === 'night' ? ' (wolves hunt)' : ''}`;
    ctx.fillText(clock, 260, 26);
    ctx.font = '14px system-ui, sans-serif';
    ctx.fillStyle = '#cfe3ff';
    ctx.fillText(`Wolves slain: ${world.kills}   Gathered: ${world.gathered}   Best: ${best} day${best === 1 ? '' : 's'}`, 260, 48);

    // Inventory strip, bottom left.
    const items = [
      ['WOOD', world.inv.wood, '#b08954'],
      ['STONE', world.inv.stone, '#9aa0a8'],
      ['BERRY', world.inv.berry, '#c94f7c'],
      ['MEAT', world.inv.meat, '#d96a6a'],
      ['COOKED', world.inv.cooked, '#e8a34c'],
    ];
    ctx.font = 'bold 14px system-ui, sans-serif';
    let ix = 16;
    ctx.textAlign = 'left';
    for (const [label, count, color] of items) {
      const tw = ctx.measureText(`${label} ${count}`).width + 22;
      ctx.fillStyle = 'rgba(10, 14, 22, 0.72)';
      ctx.fillRect(ix, VIEW_H - 46, tw, 30);
      ctx.fillStyle = color;
      ctx.fillRect(ix + 4, VIEW_H - 40, 6, 18);
      ctx.fillStyle = '#fff';
      ctx.fillText(`${label} ${count}`, ix + 16, VIEW_H - 30);
      ix += tw + 8;
    }
    // Build hints, bottom right.
    ctx.textAlign = 'right';
    ctx.fillStyle = '#fff';
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillText('[1] Campfire — 5 wood + 3 stone    [2] Shelter — 10 wood + 5 stone', VIEW_W - 16, VIEW_H - 56);
    ctx.fillText('[E] Gather / Attack    [Q] Eat    [P] Pause    [M] Sound', VIEW_W - 16, VIEW_H - 34);

    // Messages.
    ctx.textAlign = 'left';
    ctx.font = '14px system-ui, sans-serif';
    world.messages.forEach((m, i) => {
      ctx.fillStyle = `rgba(255,255,255,${clamp(1 - m.age / 5, 0, 1)})`;
      ctx.fillText(m.text, 16, 84 + i * 20);
    });

    // Context hint near the player.
    if (screen === SCREEN_PLAY) {
      const near = nearest(world, world.trees, 62, (t) => t.wood > 0)
        || nearest(world, world.rocks, 62, (r) => r.stone > 0)
        || nearest(world, world.bushes, 62, (b) => b.berries > 0);
      const wolfNear = nearest(world, world.wolves, 78, () => true);
      if (wolfNear || near) {
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(wolfNear ? 'Press E to fight the wolf!' : 'Press E to gather', p.x, p.y - 30);
      }
    }

    if (screen === SCREEN_TITLE) {
      ctx.fillStyle = 'rgba(6, 10, 18, 0.66)';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffb347';
      ctx.font = 'bold 64px system-ui, sans-serif';
      ctx.fillText('EMBERFALL', VIEW_W / 2, 210);
      ctx.fillStyle = '#fff';
      ctx.font = '22px system-ui, sans-serif';
      ctx.fillText('Gather by day. Build a fire. Survive three nights.', VIEW_W / 2, 258);
      ctx.font = '16px system-ui, sans-serif';
      ctx.fillStyle = '#cfe3ff';
      ctx.fillText('WASD / arrows to move  •  E gather & fight  •  Q eat  •  1 campfire  •  2 shelter', VIEW_W / 2, 300);
      ctx.fillText('Wolves hunt at night — firelight holds them back, a shelter heals you.', VIEW_W / 2, 326);
      ctx.fillStyle = '#ffb347';
      ctx.font = 'bold 20px system-ui, sans-serif';
      ctx.fillText('Press ENTER or click to play', VIEW_W / 2, 380);
      ctx.fillStyle = '#9fb4d8';
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillText(`Best run: ${best} day${best === 1 ? '' : 's'} survived`, VIEW_W / 2, 414);
    }
    if (screen === SCREEN_PAUSED) {
      ctx.fillStyle = 'rgba(6, 10, 18, 0.6)';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 44px system-ui, sans-serif';
      ctx.fillText('PAUSED', VIEW_W / 2, VIEW_H / 2 - 10);
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText('Press P or Enter to keep playing', VIEW_W / 2, VIEW_H / 2 + 28);
    }
    if (screen === SCREEN_OVER) {
      ctx.fillStyle = 'rgba(20, 4, 6, 0.78)';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff5a4d';
      ctx.font = 'bold 52px system-ui, sans-serif';
      ctx.fillText('YOU DID NOT SURVIVE', VIEW_W / 2, 290);
      ctx.fillStyle = '#fff';
      ctx.font = '20px system-ui, sans-serif';
      ctx.fillText(`You lasted ${world.day} day${world.day === 1 ? '' : 's'} — ${world.kills} ${world.kills === 1 ? 'wolf' : 'wolves'} slain, ${world.gathered} things gathered.`, VIEW_W / 2, 340);
      ctx.fillStyle = '#ffb347';
      ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.fillText('Press ENTER to try again', VIEW_W / 2, 392);
    }
    if (screen === SCREEN_WIN) {
      ctx.fillStyle = 'rgba(6, 18, 10, 0.78)';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#7ee787';
      ctx.font = 'bold 52px system-ui, sans-serif';
      ctx.fillText('YOU SURVIVED!', VIEW_W / 2, 290);
      ctx.fillStyle = '#fff';
      ctx.font = '20px system-ui, sans-serif';
      ctx.fillText(`Three nights by the fire — ${world.kills} ${world.kills === 1 ? 'wolf' : 'wolves'} slain, ${world.gathered} things gathered.`, VIEW_W / 2, 340);
      ctx.fillStyle = '#ffb347';
      ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.fillText('Press ENTER to play again', VIEW_W / 2, 392);
    }
  }
  return { draw };
}

// ---- screenshot scenes: frozen, deterministic, from a fresh seeded world ----
function stageShot(name, world, rand) {
  const p = world.player;
  if (name === 'day') {
    world.time = 0.2;
    p.x = 1150; p.y = 760;
    const tree = nearest(world, world.trees, 400, (t) => t.wood > 0);
    if (tree) { p.x = tree.x - 40; p.y = tree.y + 10; }
    world.inv = { wood: 4, stone: 2, berry: 3, meat: 0, cooked: 0 };
    world.gathered = 5;
    say(world, 'Chopped wood. (+2 wood)');
    return { screen: SCREEN_PLAY, best: 0 };
  }
  if (name === 'build') {
    world.day = 2;
    world.time = 0.3;
    p.x = 1200; p.y = 800;
    world.fires.push({ x: p.x - 90, y: p.y + 30 });
    world.shelters.push({ x: p.x + 110, y: p.y + 20 });
    world.inv = { wood: 6, stone: 3, berry: 4, meat: 1, cooked: 1 };
    world.gathered = 14;
    say(world, 'Shelter built! Rest near it at night to heal.');
    return { screen: SCREEN_PLAY, best: 1 };
  }
  if (name === 'win') {
    world.day = 4;
    world.time = 0.95;
    world.won = true;
    world.kills = 3;
    world.gathered = 31;
    world.inv = { wood: 8, stone: 5, berry: 2, meat: 0, cooked: 2 };
    p.x = 1200; p.y = 800;
    world.fires.push({ x: p.x - 80, y: p.y + 40 });
    return { screen: SCREEN_WIN, best: 3 };
  }
  // 'night' (default + cover): deep night, campfire lit, wolves closing in.
  world.time = 0.72;
  world.day = 1;
  world.nightCount = 1;
  world.wolvesSpawnedTonight = 2;
  p.x = 1200; p.y = 800;
  world.fires.push({ x: p.x - 70, y: p.y + 46 });
  world.inv = { wood: 6, stone: 4, berry: 3, meat: 2, cooked: 1 };
  world.health = 82;
  world.hunger = 64;
  world.gathered = 11;
  world.kills = 1;
  world.wolves.push({ x: p.x + 230, y: p.y - 90, hp: 30, attackCd: 0, howl: 0, hitFlash: 0 });
  world.wolves.push({ x: p.x + 190, y: p.y + 150, hp: 30, attackCd: 0, howl: 0, hitFlash: 0 });
  say(world, 'Night falls. Something howls in the dark...');
  return { screen: SCREEN_PLAY, best: 0 };
}

// ---- boot ----
const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const rand = createRandom(seed);
const world = createWorld(rand);
const renderer = createRenderer(canvas);
const sfx = createSfx();

function readBest() {
  try { return Number.parseInt(window.localStorage.getItem(BEST_KEY) ?? '0', 10) || 0; } catch { return 0; }
}
function saveBest(value) {
  try { window.localStorage.setItem(BEST_KEY, String(value)); } catch { /* storage can be off */ }
}

function runShot(name) {
  const scene = stageShot(name, world, rand);
  let painted = 0;
  function paint() {
    renderer.draw(world, scene.screen, scene.best);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput(canvas);
  let screen = SCREEN_TITLE;
  const setScreen = (v) => { screen = v; currentScreen = v; };
  let best = readBest();
  let accumulator = 0;
  let last = performance.now();
  const MAX_FRAME = 0.25;

  function announce(message) { status.textContent = message; }

  function startGame() {
    const fresh = createWorld(createRandom(seed));
    Object.keys(world).forEach((k) => delete world[k]);
    Object.assign(world, fresh);
    accumulator = 0;
    setScreen(SCREEN_PLAY);
    announce('Playing. Gather wood and stone before nightfall.');
  }

  function endGame() {
    setScreen(SCREEN_OVER);
    const days = world.day;
    if (days > best) { best = days; saveBest(best); }
    announce(`Game over. You survived ${days} days. Best ${best}.`);
  }

  function endWin() {
    setScreen(SCREEN_WIN);
    if (WIN_DAY > best) { best = WIN_DAY; saveBest(best); }
    announce('You survived! Three nights by the fire.');
  }

  function handleActions() {
    for (const a of input.takeActions()) {
      if (typeof a === 'object' && a.type === 'click') {
        sfx.unlock();
        if (screen === SCREEN_TITLE || screen === SCREEN_OVER || screen === SCREEN_WIN) { startGame(); continue; }
        if (screen !== SCREEN_PLAY) continue;
        const scale = Math.min(canvas.width / VIEW_W, canvas.height / VIEW_H);
        const ox = (canvas.width - VIEW_W * scale) / 2;
        const oy = (canvas.height - VIEW_H * scale) / 2;
        const camX = clamp(world.player.x - VIEW_W / 2, 0, WORLD_W - VIEW_W);
        const camY = clamp(world.player.y - VIEW_H / 2, 0, WORLD_H - VIEW_H);
        const wx = camX + (a.x - ox) / scale;
        const wy = camY + (a.y - oy) / scale;
        const wolf = nearest(world, world.wolves, 9999, () => true);
        if (wolf && dist(wx, wy, wolf.x, wolf.y) < 40) { doGather(world, sfx); continue; }
        input.target = { x: wx, y: wy };
        continue;
      }
      if (a === 'confirm') {
        sfx.unlock();
        if (screen === SCREEN_TITLE || screen === SCREEN_OVER || screen === SCREEN_WIN) startGame();
        else if (screen === SCREEN_PAUSED) { setScreen(SCREEN_PLAY); announce('Playing.'); }
        continue;
      }
      if (a === 'pause') {
        if (screen === SCREEN_PLAY) { setScreen(SCREEN_PAUSED); announce('Paused.'); }
        else if (screen === SCREEN_PAUSED) { setScreen(SCREEN_PLAY); announce('Playing.'); }
        continue;
      }
      if (a === 'mute') {
        const muted = sfx.toggleMute();
        say(world, muted ? 'Sound off.' : 'Sound on.');
        continue;
      }
      if (screen !== SCREEN_PLAY) continue;
      if (a === 'gather') doGather(world, sfx);
      else if (a === 'eat') doEat(world, sfx);
      else if (a === 'fire') doBuild(world, 'fire', sfx);
      else if (a === 'shelter') doBuild(world, 'shelter', sfx);
    }
  }

  function step() {
    if (screen === SCREEN_TITLE) {
      world.time += STEP / DAY_SECONDS;
      if (world.time >= 1) world.time -= 1;
      return;
    }
    update(world, STEP, input, rand, sfx);
    if (world.over) endGame();
    else if (world.won) endWin();
  }

  function frame(now) {
    requestAnimationFrame(frame);
    accumulator += Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    handleActions();
    if (screen === SCREEN_TITLE || screen === SCREEN_PLAY) {
      while (accumulator >= STEP && (screen === SCREEN_TITLE || screen === SCREEN_PLAY)) {
        step();
        accumulator -= STEP;
      }
    } else accumulator = 0;
    renderer.draw(world, screen, best);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) { setScreen(SCREEN_PAUSED); announce('Paused.'); }
  });

  announce('Emberfall. Press Enter or click to start.');
  requestAnimationFrame(frame);
}

// Test hooks (used by the local playtest only; harmless in play).
let currentScreen = SCREEN_TITLE;
window.__emberfall = {
  world,
  phaseOf,
  lightOf,
  setTime(frac) { world.time = frac; },
  setDay(d) { world.day = d; },
  spawnWolf(x, y) { world.wolves.push({ x, y, hp: 30, attackCd: 0, howl: 0, hitFlash: 0 }); },
  screen() { return currentScreen; },
};

if (shot) runShot(shot);
else runGame();

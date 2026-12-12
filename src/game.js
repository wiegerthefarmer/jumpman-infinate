// Botman Infinite: an endless girder-climbing platformer in the style of 1980s C64 games.
(function () {
  'use strict';

  const Level = window.Level;
  const { W, H, TILE, FLOORS, generateLevel } = Level;
  const { C64, SHARED, SCHEMES, LOOKS, text, sprite, tile, colour: K } = window.Gfx;
  // The look a player's robot wears: their seat's own colours, for now. (Later,
  // a player could pick from the looks they have unlocked.)
  const lookOf = (i) => LOOKS[(i || 0) % 4];
  const myLook = () => lookOf(game.players && game.players.length ? game.cur : 0);

  // A PAL C64 shows a 320x200 screen inside a border: 384x272 visible pixels.
  const SCREEN_W = W * TILE, SCREEN_H = H * TILE; // 320 x 200
  const OX = 32, OY = 36;
  const CANVAS_W = 384, CANVAS_H = 272;

  const Player = window.Player;
  const { PW, PH } = Player;
  const STEP = 1 / Player.FPS; // the game runs one update per (NTSC) video frame

  // Everything is drawn into a full C64 picture (border included). The visible
  // canvas shows all of it on the demo and menus, and only the 320x200 screen,
  // border gone, during play.
  const view = document.getElementById('game');
  const vctx = view.getContext('2d');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  ctx.imageSmoothingEnabled = false;

  const sound = new window.SidAudio();

  // ---------- input ----------
  // Three sources feed the same controls: keyboard, a touch joystick, and any
  // USB/Bluetooth gamepad or joystick (Gamepad API).
  const keys = {};          // physical keyboard
  const vkeys = {};         // touch and gamepad, by the keyboard code they stand for
  let pressed = {};         // codes that went down since the last update
  let anyPressed = false;
  const GAME_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'];
  addEventListener('keydown', (e) => {
    if (boss.on) { if (['KeyB', 'Escape', 'Space', 'Enter'].includes(e.code)) boss.toggle(); e.preventDefault(); return; }
    if (e.code === 'KeyB' && !typing()) { boss.toggle(); e.preventDefault(); return; }
    if (!keys[e.code]) { pressed[e.code] = true; anyPressed = true; }
    keys[e.code] = true;
    sound.init();
    if (GAME_KEYS.includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', (e) => { keys[e.code] = false; });
  // Any finished tap or click also (re)starts the sound.
  for (const ev of ['pointerup', 'touchend', 'click']) addEventListener(ev, () => sound.init(), { passive: true });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
  // A click or tap also records where it landed, in C64 screen pixels (0-319, 0-199),
  // so menus can be clicked.
  view.addEventListener('pointerdown', (e) => {
    sound.init(); anyPressed = true; pressed.Enter = true; pressed.Tap = true;
    const r = view.getBoundingClientRect();
    const borderless = document.body.classList.contains('playing');
    const px = ((e.clientX - r.left) / r.width) * (borderless ? SCREEN_W : CANVAS_W), py = ((e.clientY - r.top) / r.height) * (borderless ? SCREEN_H : CANVAS_H);
    click = { x: borderless ? px : px - OX, y: borderless ? py : py - OY };
  });
  let click = null;
  const clickRow = () => (click ? Math.floor(click.y / 8) : -1);

  // The boss key: B (or the corner button) hides the game behind a dull spreadsheet,
  // pausing it and turning the sound off; B, Esc or a click brings it back, paused.
  const boss = {
    on: false,
    el: document.getElementById('boss'),
    toggle() {
      if (!this.el) return;
      this.on = !this.on;
      this.el.hidden = !this.on;
      document.body.classList.toggle('boss', this.on);
      if (this.on) {
        if (game.state === 'play' && !game.replay) { game.paused = true; game.pauseSel = 0; }
        this.unmute = !sound.muted;
        if (this.unmute) sound.toggleMute();
        this.title = document.title;
        document.title = 'Budget forecast - Sheet 1';
      } else {
        if (this.unmute && sound.muted) sound.toggleMute();
        document.title = this.title || document.title;
      }
      for (const k in keys) keys[k] = false;
    },
  };
  if (boss.el) boss.el.addEventListener('pointerdown', (e) => { e.preventDefault(); boss.toggle(); });
  // Mouse users see the pause and boss buttons while the mouse moves.
  let mouseTimer = null;
  addEventListener('mousemove', () => {
    document.body.classList.add('mousemoved');
    clearTimeout(mouseTimer);
    mouseTimer = setTimeout(() => document.body.classList.remove('mousemoved'), 2000);
  }, { passive: true });
  const bossBtn = document.getElementById('bossbtn');
  if (bossBtn) bossBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); boss.toggle(); });
  // Letters are typed, not shortcuts, while entering initials or a run code.
  const typing = () => game.state === 'entry' || game.state === 'replayCode' || (game.state === 'practice' && !!game.practiceMenu.edit) || (game.state === 'title' && game.menu && game.menu.step === 'code');

  const sources = { touch: {}, pad: {} };
  function setVirtual(source, code, down) {
    const was = !!vkeys[code];
    sources[source][code] = down;
    vkeys[code] = Object.values(sources).some((src) => src[code]);
    if (vkeys[code] && !was) { pressed[code] = true; anyPressed = true; }
  }
  const held = (...codes) => codes.some((c) => keys[c] || vkeys[c]);
  const hit = (...codes) => codes.some((c) => pressed[c]);

  // Touch: a joystick under the left thumb (drag from its centre, 8 directions)
  // and a big jump button under the right thumb.
  const stick = document.getElementById('stick');
  const knob = document.getElementById('knob');
  const fireBtn = document.getElementById('fire');
  if (stick && fireBtn) {
    let stickId = null;
    const DIRS = { ArrowLeft: false, ArrowRight: false, ArrowUp: false, ArrowDown: false };
    const moveStick = (e) => {
      const r = stick.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const dist = Math.hypot(dx, dy), max = r.width / 2;
      const k = dist > max ? max / dist : 1;
      knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
      if (game.state !== 'play' || game.paused) {
        // In menus: four ways only, the axis pushed furthest, and it has to be a
        // real push, so a choice is made on purpose.
        const on = dist > r.width * 0.25, across = Math.abs(dx) > Math.abs(dy);
        DIRS.ArrowLeft = on && across && dx < 0;
        DIRS.ArrowRight = on && across && dx > 0;
        DIRS.ArrowUp = on && !across && dy < 0;
        DIRS.ArrowDown = on && !across && dy > 0;
      } else {
        const on = dist > r.width * 0.12;
        // Diagonals cover the 45 degree wedges between the axes, as on a real joystick.
        DIRS.ArrowLeft = on && dx < -dist * 0.38;
        DIRS.ArrowRight = on && dx > dist * 0.38;
        DIRS.ArrowUp = on && dy < -dist * 0.38;
        DIRS.ArrowDown = on && dy > dist * 0.38;
      }
      for (const [code, down] of Object.entries(DIRS)) setVirtual('touch', code, down);
    };
    const releaseStick = () => {
      stickId = null;
      knob.style.transform = '';
      for (const code of Object.keys(DIRS)) { DIRS[code] = false; setVirtual('touch', code, false); }
    };
    stick.addEventListener('pointerdown', (e) => {
      e.preventDefault(); sound.init();
      stickId = e.pointerId;
      try { stick.setPointerCapture(e.pointerId); } catch (err) { /* keep tracking without capture */ }
      moveStick(e);
    });
    stick.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) moveStick(e); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      stick.addEventListener(ev, (e) => { if (e.pointerId === stickId) releaseStick(); });
    }
    const fireDown = (e) => { e.preventDefault(); sound.init(); fireBtn.classList.add('down'); setVirtual('touch', 'Space', true); };
    const fireUp = (e) => { e.preventDefault(); fireBtn.classList.remove('down'); setVirtual('touch', 'Space', false); };
    fireBtn.addEventListener('pointerdown', fireDown);
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) fireBtn.addEventListener(ev, fireUp);
    // BACK, on touch screens away from play: the same as Esc
    const backBtn = document.getElementById('backbtn');
    if (backBtn) {
      backBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation(); sound.init();
        pressed.Escape = true; anyPressed = true;
      });
    }
    const pauseBtn = document.getElementById('pausebtn');
    if (pauseBtn) {
      pauseBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation(); sound.init();
        if (watchingReplay() || game.state === 'play' || (game.state === 'title' && game.menu.step === 'mode')) { pressed.KeyP = true; anyPressed = true; }
      });
    }
    // Show the touch controls on touch screens (and on the first touch anywhere),
    // so mouse and keyboard players never see them.
    const showTouch = () => document.body.classList.add('touch');
    if (matchMedia('(pointer: coarse)').matches) showTouch();
    addEventListener('touchstart', showTouch, { once: true, passive: true });
    addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') showTouch(); }, { passive: true });
  }

  // Gamepads and USB joysticks: stick or d-pad to move, any face button to jump,
  // Start to start or pause.
  function pollGamepads() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const st = { ArrowLeft: false, ArrowRight: false, ArrowUp: false, ArrowDown: false, Space: false, PadStart: false };
    for (const gp of pads) {
      if (!gp) continue;
      const b = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
      const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
      st.ArrowLeft = st.ArrowLeft || ax < -0.5 || b(14);
      st.ArrowRight = st.ArrowRight || ax > 0.5 || b(15);
      st.ArrowUp = st.ArrowUp || ay < -0.5 || b(12);
      st.ArrowDown = st.ArrowDown || ay > 0.5 || b(13);
      st.Space = st.Space || b(0) || b(1) || b(2) || b(3) || b(4) || b(5);
      st.PadStart = st.PadStart || b(9);
    }
    for (const [code, down] of Object.entries(st)) setVirtual('pad', code, down);
  }

  const input = {
    left: () => held('ArrowLeft', 'KeyA'),
    right: () => held('ArrowRight', 'KeyD'),
    up: () => held('ArrowUp', 'KeyW'),
    down: () => held('ArrowDown', 'KeyS'),
    fire: () => held('Space', 'KeyZ', 'KeyX'),
    firePressed: () => hit('Space', 'KeyZ', 'KeyX'),
    // Taps since the last update, so a quick tap between steps still counts.
    tapX: () => (hit('ArrowRight', 'KeyD') ? 1 : 0) - (hit('ArrowLeft', 'KeyA') ? 1 : 0),
    tapY: () => (hit('ArrowDown', 'KeyS') ? 1 : 0) - (hit('ArrowUp', 'KeyW') ? 1 : 0),
    start: () => hit('Enter', 'Space', 'PadStart'),
    pause: () => hit('KeyP', 'Escape', 'PadStart'),
  };

  // ---------- state ----------
  function loadHi() {
    try { return Number(localStorage.getItem('boltwalker.hi') || 0); } catch (e) { return 0; }
  }
  // High-score table: the top 8, each with three initials and the level reached.
  const TABLE_SIZE = 8;
  function loadScores() {
    try {
      const t = JSON.parse(localStorage.getItem('boltwalker.scores') || 'null');
      if (Array.isArray(t)) {
        const scores = t.filter((e) => e && typeof e.name === 'string' && Number.isFinite(e.score))
          .map((e) => ({
            name: e.name.slice(0, 3).toUpperCase(), score: e.score, level: Number(e.level) || 1,
            ...(typeof e.code === 'string' && Runs.normaliseCode(e.code) ? { code: e.code } : {}),
            ...(Array.isArray(e.speeds) ? { speeds: e.speeds } : {}),
          }))
          .sort((a, b) => b.score - a.score).slice(0, TABLE_SIZE);
        if (t.some((row) => row && typeof row.frames === 'string')) {
          try { localStorage.setItem('boltwalker.scores', JSON.stringify(scores)); } catch (e) { /* storage unavailable */ }
        }
        return scores;
      }
    } catch (e) { /* storage unavailable or bad data */ }
    const hi = loadHi(); // carry over the old single best score
    return hi ? [{ name: '???', score: hi, level: 1 }] : [];
  }
  // (Scores and replays live online now: MINE is read by your initials. The old
  // local table, best score and ghosts are cleared away.)
  function saveScores() {}
  try { for (const k of ['boltwalker.scores', 'boltwalker.hi', 'botman.ghosts']) localStorage.removeItem(k); } catch (e) { /* storage unavailable */ }
  // Title music: tune 0 is the original theme, every later number a generated one.
  function loadTune() {
    try {
      const raw = localStorage.getItem('botman.tune');
      const v = raw === null ? NaN : Number(raw);
      return Number.isInteger(v) && v >= 0 ? v : -1; // -1: nothing played yet, so the first tune is 0
    } catch (e) { return -1; }
  }
  function startMenuTheme(index) {
    sound.theme(index);
    game.themeStartedAt = game.time;
    game.titleTime = 0;
    game.titleBot = null;
    game.titleSwapAt = undefined;
  }

  function syncTitleTime() {
    game.titleTime = sound.themeTime ?? (game.time - (game.themeStartedAt ?? game.time));
  }

  function playNextTune() {
    game.tune = game.tune + 1;
    try { localStorage.setItem('botman.tune', String(game.tune)); } catch (e) { /* storage unavailable */ }
    startMenuTheme(game.tune);
    game.tuneShown = 3; // seconds to show "TUNE n" on the title
  }

  // Your initials, remembered from the first time you make the table.
  function loadName() { try { return (localStorage.getItem('botman.name') || '').slice(0, 3); } catch (e) { return ''; } }
  function saveName(n) { try { localStorage.setItem('botman.name', n); } catch (e) { /* storage unavailable */ } }
  try { localStorage.removeItem('botman.replays'); } catch (e) { /* storage unavailable */ }
  // Ghosts: for each run code, the path of your best single-player run on it, one
  // sample per frame of play (level, position, pose), so a later attempt at the
  // same code can race it. A few codes are kept, the most recent first.
  const MAX_GHOSTS = 8;
  const GHOST_POSES = ['', 'stand', 'walk1', 'walk2', 'climbA', 'climbB', 'climbC', 'leap', 'arrive', 'rope1', 'rope2', 'pole', 'lie1', 'lie2', 'cheer', 'walk3']; // 4 bits: full
  // The newer ladder sprites travel under the old climbing names (and are drawn from them).
  const GHOST_SAVED_AS = { ladderA: 'climbA', ladderB: 'climbC', ladderC: 'climbC' };
  const GHOST_DRAWN_AS = { climbA: 'ladderA', climbC: 'ladderC' };
  function loadGhosts() {
    try { const g = JSON.parse(localStorage.getItem('botman.ghosts') || '[]'); return Array.isArray(g) ? g : []; } catch (e) { return []; }
  }
  function saveGhosts(list) {
    try { localStorage.setItem('botman.ghosts', JSON.stringify(list.slice(0, MAX_GHOSTS))); } catch (e) { /* storage full or unavailable */ }
  }
  // One frame of the robot as a number: level, x, y and pose (0 = not shown).
  function ghostSample() {
    const ps = Player.pose(player);
    const n = GHOST_POSES.indexOf(GHOST_SAVED_AS[ps.name] || ps.name);
    const pose = n > 0 ? n * 8 + (ps.flip ? 4 : 0) + (ps.rot & 3) : 0;
    const x = Math.max(0, Math.min(511, Math.round(player.x))), y = Math.max(0, Math.min(255, Math.round(player.y)));
    return ((Math.min(game.level, 127) * 512 + x) * 256 + y) * 128 + pose;
  }
  function unGhost(v) {
    const pose = v % 128; v = (v - pose) / 128;
    const y = v % 256; v = (v - y) / 256;
    const x = v % 512, level = (v - x) / 512;
    return { level, x, y, name: GHOST_DRAWN_AS[GHOST_POSES[pose >> 3]] || GHOST_POSES[pose >> 3], flip: !!(pose & 4), rot: pose & 3 };
  }
  // Keep this run's path if it beats the best on its code. (No longer called:
  // ghosts come from the world's stored runs.)
  function keepGhost(rec, score, level) {
    if (!rec || !rec.track || !rec.track.length || rec.speeds.length !== 1 || !score || rec.mode) return;
    const list = loadGhosts();
    const old = list.find((g) => g.code === rec.code);
    if (old && (old.score > score || (old.score === score && old.level >= level))) return;
    const g = { code: rec.code, speed: rec.speeds[0], score, level, name: loadName() || '???', track: Runs.packTrack(rec.track) };
    saveGhosts([g, ...list.filter((x) => x.code !== rec.code)]);
  }

  // A ghost from a packed path: where each level begins in it, so it starts
  // each level when you do.
  function makeGhost(packed, score, name) {
    try {
      const track = Runs.unpackFrames(packed);
      if (!track.length) return null;
      const starts = {};
      track.forEach((v, i) => { const L = unGhost(v).level; if (!(L in starts)) starts[L] = i; });
      return { track, starts, score, name };
    } catch (e) { return null; }
  }

  // World replay codes are 12-digit numbers, like friend codes.
  const newReplayCode = () => Array.from({ length: 12 }, (_, i) => (i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10))).join('');
  const isReplayCode = (c) => /^[0-9]{12}$/.test(c || '');
  const showReplayCode = (c) => (isReplayCode(c) ? c.replace(/^(\d{4})(\d{4})(\d{4})$/, '$1-$2-$3') : '----');

  const qualifies = (score) => score > 0 && (game.scores.length < TABLE_SIZE || score > game.scores[TABLE_SIZE - 1].score);
  const ENTRY_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.! ';
  // Speed 1-8 as on the old menus: frames between steps, so 1 is fastest.
  function loadSpeed() {
    try { const v = Number(localStorage.getItem('boltwalker.speed')); return v >= 1 && v <= 8 ? v : 4; } catch (e) { return 4; }
  }
  function saveSpeed() {
    try { localStorage.setItem('boltwalker.speed', String(game.speed)); } catch (e) { /* storage unavailable */ }
  }
  function loadMenu() {
    try {
      const m = JSON.parse(localStorage.getItem('boltwalker.menu') || 'null');
      if (m && m.players >= 1 && m.players <= 4 && Array.isArray(m.speeds) && m.speeds.length === 4) return m;
    } catch (e) { /* storage unavailable or bad data */ }
    const sp = loadSpeed();
    return { players: 1, speeds: [sp, sp, sp, sp] };
  }
  function saveMenu() {
    try { localStorage.setItem('boltwalker.menu', JSON.stringify({ players: game.menu.players, speeds: game.menu.speeds })); } catch (e) { /* storage unavailable */ }
  }

  const game = {
    state: 'power', // power (switched on, loading) | boot (demo) | loading | title | intro | play | dying | clear | over
    timer: 0,
    paused: false,
    level: 1,
    score: 0,
    lives: 3,
    hi: 0,
    scores: [],
    speed: loadSpeed(),
    menu: null,      // title-screen questions: players, then each player's speed
    players: [],     // hot-seat players: score, lives, level, speed, bolts collected
    cur: 0,          // whose turn it is
    lv: null,
    scheme: SCHEMES[0],
    bolts: [],
    crawlers: [],
    sparks: [],
    warnings: [],
    particles: [],
    sparkTimer: 0,
    graceTimer: 0,
    time: 0,
    frame: 0,
  };
  const player = {};
  game.online = 0; // players on right now, from the world database
  game.onlineNames = []; // and the initials of some of them
  if (Online.on) {
    let id = '';
    try { id = localStorage.getItem('boltwalker.pid') || ''; } catch (e) { /* storage unavailable */ }
    if (!/^[0-9a-f]{20}$/.test(id)) {
      id = Array.from({ length: 20 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
      try { localStorage.setItem('boltwalker.pid', id); } catch (e) { /* storage unavailable */ }
    }
    let beats = 0;
    const beat = () => {
      if (document.hidden) return;
      const listNames = beats++ % 2 === 0; // who's on: every other minute (it costs a read each)
      Online.ping(id, loadName()).then(() => Online.countPlayers()).then((n) => { if (n !== null) game.online = n; }, () => {});
      if (listNames) Online.onlineNames(8).then((names) => { if (names) game.onlineNames = [...new Set(names)]; }, () => {});
      if (game.state === 'title') fetchWorldBest(); // and the world's best, to spot a new one
    };
    beat();
    setInterval(beat, 60000); // once a minute: a write and a cheap count
  }
  game.tune = loadTune();
  game.tuneShown = 0;
  game.demo = { soundWasOn: false };
  game.scores = Online.on ? [] : loadScores();
  game.hi = game.scores.length ? game.scores[0].score : 0;

  // Gameplay randomness comes from the level's seed, so the same inputs always play
  // out the same way: the groundwork for replays. (Particles stay truly random.)
  function seededRandom(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- endless ----------
  // The normal levels, stacked into one tower: each level stands on the top floor
  // of the one below (that floor is its bottom one). The screen shows five floors;
  // once the robot stands on the second floor from the top, everything moves down
  // a floor and the view glides up to follow, the lava with it. Each level keeps
  // its own colours, so the styles meet at the floor they share.
  // Rows above the screen wait in `above` (above[0] is the row just over the top).
  const endlessSeed = (k) => Runs.levelSeed(game.run.seed, 1000 + k);
  // What rises from below: one hazard a day, chosen by the run code, so everyone
  // climbing today's tower faces the same one.
  const HAZARDS = [
    { id: 'lava', name: 'LAVA', intro: 'THE LAVA IS RISING! CLIMB!', die: 'crash' },
    { id: 'water', name: 'FLOOD', intro: 'THE FLOOD IS RISING! CLIMB!', die: 'splash' },
    { id: 'hole', name: 'BLACK HOLE', intro: 'THE BLACK HOLE GROWS! CLIMB!', die: 'sucked' },
    { id: 'volts', name: 'CURRENT', intro: 'THE CURRENT IS RISING! CLIMB!', die: 'zap' },
    { id: 'gas', name: 'POISON GAS', intro: 'THE GAS IS RISING! CLIMB!', die: 'cough' },
    { id: 'hell', name: 'HELL', intro: 'HELL REACHES UP! CLIMB!', die: 'grab' },
  ];
  const hazardFor = (code) => HAZARDS[Runs.levelSeed(Runs.runSeed(code), 999) % HAZARDS.length];
  // Hell's hands: six of them, each reaching up out of the surface now and then
  // (on the play clock, so replays match) and pulling down whatever it catches.
  const HANDS = 6, HAND_REACH = 30;
  function handReach(i) {
    const e = game.endless, period = 150 + i * 37, t = (e.tick + i * 67) % period;
    const up = t < 60 ? Math.sin((t / 60) * Math.PI) : 0;
    return { x: 16 + ((i * 53 + (game.run.seed % 40)) % 288), reach: Math.round(up * HAND_REACH) };
  }
  const LEVEL_ROWS = Level.FLOORS[0] - Level.FLOORS[Level.FLOORS.length - 1]; // 20: one level's climb
  const FLOOR_ROWS = Level.FLOORS[0] - Level.FLOORS[1];                       // 5: one floor
  function loadLevel(n, seed, got, kind) {
    game.level = n;
    game.lv = generateLevel(n, seed, game.run.rules, kind, game.practice && game.practice.style, game.run.seed, game.run.weights);
    // rules 15: the level's own hazards and enemies, on their own clock
    game.threats = game.run.rules >= 15 && !kind ? Threats.create(game.lv) : null;
    game.scheme = SCHEMES[(n - 1) % SCHEMES.length];
    game.bolts = game.lv.bolts.map((b, i) => ({ ...b, got: !!(got && got[i]) }));
    game.bolts.forEach((b, i) => { if (b.got) triggerEffects(i, false); }); // a returning player's traps stay sprung
    game.crawlers = game.lv.crawlers.map((c) => ({ ...c }));
    // Moving ladders: rows-based top/bottom like any ladder, recomputed as they move.
    game.lifts = (game.lv.lifts || []).map((l) => ({ ...l, lift: true, top: l.y / TILE, bottom: (l.y + l.h) / TILE }));
    game.liftClock = 0;
    // rules 13: swinging ropes, on the level's own clock (so replays match)
    game.swings = (game.lv.swings || []).map((sw) => ({ ...sw }));
    game.swingClock = 0;
    for (const sw of game.swings) Player.moveSwing(sw, 0);
  }
  // Put level k into the tower with its row 0 on screen row `off` (negative: above).
  function endlessAdd(k, off) {
    const e = game.endless, lv = game.lv, src = generateLevel(game.practice ? game.practice.level : k, game.practice ? game.practice.seed : endlessSeed(k), game.run.rules, 'endless');
    const setRow = (w, row) => { if (w >= 0) lv.solid[w] = row; else e.above[-1 - w] = row; };
    for (let r = Level.FLOORS[Level.FLOORS.length - 1]; r < H; r++) setRow(off + r, src.solid[r].slice());
    lv.ladders.push(...src.ladders.map((l) => ({ ...l, top: l.top + off, bottom: l.bottom + off })));
    const base = game.bolts.length;
    game.bolts.push(...src.bolts.map((b) => ({ ...b, row: b.row + off, floor: b.floor + off, got: false })));
    lv.ramps.push(...(src.ramps || []).map((t) => ({ ...t, r: t.r + off })));
    lv.effects.push(...(src.effects || []).map((x) => ({ ...x, row: x.row + off, bolt: x.bolt + base })));
    game.crawlers.push(...src.crawlers.map((c) => ({ ...c, row: c.row + off })));
    const dy = off * TILE;
    game.lifts.push(...(src.lifts || []).map((l) => ({ ...l, y: l.y + dy, minY: l.minY + dy, maxY: l.maxY + dy, lift: true, top: (l.y + dy) / TILE, bottom: (l.y + dy + l.h) / TILE })));
    e.levels.push({ k, off, lv: src, scheme: SCHEMES[(k - 1) % SCHEMES.length] });
  }
  function startEndless() {
    game.lv = {
      solid: Array.from({ length: H }, () => new Array(W).fill(false)), ladders: [], effects: [], bolts: [], crawlers: [], lifts: [], ramps: [],
      start: { x: 0, row: H - 1 }, seed: endlessSeed(1), name: '', sparkInterval: 5, sparkSpeed: 33, maxSparks: 1,
    };
    game.bolts = []; game.crawlers = []; game.lifts = []; game.liftClock = 0; game.swings = []; game.threats = null;
    game.endless = { climbed: 0, risen: 0, lavaY: SCREEN_H + 24, scroll: 0, wait: 3, above: [], levels: [], tick: 0, hazard: game.practice ? game.practice.hazard : hazardFor(game.run.code) };
    endlessAdd(1, 0);
    if (!game.practice) endlessAdd(2, -LEVEL_ROWS);
    game.lv.start = game.endless.levels[0].lv.start;
    endlessHere();
  }
  // The level the robot is in: its name, colours and sparks.
  function endlessHere() {
    const e = game.endless, row = Math.round(player.y / TILE) || H - 1;
    const here = e.levels.filter((L) => row <= L.off + H - 1).pop() || e.levels[0];
    if (game.level === here.k && game.lv.name) return;
    game.level = here.k;
    game.scheme = here.scheme;
    Object.assign(game.lv, { name: here.lv.name, seed: here.lv.seed, sparkInterval: here.lv.sparkInterval, sparkSpeed: here.lv.sparkSpeed, maxSparks: here.lv.maxSparks, stones: here.lv.stones, stoneInterval: here.lv.stoneInterval, stoneSpeed: here.lv.stoneSpeed });
  }
  // Everything moves down a floor; the rows above come in at the top.
  function shiftEndless() {
    const e = game.endless, lv = game.lv, d = FLOOR_ROWS, px = d * TILE;
    for (let w = H - 1; w >= 0; w--) lv.solid[w] = w >= d ? lv.solid[w - d] : (e.above[d - 1 - w] || new Array(W).fill(false));
    e.above = e.above.slice(d);
    lv.ladders = lv.ladders.map((l) => ({ ...l, top: l.top + d, bottom: l.bottom + d })).filter((l) => l.top < H);
    lv.effects = lv.effects.map((x) => ({ ...x, row: x.row + d }));
    lv.ramps = lv.ramps.map((t) => ({ ...t, r: t.r + d })).filter((t) => t.r < H);
    for (const b of game.bolts) { b.row += d; b.floor += d; }
    game.crawlers = game.crawlers.map((c) => ({ ...c, row: c.row + d })).filter((c) => c.row < H);
    game.lifts = game.lifts.map((l) => ({ ...l, y: l.y + px, minY: l.minY + px, maxY: l.maxY + px, top: l.top + d, bottom: l.bottom + d })).filter((l) => l.minY < H * TILE);
    for (const L of e.levels) L.off += d;
    e.levels = e.levels.filter((L) => L.off + Level.FLOORS[Level.FLOORS.length - 1] < H); // gone below
    for (const q of game.sparks) q.y += px;
    for (const q of game.stones || []) q.y += px;
    for (const q of game.warnings) q.y += px;
    for (const q of game.particles) q.y += px;
    player.y += px;
    if (player.ledgeTop !== undefined) player.ledgeTop += px;
    if (player.ladder && player.ladder.lift) player.ladder = game.lifts.find((l) => l.x === player.ladder.x && l.h === player.ladder.h) || null;
    else if (player.ladder) player.ladder = lv.ladders.find((l) => l.x === player.ladder.x && l.top === player.ladder.top + d) || player.ladder;
    e.lavaY += px;                      // the lava keeps its place in the tower
    if (e.safe) e.safe.row += d;
    e.scroll -= px;                     // drawn where it was, then glides down into place
    e.risen += d;
    // keep the next level ready above
    const top = e.levels[e.levels.length - 1];
    if (top.off > -LEVEL_ROWS) endlessAdd(top.k + 1, top.off - LEVEL_ROWS);
  }
  // A new life in endless: on the last girder stood on (followed down the screen
  // as it scrolled), with the hazard held back at least a floor and a half below.
  function endlessRespawn() {
    const e = game.endless, s = e.safe;
    if (s && s.row >= 2 && s.row < H && solidAt(s.x, s.row)) game.lv.start = { x: s.x, row: s.row };
    e.lavaY = Math.max(e.lavaY, game.lv.start.row * TILE + 60);
  }
  const walkableHell = () => !!(game.endless && game.run && game.run.rules >= 6 && game.endless.hazard.id === 'hell');
  function updateEndless(dt) {
    const e = game.endless;
    e.scroll *= Math.max(0, 1 - dt * 6);
    if (Math.abs(e.scroll) < 0.5) e.scroll = 0;
    const g0 = Math.round(e.lavaY);
    if (e.wait > 0) e.wait -= dt;       // a moment's grace before the lava starts to rise
    else e.lavaY -= Math.min(4 + e.climbed * 0.35, 14) * dt;
    // standing on hell's ground: carried up as it rises
    if (walkableHell() && Player.alive(player) && player.y === g0 && ['stand', 'walk', 'crouch'].includes(player.state)) player.y = Math.round(e.lavaY);
    if (Player.alive(player) && (player.state === 'stand' || player.state === 'walk') && player.y % TILE === 0) {
      const row = player.y / TILE;
      if (solidAt(Math.floor(player.x / TILE), row)) e.safe = { x: Math.floor(player.x / TILE), row }; // a new life starts here
      if ((row - Level.FLOORS[0]) % FLOOR_ROWS === 0) {
        // 100 points for each floor higher than you've been
        const height = (Level.FLOORS[0] - row + e.risen) / FLOOR_ROWS;
        if (height > e.climbed) { addScore(100 * (height - e.climbed)); e.climbed = height; }
        if (!game.practice && row <= Level.FLOORS[3]) shiftEndless();
      }
    }
    endlessHere();
    // touching the lava is the end
    e.tick++;
    let caught = Player.alive(player) && player.y - 2 > e.lavaY && !walkableHell();
    if (!caught && Player.alive(player) && e.hazard.id === 'hell') {
      for (let i = 0; i < HANDS; i++) {
        const h = handReach(i);
        if (h.reach > 4 && Math.abs(player.x - h.x) <= 5 && player.y > e.lavaY - h.reach + 2) caught = true;
      }
    }
    if (caught) {
      sound.sfx(e.hazard.die);
      // whatever rises from below takes every life at once
      if (Player.alive(player)) hazardDeath(e);
    }
  }
  // What rises from below, drawn in 4-pixel strips like the C64's wide pixels.
  function drawLava() {
    const e = game.endless;
    if (!e) return;
    const top = Math.round(e.lavaY + e.scroll);
    const kind = e.hazard.id, t = game.time;
    if (kind === 'hell') drawHands(top);
    if (top >= SCREEN_H + 4) return;
    const put = (x, y, c) => { ctx.fillStyle = C64[c]; ctx.fillRect(OX + x, OY + y, 4, 1); };
    const noise = (x, y, n) => ((Math.imul(x * 73856093 ^ y * 19349663 ^ n * 83492791, 2654435761) >>> 0) % 1000) / 1000;
    for (let y = Math.max(16, top - 8); y < SCREEN_H; y++) {
      for (let x = 0; x < SCREEN_W; x += 4) {
        let surf;
        if (kind === 'water') surf = top + Math.round(Math.sin(x / 22 + t * 1.6) * 2);
        else if (kind === 'gas') surf = top + Math.round(Math.sin(x / 31 + t * 0.7) * 4 + Math.sin(x / 11 - t * 1.1) * 2);
        else if (kind === 'volts') surf = top + Math.round((noise(x >> 2, 0, Math.floor(t * 12)) - 0.5) * 6);
        else if (kind === 'hole') surf = top + Math.round(Math.sin(x / 9 + t * 2) * 1);
        else surf = top + Math.round(Math.sin(x / 14 + t * 3) * 1.5 + Math.sin(x / 5 - t * 5));
        if (y < surf) continue;
        const k = y - surf;
        if (kind === 'water') {
          const band = (y + Math.floor(Math.sin(x / 17 + t) * 2)) % 6 === 0;
          put(x, y, k < 1 ? K.WHITE : k < 3 ? K.LBLUE : band ? K.LBLUE : K.BLUE);
        } else if (kind === 'gas') {
          // see-through: a dither, thicker further down
          const wisp = Math.sin(x / 13 + y / 7 - t * 1.3) + Math.sin(x / 29 - y / 11 + t * 0.8);
          // see-through, thickening with depth: an ordered 2x2 dither
          const d = Math.min(0.95, 0.2 + k / 70 + wisp * 0.12), bayer = [[0, 0.5], [0.75, 0.25]][y & 1][(x >> 2) & 1];
          if (k >= 2 && d <= bayer) continue;
          put(x, y, k < 2 ? K.LGREEN : wisp > 0.9 ? K.LGREEN : K.GREEN);
        } else if (kind === 'volts') {
          // a dark charge with arcs flickering through it
          const arc = noise(x >> 2, y >> 1, Math.floor(t * 15)) < (k < 3 ? 0.5 : 0.06);
          put(x, y, arc ? (noise(x, y, Math.floor(t * 20)) < 0.5 ? K.WHITE : K.YELLOW) : k < 2 ? K.LBLUE : K.BLUE);
        } else if (kind === 'hole') {
          // a void with specks spiralling in, ringed in purple
          // spiral arms turning slowly around a point deep below the middle
          const dx = x - SCREEN_W / 2, dy = (y - surf) + 140;
          const ang = Math.atan2(dy, dx), r = Math.hypot(dx, dy);
          const arm = Math.sin(ang * 3 + r / 14 - t * 1.6);
          const sp = noise(x >> 2, y, Math.floor(t * 8)) < 0.012;
          put(x, y, k < 1 ? K.WHITE : k < 3 ? K.PURPLE : sp ? K.WHITE : arm > 0.75 ? K.PURPLE : arm > 0.3 ? K.DGREY : K.BLACK);
        } else if (kind === 'hell') {
          // a dark pit lit by flames licking up from its surface
          const tongue = 6 + Math.sin((x >> 2) * 1.7 + t * 9) * 3 + Math.sin((x >> 2) * 0.6 - t * 5) * 2;
          const flame = k < tongue && noise(x >> 2, k, Math.floor(t * 12)) < 0.75 - k / tongue * 0.5;
          if (flame) { put(x, y, k < 2 ? K.YELLOW : k < tongue * 0.6 ? K.ORANGE : K.RED); continue; }
          const ember = noise(x >> 2, y, Math.floor(t * 3)) < 0.05;
          put(x, y, ember ? K.ORANGE : ((x >> 2) + y) % 2 === 0 && k < 24 ? K.RED : K.BLACK);
        } else {
          const kk = (k + Math.floor(Math.sin((x + y * 3) / 9 + t * 4) * 2)) | 0;
          put(x, y, kk < 2 ? K.YELLOW : kk < 6 ? K.ORANGE : (x / 4 + y + Math.floor(t * 6)) % 7 === 0 ? K.ORANGE : K.RED);
        }
      }
    }
  }
  // Hell's hands, reaching up out of the surface: a grey arm, a clawing hand.
  function drawHands(top) {
    for (let i = 0; i < HANDS; i++) {
      const h = handReach(i);
      if (h.reach <= 0) continue;
      if (game.hazardDeath && Math.abs(h.x - game.hazardDeath.hx) < 6) continue; // that one has the robot
      const tip = top - h.reach, x = OX + h.x - 2;
      ctx.fillStyle = C64[K.GREY];
      ctx.fillRect(x, OY + tip + 4, 4, Math.max(0, SCREEN_H - tip - 4));
      ctx.fillStyle = C64[K.LGREY];
      ctx.fillRect(x - 2, OY + tip + 3, 8, 4);                 // the palm
      for (const fx of [-3, -1, 1, 3, 5]) ctx.fillRect(x + fx, OY + tip + (fx === 1 ? 0 : 1), 1, 3); // clawing fingers
    }
  }

  function startLevel(n, got, damagedLegs = false) {
    if (game.run.mode === 'lava') { // endless: the levels one on top of the other
      game.levelFrame0 = 0;
      startEndless();
      game.rng = seededRandom(game.lv.seed ^ 0x5eed);
      spawnPlayer(true);
      game.state = 'intro'; game.timer = 2;
      sound.song('start');
      return;
    }
    game.endless = null;
    game.levelFrame0 = game.record ? game.record.frames.length : game.replay ? game.replay.i : 0; // for lining the ghost up
    loadLevel(n, game.practice ? game.practice.seed : Runs.levelSeed(game.run.seed, n), got);
    game.rng = seededRandom(game.lv.seed ^ 0x5eed);
    if (game.lv.puzzle && !game.replay && !game.practice) countBridgeHint();
    spawnPlayer(true);
    game.state = 'intro';
    game.timer = 2;
    sound.song('start');
  }

  // A bonus stage: no dangers, lots of bolts and a clock. All the bolts before the
  // time runs out: a big bonus and a life. Falling, or the time running out, just
  // ends it: no life is lost on a bonus stage.
  const BONUS_TIME = 30;
  function startBonus(n) {
    game.levelFrame0 = game.record ? game.record.frames.length : game.replay ? game.replay.i : 0;
    loadLevel(n, Runs.levelSeed(game.run.seed, 5000 + n), null, 'bonus');
    game.rng = seededRandom(game.lv.seed ^ 0x5eed);
    game.bonusStage = { time: BONUS_TIME, result: null, damagedLegs: player.damagedLegs };
    spawnPlayer(true);
    game.state = 'intro';
    game.timer = 2;
    sound.song('start');
  }
  function endBonus(allBolts) {
    const b = game.bonusStage;
    b.result = allBolts ? 'clear' : 'time';
    game.state = 'clear';
    game.timer = 2.6;
    game.clearClock = 0;
    game.bonus = allBolts ? 1000 + Math.ceil(b.time) * 50 : 0;
    if (game.bonus) addScore(game.bonus);
    if (allBolts) giveLife();
    sound.silence();
    sound.song('clear');
  }

  function spawnPlayer(arriving, damagedLegs = false) {
    const s = game.lv.start;
    for (const k of Object.keys(player)) delete player[k];
    Object.assign(player, Player.create(s.x * TILE + TILE / 2, s.row * TILE, s.x < W / 2 ? 1 : -1, arriving), { stepCount: 0, climbNote: 0, damagedLegs });
    game.repairHold = 0; game.repairNeedsRelease = false; game.shieldGrace = 0; game.newBot = false;
    // Where each part of the robot flies in from when it assembles.
    player.pieceStarts = PIECES.map(() => {
      const a = Math.random() * Math.PI * 2, d = 70 + Math.random() * 90;
      const sx = Math.max(-player.x + 4, Math.min(SCREEN_W - player.x - 4, Math.cos(a) * d));
      const sy = Math.max(16 - player.y, Math.min(SCREEN_H - player.y, Math.sin(a) * d));
      return { dx: sx, dy: sy, arc: (Math.random() - 0.5) * 50 };
    });
    game.sparks = [];
    game.stones = [];
    if (game.threats) game.threats.shots = [];
    game.gliding = false;
    game.stoneTimer = (game.lv.stoneInterval || 4) / 2;
    game.warnings = [];
    game.sparkTimer = game.lv.sparkInterval;
    game.graceTimer = 3;
  }

  function newGame() {
    const m = game.menu;
    beginRun(m.run, m.speeds.slice(0, m.players), null, m.lava ? 'lava' : null);
  }

  // A run is its code plus each player's speed. Live runs are recorded (one input
  // mask per frame of play); a replay feeds a recording back in instead.
  // mode: 'lava' for endless (one player), else a normal run.
  // Which rules a run plays under (see Level.RULES): a replay keeps its own (runs
  // from before rules were recorded are 1); a challenge race takes the run's.
  // New non-daily runs use the latest rules.
  // The first day each rules version was used for the daily runs: a day's daily
  // keeps one version all day, so a score and ghost being chased never change.
  const DAILY_RULES = [['2026-12-11', 12], ['2026-12-12', 15]];
  function rulesFor(code, replay, given) {
    if (replay) return replay.rules || 1;
    if (given) return given;
    if (code.startsWith('DAILY-')) {
      let rules = 1;
      for (const [from, r] of DAILY_RULES) if (code.slice(6) >= from) rules = r;
      return rules;
    }
    return Level.RULES;
  }
  // weights (rules 15): given to replay or race a run with its own; left out, a
  // new run fetches them (see below).
  function beginRun(code, speeds, replay, mode, rules, practice = null, weights = undefined) {
    game.practice = practice;
    const lava = (replay ? replay.mode : mode) === 'lava';
    game.run = { code, seed: Runs.runSeed(code), daily: code.startsWith('DAILY-'), mode: lava ? 'lava' : '', rules: rulesFor(code, replay, rules) };
    // rules 15: the favourites weights the levels are made with (a replay keeps its own)
    game.run.weights = replay ? replay.weights || null : weights || null;
    game.favs = []; game.favRun = false; // favourites picked during this run, posted at its end
    if (!replay && !practice) fetchWorldCut(game.run.daily, lava);
    // how many runs this browser has started: the first few show the controls
    try { game.runsPlayed = Number(localStorage.getItem('botman.runs')) || 0; if (!replay && !practice) localStorage.setItem('botman.runs', String(++game.runsPlayed)); } catch (e) { game.runsPlayed = 99; }
    game.players = speeds.slice(0, lava ? 1 : 4).map((speed) => ({ score: 0, lives: 3, level: 1, speed, got: null }));
    game.crewBolts = 0; game.crewTransfers = []; game.pointsFlash = 0;
    game.upgrades = { shields: 0, shieldsBought: 0, boots: 0, bootsBought: 0, rotor: 0, rotorsBought: 0, livesSalvaged: 0, spare: { shields: 0, boots: 0, rotors: 0 } };
    game.summaryQuit = false;
    game.repair = null; game.repairHold = 0;
    game.hazardDeath = null; game.zoom = null;
    game.replay = replay ? { frames: Runs.unpackFrames(replay.frames), i: 0, rep: replay, resume: !!replay.resume, paused: false, rate: 0, skipTo: replay.skipTo || 0 } : null;
    game.record = replay || practice ? null : { id: newReplayCode(), code, speeds: speeds.slice(0, lava ? 1 : 4), frames: [], track: speeds.length === 1 && !lava ? [] : null, when: Date.now(), mode: game.run.mode, rules: game.run.rules, weights: game.run.weights };
    // A new rules 15 run fetches everyone's favourites from before today, to weight
    // its levels (from level 2: the first is already made); play waits for them.
    game.weightsPending = false;
    if (game.record && game.run.rules >= 15 && !lava && weights === undefined && Online.on) {
      const record = game.record;
      game.weightsPending = true;
      const day = (game.run.daily ? code : Runs.dailyCode()).slice(6);
      Promise.resolve().then(() => Online.favWeights(new Date(day + 'T05:00:00Z'))).then(
        (w) => { if (game.record === record) { game.run.weights = record.weights = w; } },
        () => {},
      ).finally(() => { if (game.record === record) game.weightsPending = false; });
    }
    // the best score anyone has posted on this run code: shown as HI, and beating it
    // is celebrated with a free life. Fixed when play starts, so replays match.
    game.beatTarget = false; game.hiFlash = 0;
    if (game.record) {
      const record = game.record;
      if (Online.on) {
        Online.bestForCode(code, game.run.mode).then(
          (best) => { record.target = best ? best.score : 0; },
          () => { record.target = 0; },
        );
      } else record.target = 0;
    }
    // racing your best run on this code, if there is one (single player only)
    game.ghost = null;
    if (!replay && !practice && speeds.length === 1 && !lava) {
      const g = loadGhosts().find((x) => x.code === code);
      if (g) game.ghost = makeGhost(g.track, g.score, 'YOUR BEST');
    }
    game.startGhost = game.ghost;
    game.paused = false;
    game.bonusStage = null;
    sound.stop();
    loadTurn(0);
    startLevel(practice && !lava ? practice.level : 1, null);
  }

  // Store the finished (or quit) run with the others. Returns the saved replay.
  function saveRun(quit) {
    const rec = game.record;
    game.record = null;
    if (!rec || !rec.frames.length) return null;
    const best = game.players.reduce((a, P) => (P.score > a.score ? P : a), game.players[0]);
    if (game.endless) best.level = Math.max(1, game.endless.climbed); // endless: how many floors, not levels
    const rep = {
      id: rec.id || newReplayCode(),
      code: rec.code, speeds: rec.speeds, name: loadName() || '???',
      score: best.score, level: best.level, when: rec.when, quit: !!quit,
      frames: Runs.packFrames(rec.frames),
      rules: rec.rules || 1,
      target: rec.target || 0,
      mode: rec.mode || '',
      track: rec.track && rec.track.length ? Runs.packTrack(rec.track) : '',
      weights: rec.weights || null,
    };
    return rep;
  }

  // `back` is the scores tab to return to when the replay came from a world table.
  function watchReplay(rep, back) {
    if (!Runs.normaliseCode(rep.code)) return;
    game.replayBack = back || null;
    beginRun(Runs.normaliseCode(rep.code), rep.speeds, rep);
  }

  function endReplay() {
    game.repair = null; game.repairHold = 0;
    sound.setPaused(false);
    game.replay = null;
    if (game.replayBack) { const tab = game.replayBack; game.replayBack = null; showScores(30, false, tab); }
    else openReplays();
  }

  // Hot-seat turns: the current player's numbers live on game.* while they play.
  function saveTurn() {
    const P = game.players[game.cur];
    Object.assign(P, { score: game.score, lives: game.lives, level: game.level, speed: game.speed, got: game.bolts.map((b) => b.got) });
  }
  function loadTurn(i) {
    const P = game.players[i];
    game.cur = i;
    Object.assign(game, { score: P.score, lives: P.lives, level: P.level, speed: P.speed });
  }
  // The robot lies still until the funeral march has finished; only then is it
  // rebuilt (or the game ends, or the turn passes).
  const MARCH_TAIL = 2.3; // seconds of the march left when the daze ends
  function nextPlayer() {
    const n = game.players.length;
    for (let k = 1; k <= n; k++) {
      const i = (game.cur + k) % n;
      if (game.players[i].lives >= 0) return i;
    }
    return -1;
  }

  // Paused: RESUME, RESTART RUN or QUIT TO TITLE, picked with up/down and fire, or
  // by clicking (R restarts and Q quits at once).
  const RUN_PAUSE = ['RESUME', 'SAVE AND QUIT', 'RESTART RUN', 'END RUN AND SCORE IT', 'QUIT TO TITLE', 'RESET THE C64'];
  const PRACTICE_PAUSE = ['RESUME', 'RESTART PRACTICE', 'BACK TO PRACTICE'];
  const TITLE_PAUSE = ['RESUME', 'RESET THE C64'];
  const pauseItems = () => (game.state === 'title' ? TITLE_PAUSE : game.practice ? PRACTICE_PAUSE : RUN_PAUSE);
  // The pause menu's rows are a row and a half apart, so they're easy to tell
  // apart (and to tap): item i's text sits at row pauseRow(i).
  const PAUSE_TOP = 12, PAUSE_STEP = 1.5;
  const pauseRow = (i) => PAUSE_TOP + i * PAUSE_STEP;
  function updatePauseMenu() {
    const items = pauseItems();
    let pick = -1;
    if (click) {
      delete pressed.Enter;
      // each item's tap area runs from just above its text to the next item's
      const i = Math.floor((click.y - (PAUSE_TOP * 8 - 2)) / (PAUSE_STEP * 8));
      if (i >= 0 && i < items.length) pick = i;
    }
    const n = items.length;
    if (hit('ArrowUp', 'KeyW')) { game.pauseSel = (game.pauseSel + n - 1) % n; sound.sfx('climb', 67); }
    if (hit('ArrowDown', 'KeyS')) { game.pauseSel = (game.pauseSel + 1) % n; sound.sfx('climb', 60); }
    if (hit('Space', 'Enter', 'KeyZ', 'KeyX')) pick = game.pauseSel;
    if (items === RUN_PAUSE && hit('KeyQ')) pick = items.indexOf('QUIT TO TITLE');
    if (items === RUN_PAUSE && hit('KeyR')) pick = items.indexOf('RESTART RUN');
    if (items === PRACTICE_PAUSE && hit('KeyR')) pick = 1;
    if (items === PRACTICE_PAUSE && hit('KeyQ')) pick = 2;
    const what = items[pick];
    if (what === 'RESUME') { game.paused = false; sound.sfx('pauseOff'); }
    if (what === 'SAVE AND QUIT') saveAndQuit();
    if (what === 'RESTART RUN' || what === 'RESTART PRACTICE') restartRun();
    if (what === 'BACK TO PRACTICE') finishPractice('CHOOSE A LEVEL OR TRY AGAIN.');
    if (what === 'QUIT TO TITLE') quitToTitle();
    if (what === 'END RUN AND SCORE IT') resignRun();
    if (what === 'RESET THE C64') { game.paused = false; resetC64(); }
  }

  // Start this run again from level 1, same code and speeds, racing the same ghost.
  // The abandoned attempt isn't kept.
  function restartRun() {
    const ghost = game.startGhost;
    sound.sfx('bolt');
    beginRun(game.run.code, game.players.map((P) => P.speed), null, game.run.mode, game.run.rules, game.practice);
    game.ghost = game.startGhost = ghost;
  }

  // A run set aside to carry on later: its code, speeds and every input so far (and
  // its ghost). Carrying on replays those inputs at full speed, silently, then hands
  // over, so it's the very same game, exactly where it was left, and still recorded:
  // it keeps its replay code and can go on the world table.
  // (Runs saved by an earlier version hold scores and lives instead; those restart
  // their level and aren't recorded.)
  const SAVE_KEY = 'boltwalker.saved';
  const okSpeeds = (sp) => Array.isArray(sp) && sp.length >= 1 && sp.length <= 4 && sp.every((n) => n >= 1 && n <= 8);
  function loadSaved() {
    try {
      const v = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (v && Runs.normaliseCode(v.code) && typeof v.frames === 'string' && okSpeeds(v.speeds)) return v;
      if (v && Runs.normaliseCode(v.code) && Array.isArray(v.players) && v.players.length >= 1 && v.players.length <= 4
        && v.players.every((P) => P && P.score >= 0 && P.lives >= 0 && P.level >= 1 && P.speed >= 1 && P.speed <= 8)
        && v.cur >= 0 && v.cur < v.players.length) return v;
    } catch (e) { /* storage unavailable or bad data */ }
    return null;
  }
  function saveAndQuit() {
    saveTurn();
    const rec = game.record, g = game.startGhost;
    const saved = rec
      ? {
        code: rec.code, speeds: rec.speeds, when: rec.when, frames: Runs.packFrames(rec.frames), target: rec.target || 0, mode: rec.mode || '', rules: rec.rules || 1, weights: rec.weights || null, id: rec.id,
        track: rec.track && rec.track.length ? Runs.packTrack(rec.track) : '',
        ghost: g ? { track: Runs.packTrack(g.track), score: g.score, name: g.name } : null,
      }
      : { code: game.run.code, cur: game.cur, players: game.players.map((P) => ({ score: P.score, lives: P.lives, level: P.level, speed: P.speed, got: P.got || null })) };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(saved)); } catch (e) { sound.sfx('warn'); return; }
    game.paused = false;
    game.record = null;
    sound.sfx('bolt');
    sound.stop();
    toTitle(false);
  }
  function continueRun(v) {
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* storage unavailable */ }
    if (typeof v.frames === 'string') {
      beginRun(Runs.normaliseCode(v.code), v.speeds, { frames: v.frames, resume: true, track: v.track, when: v.when, target: v.target || 0, mode: v.mode || '', rules: v.rules || 1, weights: v.weights || null, id: v.id });
      game.startGhost = v.ghost ? makeGhost(v.ghost.track, v.ghost.score, v.ghost.name) : null;
      sound.hush = true; // not a peep while it races through
      return;
    }
    beginRun(v.code, v.players.map((P) => P.speed), null);
    game.record = null;
    game.ghost = game.startGhost = null;
    game.players = v.players.map((P) => ({ ...P }));
    loadTurn(v.cur);
    startLevel(game.level, game.players[v.cur].got);
  }
  // Every saved input has been replayed: carry on live from here, paused, so the
  // player can get ready.
  function handOver() {
    const r = game.replay;
    game.record = {
      id: r.rep.id || newReplayCode(), weights: game.run.weights,
      code: game.run.code, speeds: game.players.map((P) => P.speed), frames: r.frames.slice(), when: r.rep.when || Date.now(), target: r.rep.target || 0, mode: game.run.mode, rules: game.run.rules,
      track: game.players.length === 1 ? (r.rep.track ? Runs.unpackFrames(r.rep.track) : []) : null,
    };
    game.replay = null;
    game.ghost = game.startGhost;
    sound.hush = false;
    game.paused = true;
    game.pauseSel = 0;
  }
  function drawResuming() {
    if (game.replay && game.replay.skipTo) {
      ctx.fillStyle = C64[K.BLACK];
      ctx.fillRect(OX + 64, OY + 11 * 8 - 4, 192, 3 * 8 + 8);
      centre('ON TO LEVEL ' + game.replay.skipTo, 11, K.WHITE);
      centre('#'.repeat(Math.round((24 * game.level) / game.replay.skipTo)).padEnd(24, '.'), 13, K.LGREEN);
      return;
    }
    if (!(game.replay && game.replay.resume)) return;
    ctx.fillStyle = C64[K.BLACK];
    ctx.fillRect(OX + 64, OY + 11 * 8 - 4, 192, 3 * 8 + 8);
    centre('CONTINUING YOUR RUN', 11, K.WHITE);
    const bar = Math.round((24 * game.replay.i) / (game.replay.frames.length || 1));
    centre('#'.repeat(bar).padEnd(24, '.'), 13, K.LGREEN);
  }

  function quitToTitle() {
    game.paused = false;
    saveTurn();
    if (game.run?.rules >= 10 && !game.practice) {
      game.summaryQuit = true;
      game.state = 'over';
      game.timer = 0;
    } else endGame(true);
  }

  // ---------- favourites (rules 15) ----------
  // A level (on its LEVEL CLEAR) or the whole run (on its summary) can be
  // favourited: F, or a tap on the line that says so. They're posted when the run
  // ends, with its replay code, under the player's initials.
  const canFavourite = () => !!(game.run && game.run.rules >= 15 && !game.replay && !game.practice && !game.endless && Online.on);
  function toggleFavLevel() {
    const i = game.favs.findIndex((f) => f.kind === 'level' && f.level === game.level);
    if (i >= 0) { game.favs.splice(i, 1); sound.sfx('climb', 60); return; }
    game.favs.push({ kind: 'level', code: game.run.code, level: game.level, rules: game.run.rules, style: game.lv.style, threats: game.lv.threats || [], weights: game.run.weights, title: game.lv.name, score: game.score });
    sound.sfx('oneup');
  }
  const favLevelOn = () => game.favs && game.favs.some((f) => f.kind === 'level' && f.level === game.level);
  function postFavs(rep) {
    const name = loadName(), list = (game.favs || []).slice();
    if (game.favRun && rep) list.push({ kind: 'run', code: game.run.code, level: rep.level, rules: game.run.rules, weights: game.run.weights, title: 'WHOLE RUN', score: rep.score });
    game.favs = []; game.favRun = false;
    if (!name || !Online.on) return;
    for (const f of list) Online.addFav({ ...f, name, run: rep && !rep.quit ? rep.id : '' }).catch(() => {});
  }
  // Play a favourite level again (like Practice: one level, scored on its own).
  function playFav(f) {
    const practice = { level: f.level, seed: Runs.levelSeed(Runs.runSeed(f.code), f.level), label: 'FAVOURITE', fav: true };
    sound.sfx('bolt');
    beginRun(f.code, [game.speed], null, '', f.rules, practice, f.weights || null);
  }
  // Watch a favourite: the run's replay, raced through to the level that was liked.
  function watchFav(f) {
    if (!isReplayCode(f.run)) { sound.sfx('warn'); game.rv.message = 'THAT RUN WAS NOT KEPT'; return; }
    openChallenge(f.run, 'favs');
    game.ch.autoWatch = true;
    game.ch.skipTo = f.kind === 'level' ? f.level : 0;
  }

  // Out of time: the run ends here as if the last bot were lost, so its score
  // counts (posted and on the tables), unlike quitting.
  function resignRun() {
    game.paused = false;
    saveTurn();
    sound.sfx('pauseOff');
    game.summaryQuit = false;
    game.state = 'over';
    game.timer = game.run.rules >= 10 ? 0 : 1;
    sound.song('over');
  }

  // The game is over: the run is saved, then players who made the table enter
  // their initials, best first (pre-filled with the remembered ones).
  function endGame(quit) {
    if (game.practice) { finishPractice('PRACTICE ENDED. TRY AGAIN?'); return; }
    // quitters get nothing: no replay, no tables (but the levels they favourited)
    if (quit) { postFavs(null); game.record = null; game.lastReplay = null; toTitle(); return; }
    game.lastReplay = saveRun(quit);
    // Online, the table is the world's (or today's, on a daily run): anyone whose
    // score makes its top 10 enters initials, filled in with the remembered ones.
    const makes = Online.on ? (score) => score > 0 && score > (game.worldCut || 0) : game.run.mode === 'lava' ? () => false : qualifies;
    const queue = game.players.map((P, i) => i).filter((i) => makes(game.players[i].score))
      .sort((a, b) => game.players[b].score - game.players[a].score);
    // The world table needs a name: if nobody has entered initials yet, ask the best player.
    const best = game.players.reduce((b, P, i) => (P.score > game.players[b].score ? i : b), 0);
    if (Online.on && game.lastReplay && game.players[best].score > 0 && !loadName() && !queue.includes(best)) queue.unshift(best);
    if (!queue.length) { finishRun(false); return; }
    const name = loadName();
    game.entry = { queue, letters: name ? name.padEnd(3).split('') : ['A', 'A', 'A'], pos: 0, newIndex: -1, first: true };
    game.state = 'entry';
    sound.song('clear');
  }

  // Put a saved run in the world database under its replay code (once).
  function postRun(rep) {
    if (!Online.on) return Promise.reject(new Error('offline'));
    if (rep.posted) return Promise.resolve(true);
    return Online.submit({ id: rep.id, name: rep.name, score: rep.score, level: rep.level, code: rep.code, speeds: rep.speeds, replay: rep.frames, track: rep.track || '', target: rep.target || 0, mode: rep.mode || '', rules: rep.rules || 1, weights: rep.weights || null })
      .then((ok) => {
        if (!ok) throw new Error('not stored');
        rep.posted = true;
        return true;
      });
  }

  function sendRun(rep) {
    const post = (game.post = { status: 'sending' });
    postRun(rep).then(
      () => { post.status = 'sent'; if (game.post === post && game.state === 'scores') loadBoard(); },
      () => { post.status = 'failed'; },
    );
  }

  // Post the run to the world tables (when they're switched on), then show the scores.
  function finishRun(entered) {
    const rep = game.lastReplay;
    game.post = null;
    postFavs(rep);
    if (Online.on && rep && rep.score > 0) {
      sendRun(rep);
      const daily = rep.code.startsWith('DAILY-');
      showScores(5, false, rep.mode === 'lava' ? (daily ? 'endless-daily' : 'endless') : daily ? 'daily' : 'world');
      afterGameScores();
    } else if (entered) { showScores(5, false, 'local'); afterGameScores(); }
    else toTitle();
  }
  // Straight after a game, the tables show for a moment; fire or Esc moves on.
  function afterGameScores() {
    game.scoresAfterGame = true;
  }

  function updateEntry() {
    const en = game.entry;
    const cycle = (d) => {
      const i = ENTRY_CHARS.indexOf(en.letters[en.pos]);
      en.letters[en.pos] = ENTRY_CHARS[(i + d + ENTRY_CHARS.length) % ENTRY_CHARS.length];
      sound.sfx('climb', 60 + (i % 12));
    };
    // a tap on the picture isn't a fire press here (the JUMP button is)
    if (pressed.Tap) delete pressed.Enter;
    // (holding up or down repeats, as in every menu, so it runs through the letters)
    if (hit('ArrowUp')) cycle(1);
    if (hit('ArrowDown')) cycle(-1);
    if (hit('ArrowRight') && en.pos < 2) en.pos++;
    if (hit('ArrowLeft', 'Backspace') && en.pos > 0) en.pos--;
    // Typing works too (Z and X are letters here, not fire).
    for (const code in pressed) {
      const m = /^Key([A-Z])$|^Digit([0-9])$/.exec(code);
      if (!m) continue;
      en.letters[en.pos] = m[1] || m[2];
      sound.sfx('climb', 67);
      if (en.pos < 2) en.pos++;
    }
    if (hit('Space', 'Enter', 'PadStart')) {
      if (en.pos < 2) { en.pos++; return; }
      const P = game.players[en.queue.shift()];
      const row = { name: en.letters.join(''), score: P.score, level: P.level, code: game.run.code };
      row.speeds = game.players.map((player) => player.speed);
      if (en.first) {
        saveName(row.name);
        if (game.lastReplay) game.lastReplay.name = row.name;
        en.first = false;
      }
      if (qualifies(P.score)) {
        game.scores.push(row);
        game.scores.sort((a, b) => b.score - a.score);
        game.scores = game.scores.slice(0, TABLE_SIZE);
        game.hi = game.scores[0].score;
        en.newIndex = game.scores.indexOf(row);
        saveScores();
      }
      sound.sfx('bolt');
      if (en.queue.length) { en.letters = ['A', 'A', 'A']; en.pos = 0; return; }
      finishRun(true);
    }
  }

  function openReplays(mode) {
    game.state = 'replays';
    game.lv = null;
    const rv = (game.rv = { rows: [], sel: 0, loading: Online.on, error: false, mode: mode === 'favs' ? 'favs' : 'recent', message: '' });
    if (Online.on && rv.mode === 'favs') {
      Online.favs(loadName(), 12).then(
        (rows) => { rv.rows = rows || []; rv.loading = false; },
        () => { rv.loading = false; rv.error = true; },
      );
    } else if (Online.on) {
      Online.recentRuns(12).then(
        (rows) => { rv.rows = rows || []; rv.loading = false; },
        () => { rv.loading = false; rv.error = true; },
      );
    }
  }
  // Lay out a row of actions, centred, two spaces apart; returns each one's columns.
  function layoutActions(items) {
    const rows = {};
    for (const a of items) (rows[a.row] = rows[a.row] || []).push(a);
    const out = [];
    for (const [row, list] of Object.entries(rows)) {
      const width = list.reduce((w, a) => w + a.key.length + 1 + a.name.length, 0) + (list.length - 1) * 3;
      let col = Math.floor((40 - width) / 2);
      for (const a of list) { out.push({ ...a, row: Number(row), col, end: col + a.key.length + 1 + a.name.length }); col = out[out.length - 1].end + 3; }
    }
    return out;
  }
  // `chosen`: the action picked with the stick (BACK, reached by going down past
  // the list), shown in yellow with the arrow beside it.
  function drawActions(items, chosen) {
    for (const a of layoutActions(items)) {
      const on = a.act === chosen;
      textAt(a.key, a.col, a.row, on ? K.YELLOW : K.WHITE);
      textAt(a.name, a.col + a.key.length + 1, a.row, on ? K.YELLOW : K.LBLUE);
      if (on) ctx.drawImage(sprite('arrow', C64_CYCLE[Math.floor(game.time * 30) % C64_CYCLE.length], SHARED.bolt), OX + (a.col - 2) * 8, OY + a.row * 8 + 1);
    }
  }
  function actionAt(items) {
    if (!click) return null;
    const col = Math.floor(click.x / 8), row = Math.floor(click.y / 8);
    const a = layoutActions(items).find((x) => x.row === row && col >= x.col && col < x.end);
    return a ? a.act : null;
  }

  const WORLD_ACTIONS = [
    { key: 'FIRE', name: 'RACE OR WATCH', act: 'watch', row: 21 },
    { key: 'S', name: 'SHARE', act: 'share', row: 21 },
    { key: 'I', name: 'TYPE A CODE', act: 'import', row: 23, always: true },
    { key: 'ESC', name: 'BACK', act: 'back', row: 23, always: true },
  ];
  const FAV_ACTIONS = [
    { key: 'FIRE', name: 'PLAY IT', act: 'play', row: 21 },
    { key: 'W', name: 'WATCH', act: 'watchfav', row: 21 },
    { key: 'F', name: 'RECENT RUNS', act: 'favs', row: 23, always: true },
    { key: 'ESC', name: 'BACK', act: 'back', row: 23, always: true },
  ];
  const FAVS_ACTION = { key: 'F', name: 'FAVOURITES', act: 'favs', row: 23, always: true };
  function replayActions(rv) {
    if (rv.mode === 'favs') return FAV_ACTIONS.filter((a) => a.always || rv.rows.length);
    if (Online.on) return [...WORLD_ACTIONS.slice(0, 3), FAVS_ACTION, WORLD_ACTIONS[3]].filter((a) => a.always || rv.rows.length);
  }

  function updateReplays() {
    const rv = game.rv;
    const rows = rv.rows;
    let action = null;
    if (click) {
      delete pressed.Enter;
      const row = clickRow();
      if (row >= 6 && row < 6 + rows.length) {
        rv.sel = row - 6; rv.onBack = false; sound.sfx('climb', 64); return;
      }
      action = actionAt(replayActions(rv));
    }
    if (hit('ArrowUp', 'KeyW')) { if (rv.onBack) rv.onBack = false; else if (rv.sel > 0) rv.sel--; sound.sfx('climb', 60); }
    if (hit('ArrowDown')) { if (rv.sel < rows.length - 1) rv.sel++; else rv.onBack = true; sound.sfx('climb', 60); }
    const fire = hit('Space', 'Enter', 'PadStart', 'KeyZ', 'KeyX');
    const rep = rows[rv.sel];
    if (action === 'favs' || hit('KeyF')) { sound.sfx('climb', 64); openReplays(rv.mode === 'favs' ? 'recent' : 'favs'); return; }
    if (rv.mode === 'favs' && rep && !rv.onBack && (action === 'watchfav' || hit('KeyW'))) { watchFav(rep); return; }
    if (rv.mode === 'favs' && rep && !rv.onBack && (action === 'play' || fire)) {
      if (rep.kind === 'level') playFav(rep);
      else if (isReplayCode(rep.run)) openChallenge(rep.run, 'favs');
      else { sound.sfx('bolt'); beginRun(rep.code, [game.speed], null, '', rep.rules, null, rep.weights || null); }
      return;
    }
    if (action === 'back' || hit('Escape') || (fire && (rv.onBack || !rep))) { sound.sfx('back'); toTitle(true); }
    else if (action === 'import' || hit('KeyI')) {
      game.replayCode = { digits: Array(12).fill(' '), pos: 0, message: '' };
      game.state = 'replayCode';
    }
    else if (rep && (action === 'share' || hit('KeyS'))) {
      game.replayShare = { code: showReplayCode(rep.id), message: '', back: false };
      game.state = 'replayShare';
    }
    else if (rep && (action === 'watch' || fire || hit('KeyR'))) openChallenge(rep.id, 'replays');
  }

  addEventListener('paste', (event) => {
    const value = event.clipboardData.getData('text').trim();
    if (game.state === 'replayCode') {
      event.preventDefault();
      const digits = value.replace(/[\s-]/g, '');
      if (isReplayCode(digits)) { openChallenge(digits, 'replays'); return; }
      const replay = Runs.fromShare(value);
      if (replay) watchReplay(replay);
      else game.replayCode.message = 'INVALID REPLAY CODE';
    } else if (game.state === 'practice' && game.practiceMenu.edit) {
      event.preventDefault();
      const edit = game.practiceMenu.edit;
      edit.chars = [...value.toUpperCase().slice(0, 16).padEnd(16)];
      edit.pos = Math.min(15, value.length);
    }
  });

  function updateReplayShare() {
    const share = game.replayShare;
    if (hit('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight')) share.back = !share.back;
    if (hit('Escape') || clickRow() === 17 || (!click && share.back && input.start())) { game.state = 'replays'; return; }
    if (clickRow() !== 15 && (click || !input.start())) return;
    if (!navigator.clipboard) { share.message = 'WRITE DOWN THE CODE ABOVE'; return; }
    navigator.clipboard.writeText(share.code).then(
      () => { share.message = 'COPIED'; },
      () => { share.message = 'WRITE DOWN THE CODE ABOVE'; },
    );
  }

  // High scores: YOURS (this device), WORLD (all-time) and TODAY (the daily run).
  // With the world database on, only the world tables; this device's own table is
  // only for when it's off.
  const BOARDS = () => (Online.on ? ['world', 'daily', 'mine', 'endless-daily', 'endless'] : ['local']);
  const BOARD_NAMES = { local: 'YOURS', mine: 'MINE', world: 'WORLD', daily: 'DAILY', endless: 'CLIMB', 'endless-daily': 'ENDLESS' };
  const boardFor = (tab) => ({ world: 'all', daily: 'daily', endless: 'endless', 'endless-daily': 'endless-daily' }[tab] || 'all');
  const endlessTab = (tab) => tab === 'endless' || tab === 'endless-daily';
  const isDailyTab = (tab) => tab === 'daily' || tab === 'endless-daily';

  // fromMenu: picked from the title menu, so it stays until left, and the music
  // carries on when going back.
  function showScores(seconds, fromTitle, tab) {
    game.state = 'scores';
    game.timer = seconds;
    game.scoresFromTitle = fromTitle;
    game.scoresAfterGame = false;
    game.sb = { tab: tab || (Online.on ? 'world' : 'local'), sel: 0, rows: null, loading: false, error: false };
    // just made the table: start on the new entry
    if (game.sb.tab === 'local' && !fromTitle && game.entry && game.entry.newIndex >= 0) game.sb.sel = game.entry.newIndex;
    loadBoard();
  }

  const scoresTop = (sb) => (isDailyTab(sb.tab) ? 8 : 7);
  // A run code short enough for the table: daily runs show as DAILY and the date.
  const shortCode = (code) => (!code ? '' : code.startsWith('DAILY-') ? 'DLY' + code.slice(8).replace(/-/g, '') : code);

  function loadBoard() {
    const sb = game.sb;
    if (sb.tab === 'local') return;
    sb.rows = null; sb.loading = true; sb.error = false; sb.sel = 0;
    (sb.tab === 'mine' ? Online.mine(loadName(), 10) : Online.top(boardFor(sb.tab), Runs.dailyCode().slice(6), 10)).then(
      (rows) => { if (game.sb === sb) { sb.rows = rows || []; sb.loading = false; } },
      () => { if (game.sb === sb) { sb.loading = false; sb.error = true; } },
    );
  }

  function leaveScores() {
    toTitle(true);
  }

  function updateScores(dt) {
    const sb = game.sb;
    game.timer -= dt;
    if (game.scoresFromTitle) { if (game.timer <= 0 || anyPressed) leaveScores(); return; } // attract mode
    if (game.scoresAfterGame) {
      if (game.post && game.post.status === 'failed' && (hit('KeyR') || clickRow() === 21)) {
        sendRun(game.lastReplay);
        game.timer = 5;
        return;
      }
      if (((!game.post || game.post.status === 'sent') && game.timer <= 0) || hit('Escape', 'Space', 'Enter', 'PadStart', 'KeyZ', 'KeyX')) { game.scoresAfterGame = false; leaveScores(); }
      return;
    }
    if (anyPressed) game.timer = Math.max(game.timer, 30); // someone's looking: don't rush them
    if (game.timer <= 0 || hit('Escape')) { leaveScores(); return; }
    const boards = BOARDS();
    const move = (hit('ArrowRight', 'KeyD') ? 1 : 0) - (hit('ArrowLeft', 'KeyA') ? 1 : 0);
    if (move && boards.length > 1) {
      sb.tab = boards[(boards.indexOf(sb.tab) + move + boards.length) % boards.length];
      sound.sfx('climb', 64);
      loadBoard();
      return;
    }
    const rows = sb.tab === 'local' ? game.scores : sb.rows;
    // down past the last score reaches BACK; up comes back to the table
    const count = rows ? rows.length : 0;
    if (hit('ArrowDown', 'KeyS')) { if (sb.sel < count - 1) sb.sel++; else sb.onBack = true; sound.sfx('climb', 60); }
    if (hit('ArrowUp', 'KeyW')) { if (sb.onBack) sb.onBack = false; else if (sb.sel > 0) sb.sel--; sound.sfx('climb', 64); }
    if (sb.onBack && hit('Space', 'Enter', 'PadStart', 'KeyZ', 'KeyX')) { sound.sfx('back'); leaveScores(); return; }
    if (rows && rows.length) {
      // a click on a row picks it and watches it
      const r = clickRow(), k = sb.tab === 'local' ? (r - 6) / 2 : r - scoresTop(sb);
      if (click && Number.isInteger(k) && k >= 0 && k < rows.length) { sb.sel = k; pressed.Enter = true; }
      else if (click) delete pressed.Enter;
    }
    const row = rows && rows[sb.sel];
    // R: challenge this run (race it, with or without its ghost)
    if (row && hit('KeyR')) {
      if (isReplayCode(row.run)) { openChallenge(row.run, sb.tab); return; }
      const code = Runs.normaliseCode(row.code || ''); // an older score: just play its run
      if (code) { sound.sfx('bolt'); beginRun(code, row.speeds && row.speeds.length ? row.speeds : [game.speed], null); return; }
    }
    if (hit('Space', 'Enter', 'PadStart', 'KeyZ', 'KeyX')) {
      if (!row) { leaveScores(); return; }
      if (sb.tab === 'local') return;
      // a world score: its options (race it, ghost on or off, or watch it)
      if (isReplayCode(row.run)) openChallenge(row.run, sb.tab);
      else sound.sfx('warn');
    }
  }

  // A challenge: a run found by its replay code. Race it (the same run code at the
  // same speeds) with its ghost on or off, or watch it.
  function openChallenge(id, back) {
    game.state = 'challenge';
    game.lv = null;
    const ch = (game.ch = { id, status: 'loading', run: null, ghost: true, back: back || null });
    Online.fetchRun(id).then((run) => {
      if (game.ch !== ch) return;
      ch.run = run; ch.status = run ? 'ready' : 'missing';
      if (run && !run.track) ch.ghost = false; // runs with several players have no ghost
    }, () => { if (game.ch === ch) ch.status = 'error'; });
  }
  function leaveChallenge() {
    const back = game.ch && game.ch.back;
    game.ch = null;
    if (back === 'replays') openReplays();
    else if (back === 'favs') openReplays('favs');
    else if (back) showScores(30, false, back);
    else toTitle(true);
  }
  function updateChallenge() {
    const ch = game.ch;
    if (hit('Escape')) { leaveChallenge(); return; }
    if (ch.status !== 'ready') { if (ch.status !== 'loading' && hit('Space', 'Enter', 'PadStart')) leaveChallenge(); return; }
    const run = ch.run;
    if (ch.autoWatch) pressed.KeyW = true; // (a favourite: straight to watching)
    const row = clickRow();
    if (row === 15 && run.track) { ch.ghost = !ch.ghost; sound.sfx('climb', ch.ghost ? 67 : 60); delete pressed.Enter; }
    if (hit('ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD', 'KeyG') && run.track) { ch.ghost = !ch.ghost; sound.sfx('climb', ch.ghost ? 67 : 60); }
    const CHOICES = ['race', 'watch', 'back'];
    ch.sel = ch.sel || 'race';
    if (hit('ArrowDown', 'KeyS')) { ch.sel = CHOICES[Math.min(2, CHOICES.indexOf(ch.sel) + 1)]; sound.sfx('climb', 60); }
    if (hit('ArrowUp')) { ch.sel = CHOICES[Math.max(0, CHOICES.indexOf(ch.sel) - 1)]; sound.sfx('climb', 64); }
    const r = clickRow();
    if (click && r >= 18 && r <= 20) { ch.sel = CHOICES[r - 18]; pressed.Enter = true; }
    const fire = hit('Space', 'Enter', 'PadStart', 'KeyZ', 'KeyX');
    if (fire && ch.sel === 'back') { sound.sfx('back'); leaveChallenge(); return; }
    if (hit('KeyW') || (fire && ch.sel === 'watch')) { watchReplay({ code: run.code, speeds: run.speeds, frames: run.replay, name: run.name, score: run.score, level: run.level, target: run.target || 0, mode: run.mode || '', rules: run.rules || 1, weights: run.weights || null, skipTo: ch.skipTo || 0 }, null); return; }
    if (fire) {
      const code = Runs.normaliseCode(run.code);
      if (!code) { sound.sfx('warn'); return; }
      sound.sfx('bolt');
      beginRun(code, run.speeds, null, run.mode, run.rules || 1, null, run.weights || null); // the rules (and weights) that run was played under
      game.ghost = game.startGhost = ch.ghost ? makeGhost(run.track, run.score, run.name) : null;
      game.ch = null;
    }
  }
  function drawChallenge() {
    const ch = game.ch;
    centre('CHALLENGE', 1, K.YELLOW, 2);
    centre('REPLAY ' + showReplayCode(ch.id), 5, K.WHITE);
    if (ch.status === 'loading') { centre('LOOKING IT UP...', 10, K.GREY); return; }
    if (ch.status !== 'ready') {
      centre(ch.status === 'missing' ? 'NO RUN HAS THAT CODE' : "COULDN'T REACH THE WORLD DATABASE", 10, K.LRED);
      if (!Online.on) centre('(THE WORLD DATABASE IS NOT SWITCHED ON)', 12, K.GREY);
      centre('FIRE OR ESC: BACK', 23, K.GREY);
      return;
    }
    const run = ch.run;
    centre(run.name + '  ' + pad(run.score, 6) + (run.mode === 'lava' ? '  FLOORS ' + pad(run.level, 3) : '  LEVEL ' + pad(run.level, 2)), 8, K.CYAN);
    centre('RUN ' + shortCode(run.code) + '  SPEED ' + run.speeds.join(','), 10, K.LBLUE);
    const blink = Math.floor(game.time * 3) % 2 === 0;
    if (run.track) centre('GHOST:  ' + (ch.ghost ? '>ON<   OFF ' : ' ON   >OFF<'), 15, blink ? K.YELLOW : K.WHITE);
    else centre('NO GHOST FOR THIS RUN', 15, K.GREY);
    ['RACE IT', 'WATCH IT', 'BACK'].forEach((label, i) => {
      const on = (ch.sel || 'race') === ['race', 'watch', 'back'][i];
      textAt(label, 16, 18 + i, on ? K.YELLOW : K.LBLUE);
      if (on) ctx.drawImage(sprite('arrow', C64_CYCLE[Math.floor(game.time * 30) % C64_CYCLE.length], SHARED.bolt), OX + 13 * 8, OY + (18 + i) * 8 + 1);
    });
    centre('UP/DOWN: CHOOSE  FIRE: PICK', 22, K.GREY);
    if (run.track) centre('LEFT/RIGHT: GHOST ON/OFF', 23, K.GREY);
  }

  // The world's best score, for the title (one small read each time it's shown).
  // The score to beat to make the world's top 10 (today's, on a daily run): fetched
  // as a run starts, so game over knows whether to ask for initials.
  function fetchWorldCut(daily, lava) {
    game.worldCut = 0;
    if (!Online.on) return;
    Online.top(lava ? (daily ? 'endless-daily' : 'endless') : daily ? 'daily' : 'all', Runs.dailyCode().slice(6), 10).then((rows) => {
      if (rows) game.worldCut = rows.length < 10 ? 0 : rows[rows.length - 1].score;
    }, () => {});
  }

  function fetchWorldBest() {
    if (!Online.on) return;
    Online.top('all', '', 1).then((rows) => {
      const top = rows && rows[0];
      if (!top) return;
      // someone else has set a new world best since we last looked: announce it
      let seen = 0;
      try { seen = Number(localStorage.getItem('botman.seenBest')) || 0; } catch (e) { /* storage unavailable */ }
      if (top.score > seen && seen > 0 && top.name !== loadName()) { game.bestNews = { name: top.name, score: top.score, at: game.time }; sound.sfx('power'); }
      try { localStorage.setItem('botman.seenBest', String(top.score)); } catch (e) { /* storage unavailable */ }
      game.worldBest = top;
    }, () => {});
    const today = Runs.dailyCode().slice(6);
    Online.top('daily', today, 1).then((rows) => { game.dailyBest = (rows && rows[0]) || null; }, () => {});
    Online.top('endless-daily', today, 1).then((rows) => { game.endlessBest = (rows && rows[0]) || null; }, () => {});
  }

  function toTitle(keepMusic) {
    fetchWorldBest();
    game.state = 'title';
    game.lv = null;
    game.titleIdle = 0;
    const saved = loadMenu();
    game.menu = { step: 'mode', value: 1, players: saved.players, cur: 0, speeds: saved.speeds.slice(), run: null };
    if (!keepMusic) playNextTune();
  }

  // The title asks one short question at a time: PLAY, REPLAYS or HIGH SCORES;
  // then NORMAL or ENDLESS; then which run. A saved run shows as a banner.
  const MENU = {
    mode: ['PLAY', 'REPLAYS', 'HIGH SCORES', 'PRACTICE', 'PATCH NOTES'],
    play: ['NORMAL', 'ENDLESS', 'BACK'],
    which: ['RANDOM RUN', 'DAILY RUN', 'ENTER A RUN CODE', 'BACK'],
  };
  const MENU_ROW = 17;
  const SPEED_BACK_ROW = 22;
  const CONTINUE_ROW = 23;
  const menuBack = { play: 'mode', which: 'play', code: 'which', players: 'which', speed: 'which' };

  // Back to the power-on screen, as if the machine had been switched off and on:
  // a moment of black, then the blue screen and LOAD"*",8,1 again.
  const PRACTICE_NAMES = { bridge: 'BRIDGE SHIFT', lifts: 'TRANSFER SHIFT', stones: 'UNDER COVER', offset: 'OFFSET TOWERS', swings: 'SWINGING ROPES' };
  const PRACTICE_ROWS = [6, 8, 10, 12, 14, 17, 19, 21];
  const SEED_CHARS = ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-';

  const NOTES = [
    { title: 'RULES 15', lines: [
      'BULLETS AND BOULDERS KEEP RAMPING.',
      'WALLS OR TUNNELS: WATCH THE EDGES.',
      'BRIDGE PUZZLES: SEVERAL SWITCHES.',
      'NEW: LAVA PITS, LIVE GIRDERS, GAS,',
      'HANDS, DRONES, TURRETS, MAGNETS.',
      'BEAT PAR OR BOLT STEALERS COME.',
      'ONE OF EACH UPGRADE ON A BOT; SPARES',
      'WAIT IN THE BOT BAY. ROTOR: 3 GLIDES.',
      'F: FAVOURITE A LEVEL OR A RUN.',
      'PAUSE: END RUN AND SCORE IT.',
    ] },
    { title: 'RULES 14', lines: [
      'EVERY RUN SHUFFLES THE STYLES.',
      'BRIDGES, LIFTS, SHELTERS AND',
      'SWITCHBACKS ARE NEW EVERY TIME.',
      'NO TWO RUNS CLIMB ALIKE!',
      'A SHIELD STOPS ANY HAZARD.',
      'UPGRADES ARE LOST WITH THE BOT.',
      'A SALVAGED LIFE GIVES 30 BOLTS.',
    ] },
    { title: 'RULES 13', lines: [
      'SWINGING ROPES SPAN WIDE GAPS.',
      'JUMP INTO A ROPE TO GRAB IT.',
      'PRESS JUMP TO LET GO AND FLY.',
      'TIME IT WITH THE SWING!',
    ] },
    { title: 'RULES 12', lines: [
      'LIFTS DOCK AT PLATFORM LANDINGS.',
      'WATCH FOR THE FALL WARNING!',
      'LONG FALLS TUMBLE BEFORE IMPACT.',
      'SEE BOTH BOTS DURING REPAIRS.',
    ] },
    { title: 'RULES 11', lines: [
      'CROUCH AND PRESS JUMP TO CALL.',
      'PICK REPAIR OR CANCEL IN THE CALL.',
      'ONLY FALL TUMBLES CAN BE CAUGHT.',
      'MORE ROOM AROUND CRAWLER PATROLS.',
    ] },
    { title: 'RULES 10', lines: [
      'FEWER BULLETS CAN SHARE A SCREEN.',
      'BULLETS FLASH BEFORE THEY FIRE.',
      'LONGER BREAKS BETWEEN BULLETS.',
      'HOLD UP TO CATCH A LADDER OR ROPE.',
      'HARD LANDINGS CAN BEND YOUR LEGS.',
      'HOLD UP ON SOLID GROUND TO REPAIR.',
      'REPAIR COSTS 10 BOLTS.',
      '30 BANKED BOLTS BUILD AN EXTRA LIFE.',
      'UPGRADES AFTER EACH BONUS STAGE.',
      'LIVES CAN BE SALVAGED AT THE STORE.',
    ] },
    { title: 'RULES 9', lines: [
      'BOULDERS BOUNCE ON THE GIRDERS.',
      'PRACTICE AND NOTES USE THE C64 MENUS.',
      'SHORTER BULLET TRAILS.',
      'LAST-LIFE ZOOM WORKS IN THE BLACK HOLE.',
    ] },
    { title: 'RULES 8', lines: [
      'PRACTICE ANY STYLE OR ENDLESS HAZARD.',
      'TRANSFER SHIFT AND UNDER COVER.',
      'SWITCHBACK AND OFFSET TOWERS.',
      'NORMAL RUNS PACE THEIR CHALLENGES.',
      'PICKUP ORDERS CHECKED BY THE GENERATOR.',
    ] },
    { title: 'RULES 7', lines: [
      'BRIDGE SHIFT: THE CYAN BOLT BUILDS.',
      'THE CREW CHEERS, SORTS AND REBUILDS.',
      'SEE THE NURSERY AND BOLT STORE.',
    ] },
    { title: 'RULES 6', lines: [
      'EACH ENDLESS HAZARD HAS ITS OWN DEATH.',
      'IN HELL, THE GROUND CARRIES BOTMAN.',
      'WATCH OUT FOR THE HANDS.',
    ] },
  ];

  function openPractice(message = 'ONE LEVEL   SCORES STAY HERE') {
    const p = game.practiceMenu || (game.practiceMenu = {
      mode: 0, style: 0, hazard: 0, seed: Runs.newCode(), level: 8,
      speed: game.menu.speeds[0] || 4,
    });
    Object.assign(p, { sel: 0, edit: null, picker: null, number: '', message });
    game.state = 'practice';
  }

  function finishPractice(message) {
    if (game.practice && game.practice.fav) { game.practice = null; game.paused = false; toTitle(); openReplays('favs'); return; }
    game.practice = null;
    game.paused = false;
    toTitle();
    game.menu.value = 4;
    openPractice(message);
  }

  function startPractice(p) {
    const code = Runs.normaliseCode(p.seed);
    const number = /^\d{1,10}$/.test(p.seed) ? Number(p.seed) : NaN;
    if (!code && !(number <= 0xffffffff)) { p.message = 'BAD SEED. PICK A CODE OR 32-BIT NUMBER.'; p.sel = 2; return; }
    const endless = !!p.mode;
    const seed = code ? Runs.levelSeed(Runs.runSeed(code), endless ? 1000 + p.level : p.level) : number;
    const practice = {
      level: p.level, seed, label: p.seed, style: endless ? undefined : Level.PRACTICE_STYLES[p.style],
      hazard: endless ? HAZARDS[p.hazard] : null,
    };
    beginRun(code || String(number), [p.speed], null, endless ? 'lava' : '', Level.RULES, practice);
  }

  function practiceChoices(p, field) {
    if (field === 'mode') return ['NORMAL LEVEL', 'ENDLESS HAZARD'];
    if (field === 'hazard') return HAZARDS.map((h) => h.name);
    return Level.PRACTICE_STYLES.map((style) => PRACTICE_NAMES[style] || style.toUpperCase());
  }

  function updatePractice() {
    const p = game.practiceMenu, row = clickRow();
    const fire = !click && hit('Space', 'Enter', 'PadStart', 'KeyZ', 'KeyX');
    const back = hit('Escape');
    const direction = Number(hit('ArrowRight')) - Number(hit('ArrowLeft'));
    const vertical = Number(hit('ArrowDown')) - Number(hit('ArrowUp'));
    if (p.edit) {
      const e = p.edit;
      if (back || row === 18) { p.edit = null; return; }
      if (row === 10 && click.x >= 96 && click.x < 224) e.pos = Math.floor(click.x / 8) - 12;
      e.pos = Math.max(0, Math.min(15, e.pos + direction));
      const step = vertical || (row === 8 ? 1 : row === 12 ? -1 : 0);
      if (step) e.chars[e.pos] = SEED_CHARS[(SEED_CHARS.indexOf(e.chars[e.pos]) + step + SEED_CHARS.length) % SEED_CHARS.length];
      if (hit('Backspace')) { e.pos = Math.max(0, e.pos - 1); e.chars[e.pos] = ' '; }
      for (const key of Object.keys(pressed)) {
        const char = /^(?:Key|Digit|Numpad)([A-Z0-9])$/.exec(key)?.[1] || (key === 'Minus' ? '-' : '');
        if (char) { e.chars[e.pos] = char; e.pos = Math.min(15, e.pos + 1); }
      }
      if ((!click && hit('Enter', 'Space', 'PadStart')) || row === 16) {
        const value = e.chars.join('').trim();
        if (value) p.seed = value;
        p.edit = null;
        p.message = 'ONE LEVEL   SCORES STAY HERE';
      }
      return;
    }
    if (p.picker) {
      const picker = p.picker, choices = practiceChoices(p, picker.field);
      if (back || row === 22) { p.picker = null; return; }
      picker.index = (picker.index + (vertical || direction) + choices.length) % choices.length;
      if (row >= 5 && row < 5 + choices.length) picker.index = row - 5;
      else if (!fire) return;
      p[picker.field] = picker.index;
      p.picker = null;
      sound.sfx('bolt');
      return;
    }
    if (back) { game.state = 'title'; return; }
    const clicked = PRACTICE_ROWS.indexOf(row);
    const previous = p.sel;
    if (clicked >= 0) p.sel = clicked;
    else if (vertical) p.sel = (p.sel + vertical + PRACTICE_ROWS.length) % PRACTICE_ROWS.length;
    if (p.sel !== previous) p.number = '';
    if (p.sel === 3 || p.sel === 4) {
      const field = p.sel === 3 ? 'level' : 'speed', max = p.sel === 3 ? 9999 : 8;
      const delta = direction || (clicked >= 0 && click.x >= 136 ? (click.x < 168 ? -1 : 1) : 0);
      if (delta) { p[field] = Math.max(1, Math.min(max, p[field] + delta)); p.number = ''; }
      for (const key of Object.keys(pressed)) {
        const digit = /^(?:Digit|Numpad)([0-9])$/.exec(key)?.[1];
        if (digit === undefined) continue;
        const value = p.number + digit;
        p.number = Number(value) <= max && value.length <= String(max).length ? value : digit;
        if (Number(p.number) >= 1 && Number(p.number) <= max) p[field] = Number(p.number);
      }
      return;
    }
    if (p.sel < 2) {
      const field = p.sel === 0 ? 'mode' : p.mode ? 'hazard' : 'style';
      const count = practiceChoices(p, field).length;
      if (direction) p[field] = (p[field] + direction + count) % count;
      if (fire || clicked >= 0) p.picker = { field, index: p[field] };
    } else if (fire || clicked >= 0) {
      if (p.sel === 2) p.edit = { chars: Array(16).fill(' '), pos: 0 };
      if (p.sel === 5) { p.seed = Runs.newCode(); p.message = 'NEW SEED READY'; }
      if (p.sel === 6) startPractice(p);
      if (p.sel === 7) game.state = 'title';
    }
  }

  function openPatchNotes(back) {
    game.notes = { page: 0, sel: 0, back };
    game.state = 'notes';
  }

  function updatePatchNotes() {
    const n = game.notes, row = clickRow();
    const back = () => {
      if (n.back !== 'title') sound.stop();
      game.state = n.back;
    };
    if (hit('Escape') || row === 22) { back(); return; }
    const delta = Number(hit('ArrowRight')) - Number(hit('ArrowLeft'));
    const vertical = Number(hit('ArrowDown')) - Number(hit('ArrowUp'));
    n.sel = (n.sel + vertical + 3) % 3;
    const fire = !click && input.start();
    if (row === 20 || (fire && n.sel === 1)) {
      window.open('https://github.com/wiegerthefarmer/botman-infinate/issues', '_blank', 'noopener,noreferrer');
      return;
    }
    if (fire && n.sel === 2) { back(); return; }
    const pageStep = delta || (row === 18 ? (click.x < SCREEN_W / 2 ? -1 : 1) : fire ? 1 : 0);
    if (pageStep) n.page = (n.page + pageStep + NOTES.length) % NOTES.length;
  }

  function resetC64() {
    sound.stop();
    game.state = 'power';
    game.lv = null;
    game.powerT = -0.5;
    game.powerGo = undefined;
  }

  // Typing a replay code: twelve digits.
  function updateReplayCodeEntry() {
    const ce = game.replayCode, row = clickRow();
    if (hit('Escape') || row === 18) { game.state = 'replays'; return; }
    if (row === 10) {
      const i = Math.floor(click.x / 8) - 13;
      const pos = i - Math.floor(i / 5);
      if (pos >= 0 && pos < 12) ce.pos = pos;
    }
    if (hit('ArrowUp', 'ArrowDown') || row === 8 || row === 12) {
      const d = ce.digits[ce.pos] === ' ' ? 0 : Number(ce.digits[ce.pos]);
      ce.digits[ce.pos] = String((d + (hit('ArrowUp') || row === 8 ? 1 : 9)) % 10);
      sound.sfx('climb', 64);
    }
    if (hit('ArrowRight') && ce.pos < 11) ce.pos++;
    if (hit('ArrowLeft', 'Backspace') && ce.pos > 0) { ce.pos--; if (hit('Backspace')) ce.digits[ce.pos] = ' '; }
    for (const code in pressed) {
      const k = /^(?:Digit|Numpad)([0-9])$/.exec(code);
      if (!k) continue;
      ce.digits[ce.pos] = k[1];
      sound.sfx('climb', 67);
      if (ce.pos < 11) ce.pos++;
    }
    if ((!click && hit('Space', 'Enter', 'PadStart')) || row === 16) {
      const id = ce.digits.join('');
      if (isReplayCode(id)) { sound.sfx('bolt'); openChallenge(id, 'replays'); }
      else if (ce.pos < 11) ce.pos++;
      else { ce.message = 'ENTER ALL 12 DIGITS'; sound.sfx('warn'); }
    }
  }

  // Typing a run code: letters and digits, or up/down to pick and left/right to move.
  function updateCodeEntry(m) {
    const ce = m.code;
    const CH = Runs.ALPHABET;
    if (hit('ArrowUp') || hit('ArrowDown')) {
      const i = CH.indexOf(ce.letters[ce.pos]);
      ce.letters[ce.pos] = CH[(i + (hit('ArrowUp') ? 1 : -1) + CH.length) % CH.length];
      sound.sfx('climb', 64);
    }
    if (hit('ArrowRight') && ce.pos < 7) ce.pos++;
    if (hit('ArrowLeft', 'Backspace') && ce.pos > 0) { ce.pos--; if (hit('Backspace')) ce.letters[ce.pos] = ' '; }
    for (const code in pressed) {
      const k = /^Key([A-Z])$|^Digit([0-9])$/.exec(code);
      const ch = k && (k[1] || k[2]);
      if (!ch || !CH.includes(ch)) continue;
      ce.letters[ce.pos] = ch;
      sound.sfx('climb', 67);
      if (ce.pos < 7) ce.pos++;
    }
    if (hit('Space', 'Enter', 'PadStart')) {
      if (ce.letters.every((c) => c === ' ')) { menuGoBack(m); return; } // nothing typed: back
      const run = Runs.normaliseCode(ce.letters.join(''));
      if (run) { m.run = run; sound.sfx('bolt'); afterRunPicked(m); }
      else if (ce.pos < 7) ce.pos++;
      else sound.sfx('warn');
    }
  }

  function afterRunPicked(m) {
    // one player on every run: straight to the speed question
    m.players = 1; m.step = 'speed'; m.cur = 0; m.value = m.speeds[0];
  }

  // One question back: Esc, or BACK picked with the stick and fire.
  function menuGoBack(m) {
    m.step = m.lava && m.step === 'speed' ? 'play' : menuBack[m.step] || 'mode';
    if (m.step === 'play' || m.step === 'mode') m.run = null;
    m.value = m.step === 'which' ? 2 : 1; m.onBack = false;
    sound.sfx('back');
  }

  // Title-screen questions, answered with a number key, or with left/right and fire.
  function updateMenu() {
    const m = game.menu;
    if (m.step === 'mode' && (game.paused || hit('Escape', 'KeyP'))) {
      if (!game.paused) { game.paused = true; game.pauseSel = 0; sound.sfx('pauseOn'); return; }
      if (hit('Escape', 'KeyP')) { game.paused = false; sound.sfx('pauseOff'); return; }
      updatePauseMenu(); return;
    }
    if (m.step !== 'mode' && hit('Escape')) { menuGoBack(m); return; }
    if (m.step === 'code') { updateCodeEntry(m); return; }
    if (m.step === 'mode' && loadSaved() && (hit('KeyC') || (click && clickRow() === CONTINUE_ROW))) { delete pressed.Enter; continueRun(loadSaved()); return; }
    const items = MENU[m.step];
    if (items) {
      let pick = 0;
      for (let n = 1; n <= items.length; n++) if (hit('Digit' + n, 'Numpad' + n)) pick = n;
      const row = clickRow();
      if (row >= MENU_ROW && row < MENU_ROW + items.length) { pick = row - MENU_ROW + 1; m.value = pick; delete pressed.Enter; }
      if (hit('ArrowUp', 'KeyW', 'ArrowLeft', 'KeyA')) { m.value = Math.max(1, m.value - 1); sound.sfx('climb', 60 + m.value); }
      if (hit('ArrowDown', 'KeyS', 'ArrowRight', 'KeyD')) { m.value = Math.min(items.length, m.value + 1); sound.sfx('climb', 60 + m.value); }
      if (!pick && hit('Space', 'Enter', 'PadStart', 'KeyZ', 'KeyX')) pick = m.value;
      if (!pick) return;
      if (items[pick - 1] === 'BACK') { menuGoBack(m); return; }
      sound.sfx('bolt');
      if (m.step === 'mode') {
        if (pick === 1) { m.step = 'play'; m.value = m.lava ? 2 : 1; }
        if (pick === 2) openReplays();
        if (pick === 3) showScores(Infinity, false, Online.on ? 'world' : 'local');
        if (pick === 4) openPractice();
        if (pick === 5) openPatchNotes('title');
        return;
      }
      // endless is always today's tower: the same climb for everyone, one table a day
      if (m.step === 'play') {
        m.lava = pick === 2;
        if (m.lava) { m.run = Runs.dailyCode(); afterRunPicked(m); } else { m.step = 'which'; m.value = 2; }
        return;
      }
      // which run: then the speed
      if (pick === 3) { m.step = 'code'; m.code = { letters: Array(8).fill(' '), pos: 0 }; return; }
      m.run = pick === 2 ? Runs.dailyCode() : Runs.newCode();
      afterRunPicked(m);
      return;
    }
    const max = m.step === 'players' ? 4 : 8;
    let pick = 0;
    for (let n = 1; n <= max; n++) if (hit('Digit' + n, 'Numpad' + n)) pick = n;
    // down moves to BACK under the question, up comes back to it
    if (click && clickRow() === SPEED_BACK_ROW) { delete pressed.Enter; menuGoBack(m); return; }
    if (hit('ArrowDown', 'KeyS') && !m.onBack) { m.onBack = true; sound.sfx('climb', 58); }
    if (hit('ArrowUp', 'KeyW') && m.onBack) { m.onBack = false; sound.sfx('climb', 64); }
    if (!m.onBack) {
      if (hit('ArrowLeft', 'KeyA')) { m.value = Math.max(1, m.value - 1); sound.sfx('climb', 60 + m.value); }
      if (hit('ArrowRight', 'KeyD')) { m.value = Math.min(max, m.value + 1); sound.sfx('climb', 60 + m.value); }
    }
    if (!pick && hit('Space', 'Enter', 'PadStart', 'KeyZ', 'KeyX')) { if (m.onBack) { menuGoBack(m); return; } pick = m.value; }
    if (!pick) return;
    sound.sfx('bolt');
    if (m.step === 'players') {
      m.players = pick; m.step = 'speed'; m.cur = 0; m.value = m.speeds[0];
    } else {
      m.speeds[m.cur] = pick;
      if (++m.cur < m.players) { m.value = m.speeds[m.cur]; return; }
      game.speed = m.speeds[0]; saveSpeed(); saveMenu();
      newGame();
    }
  }

  function solidAt(c, r) {
    return r >= 0 && r < H && c >= 0 && c < W && game.lv.solid[r][c];
  }

  const env = {
    TILE, W, H, bottom: FLOORS[0],
    solid: solidAt,
    get ladders() { return game.lifts && game.lifts.length ? game.lv.ladders.concat(game.lifts) : game.lv.ladders; },
    get speed() { return game.speed; },
    get rules() { return game.run ? game.run.rules : Level.RULES; },
    get bonus() { return !!game.bonusStage; },
    get jumpBoots() { return game.upgrades?.boots || 0; },
    // rules 15: a rotor is so many glides, all at the first level's speed
    get rotorLevel() { return game.run?.rules >= 15 ? (game.upgrades?.rotor > 0 ? 1 : 0) : game.upgrades?.rotor || 0; },
    // rules 15: a walled level's edges stop the robot (otherwise they wrap round)
    get walls() { return !!(game.lv && game.lv.walls && !game.endless); },
    get swings() { return game.swings && game.swings.length ? game.swings : null; },
    get swingClock() { return game.swingClock || 0; },
    get swingRate() { return 4 / game.speed; },
    // rules 6: hell's rising ground can be stood on (only its hands kill)
    get ground() { return walkableHell() ? Math.round(game.endless.lavaY) : undefined; },
  };

  // Enemies run at the same pace as the player: speed 4 is the reference.
  const pace = () => 4 / game.speed;
  // Sparks line up with the player within these distances of the body's centre,
  // and a shot along a row flies this far above the feet: low enough that a jump
  // lifts the whole body clear of it.
  const SPARK_ROW = 7, SPARK_COL = 5, SPARK_LEGS = 4;
  // The least time a shot may take to reach the player: a moment to notice, plus a
  // few of the player's own steps (so the slower the game, the more time).
  const fairTime = () => (game.run.rules >= 2 ? 0.35 + 5 * (game.speed / Player.FPS) : 0.25 + 4 * (game.speed / Player.FPS));

  function die() {
    if (game.state !== 'play') return;
    if (Player.kill(player, 'shot')) startDying();
  }

  // Rules 14: a shield charge stops any hazard (bullets, crawlers, stones), and
  // the robot then has a moment, flickering, to get clear. `spent` takes away
  // what hit it. (Before rules 14 only bullets met the shield.)
  const SHIELD_GRACE = 1.5;
  function hazardHit(spent) {
    if (game.run.rules < 14) { die(); return; }
    if (game.state !== 'play' || game.shieldGrace > 0) return;
    if (game.upgrades?.shields > 0 && Player.alive(player)) {
      game.upgrades.shields--;
      game.shieldGrace = SHIELD_GRACE;
      sound.sfx('power');
      burst(player.x, player.y - 6, [K.LBLUE, K.CYAN, K.WHITE], 10);
      if (spent) spent();
      return;
    }
    die();
  }

  // Rules 14: upgrades are fitted to the bot, so they go with it when it's lost.
  // Rules 15: spares bought at the store wait in the Bot Bay, and the next bot
  // goes up wearing one of each there is (a shield, boots, a rotor's 3 glides).
  const ROTOR_GLIDES = 3, MAX_SPARE = 3;
  function loseKit() {
    if (game.run.rules < 14 || !game.upgrades) return;
    Object.assign(game.upgrades, { shields: 0, boots: 0, rotor: 0 });
    if (game.run.rules >= 15) fitSpares();
  }
  function fitSpares() {
    const u = game.upgrades, spare = u.spare || (u.spare = { shields: 0, boots: 0, rotors: 0 });
    if (!u.shields && spare.shields > 0) { spare.shields--; u.shields = 1; }
    if (!u.boots && spare.boots > 0) { spare.boots--; u.boots = 1; }
    if (!u.rotor && spare.rotors > 0) { spare.rotors--; u.rotor = ROTOR_GLIDES; }
  }

  // Taken by the endless hazard: every life gone, and a death of its own for each
  // hazard (drawn by drawHazardDeath), the view closing in on it.
  function hazardDeath(e) {
    const p = player;
    let hx = p.x;
    if (e.hazard.id === 'hell') for (let i = 0; i < HANDS; i++) { const h = handReach(i); if (h.reach > 4 && Math.abs(p.x - h.x) <= 5) hx = h.x; }
    game.hazardDeath = { kind: e.hazard.id, t: 0, x: p.x, y: p.y, hx, flip: p.face < 0 };
    p.state = 'dead'; p.lieStep = 0; p.lieFrame = 0; p.ladder = null;
    game.lives = 0;
    startDying();
    sound.song('death');
  }

  function startDying() {
    game.state = 'dying';
    game.deathAt = game.time; // (the Bot Bay sends the next bot up from here)
    game.timer = 30; // safety net; normally the death animation ends it
    sound.sfx('boing');
    // the last life: the view closes in on the robot as it goes (it's a big deal)
    game.zoom = game.lives <= 0 && !game.bonusStage && !(game.replay && game.replay.resume) ? { t: 0 } : null;
  }

  // Down a ladder: one glide from high at the top of the ladder to low at the bottom.
  // Each step restarts it at the pitch for that height, sliding on toward the next
  // step's pitch, so a steady descent sounds continuous and stops when the robot does.
  const LADDER_HI = 0x2c00, LADDER_LO = 0x0c00;
  function ladderSlide() {
    const l = player.ladder, top = l.top * TILE, span = Math.max(TILE, l.bottom * TILE - top);
    const perPx = (LADDER_HI - LADDER_LO) / span;
    const freq = LADDER_HI - (player.y - top) * perPx;
    sound.sfx('ladderSlide', undefined, { freq, fslide: -perPx * Player.CLIMB_Y / game.speed, len: game.speed + 1 });
  }

  // The plummet's whistle: its pitch starts from the robot's height and falls as it does.
  function whistle() {
    const perPx = 9024 / 160;                              // measured: top of screen to bottom
    const halfStep = Math.max(1, Math.round(game.speed / 2));
    const freq = Math.max(1200, 11520 - (player.y - 32) * perPx);
    sound.sfx('whistle', 0, { freq, fslide: -perPx * (Player.FALL_Y / halfStep) });
  }

  // Some bolts are booby-trapped (a girder drops away) or build a bridge.
  function triggerEffects(boltIndex, show) {
    for (const e of game.lv.effects || []) {
      if (e.bolt !== boltIndex) continue;
      // (endless: the row may still be above the screen)
      const rows = game.endless ? { [e.row]: e.row >= 0 ? game.lv.solid[e.row] : game.endless.above[-1 - e.row] } : game.lv.solid;
      if (!rows[e.row]) continue;
      Level.applyEffect(rows, e);
      if (!show) continue;
      const g = game.scheme.girder;
      for (let x = e.from; x <= e.to; x++) burst(x * TILE + 4, e.row * TILE + 2, e.type === 'bridge' ? [K.WHITE, g[2]] : [g[0], g[1], g[2]], 6);
      sound.sfx(e.type === 'bridge' ? 'power' : 'crumble');
    }
  }

  function burst(x, y, colours, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 20 + Math.random() * 70;
      game.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 30, life: 0.6 + Math.random() * 0.5, c: colours[i % colours.length] });
    }
  }

  // ---------- update ----------
  function liveInput() {
    return {
      left: input.left(), right: input.right(), up: input.up(), down: input.down(),
      fire: input.fire(), firePressed: input.firePressed(), tapX: input.tapX(), tapY: input.tapY(),
    };
  }

  function updatePlayer(inp) {
    game.fallForecast = null;
    for (const e of Player.update(player, inp, env)) {
      if (e === 'step') { if (++player.stepCount % 2 === 0) sound.sfx('step'); }
      else if (e === 'climb' && player.climbDown && player.ladder && !player.ladder.lift) ladderSlide();
      else if (e === 'climb') { player.climbNote ^= 1; sound.sfx('climb', player.climbNote ? 67 : 72); }
      else if (e === 'jump') sound.sfx('jump');
      else if (e === 'land' || e === 'crouch') sound.sfx('land');
      else if (e === 'catch') sound.sfx('land');
      else if (e === 'rope') { player.climbNote ^= 1; sound.sfx('climb', player.climbNote ? 64 : 69); }
      else if (e === 'pole') {
        const l = player.ladder, halfStep = Math.max(1, Math.round(game.speed / 2));
        const frames = l ? ((l.bottom * TILE - player.y) / Player.FALL_Y) * halfStep : 30;
        sound.sfx('slide', undefined, { len: Math.max(8, frames) });
      }
      else if (e === 'injured') { game.shake = 0.25; sound.sfx('clang'); }
      else if (e === 'rescued') {
        game.state = 'play'; game.zoom = null;
        sound.silence(); sound.sfx('land');
      }
      else if (e === 'died' && game.state === 'play') startDying();
      else if (e === 'dazed') sound.song('death');
      else if (e === 'bounce') { sound.sfx('boing'); sound.sfx('crash'); sound.sfx('clang'); game.shake = 0.25; }
      else if (e === 'plunge') whistle();
      else if (e === 'clank') sound.sfx('clank');
      else if (e === 'power') sound.sfx('power');
      else if (e === 'done') game.timer = MARCH_TAIL; // the march finishes before anything else happens
    }
    // rules 15: a glide is used up when it ends (let go of jump, or landed)
    if (game.run.rules >= 15 && game.upgrades) {
      if (player.rotor) game.gliding = true;
      else if (game.gliding) {
        game.gliding = false;
        game.upgrades.rotor = Math.max(0, game.upgrades.rotor - 1);
        if (!game.upgrades.rotor) sound.sfx('warn'); // folded away for good
      }
    }
    // rules 12: will this fall or jump end in a hard landing or a tumble? (drawn as a "!")
    if (game.run.rules >= 12 && game.state === 'play') {
      const f = Player.forecast(player, env);
      game.fallForecast = f === 'injured' || f === 'tumble' ? f : null;
    }
  }

  function overlapsPlayer(x, y, hw, hh) {
    if (!Player.alive(player)) return false;
    const h = Player.height(player); // lying flat, the robot is only two pixels high
    return Math.abs(x - player.x) < hw + PW / 2 - 1 && Math.abs(y - (player.y - h / 2)) < hh + h / 2 - 1;
  }

  // Rules 10 rewards collected bolts. Older runs keep the score threshold.
  const LIFE_POINTS = 3000, LIFE_BOLTS = 30, LEVEL_LIFE = 5, MAX_LIVES = 6;
  const BOT_POINTS = 1000; // rules 12: a bot built with the Bot Bay full
  function giveLife() {
    if (game.lives >= MAX_LIVES) return;
    game.lives += 1;
    game.lifeFlash = 3; // EXTRA LIFE! in the HUD, and nothing more
    sound.sfx('oneup'); // a soft little rising chime
  }
  // Rules 13: whenever the bank holds a whole bot's worth of bolts outside a pickup
  // (after salvaging a life at the store), the bot is finished and shipped at once,
  // with the same factory animation: a life if there's room, otherwise points.
  function settleBank() {
    while (game.crewBolts >= LIFE_BOLTS) {
      game.crewBolts -= LIFE_BOLTS;
      const built = game.lives < MAX_LIVES ? 'life' : 'points';
      if (built === 'life') giveLife();
      else { game.pointsFlash = 3; addScore(BOT_POINTS); sound.sfx('oneup'); }
      // as if its last part had just reached the press
      game.crewTransfers.push({ time: game.time - 1.3, built });
    }
  }

  // The score to beat on this run code: fixed when the run began (from the record,
  // or the replay being watched), 0 when there was none.
  const runTarget = () => (game.record ? game.record.target || 0 : game.replay ? game.replay.rep.target || 0 : 0);
  function addScore(n) {
    const before = Math.floor(game.score / LIFE_POINTS);
    game.score += n;
    if (game.run.rules < 10 && Math.floor(game.score / LIFE_POINTS) > before) giveLife();
    // passing the best score anyone has posted on this run code: a celebration and a free life
    const target = runTarget();
    if (target > 0 && !game.beatTarget && game.score > target) {
      game.beatTarget = true;
      game.hiFlash = 4;
      giveLife();
      sound.sfx('power');
      for (let k = 0; k < 4; k++) burst(player.x + (k - 1.5) * 10, player.y - 10 - k * 3, [K.YELLOW, K.WHITE, K.LRED, K.CYAN, K.LGREEN], 12);
    }
  }

  // Bolts the robot touches are collected, even while it tumbles to its death (it
  // still counts if it falls through one); not once it lies in pieces or while
  // it's being built.
  function collectBolts() {
    const p = player;
    if (p.state === 'dead' || p.state === 'arrive') return;
    for (const b of game.bolts) {
      if (b.got) continue;
      const bx = b.x * TILE + 4, by = b.row * TILE + 4;
      const near = p.state === 'tumble'
        ? Math.abs(bx - p.x) < 3 + PW / 2 - 1 && Math.abs(by - (p.y - 6)) < 3 + 6 - 1 // tumbling: about its middle
        : overlapsPlayer(bx, by, 3, 3);
      if (!near) continue;
      b.got = true;
      game.crewBolts++;
      let built = null;
      if (game.run.rules >= 10 && game.crewBolts >= LIFE_BOLTS && game.lives < MAX_LIVES) {
        game.crewBolts -= LIFE_BOLTS;
        giveLife();
        built = 'life';
      } else if (game.run.rules >= 12 && game.crewBolts >= LIFE_BOLTS) {
        // the Bot Bay is full: the finished bot is cashed in for points instead
        game.crewBolts -= LIFE_BOLTS;
        game.pointsFlash = 3;
        built = 'points';
      }
      game.crewTransfers = game.crewTransfers.filter((t) => game.time - t.time < 3.25);
      game.crewTransfers.push({ time: game.time, built });
      addScore(100 + (built === 'points' ? BOT_POINTS : 0));
      if (built === 'points') sound.sfx('oneup');
      sound.sfx('bolt');
      // the last bolt of a level: a twinkle on top
      if (!game.endless && game.bolts.every((x) => x.got)) sound.sfx('lastBolt');
      burst(bx, by, [K.YELLOW, K.WHITE, K.ORANGE], 10);
      triggerEffects(game.bolts.indexOf(b), true);
    }
  }

  function levelCleared() {
    game.state = 'clear';
    game.timer = game.run.rules >= 15 ? 3.6 : 2.6; // (rules 15: a moment longer, to favourite it)
    game.clearClock = 0;
    game.bonus = 500 + game.level * 100;
    addScore(game.bonus);
    if (game.level % LEVEL_LIFE === 0) giveLife();
    sound.silence(); // no falling whistle over the fanfare
    sound.song('clear');
  }

  function updateWorld(dt) {
    const lv = game.lv;
    if (game.endless) {
      updateEndless(dt);
      if (game.practice && game.state === 'play' && player.y <= FLOORS[FLOORS.length - 1] * TILE
        && ['stand', 'walk'].includes(player.state) && solidAt(Math.floor(player.x / TILE), player.y / TILE)) {
        levelCleared();
        return;
      }
    }

    collectBolts();
    if (game.bonusStage) {
      game.bonusStage.time -= dt;
      if (game.bolts.every((b) => b.got)) { endBonus(true); return; }
      if (game.bonusStage.time <= 0) { game.bonusStage.time = 0; endBonus(false); return; }
    }
    if (!game.endless && game.bolts.every((b) => b.got)) { levelCleared(); return; }

    // Swinging ropes keep time with the game speed (one swing takes longer when slow).
    if (game.swings && game.swings.length) {
      game.swingClock += 4 / game.speed;
      for (const sw of game.swings) Player.moveSwing(sw, game.swingClock);
    }
    // Lifts move 2px a step and turn at the ends, carrying anyone climbing them.
    if (++game.liftClock >= game.speed) {
      game.liftClock = 0;
      for (const lift of game.lifts) Player.moveLift(lift, player, TILE);
    }

    if (game.shieldGrace > 0) game.shieldGrace = Math.max(0, game.shieldGrace - dt);
    for (const c of game.crawlers) {
      c.x += c.dir * c.speed * pace() * dt;
      if (c.x < c.minX) { c.x = c.minX; c.dir = 1; }
      if (c.x > c.maxX) { c.x = c.maxX; c.dir = -1; }
      if (overlapsPlayer(c.x, c.row * TILE - 3, 5, 2)) hazardHit();
    }
    if (game.threats) updateThreats(dt);

    // Sparks: a warning arrow flashes where one will enter, then it drifts straight
    // across. The moment it and the player line up (it crosses the player's row or
    // column, or the player steps into its line), it stops, flashes and takes aim
    // for a moment, then fires along that line at the player, fast. The aim always
    // leaves time to react: shots along a row fly at leg height, so a jump clears
    // them, and shots down a column miss once the player steps aside.
    const gentlerBullets = game.run.rules >= 10;
    const sparkPace = gentlerBullets ? Math.min(pace(), 1.5) : pace();
    const shotSpeed = lv.sparkSpeed * sparkPace * 1.5;
    game.graceTimer -= dt;
    game.sparkTimer -= dt;
    if (game.sparkTimer <= 0 && game.graceTimer <= 0 && game.sparks.length + game.warnings.length < lv.maxSparks) {
      game.sparkTimer = gentlerBullets ? Math.max(game.run.rules >= 15 ? 1.5 : 4, lv.sparkInterval / sparkPace) : lv.sparkInterval / sparkPace;
      const fromTop = game.rng() < 0.25;
      let side = game.rng() < 0.5 ? -1 : 1;
      // (one random number for the place, as rules 1 drew it, so old replays match)
      const r = game.rng();
      let x = 16 + Math.floor(r * (SCREEN_W - 32)), y = 24 + Math.floor(r * 160);
      // never right on top of the robot: a spark from above keeps well to one side
      // of it, and one from the side enters on the far side when the robot is near
      // that edge and on its row
      const fair = game.run.rules >= 2;
      if (fair && fromTop && Math.abs(x - player.x) < 48) x = (x + SCREEN_W / 2) % (SCREEN_W - 32) + 16;
      if (fair && !fromTop && Math.abs(y - (player.y - PH / 2)) < 24) {
        const edge = side < 0 ? 0 : SCREEN_W;
        if (Math.abs(player.x - edge) < 120) side = -side;
      }
      game.warnings.push(fromTop
        ? { side: 0, x, y: 20, t: 0.8 }
        : { side, x: side < 0 ? 4 : SCREEN_W - 4, y, t: 0.8 });
      sound.sfx('warn');
    }
    updateStones(dt, lv);
    for (const w of game.warnings) {
      w.t -= dt;
      if (w.t > 0) continue;
      if (w.stone) { game.stones.push({ x: w.x, y: 14, mode: 'fall', v: lv.stoneSpeed * pace(), spin: 0 }); sound.sfx('clank'); continue; }
      const v = lv.sparkSpeed * sparkPace;
      game.sparks.push(w.side
        ? { x: w.side < 0 ? -4 : SCREEN_W + 4, y: w.y, vx: -w.side * v, vy: 0, mode: 'drift' }
        : { x: w.x, y: 16, vx: 0, vy: v, mode: 'drift' });
      sound.sfx('spark');
    }
    game.warnings = game.warnings.filter((w) => w.t > 0);
    const px = player.x, py = player.y - PH / 2;
    for (const s of game.sparks) {
      const onScreen = s.x >= 2 && s.x <= SCREEN_W - 2 && s.y >= 8 && s.y <= SCREEN_H - 2;
      if (s.mode === 'drift' && onScreen && Player.alive(player)) {
        // lined up now, or crossed since the last frame (the robot steps 4px at a
        // time, so a spark and a moving robot can pass without ever being level)
        const dx = s.x - px, dy = s.y - py;
        const v2 = game.run.rules >= 2;
        const crossedCol = v2 && s.lastDx !== undefined && Math.sign(dx) !== Math.sign(s.lastDx) && Math.abs(dx) < 16;
        const crossedRow = v2 && s.lastDy !== undefined && Math.sign(dy) !== Math.sign(s.lastDy) && Math.abs(dy) < 16;
        s.lastDx = dx; s.lastDy = dy;
        const row = Math.abs(dy) <= SPARK_ROW || crossedRow, col = Math.abs(dx) <= SPARK_COL || crossedCol;
        if (row || col) {
          // Shots travel at leg height along a row or down a column.
          // Rules 10 always telegraphs the shot, even from across the room.
          const v = shotSpeed;
          const dist = row ? Math.abs(px - s.x) - SPARK_COL : Math.abs(py - s.y) - SPARK_ROW;
          // (rules 1: too close, it just drifts on)
          if (!v2 && dist < v * fairTime()) { s.x += s.vx * dt; s.y += s.vy * dt; if (overlapsPlayer(s.x, s.y, 2, 2)) hazardHit(() => { s.spent = true; }); continue; }
          s.axis = row ? 'row' : 'col';
          if (row) s.y = player.y - SPARK_LEGS; else s.x = px;
          s.vx = 0; s.vy = 0;
          // too close to fire fairly: it stops and takes aim (flashing) for long
          // enough to react, then fires along that line; a robot that keeps
          // walking is out of it by then
          const wait = (v * fairTime() - dist) / v;
          if (gentlerBullets || wait > 0) {
            s.mode = 'aim';
            s.aimT = Math.max(gentlerBullets ? 0.2 : 0, wait) + 0.1;
            sound.sfx('clank');
            continue;
          }
          fireSpark(s, v);
        }
      }
      if (s.mode === 'aim') {
        s.aimT -= dt; s.flash = 0.1;
        if (s.aimT <= 0) fireSpark(s, shotSpeed);
      }
      if (s.flash) s.flash = Math.max(0, s.flash - dt);
      s.x += s.vx * dt; s.y += s.vy * dt;
      if (overlapsPlayer(s.x, s.y, 2, 2)) {
        if (game.run.rules >= 14) hazardHit(() => { s.spent = true; });
        else if (game.upgrades?.shields > 0) {
          game.upgrades.shields--;
          s.spent = true;
          sound.sfx('power');
          burst(s.x, s.y, [K.CYAN, K.WHITE], 8);
        } else die();
      }
    }
    game.sparks = game.sparks.filter((s) => !s.spent && s.x > -20 && s.x < SCREEN_W + 20 && s.y > 0 && s.y < SCREEN_H + 20);
  }

  // Rules 15 hazards and enemies (src/threats.js).
  function updateThreats(dt) {
    const T = game.threats;
    const standing = (row) => Player.alive(player) && ['stand', 'walk', 'crouch'].includes(player.state) && player.y === row * TILE;
    Threats.update(T, {
      dt, pace: pace(), player, standing, alive: Player.alive(player) && game.state === 'play',
      overlaps: overlapsPlayer, hit: (spent) => hazardHit(spent),
      bolts: game.bolts, effects: game.lv.effects || [], W: SCREEN_W,
      sfx: (n) => sound.sfx(n),
      steal: (i) => {
        const b = game.bolts[i];
        b.got = true; b.stolen = true;
        burst(b.x * TILE + 4, b.row * TILE + 4, [K.PURPLE, K.LGREY], 8);
        sound.sfx('crumble');
      },
    });
    // a magnet's pull, a pixel at a time; the robot falls if it's pulled off an edge
    game.magnetAcc = (game.magnetAcc || 0) + T.pull;
    while (Math.abs(game.magnetAcc) >= 1) {
      const d = Math.sign(game.magnetAcc);
      game.magnetAcc -= d;
      const x = player.x + d;
      if (env.walls ? x < WALL_PX + PW / 2 || x > SCREEN_W - WALL_PX - PW / 2 : false) { game.magnetAcc = 0; break; }
      player.x = (x + SCREEN_W) % SCREEN_W;
    }
    if (!T.pull) game.magnetAcc = 0;
  }
  const WALL_PX = 3; // (player.js keeps the robot this far in from a wall)

  // Falling stones (a rules-3 style, in place of bullets): one drops from the top
  // (after a warning arrow) somewhere away from the robot, falls onto a girder,
  // rolls off one way or the other, falls again onto the next, and so on down, like
  // a ball through pegs. Rolling along the floor at foot height, it can be jumped.
  function updateStones(dt, lv) {
    if (!game.stones) game.stones = [];
    if (lv.stones) {
      game.stoneTimer -= dt;
      if (game.stoneTimer <= 0 && game.graceTimer <= 0) {
        game.stoneTimer = lv.stoneInterval / pace();
        let x = 12 + Math.floor(game.rng() * (SCREEN_W - 24));
        if (Math.abs(x - player.x) < 40) x = (x + SCREEN_W / 2) % (SCREEN_W - 24) + 12;
        game.warnings.push({ side: 0, x, y: 20, t: 0.8, stone: true });
        sound.sfx('warn');
      }
    }
    const col = (x) => Math.floor(x / TILE);
    for (const st of game.stones) {
      if (game.run.rules >= 9) {
        if (window.Stones.step(st, dt, TILE, H, solidAt, game.rng)) sound.sfx('clank');
      } else if (st.mode === 'fall') {
        const y0 = st.y;
        st.y += st.v * 1.5 * dt;
        for (let r = Math.max(0, Math.ceil(y0 / TILE)); r * TILE <= st.y && r < H; r++) {
          if (solidAt(col(st.x), r)) { st.y = r * TILE; st.mode = 'roll'; st.vx = (game.rng() < 0.5 ? -1 : 1) * st.v; sound.sfx('clank'); break; }
        }
      } else {
        st.x += st.vx * dt;
        st.spin += Math.abs(st.vx) * dt;
        if (!solidAt(col(st.x), st.y / TILE)) st.mode = 'fall'; // off the end: down to the next one
      }
      if (overlapsPlayer(st.x, st.y - 3, 3, 3)) hazardHit(() => { st.spent = true; });
    }
    game.stones = game.stones.filter((st) => !st.spent && st.x > -8 && st.x < SCREEN_W + 8 && st.y < SCREEN_H + 8);
  }

  // A spark lets fly along its line (row or column) towards where the robot is.
  function fireSpark(s, v) {
    const px = player.x, py = player.y - PH / 2;
    const dir = s.axis === 'row' ? Math.sign(px - s.x) || 1 : Math.sign(py - s.y) || 1;
    s.vx = s.axis === 'row' ? dir * v : 0; s.vy = s.axis === 'row' ? 0 : dir * v;
    s.mode = 'shot'; s.flash = 0.15;
    sound.sfx('shot');
  }

  // In menus, holding an arrow key (or the stick) repeats it, like a keyboard:
  // once at once, then, after a pause, again and again. Typing initials or a code
  // runs through the letters quickly; moving through a menu goes at a steady,
  // deliberate pace.
  const REPEAT_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  const repeatAt = {};
  function keyRepeat() {
    const menus = game.state !== 'play' || game.paused;
    for (const k of REPEAT_KEYS) {
      if (!menus || !held(k)) { delete repeatAt[k]; continue; }
      const fast = typing();
      if (pressed[k] || repeatAt[k] === undefined) { repeatAt[k] = game.time + (fast ? 0.4 : 0.6); continue; }
      if (game.time >= repeatAt[k]) { pressed[k] = true; repeatAt[k] = game.time + (fast ? 0.09 : 0.3); }
    }
  }

  const REPLAY_RATES = [1, 2, 4];
  const watchingReplay = () => !!(game.replay && !game.replay.resume);
  const replayRate = () => watchingReplay() ? (input.fire() ? 4 : REPLAY_RATES[game.replay.rate]) : 1;

  function updateReplayControls() {
    const replay = game.replay, row = clickRow();
    const overlayClick = replay.paused && click && click.x >= 56 && click.x <= SCREEN_W - 56;
    if (hit('Escape', 'KeyQ') || (overlayClick && row === 17)) { endReplay(); return true; }

    const move = Number(hit('ArrowRight', 'KeyD')) - Number(hit('ArrowLeft', 'KeyA'));
    const hudSpeed = row === 1 && click.x >= 104 && click.x < 176;
    const hudPause = row === 1 && click.x >= 192 && click.x < 256;
    if (move) replay.rate = Math.max(0, Math.min(REPLAY_RATES.length - 1, replay.rate + move));
    else if (hudSpeed || (overlayClick && row === 13)) replay.rate = (replay.rate + 1) % REPLAY_RATES.length;

    if (hudPause || hit('KeyP', 'PadStart') || (replay.paused && ((!click && input.start()) || (overlayClick && row === 15)))) {
      replay.paused = !replay.paused;
      sound.setPaused(replay.paused);
      return true;
    }
    if (replay.paused && hit('KeyM')) sound.toggleMute();
    return replay.paused;
  }

  const REPAIR_COST = 10;
  const REPAIR_HOLD = 60;
  const REPAIR_COMPLETE = 78;
  const REPAIR_FRAMES = REPAIR_COMPLETE + 18;
  const REPAIR_FRAMES_V12 = REPAIR_COMPLETE + 48; // long enough to see the tech's thumbs-up
  const BOLT_STORE_FRAMES = 174;
  const BOLT_STORE_CONFIRM = 84;
  const BOLT_STORE_ZOOM = 16;
  const REPAIR_CHOICE_ROW = 22;
  const CANCEL_REPAIR_ROW = 24;

  function canCallForRepair() {
    if (game.run.rules >= 11) {
      return player.damagedLegs && ['stand', 'crouch'].includes(player.state) &&
        Player.supported(env, player.x, player.y) && !Player.ladderFor(env, player.x, player.y, 1);
    }
    return player.damagedLegs &&
      player.state === 'stand' && Player.supported(env, player.x, player.y) &&
      !Player.ladderFor(env, player.x, player.y, -1);
  }

  function callForRepair(inp) {
    const crouchCall = game.run.rules >= 11;
    if (!(crouchCall ? inp.down : inp.up)) game.repairNeedsRelease = false;
    if (game.repairNeedsRelease || !canCallForRepair() || inp.left || inp.right ||
        (crouchCall ? !inp.down || inp.up || !inp.firePressed || player.state !== 'crouch'
          : !inp.up || inp.down || inp.fire)) {
      game.repairHold = 0;
      return false;
    }
    if (!crouchCall && ++game.repairHold < REPAIR_HOLD) return false;
    const shortOnBolts = game.crewBolts < REPAIR_COST;
    game.repairHold = 0;
    game.repairNeedsRelease = true;
    game.repair = { frame: 0, stage: 'store', shortOnBolts, cancelSelected: shortOnBolts };
    sound.sfx(shortOnBolts ? 'warn' : 'clank');
    return true;
  }

  function closeRepairCall(repair) {
    repair.stage = 'storeExit';
    repair.frame = Math.min(repair.frame, BOLT_STORE_ZOOM);
  }

  function startRepairInstall(repair) {
    repair.stage = 'install';
    repair.frame = 0;
    game.crewBolts -= REPAIR_COST;
    sound.sfx('clank');
  }

  function repairMenuInput() {
    if (game.replay) return recordedInput();
    const row = clickRow();
    let inp;
    if (hit('Escape') || row === CANCEL_REPAIR_ROW) inp = { tapX: -1 };
    else if (row === REPAIR_CHOICE_ROW) inp = { tapX: 1 };
    else inp = { tapY: input.tapY(), firePressed: input.start() || input.firePressed() };
    if (game.record) game.record.frames.push(Runs.encodeInput(inp));
    return inp;
  }

  function updateRepair() {
    const repair = game.repair;
    if (repair.stage === 'store') {
      const menu = game.run.rules >= 11;
      const inp = menu ? repairMenuInput() : recordedInput();
      if (game.record?.track) game.record.track.push(ghostSample());
      if (!menu && !inp.up) { closeRepairCall(repair); return; }
      const frame = ++repair.frame;
      if (frame === 22 || frame === 40 || frame === 56) sound.sfx('climb', frame === 40 ? 54 : 61);
      if (menu) {
        if (inp.tapY && !repair.shortOnBolts) {
          repair.cancelSelected = inp.tapY > 0;
          sound.sfx('climb', 65);
        }
        if (inp.tapX < 0 || (inp.firePressed && repair.cancelSelected)) closeRepairCall(repair);
        else if ((inp.tapX > 0 || inp.firePressed) && !repair.shortOnBolts) startRepairInstall(repair);
      } else if (repair.shortOnBolts && frame >= BOLT_STORE_FRAMES) closeRepairCall(repair);
      else if (!repair.shortOnBolts && frame >= BOLT_STORE_CONFIRM) startRepairInstall(repair);
      return;
    }
    if (repair.stage === 'storeExit') {
      if (--repair.frame <= 0) game.repair = null;
      return;
    }

    const frame = ++repair.frame;
    if (frame === 42 || frame === 54) sound.sfx('clank');
    if (frame === 64) sound.sfx('power');
    if (frame === REPAIR_COMPLETE) {
      player.damagedLegs = false;
      player.limpStep = 0;
    }
    if (frame >= (game.run.rules >= 12 ? REPAIR_FRAMES_V12 : REPAIR_FRAMES)) game.repair = null;
  }

  const SHIELD_COST = 12;
  const BOOTS_COST = 18;
  const MAX_BOOTS = 3;
  const ROTOR_COST = 18;
  const MAX_ROTOR = 3;
  const LIFE_SALVAGE = 20;
  // Rules 14: a whole bot's worth of parts (it cost 30 to build).
  const lifeSalvage = () => (game.run.rules >= 14 ? LIFE_BOTS_SALVAGE : LIFE_SALVAGE);
  const LIFE_BOTS_SALVAGE = 30;
  const STORE_CHOICES = ['up', 'right', 'down', 'left', 'fire'];

  function openUpgradeStore(nextLevel, damagedLegs) {
    game.shop = { nextLevel, damagedLegs, choice: 0, message: '', frame: 0, talkAt: 0, fit: null, moved: false };
    game.state = 'upgradeStore';
    sound.song('shop');
  }

  function updateUpgradeStore() {
    const shop = game.shop;
    let inp;
    shop.frame++;
    if (shop.fit && shop.frame - shop.fit.at === Math.round(window.Shop.FIT / 3)) sound.sfx('clank');
    if (shop.fit && shop.frame - shop.fit.at === Math.round(window.Shop.FIT / 2)) sound.sfx('spark');
    if (game.replay) inp = recordedInput();
    else {
      // A tap on a card picks it; a second tap buys it. (Recorded as a
      // direction bit, with Fire for a purchase.) Left and right step along the
      // cards like up and down, and are recorded as up and down.
      const card = click ? window.Shop.cardAt(click.x, click.y, STORE_CHOICES.length) : -1;
      const step = Math.sign(input.tapY() + input.tapX());
      inp = card >= 0 ? { [STORE_CHOICES[card]]: true, firePressed: card === shop.choice }
        : click ? {} // a tap on the room itself does nothing
          : { tapY: step, firePressed: input.start() || hit('KeyZ', 'KeyX') };
      if (game.record) {
        game.record.frames.push(Runs.encodeInput(inp));
        if (game.record.track) game.record.track.push(ghostSample());
      }
    }
    // A direction bit with Fire encodes a directly selected row. Stick navigation uses taps.
    const direct = STORE_CHOICES.findIndex((direction) => inp[direction]);
    if (direct >= 0 && direct !== shop.choice) {
      shop.choice = direct;
      shop.message = ''; shop.talkAt = shop.frame; shop.moved = true;
      sound.sfx('climb', 65);
    }
    if (inp.tapY) {
      shop.choice = (shop.choice + inp.tapY + STORE_CHOICES.length) % STORE_CHOICES.length;
      shop.message = ''; shop.talkAt = shop.frame; shop.moved = true;
      sound.sfx('climb', 65);
    }
    if (!inp.firePressed) return;
    if (shop.choice === 4) {
      startLevel(shop.nextLevel, null, shop.damagedLegs);
      if (game.run.rules >= 13) settleBank(); // a salvage can leave 30 or more in the bank
      return;
    }
    const upgrades = game.upgrades;
    const cost = [SHIELD_COST, BOOTS_COST, ROTOR_COST][shop.choice];
    if (game.run.rules >= 15 && shop.choice < 3) { buyKit15(shop, cost); return; }
    if (shop.choice === 3) {
      if (game.lives <= 1) { shop.message = 'KEEP YOUR LAST LIFE'; shop.talkAt = shop.frame; sound.sfx('warn'); return; }
      game.lives--;
      game.crewBolts += lifeSalvage();
      upgrades.livesSalvaged++;
      shop.message = lifeSalvage() + ' BOLTS SALVAGED';
      shop.fit = { kind: 'salvage', slot: game.lives - 1, at: shop.frame };
    } else if (shop.choice === 1 && upgrades.boots >= MAX_BOOTS) {
      shop.message = 'BOOTS AT MAX LEVEL'; sound.sfx('warn'); return;
    } else if (shop.choice === 2 && upgrades.rotor >= MAX_ROTOR) {
      shop.message = 'ROTOR AT MAX LEVEL'; sound.sfx('warn'); return;
    } else if (game.crewBolts < cost) {
      shop.message = 'NEED ' + (cost - game.crewBolts) + ' MORE BOLTS'; sound.sfx('warn'); return;
    } else {
      game.crewBolts -= cost;
      if (shop.choice === 0) {
        upgrades.shields++;
        upgrades.shieldsBought++;
        shop.message = 'SHIELD CHARGE FITTED';
      } else if (shop.choice === 1) {
        upgrades.boots++;
        upgrades.bootsBought++;
        shop.message = 'JUMP BOOTS UPGRADED';
      } else {
        upgrades.rotor++;
        upgrades.rotorsBought++;
        shop.message = 'HOLD JUMP TO GLIDE';
      }
      shop.fit = { kind: STORE_KINDS[shop.choice], spare: false, at: shop.frame };
    }
    shop.talkAt = shop.frame;
    sound.sfx('power');
  }
  const STORE_KINDS = ['shield', 'boots', 'rotor'];

  // Rules 15: one of each on a bot. Bought for a bot that has one, it waits in
  // the Bot Bay for the next bot.
  function buyKit15(shop, cost) {
    const u = game.upgrades, spare = u.spare || (u.spare = { shields: 0, boots: 0, rotors: 0 });
    const kind = ['shields', 'boots', 'rotors'][shop.choice];
    const fitted = [u.shields > 0, u.boots > 0, u.rotor > 0][shop.choice];
    if (fitted && spare[kind] >= MAX_SPARE) { shop.message = 'BOT BAY HAS ' + MAX_SPARE + ' SPARES'; sound.sfx('warn'); return; }
    if (game.crewBolts < cost) { shop.message = 'NEED ' + (cost - game.crewBolts) + ' MORE BOLTS'; sound.sfx('warn'); return; }
    game.crewBolts -= cost;
    u[['shieldsBought', 'bootsBought', 'rotorsBought'][shop.choice]]++;
    if (fitted) { spare[kind]++; shop.message = 'A SPARE, FOR YOUR NEXT BOT'; }
    else if (shop.choice === 0) { u.shields = 1; shop.message = 'SHIELD FITTED'; }
    else if (shop.choice === 1) { u.boots = 1; shop.message = 'JUMP BOOTS FITTED'; }
    else { u.rotor = ROTOR_GLIDES; shop.message = ROTOR_GLIDES + ' GLIDES: HOLD JUMP'; }
    shop.fit = { kind: STORE_KINDS[shop.choice], spare: fitted, at: shop.frame };
    shop.talkAt = shop.frame;
    sound.sfx('power');
  }

  function recordedInput() {
    if (game.replay) {
      const replay = game.replay;
      return replay.i < replay.frames.length ? Runs.decodeInput(replay.frames[replay.i++]) : {};
    }
    const inp = liveInput();
    if (game.record) game.record.frames.push(Runs.encodeInput(inp));
    return inp;
  }

  function update(dt) {
    if (boss.on) { pressed = {}; anyPressed = false; click = null; return; }
    pollGamepads();
    if (watchingReplay() && updateReplayControls()) {
      pressed = {}; anyPressed = false; click = null;
      return;
    }
    if (game.state === 'upgradeStore') {
      if (game.replay && game.replay.i >= game.replay.frames.length) {
        if (game.replay.resume) handOver();
        else endReplay();
      } else updateUpgradeStore();
      pressed = {}; anyPressed = false; click = null;
      return;
    }
    if (game.repair) {
      updateRepair();
      pressed = {}; anyPressed = false; click = null;
      return;
    }
    if (game.lifeFlash > 0) game.lifeFlash -= dt;
    if (game.pointsFlash > 0) game.pointsFlash -= dt;
    if (game.hiFlash > 0) game.hiFlash -= dt;
    if (game.shake > 0) game.shake -= dt;
    if (game.zoom && (game.state === 'dying' || game.state === 'over')) game.zoom.t += dt;
    if (game.hazardDeath) { if (game.state === 'dying' || game.state === 'over') game.hazardDeath.t += dt; else game.hazardDeath = null; }
    if (game.zoom && game.state !== 'dying' && game.state !== 'over') game.zoom = null;
    game.time += dt;
    for (const q of game.particles) { q.vy += 200 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.life -= dt; }
    game.particles = game.particles.filter((q) => q.life > 0);
    keyRepeat();

    switch (game.state) {
      case 'power':
        // Switched on: the familiar blue screen with LOAD"*",8,1 typed out, waiting
        // for RETURN. That one key press (or tap) is also what lets the browser
        // play sound. Then the disk is searched and loaded, RUN is typed for you,
        // and the demo starts; another key skips the wait.
        game.powerT = (game.powerT || 0) + dt;
        if (game.powerGo === undefined) {
          if (anyPressed && game.powerT >= 0) { game.powerGo = 0; game.powerT = Math.max(game.powerT, POWER_TYPED); sound.sfx('step'); }
        } else {
          const before = game.powerGo;
          game.powerGo += dt;
          // the drive's head rattling while it loads
          if (game.powerGo >= GO_LOADING && game.powerGo < GO_READY && Math.floor(game.powerGo * 5) !== Math.floor(before * 5)) sound.sfx('step');
          if ((anyPressed && game.powerGo > 0.2) || game.powerGo >= GO_END) startDemo();
        }
        break;
      case 'boot': {
        // The demo's music starts on its own where the browser allows it. A key
        // stops it and goes on to the title. Where sound is blocked until the
        // visitor does something, a tap or click on the demo starts its music.
        if (hit('KeyN') || clickRow() === 5) { openPatchNotes('boot'); break; }
        const tap = !!pressed.Tap;
        if ((anyPressed && !tap) || (tap && game.demo.soundWasOn)) {
          sound.stop();
          game.state = 'loading';
          game.timer = 1.6;
        }
        game.demo.soundWasOn = sound.running;
        break;
      }
      case 'loading':
        game.timer -= dt;
        if (game.timer <= 0) toTitle();
        break;
      case 'title':
        syncTitleTime();
        game.tuneShown = Math.max(0, game.tuneShown - dt);
        if (hit('KeyT')) playNextTune();
        // after a minute on the same tune (on any menu question): the robot comes apart, then
        // the next tune starts and it rises again with that tune's opening
        if (game.titleTime > TITLE_SWAP && game.titleSwapAt === undefined) { game.titleSwapAt = game.titleTime; sound.sfx('clank'); }
        if (game.titleSwapAt !== undefined && game.titleTime - game.titleSwapAt > 1.3) { game.titleSwapAt = undefined; playNextTune(); }
        game.titleIdle = anyPressed ? 0 : game.titleIdle + dt;
        updateMenu();
        break;
      case 'entry':
        updateEntry();
        break;
      case 'scores':
        updateScores(dt);
        break;
      case 'practice':
        updatePractice();
        break;
      case 'notes':
        updatePatchNotes();
        break;
      case 'replayCode':
        updateReplayCodeEntry();
        break;
      case 'replayShare':
        updateReplayShare();
        break;
      case 'intro':
        game.timer -= dt;
        if (game.timer <= 0 && (!game.record || game.record.target !== undefined) && !game.weightsPending) {
          game.state = 'play';
          if (game.bonusStage) sound.song('bumblebee'); // the bonus stage buzzes along
        }
        break;
      case 'play': {
        let inp;
        if (game.replay && game.replay.resume && game.replay.i >= game.replay.frames.length) { handOver(); break; }
        if (game.replay) {
          // The recorded inputs drive the robot during playback.
          const r = game.replay;
          if (r.i >= r.frames.length) { game.state = 'replayEnd'; game.timer = 2; break; }
          inp = recordedInput();
        } else {
          if (input.pause()) { game.paused = !game.paused; game.pauseSel = 0; sound.sfx(game.paused ? 'pauseOn' : 'pauseOff'); }
          if (game.paused) { updatePauseMenu(); break; }
          inp = recordedInput();
        }
        const repairing = callForRepair(inp);
        if (!repairing) updatePlayer(inp);
        if (game.record && game.record.track) game.record.track.push(ghostSample());
        if (!repairing && game.state === 'play') updateWorld(dt);
        break;
      }
      case 'replayEnd':
        game.timer -= dt;
        if (game.timer <= 0 || hit('Enter')) endReplay();
        break;
      case 'replays':
        updateReplays();
        break;
      case 'challenge':
        updateChallenge();
        break;
      case 'dying': {
        const canCatch = game.run.rules >= 10 && player.state === 'tumble' && !game.hazardDeath &&
          (game.run.rules < 11 || player.tumbleCause === 'fall');
        updatePlayer(canCatch ? recordedInput() : {});
        if (canCatch && game.record?.track) game.record.track.push(ghostSample());
        if (game.state === 'play') break;
        collectBolts(); // falling to its death through a bolt still collects it
        // and catching the level's last bolt on the way down wins the level: no life lost
        if (!game.endless && player.state === 'tumble' && game.bolts.every((b) => b.got)) { if (game.bonusStage) endBonus(true); else levelCleared(); break; }
        game.timer -= dt;
        if (game.timer <= 0 && game.bonusStage) { endBonus(false); break; } // a fall ends the bonus stage, nothing more
        if (game.timer <= 0) {
          game.lives -= 1;
          loseKit();
          saveTurn();
          const next = nextPlayer();
          if (next < 0) {
            game.state = 'over';
            game.timer = 1;
            sound.song('over');
          } else if (next === game.cur) {
            // same player again: the new life assembles where the level starts (in
            // endless, on the last girder the robot stood on, with room below it)
            if (game.endless) endlessRespawn();
            spawnPlayer(true);
            game.state = 'play';
            game.newBot = true;
            aimPieces();
          } else {
            loadTurn(next); // next player's turn, on their own level with their own bolts
            startLevel(game.level, game.players[next].got);
          }
        }
        break;
      }
      case 'clear': {
        game.timer -= dt;
        if (canFavourite() && !game.bonusStage && (hit('KeyF') || (click && clickRow() >= 10 && clickRow() <= 16))) toggleFavLevel();
        // after a cheer, the robot comes apart, each part clanking off in turn
        const before = disassemblyClock();
        game.clearClock += dt;
        const now = disassemblyClock();
        const { stagger, flight } = Player.ASSEMBLY;
        for (let k = 0; k < Player.ASSEMBLY.pieces; k++) {
          const at = k * stagger + flight; // the frame this part sat down when it was built
          if (before >= at && now < at) sound.sfx('clank');
        }
        if (game.timer <= 0) {
          if (game.practice) { finishPractice('PRACTICE CLEARED. TRY AGAIN?'); break; }
          // rules 3: after every fifth level, a bonus stage before the next one
          const n = game.level;
          if (game.bonusStage) {
            const { damagedLegs } = game.bonusStage;
            game.bonusStage = null;
            if (game.run.rules >= 10) openUpgradeStore(n + 1, damagedLegs);
            else startLevel(n + 1, null, damagedLegs);
          }
          else if (game.run.rules >= 3 && !game.endless && n % 5 === 0) startBonus(n);
          else startLevel(n + 1, null, player.damagedLegs);
        }
        break;
      }
      case 'over':
        game.timer -= dt;
        if (game.replay) { if (game.timer <= (game.run.rules >= 10 ? -6 : -1.5) || hit('Enter')) endReplay(); break; }
        if (canFavourite() && !game.summaryQuit && (hit('KeyF') || (click && clickRow() === game.favRow))) {
          delete pressed.Enter; delete pressed.Space;
          game.favRun = !game.favRun;
          sound.sfx(game.favRun ? 'oneup' : 'climb', game.favRun ? undefined : 60);
        }
        if (game.timer <= 0 && input.start()) endGame(game.summaryQuit);
        break;
    }
    if (pressed.KeyM) sound.toggleMute();
    pressed = {};
    anyPressed = false;
    click = null;
  }

  // Rules 15: the hazard or enemy making its first appearance on this level, as its
  // one line of explanation, or null.
  function introDebut() {
    if (!game.run || game.run.rules < 15 || game.endless || game.bonusStage || game.practice) return null;
    const debut = Level.threatDebut15(game.run.seed, game.run.weights);
    const t = Object.keys(debut).find((k) => debut[k] === game.level && (k === 'stealer' ? game.lv.stealers : (game.lv.threats || []).includes(k)));
    return t ? Threats.DEBUT[t] : null;
  }
  // How many bridge levels this browser has been shown the switch hint on.
  function bridgeHintsSeen() {
    try { return Number(localStorage.getItem('botman.bridgeHints')) || 0; } catch (e) { return 99; }
  }
  function countBridgeHint() {
    try { localStorage.setItem('botman.bridgeHints', String(bridgeHintsSeen() + 1)); } catch (e) { /* storage unavailable */ }
  }

  // ---------- drawing ----------
  // Screen coordinates: (sx, sy) inside the 320x200 screen.
  const S = (x) => OX + Math.round(x);
  const SY = (y) => OY + Math.round(y);

  function centre(str, row, col, scale = 1) {
    text(ctx, str, OX + Math.floor((SCREEN_W - str.length * 8 * scale) / 2), OY + row * 8, col, scale);
  }

  function drawBorder(colour) {
    ctx.fillStyle = C64[colour];
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = C64[K.BLACK];
    ctx.fillRect(OX, OY, SCREEN_W, SCREEN_H);
  }

  // Disk-loading stripes across the border, as a C64 fast loader would show.
  // The power-on screen's script. Before RETURN: the banner, READY. and the load
  // command typed out (times from switching on). After RETURN: the disk's answer
  // and RUN (times from the key press).
  const POWER_TYPED = 1.0 + 11 * 0.11; // the moment LOAD"*",8,1 is fully typed
  const GO_LOADING = 1.2, GO_READY = 4.2, GO_END = 5.4;
  const POWER_LINES = [
    { at: 0, row: 1, text: '    **** 64 BASIC V2 ****' },
    { at: 0, row: 3, text: ' 64K RAM SYSTEM  38911 BASIC BYTES FREE' },
    { at: 0, row: 5, text: 'READY.' },
    { at: 1.0, row: 6, text: 'LOAD"*",8,1', type: 0.11 },
    { go: 0.3, row: 8, text: 'SEARCHING FOR *' },
    { go: GO_LOADING, row: 9, text: 'LOADING' },
    { go: GO_READY, row: 10, text: 'READY.' },
    { go: GO_READY + 0.4, row: 11, text: 'RUN', type: 0.14 },
  ];
  function startDemo() {
    game.state = 'boot';
    game.demo.soundWasOn = false;
    sound.song('demo');
  }
  function drawPower() {
    const t = game.powerT || 0, go = game.powerGo;
    if (t < 0) { ctx.fillStyle = C64[K.BLACK]; ctx.fillRect(0, 0, CANVAS_W, CANVAS_H); return; } // switched off
    ctx.fillStyle = C64[K.LBLUE];
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = C64[K.BLUE];
    ctx.fillRect(OX, OY, SCREEN_W, SCREEN_H);
    let cursor = { col: 0, row: 6 };
    for (const l of POWER_LINES) {
      const since = l.go === undefined ? t - l.at : go === undefined ? -1 : go - l.go;
      if (since < 0) break;
      const n = l.type ? Math.min(l.text.length, Math.floor(since / l.type)) : l.text.length;
      textAt(l.text.slice(0, n), 0, l.row, K.LBLUE);
      // the cursor sits after the load command until RETURN is pressed
      cursor = l.type && (n < l.text.length || (go === undefined && l.go === undefined)) ? { col: n, row: l.row } : { col: 0, row: l.row + 1 };
    }
    // the cursor: a flashing block, hidden while the disk is busy
    const busy = go !== undefined && go < GO_READY;
    if (!busy && Math.floor(t * 3) % 2 === 0) cell(cursor.col, cursor.row, K.LBLUE);
    // the one thing to do: press RETURN
    if (go === undefined && t >= POWER_TYPED && Math.floor(t * 2) % 2 === 0) {
      const touch = document.body.classList.contains('touch') || (window.matchMedia && matchMedia('(pointer: coarse)').matches);
      centre(touch ? 'TAP TO PRESS RETURN' : 'PRESS RETURN', 22, K.WHITE);
    }
  }

  function drawLoadingBorder() {
    let y = 0;
    while (y < CANVAS_H) {
      const h = 1 + Math.floor(Math.random() * 6);
      ctx.fillStyle = C64[[K.BLUE, K.LBLUE, K.CYAN, K.WHITE, K.PURPLE][Math.floor(Math.random() * 5)]];
      ctx.fillRect(0, y, CANVAS_W, h);
      y += h;
    }
    ctx.fillStyle = C64[K.BLACK];
    ctx.fillRect(OX, OY, SCREEN_W, SCREEN_H);
  }

  // Endless: each row in the colours of the level it belongs to.
  function schemeAt(r) {
    const e = game.endless;
    if (!e) return game.scheme;
    let s = e.levels[0].scheme;
    for (const L of e.levels) if (r <= L.off + H - 1) s = L.scheme;
    return s;
  }
  // A hill's side, drawn as a slanted girder: a three-colour band from the lower
  // floor up to the top of the tile (slope 1 rises to the right, -1 to the left).
  function drawRamp(c, r, slope, colours) {
    for (let i = 0; i < TILE; i++) {
      const y = r * TILE + (slope > 0 ? TILE - 1 - i : i);
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = C64[colours[k]];
        ctx.fillRect(OX + c * TILE + i, OY + y + k, 1, 1);
      }
    }
  }
  // Girder colours: the level's, or on a bonus stage a rainbow rolling up the rows.
  const RAINBOW = [[K.RED, K.LRED, K.ORANGE], [K.ORANGE, K.YELLOW, K.WHITE], [K.GREEN, K.LGREEN, K.WHITE], [K.BLUE, K.LBLUE, K.CYAN], [K.PURPLE, K.LRED, K.WHITE]];
  function girderColours(r) {
    if (game.lv && game.lv.bonus) return RAINBOW[((r + Math.floor(game.time * 4)) % RAINBOW.length + RAINBOW.length) % RAINBOW.length];
    return schemeAt(r).girder;
  }

  function drawLevel(lv = game.lv, lifts = game.lifts) {
    const g = game.scheme.girder;
    const ramps = new Map((lv.ramps || []).map((t) => [t.r * W + t.c, t.slope]));
    const top = game.endless ? -FLOOR_ROWS : 2; // endless: the row coming in from above shows as it glides down
    for (let r = top; r < H; r++) {
      const row = r >= 0 ? lv.solid[r] : game.endless.above[-1 - r];
      if (!row) continue;
      const colours = girderColours(r);
      const girder = tile('girder', colours);
      for (let c = 0; c < W; c++) {
        if (!row[c]) continue;
        const slope = ramps.get(r * W + c);
        if (slope) drawRamp(c, r, slope, colours); else ctx.drawImage(girder, OX + c * TILE, OY + r * TILE);
      }
    }
    // the gaps that switches will close, dotted, with cyan posts at their ends
    for (const gap of lv.puzzle ? lv.effects.filter((e) => e.type === 'bridge' && !game.bolts[e.bolt].got) : []) {
      const y = SY(gap.row * TILE + 4);
      ctx.fillStyle = C64[K.DGREY];
      for (let x = gap.from; x <= gap.to; x++) ctx.fillRect(S(x * TILE + 2), y, 2, 1);
      ctx.fillStyle = C64[K.CYAN];
      ctx.fillRect(S(gap.from * TILE - 2), y - 2, 2, 3);
      ctx.fillRect(S((gap.to + 1) * TILE), y - 2, 2, 3);
    }
    if (lv.style === 'bridge' && !lv.puzzle && !game.bolts[0].got) {
      const gap = lv.effects[0];
      const y = SY(gap.row * TILE + 4);
      ctx.fillStyle = C64[K.DGREY];
      for (let x = gap.from; x <= gap.to; x++) ctx.fillRect(S(x * TILE + 2), y, 2, 1);
      ctx.fillStyle = C64[K.CYAN];
      ctx.fillRect(S(gap.from * TILE - 2), y - 2, 2, 3);
      ctx.fillRect(S((gap.to + 1) * TILE), y - 2, 2, 3);
    }
    const ladder = tile('ladder', [K.GREY, K.GREY, K.LGREY]);
    const chain = tile('chain', [g[0], K.DGREY, g[2]]);
    const pole = tile('pole', [K.GREY, K.DGREY, K.WHITE]);
    const poleTop = tile('poleTop', [K.GREY, K.DGREY, K.WHITE]);
    const liftTile = tile('ladder', [K.CYAN, K.LBLUE, K.WHITE]);
    for (const l of lifts || []) {
      for (let y = l.y - 6; y < l.y + l.h; y += TILE) ctx.drawImage(liftTile, OX + l.x * TILE, OY + y);
    }
    for (const l of lv.ladders) {
      if (l.rope) { for (let r = l.top + 1; r <= l.bottom; r++) ctx.drawImage(chain, OX + l.x * TILE, OY + r * TILE - 4); continue; }
      if (l.pole) {
        for (let r = l.top - 1; r < l.bottom; r++) ctx.drawImage(r === l.top - 1 ? poleTop : pole, OX + l.x * TILE, OY + r * TILE);
        continue;
      }
      for (let r = l.top - 1; r < l.bottom; r++) ctx.drawImage(ladder, OX + l.x * TILE, OY + r * TILE);
    }
  }

  // Rules 15: a walled level has a solid column down each edge; on a tunnel level,
  // chevrons at the open edges show the way through.
  function drawWalls() {
    if (!game.run || game.run.rules < 15 || game.endless || game.bonusStage) return;
    const g = game.scheme.girder;
    if (game.lv.walls) {
      for (const x of [0, SCREEN_W - WALL_PX]) {
        ctx.fillStyle = C64[g[1]];
        ctx.fillRect(S(x), SY(16), WALL_PX, SCREEN_H - 16);
        ctx.fillStyle = C64[g[2]];
        for (let y = 18; y < SCREEN_H; y += 6) ctx.fillRect(S(x + 1), SY(y), 1, 1);
      }
      return;
    }
    if (Math.floor(game.time * 2) % 2) return;
    for (const r of Level.FLOORS) {
      const y = r * TILE - 7;
      if (y < 16) continue;
      ctx.fillStyle = C64[K.DGREY];
      for (const [x, d] of [[1, -1], [SCREEN_W - 4, 1]]) {
        // a little arrow pointing off the edge: this way round
        ctx.fillRect(S(x + (d < 0 ? 0 : 2)), SY(y + 2), 1, 1);
        ctx.fillRect(S(x + 1), SY(y + 1), 1, 3);
        ctx.fillRect(S(x + (d < 0 ? 2 : 0)), SY(y), 1, 5);
      }
    }
  }

  function drawThreats() {
    const d = { g: ctx, C64, K, S, SY, time: game.time, W: SCREEN_W, H: SCREEN_H };
    ctx.save();
    ctx.beginPath();
    ctx.rect(OX, OY + 16, SCREEN_W, SCREEN_H - 16);
    ctx.clip();
    Threats.draw(game.threats, d);
    for (const i of Threats.marked(game.threats)) {
      const b = game.bolts[i];
      if (!b.got) Threats.drawMark(d, b.x * TILE + 4, b.row * TILE + 4);
    }
    ctx.restore();
  }

  // Swinging ropes: a hook under the girder, the rope as a dotted line, a knot at the end.
  function drawSwings() {
    for (const sw of game.swings || []) {
      ctx.fillStyle = C64[K.GREY];
      ctx.fillRect(S(sw.ax - 2), SY(sw.ay), 4, 2);
      const steps = Math.ceil(sw.len / 2);
      ctx.fillStyle = C64[K.ORANGE];
      for (let i = 1; i <= steps; i++) {
        const k = i / steps;
        ctx.fillRect(S(sw.ax + (sw.ex - sw.ax) * k) - 1, SY(sw.ay + (sw.ey - sw.ay) * k), 2, 1);
      }
      ctx.fillStyle = C64[K.BROWN];
      ctx.fillRect(S(sw.ex) - 2, SY(sw.ey), 4, 2);
    }
  }

  function drawBolts() {
    const flash = Math.floor(game.time * 6) % 2;
    for (const b of game.bolts) {
      if (b.got) continue;
      const bob = Math.floor(game.time * 4 + b.x) % 4 === 0 ? 1 : 0;
      const opensBridge = game.lv.puzzle ? game.lv.effects.some((e) => e.type === 'bridge' && game.bolts[e.bolt] === b) : game.lv.style === 'bridge' && b === game.bolts[0];
      const colour = opensBridge ? K.CYAN : flash ? K.YELLOW : K.ORANGE;
      ctx.drawImage(sprite('bolt', colour, SHARED.bolt), S(b.x * TILE), SY(b.row * TILE + bob));
    }
  }

  // Parts of the standing robot, as [x, y, w, h] in sprite pixels, in the order
  // they fly in: feet first, antenna last.
  const PIECES = [[0, 10, 8, 2], [8, 10, 8, 2], [4, 9, 8, 1], [4, 6, 8, 3], [0, 6, 4, 3], [12, 6, 4, 3], [4, 2, 8, 4], [6, 0, 4, 2]];

  // Level cleared: a cheer, then the build run backwards, so the parts fly off.
  const CLEAR_CHEER = 0.6;
  const disassemblyClock = () => Player.ASSEMBLED - (game.clearClock - CLEAR_CHEER) * Player.FPS;

  // The ghost: your best run on this code, see-through, where it was at this same
  // moment of play, shown while it's on the same level as you.
  function drawGhost() {
    const gh = game.ghost;
    if (!gh || game.replay || !game.record || game.bonusStage || !['play', 'dying'].includes(game.state)) return;
    const start = gh.starts[game.level];
    if (start === undefined) return; // it never got this far
    const i = start + (game.record.frames.length - game.levelFrame0) - 1;
    if (i < start || i >= gh.track.length) return; // its run ended here
    const g = unGhost(gh.track[i]);
    if (!g.name || g.level !== game.level) return;
    const img = sprite(g.name, LOOKS[7].body, LOOKS[7].trim, g.flip, g.rot);
    const top = g.rot ? g.y - 6 - img.height / 2 : g.y - img.height;
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.drawImage(img, S(g.x - img.width / 2), SY(top));
    ctx.restore();
  }

  function drawPlayer() {
    if (game.state === 'over') return;
    const p = player;
    if (game.state === 'clear' && p.pieceStarts) {
      if (game.clearClock >= CLEAR_CHEER) { drawAssembly(p, disassemblyClock(), true); return; }
    }
    if (game.hazardDeath) return; // drawn in front of the hazard surface
    if (p.state === 'dead') { drawWreck(p, p.lieStep); return; }
    const ps = game.state === 'clear' || game.repairHold > 0 ? { name: 'cheer', flip: false, rot: 0 } : Player.pose(p);
    if (ps.name === 'assemble') { drawAssembly(p, ps.clock); return; }
    const look = myLook();
    const img = sprite(ps.name, look.body, look.trim, ps.flip, ps.rot);
    // Feet on p.y; rotated tumble frames are centred on the body instead.
    const top = ps.rot ? p.y - 6 - img.height / 2 : p.y - img.height;
    const x0 = S(p.x - img.width / 2), y0 = SY(top);
    const daze = ps.daze !== undefined && dazeRing(ps.flip ? x0 + img.width - 3 : x0 + 3, y0 - 5, ps.daze);
    if (daze) daze(false); // the far side of the ring, behind the head
    drawKit(ps, img, x0, y0, false);
    ctx.drawImage(img, x0, y0);
    drawKit(ps, img, x0, y0, true);
    if (p.rotor && p.state === 'fall') {
      const x = S(p.x);
      const span = Math.floor(game.time * 30) % 2 ? 8 : 4;
      ctx.fillStyle = C64[K.LGREY];
      ctx.fillRect(x - 1, y0 - 4, 2, 4);
      ctx.fillStyle = C64[K.CYAN];
      ctx.fillRect(x - span, y0 - 5, span * 2 + 1, 1);
    }
    // rules 12: a fall or jump that will end badly gets a big blinking "!" from the start
    if (p === player && game.fallForecast) {
      const flash = Math.floor(game.time * 8) % 2;
      const colour = game.fallForecast === 'tumble' ? (flash ? K.LRED : K.WHITE) : (flash ? K.YELLOW : K.WHITE);
      text(ctx, '!', S(p.x) - 8, y0 - 18, colour, 2);
    }
    if (daze) daze(true);
    if (ps.eyes !== undefined) { // powering up: the eyes flash
      ctx.fillStyle = C64[ps.eyes ? K.WHITE : K.YELLOW];
      ctx.fillRect(x0 + 4, y0 + 3, 2, 1);
      ctx.fillRect(x0 + 10, y0 + 3, 2, 1);
    }
  }

  // What the bot has fitted shows on it: a blue outline while it has a shield
  // (flashing as the shield takes a hit), coloured boots, a folded rotor on top.
  const BOOT_COLOURS = [K.ORANGE, K.LRED, K.YELLOW];
  function drawKit(ps, img, x0, y0, front) {
    const kit = game.upgrades;
    if (!kit) return;
    if (!front) {
      const guard = game.shieldGrace > 0;
      if (!kit.shields && !guard) return;
      const colour = guard ? (Math.floor(game.time * 16) % 2 ? K.WHITE : K.CYAN) : K.LBLUE;
      ctx.drawImage(window.Gfx.outline(ps.name, colour, ps.flip, ps.rot), x0 - 1, y0 - 1);
      return;
    }
    if (ps.rot) return; // tumbling: no room to tell
    if (kit.boots > 0) {
      const colour = BOOT_COLOURS[Math.min(kit.boots, BOOT_COLOURS.length) - 1];
      const boots = sprite(ps.name, colour, [colour, colour], ps.flip);
      ctx.drawImage(boots, 0, img.height - 2, img.width, 2, x0, y0 + img.height - 2, img.width, 2);
    }
    if (kit.rotor > 0 && !(player.rotor && player.state === 'fall')) {
      const x = x0 + Math.floor(img.width / 2);
      ctx.fillStyle = C64[K.LGREY];
      ctx.fillRect(x - 1, y0 - 2, 2, 2);
      ctx.fillStyle = C64[K.CYAN];
      ctx.fillRect(x - 2, y0 - 3, 5, 1);
    }
  }

  function drawBoltStoreCutaway(repair) {
    const { frame } = repair;
    const installing = repair.stage === 'install';
    const done = installing && frame >= REPAIR_COMPLETE;
    const store = window.Crew.boltStorePicture(game.crewBolts, frame / Player.FPS, done);
    const menu = game.run.rules >= 11;
    const opening = installing ? 1 : Math.min(1, frame / BOLT_STORE_ZOOM);
    const scale = 1 + opening * 0.4;
    const width = Math.round(store.width * scale), height = Math.round(store.height * scale);
    const storeX = OX + 233 - Math.floor(width / 2), panelY = OY + 99;
    ctx.fillStyle = C64[K.BLACK];
    ctx.fillRect(OX, OY + 16, SCREEN_W, SCREEN_H - 16);
    ctx.drawImage(store, storeX, panelY, width, height);

    const botScale = 2 + Math.floor(opening);
    const botX = OX + 84, botY = panelY + height - 8;
    ctx.fillStyle = C64[K.DGREY];
    ctx.fillRect(OX + 22, panelY, 124, height);
    ctx.fillStyle = C64[K.BLACK];
    ctx.fillRect(OX + 24, panelY + 2, 120, height - 4);
    text(ctx, done ? 'READY' : 'BOTMAN', OX + 30, panelY + 5, K.LBLUE);
    ctx.save();
    ctx.translate(botX, botY);
    ctx.scale(botScale, botScale);
    if (installing) drawLegRepair(0, 0);
    else {
      const look = myLook();
      const img = sprite('stand', look.body, look.trim);
      const x = -img.width / 2, y = -img.height;
      ctx.drawImage(img, 0, 0, img.width, 9, x, y, img.width, 9);
      ctx.drawImage(img, 0, 9, img.width, 3, x + 1, y + 10, img.width, 2);
      ctx.fillStyle = C64[frame % 12 < 6 ? K.YELLOW : K.DGREY];
      ctx.fillRect(-1, y - 1, 2, 1);
    }
    ctx.restore();

    if (installing) {
      centre(done ? 'AYE, YOU ARE ALL SET!' : 'FITTING NEW LEGS', 8, done ? K.LGREEN : K.YELLOW);
      return;
    }
    if (frame < BOLT_STORE_ZOOM || repair.stage === 'storeExit') return;

    const bx = OX + 48, by = OY + 40, bw = SCREEN_W - 96;
    ctx.fillStyle = C64[K.LBLUE];
    ctx.fillRect(bx, by, bw, 48);
    ctx.fillRect(OX + 228, by + 48, 8, 5);
    ctx.fillRect(OX + 232, by + 53, 4, 3);
    ctx.fillStyle = C64[K.BLACK];
    ctx.fillRect(bx + 2, by + 2, bw - 4, 44);
    centre('AYE, I CAN FIX THAT.', 6, K.WHITE);
    if (repair.shortOnBolts) {
      centre('WE NEED MORE BOLTS.', 7, K.WHITE);
      centre(REPAIR_COST + ' SHOULD DO IT!', 9, K.YELLOW);
    } else {
      centre('I HAVE THE PARTS.', 7, K.WHITE);
      centre(menu ? 'READY WHEN YOU ARE.' : 'HOLD UP. SENDING LEGS!', 9, K.YELLOW);
    }
    if (menu) {
      const available = !repair.shortOnBolts;
      centre((repair.cancelSelected ? '  ' : '> ') + 'REPAIR LEGS  ' + REPAIR_COST + ' BOLTS',
        REPAIR_CHOICE_ROW, available ? (repair.cancelSelected ? K.LBLUE : K.YELLOW) : K.GREY);
      centre((repair.cancelSelected ? '> ' : '  ') + 'CANCEL',
        CANCEL_REPAIR_ROW, repair.cancelSelected ? K.YELLOW : K.LBLUE);
    }
  }

  function drawLegRepair(feetX, feetY) {
    const frame = game.repair.frame, look = myLook();
    const body = sprite('cheer', look.body, look.trim);
    const legs = sprite('stand', look.body, look.trim);
    const x = feetX - body.width / 2, y = feetY - body.height;
    const seam = 9;
    ctx.drawImage(body, 0, 0, body.width, seam, x, y, body.width, seam);
    const split = legs.width / 2;
    const rows = legs.height - seam;
    for (const [i, attach] of [42, 54].entries()) {
      const flight = 1 - Math.max(0, Math.min(1, (frame - (attach - 20)) / 20));
      const side = i ? 1 : -1;
      const sx = i * split;
      if (frame >= attach - 20) {
        const lx = x + sx + Math.round(side * 24 * flight * flight);
        const ly = y + seam - Math.round(9 * flight);
        ctx.drawImage(legs, sx, seam, split, rows, lx, ly, split, rows);
        if (frame < attach + 5) {
          ctx.fillStyle = C64[frame % 2 ? K.YELLOW : K.WHITE];
          ctx.fillRect(lx + Math.floor(split / 2), ly - 2, 2, 2);
        }
      } else if (frame < 16) {
        const offset = Math.floor(frame / 4);
        ctx.drawImage(legs, sx, seam, split, rows, x + sx + side * offset, y + seam + offset, split, rows);
      }
    }
    if (frame >= 64 && frame < 78 && frame % 4 < 2) {
      ctx.fillStyle = C64[K.WHITE];
      ctx.fillRect(x + split - 1, y + 3, 2, 1);
    }
  }

  // The endless hazards' deaths, one each, `t` seconds in:
  //   lava: sinks in glowing red, smoke rising;   flood: bobs, then sinks in bubbles;
  //   black hole: spirals in, stretched thin;     current: zapped, x-rayed, falls apart;
  //   poison gas: turns green, coughs, slumps and fades;
  //   hell: a hand bursts up, grabs it, crushes it and drags it down.
  function drawHazardDeath(hd) {
    const t = hd.t, look = myLook(), e = game.endless;
    const surf = e ? e.lavaY : hd.y + 4;
    const robot = (body, trim, dx, dy, sx, sy, rot, alpha) => {
      const img = sprite('stand', body, trim || look.trim, hd.flip, 0);
      ctx.save();
      ctx.globalAlpha = alpha === undefined ? 1 : Math.max(0, alpha);
      ctx.translate(S(hd.x + (dx || 0)), SY(hd.y + (dy || 0) - img.height / 2));
      if (rot) ctx.rotate(rot);
      ctx.scale(sx || 1, sy || 1);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      ctx.restore();
    };
    const dot = (x, y, c, w = 1, h = 1) => { ctx.fillStyle = C64[c]; ctx.fillRect(S(x), SY(y), w, h); };
    const rise = (n, speed, colours, spread) => {
      for (let i = 0; i < n; i++) {
        const up = (t * speed + i * 7) % 34;
        dot(hd.x + Math.sin(i * 2.1 + t * 3) * spread, hd.y - 4 - up, colours[i % colours.length], 2, 2);
      }
    };
    switch (hd.kind) {
      case 'lava': {
        const glow = Math.floor(t * 8) % 2 ? K.LRED : K.ORANGE;
        robot(t < 0.3 ? look.body : glow, [K.RED, K.YELLOW], 0, Math.min(14, t * 6));
        rise(6, 14, [K.GREY, K.DGREY, K.LGREY], 3);
        break;
      }
      case 'water': {
        const sink = t < 1 ? Math.sin(t * 7) * 2 : (t - 1) * 9;
        robot(look.body, null, 0, sink);
        rise(8, 22, [K.WHITE, K.LBLUE, K.CYAN], 4);
        break;
      }
      case 'hole': {
        const k = Math.max(0, 1 - t / 2.2), a = t * 7;
        const r = 14 * k;
        const centreY = Math.min(hd.y + 8, SCREEN_H - 9 - e.scroll);
        const quarter = Math.PI / 2;
        robot(look.body, null, Math.cos(a) * r, centreY - hd.y + Math.sin(a) * r * 0.4,
          0.6 * k + 0.05, (1 + t) * k + 0.05, Math.floor(a / quarter) * quarter);
        for (let i = 0; i < 8; i++) {
          const angle = a * 1.5 + i * 0.8, radius = 18 - ((t * 20 + i * 3) % 18);
          dot(hd.x + Math.cos(angle) * radius, centreY + Math.sin(angle) * radius * 0.4, i % 2 ? K.PURPLE : K.WHITE);
        }
        break;
      }
      case 'volts': {
        if (t < 1.2) {
          const flick = [K.WHITE, K.LBLUE, K.YELLOW][Math.floor(t * 20) % 3];
          robot(flick, [K.BLUE, K.WHITE], (Math.floor(t * 30) % 2) - 0.5, 0);
          for (let j = 0; j < 2; j++) { // lightning from the current up to the robot
            let x = hd.x + (j ? 8 : -8), y = surf;
            ctx.fillStyle = C64[j ? K.YELLOW : K.WHITE];
            while (y > hd.y - 6) { const nx = x + ((Math.floor(t * 40 + y * 3 + j * 7) % 5) - 2); ctx.fillRect(S(Math.min(x, nx)), SY(y - 3), Math.abs(nx - x) + 1, 3); x = nx; y -= 3; }
          }
        } else {
          const u = t - 1.2; // in bits: six pieces fly off and fall
          for (let i = 0; i < 6; i++) {
            const vx = [-30, -18, -6, 6, 18, 30][i], vy = -50 + (i % 3) * 12;
            dot(hd.x + vx * u, hd.y - 6 + vy * u + 90 * u * u, i % 2 ? look.body : K.GREY, 3, 3);
          }
        }
        break;
      }
      case 'gas': {
        const cough = t < 1.2 ? Math.sin(t * 30) * 1 : 0;
        const slump = Math.min(1, Math.max(0, (t - 1.2) / 0.6));
        robot(t < 0.4 ? look.body : K.LGREEN, [K.GREEN, K.YELLOW], cough, slump * 4, 1, 1, slump * Math.PI / 2 * (hd.flip ? -1 : 1), 1 - Math.max(0, t - 2) / 0.8);
        rise(5, 8, [K.GREEN, K.LGREEN], 5);
        break;
      }
      case 'hell': default: {
        const reach = Math.min(1, t / 0.35), crush = Math.min(1, Math.max(0, (t - 0.6) / 0.4));
        const down = Math.max(0, t - 1.1) * 40;
        const squash = 1 - crush * 0.45;
        // the hand: an arm up out of the pit behind the robot, the palm over it,
        // fingers closing round it
        const top = hd.y - 14 + down, armTop = surf - (surf - top) * reach;
        ctx.fillStyle = C64[K.GREY];
        ctx.fillRect(S(hd.hx - 2), SY(armTop + 4), 4, Math.max(0, surf - armTop));
        robot(look.body, null, (crush > 0 && crush < 1 ? (Math.floor(t * 40) % 2) - 0.5 : 0), down + (1 - squash) * 6, 1 + crush * 0.25, squash);
        if (reach >= 1) {
          const close = Math.min(1, t / 0.6);
          ctx.fillStyle = C64[K.LGREY];
          ctx.fillRect(S(hd.x - 7), SY(top), 14, 3);                       // the palm, over its head
          for (const side of [-1, 1]) ctx.fillRect(S(hd.x + side * (7 - close * 2) - (side > 0 ? 2 : 0)), SY(top + 2), 2, 4 + close * 7); // fingers round it
        }
        break;
      }
    }
  }

  // Dazed: little stars and birds circle the robot's head on a flat ellipse,
  // dimmer while they pass behind it. Returns a drawer for the far or near half.
  const DAZE_SHAPES = {
    star: ['.X.', 'XXX', '.X.'],
    birdUp: ['X.X', '.X.'],   // wings up
    birdDown: ['.X.', 'X.X'], // wings down
  };
  const DAZE_RING = ['star', 'bird', 'star', 'bird'];
  function dazeRing(cx, cy, clock) {
    const turn = (clock / 54) * Math.PI * 2; // about once round a second
    return (near) => DAZE_RING.forEach((kind, k) => {
      const a = turn + (k * Math.PI * 2) / DAZE_RING.length;
      const front = Math.sin(a) > 0;
      if (front !== near) return;
      const shape = kind === 'star' ? DAZE_SHAPES.star : DAZE_SHAPES[((clock >> 3) + k) & 1 ? 'birdUp' : 'birdDown'];
      ctx.fillStyle = C64[kind === 'star' ? (front ? K.YELLOW : K.ORANGE) : (front ? K.WHITE : K.GREY)];
      const x = Math.round(cx + Math.cos(a) * 6) - 1, y = Math.round(cy + Math.sin(a) * 2.5) - 1;
      shape.forEach((row, r) => { for (let c = 0; c < row.length; c++) if (row[c] === 'X') ctx.fillRect(x + c, y + r, 1, 1); });
    });
  }

  // Killed: when the robot finally lands it falls to pieces. Each part hops out
  // and comes to rest on the girder, and the stars and birds circle its head.
  const WRECK = [-13, 11, -4, 3, -18, 17, -8, 7]; // where each part ends up, from the middle
  function drawWreck(p, clock) {
    const look = myLook();
    const img = sprite('stand', look.body, look.trim);
    const fx = p.x - img.width / 2, fy = p.y - img.height;
    const side = p.face < 0 ? -1 : 1;
    let head = null;
    PIECES.forEach(([sx, sy, w, h], k) => {
      const e = Math.min(1, clock / (14 + k * 2));            // each part flies a little longer
      const tx = p.x + WRECK[k] * side - w / 2, ty = p.y - h;  // resting on the girder
      const x = fx + sx + (tx - fx - sx) * e;
      const y = fy + sy + (ty - fy - sy) * e - Math.sin(Math.PI * e) * (6 + (k % 3) * 3);
      ctx.drawImage(img, sx, sy, w, h, S(x), SY(y), w, h);
      if (k === 6) head = { x: S(tx + w / 2), y: SY(ty) };     // the head
    });
    if (clock > 16 && head) { const ring = dazeRing(head.x, head.y - 4, clock); ring(false); ring(true); }
  }

  // Where each part of an assembling robot is: its piece of the sprite, where it
  // is on the way in, and t (1 when it has landed).
  function piecesAt(p, clock) {
    const img = sprite('stand', myLook().body, myLook().trim);
    const fx = p.x - img.width / 2, fy = p.y - img.height;
    const { stagger, flight } = Player.ASSEMBLY;
    const out = [];
    PIECES.forEach(([sx, sy, w, h], k) => {
      const t = (clock - k * stagger) / flight;
      if (t < 0) return;
      const st = p.pieceStarts[k];
      const e = t >= 1 ? 1 : 1 - Math.pow(1 - t, 3); // fast, then easing into place
      const len = Math.hypot(st.dx, st.dy) || 1;
      const bow = st.arc * Math.sin(Math.PI * e);   // swing in on a curve
      const ox = st.dx * (1 - e) - (st.dy / len) * bow;
      const oy = st.dy * (1 - e) + (st.dx / len) * bow;
      out.push({ k, sx, sy, w, h, t, x: fx + sx + ox, y: fy + sy + oy });
    });
    return out;
  }

  // A bot sent up after a death comes out of the Bot Bay's hatch: its parts are
  // aimed from there (wherever the crew's rooms are drawn) to where it appears.
  function aimPieces() {
    const hatch = window.Crew.hatch();
    const rect = view.getBoundingClientRect();
    if (!hatch || !rect.width) return;
    const hx = (hatch.x - rect.left) * SCREEN_W / rect.width, hy = (hatch.y - rect.top) * SCREEN_H / rect.height;
    const scroll = game.endless ? Math.round(game.endless.scroll) : 0;
    const img = sprite('stand', myLook().body, myLook().trim);
    player.pieceStarts = PIECES.map(([sx, sy]) => ({
      dx: hx - (player.x - img.width / 2 + sx), dy: hy - (player.y - img.height + sy + scroll), arc: (Math.random() - 0.5) * 30,
    }));
  }

  // The parts of a new bot still on their way, in the window's pixels, for the
  // crew to draw where they cross outside the game screen.
  function flyingParts() {
    const rect = view.getBoundingClientRect();
    if (!rect.width || !player.pieceStarts) return null;
    const scale = rect.width / SCREEN_W, scroll = game.endless ? Math.round(game.endless.scroll) : 0;
    return piecesAt(player, Player.pose(player).clock ?? Player.ASSEMBLED).filter((pc) => pc.t < 1).map((pc) => ({
      sx: pc.sx, sy: pc.sy, w: pc.w, h: pc.h, scale,
      x: rect.left + pc.x * scale, y: rect.top + (pc.y + scroll) * scale,
    }));
  }

  function drawAssembly(p, clock, apart) {
    if (game.state !== 'play' && !apart) return; // parts start flying once play begins
    const img = sprite('stand', myLook().body, myLook().trim);
    const { flight } = Player.ASSEMBLY;
    piecesAt(p, clock).forEach(({ sx, sy, w, h, t, x, y }) => {
      const dx = S(x), dy = SY(y);
      ctx.drawImage(img, sx, sy, w, h, dx, dy, w, h);
      if (t >= 1 && t < 1 + 6 / flight && !apart) { // a spark where it clanks into place
        ctx.fillStyle = C64[K.WHITE];
        ctx.fillRect(dx - 1, dy - 1, 1, 1);
        ctx.fillRect(dx + w, dy + h, 1, 1);
      }
    });
  }

  function drawCrawlers() {
    for (const c of game.crawlers) {
      const f = Math.floor(game.time * 8 + c.x) % 2 ? 'crawler1' : 'crawler2';
      ctx.drawImage(sprite(f, K.PURPLE, SHARED.crawler, c.dir < 0), S(c.x - 6), SY(c.row * TILE - 5));
    }
  }

  function drawSparks() {
    for (const w of game.warnings) {
      if (Math.floor(w.t * 10) % 2) continue;
      if (w.side) text(ctx, w.side < 0 ? '>' : '<', w.side < 0 ? OX : OX + SCREEN_W - 8, SY(w.y - 4), K.LRED);
      else text(ctx, 'V', S(w.x - 4), OY + 16, w.stone ? K.LGREY : K.LRED);
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(OX, OY, SCREEN_W, SCREEN_H);
    ctx.clip();
    for (const st of game.stones || []) {
      const frame = Math.floor(st.spin / 4) % 2 ? 'stone2' : 'stone1';
      ctx.drawImage(sprite(frame, K.LGREY, [K.DGREY, K.WHITE], st.vx < 0), S(st.x - 4), SY(st.y - 7));
    }
    for (const s of game.sparks) {
      // A two-tone tail on the bullet's own row or column.
      if (s.mode === 'shot') {
        const dx = Math.sign(s.vx), dy = Math.sign(s.vy);
        ctx.fillStyle = C64[K.RED];
        ctx.fillRect(S(s.x - 5 * dx), SY(s.y - 5 * dy), dx ? 2 : 1, dy ? 2 : 1);
        ctx.fillStyle = C64[K.BROWN];
        ctx.fillRect(S(s.x - 7 * dx), SY(s.y - 7 * dy), 1, 1);
      }
      const f = Math.floor(game.time * 20) % 2 ? 'spark1' : 'spark2';
      // a muzzle flash as it fires, then red-hot while it's a shot
      const colour = s.flash ? K.WHITE : s.mode === 'shot' ? K.LRED : K.YELLOW;
      ctx.drawImage(sprite(f, colour, SHARED.spark), S(s.x - 3), SY(s.y - 1));
    }
    ctx.restore();
  }

  function drawParticles() {
    ctx.save();
    ctx.beginPath();
    ctx.rect(OX, OY, SCREEN_W, SCREEN_H);
    ctx.clip();
    for (const q of game.particles) {
      if (q.life < 0.2 && Math.floor(game.time * 20) % 2) continue;
      ctx.fillStyle = C64[q.c];
      ctx.fillRect(S(q.x), SY(q.y), 2, 1);
    }
    ctx.restore();
  }

  function pad(n, len) { return String(n).padStart(len, '0'); }

  function fallAlert() {
    if (!(game.run?.rules >= 12) || (game.state !== 'play' && game.state !== 'dying')) return null;
    const p = player;
    if (game.fallForecast === 'injured') return { text: '! HARD LANDING !', colour: K.YELLOW };
    if (game.fallForecast === 'tumble') return { text: '! TOO FAR - GRAB !', colour: K.LRED };
    if (p.state === 'tumble' && p.tumbleCause === 'fall') {
      // with a rotor fitted, the jump button glides instead
      return env.rotorLevel > 0 ? { text: '! HOLD JUMP TO GLIDE !', colour: K.LRED } : { text: '! HOLD UP TO GRAB !', colour: K.LRED };
    }
    return null;
  }

  // Seconds since a death that a spare bot will replace (the Bot Bay sends it up
  // and the status line says it's coming), or null.
  function botInbound() {
    if (game.state !== 'dying' || game.lives <= 0 || game.bonusStage || game.hazardDeath || game.deathAt === undefined) return null;
    const age = game.time - game.deathAt;
    return age >= INBOUND_AFTER ? age : null;
  }
  const INBOUND_AFTER = 0.6; // (a fall that might still be caught gets a moment first)

  function drawHud() {
    text(ctx, 'SCORE ' + pad(game.score, 6), OX, OY, K.WHITE);
    if (game.players.length > 1) text(ctx, 'PLAYER ' + (game.cur + 1), OX + 16 * 8, OY, myLook().body);
    else {
      // online: the best score anyone has posted on this run code
      const hi = Math.max(Online.on || game.replay ? runTarget() : runTarget() || game.hi, game.score);
      text(ctx, 'HI ' + pad(hi, 6), OX + 16 * 8, OY, game.beatTarget ? K.YELLOW : K.LGREY);
    }
    if (game.endless) text(ctx, 'HEIGHT ' + pad(game.endless.climbed, 3), OX + 30 * 8, OY, K.YELLOW);
    else text(ctx, 'LEVEL ' + pad(game.level, 2), OX + 31 * 8, OY, K.YELLOW);
    const left = game.bolts.filter((b) => !b.got).length;
    if (!game.endless) text(ctx, 'BOLTS ' + pad(left, 2), OX, OY + 8, K.CYAN);
    // rules 15: par time, as a bar under the bolts that shrinks; when it's gone,
    // the bolt stealers come
    const par = Threats.parLeft(game.threats);
    if (par !== null) {
      const w = Math.max(0, Math.round(62 * par / game.threats.par));
      ctx.fillStyle = C64[par > 10 ? K.CYAN : par > 0 ? K.YELLOW : Math.floor(game.time * 6) % 2 ? K.LRED : K.BLACK];
      ctx.fillRect(OX, OY + 15, par > 0 ? w : 62, 1);
    }

    // The replay speed or level name goes in the middle of the second line.
    // (on a bonus stage, the clock instead of the level's name)
    const clock = game.bonusStage ? 'BONUS  TIME ' + pad(Math.ceil(game.bonusStage.time), 2) : null;
    const mid = watchingReplay() ? 'REPLAY ' + (game.replay.paused ? REPLAY_RATES[game.replay.rate] : replayRate()) + 'X' : clock || game.lv.name;
    const inbound = botInbound() !== null || (game.newBot && player.state === 'arrive');
    const beat = game.hiFlash > 0, extra = beat || game.lifeFlash > 0 || game.pointsFlash > 0 || inbound;
    const shown = beat ? (Math.floor(game.time * 3) % 2 ? 'NEW HIGH SCORE!' : '+1 LIFE!')
      : game.lifeFlash > 0 ? 'EXTRA LIFE!' : game.pointsFlash > 0 ? 'BAY FULL +' + BOT_POINTS : inbound ? 'NEW BOT INBOUND!' : mid;
    const alert = fallAlert();
    if (alert) { // rules 12: a hard landing ahead, or a tumble that can still be caught
      const col = Math.floor((10 + 33) / 2 - alert.text.length / 2);
      const on = Math.floor(game.time * 8) % 2 === 0;
      ctx.fillStyle = C64[on ? alert.colour : K.BLACK];
      ctx.fillRect(OX + (col - 1) * 8, OY + 8, (alert.text.length + 2) * 8, 8);
      text(ctx, alert.text, OX + col * 8, OY + 8, on ? K.BLACK : alert.colour);
    } else if (watchingReplay()) {
      text(ctx, mid, OX + 104, OY + 8, K.YELLOW);
      text(ctx, game.replay.paused ? 'RESUME' : 'P:PAUSE', OX + 192, OY + 8, K.LBLUE);
    } else {
      text(ctx, shown, OX + Math.floor((10 + 33) / 2 - shown.length / 2) * 8, OY + 8, extra ? BANNER[Math.floor(game.time * 12) % BANNER.length] : K.ORANGE);
    }
    for (let i = 0; i < Math.max(0, game.lives); i++) {
      ctx.drawImage(sprite('life', myLook().body, myLook().trim), OX + SCREEN_W - 14 - i * 14, OY + 10);
    }
  }

  // Bright colours only, so the black (inverse) letters on the bar stay readable.
  const BANNER = [K.WHITE, K.YELLOW, K.ORANGE, K.LRED, K.PURPLE, K.LBLUE, K.CYAN, K.LGREEN, K.GREEN, K.GREY, K.LGREY];
  const BANNER_L = 6, BANNER_R = 33; // columns of the rainbow bar

  function textAt(str, col, row, colour) { text(ctx, str, OX + col * 8, OY + row * 8, colour); }
  function cell(col, row, colour) { ctx.fillStyle = C64[colour]; ctx.fillRect(OX + col * 8, OY + row * 8, 8, 8); }

  function drawEntry() {
    const en = game.entry;
    const i = en.queue[0];
    const P = game.players[i];
    const blink = Math.floor(game.time * 4) % 2 === 0;
    centre('GAME OVER', 3, K.LRED);
    if (game.players.length > 1) centre('PLAYER #' + (i + 1), 6, lookOf(i).body);
    centre('A NEW HIGH SCORE!', 8, BANNER[Math.floor(game.time * 10) % BANNER.length]);
    centre(pad(P.score, 6) + (game.endless ? '   FLOORS ' + pad(game.endless.climbed, 3) : '   LEVEL ' + pad(P.level, 2)), 10, K.WHITE);
    centre('ENTER YOUR INITIALS', 13, K.CYAN);
    const x0 = OX + (SCREEN_W - 3 * 24) / 2;
    en.letters.forEach((ch, k) => {
      const x = x0 + k * 24;
      text(ctx, ch === ' ' ? '-' : ch, x, OY + 15 * 8, k === en.pos ? K.YELLOW : K.WHITE, 2);
      if (k === en.pos && blink) { ctx.fillStyle = C64[K.YELLOW]; ctx.fillRect(x, OY + 17 * 8 + 2, 16, 2); }
    });
    if (document.body.classList.contains('touch')) {
      centre('STICK UP/DOWN: CHANGE LETTER', 20, K.GREY);
      centre('JUMP: NEXT LETTER, THEN DONE', 21, K.GREY);
    } else {
      centre('UP/DOWN: LETTER  LEFT/RIGHT: MOVE', 20, K.GREY);
      centre('OR TYPE THEM.  FIRE: DONE', 21, K.GREY);
    }
  }

  function drawScores() {
    const sb = game.sb || { tab: 'local' };
    centre('HIGH SCORES', 1, K.YELLOW, 2);
    const blink = Math.floor(game.time * 4) % 2 === 0;
    const boards = BOARDS();
    if (boards.length > 1) {
      const labels = boards.map((b) => (b === sb.tab ? '>' + BOARD_NAMES[b] + '<' : ' ' + BOARD_NAMES[b] + ' '));
      // (five tabs fill the 40 columns with one space between them)
      const str = labels.join(' ');
      const x0 = Math.max(0, Math.floor((40 - str.length) / 2));
      let col = x0;
      boards.forEach((b, i) => { textAt(labels[i], col, 4, b === sb.tab ? K.YELLOW : K.GREY); col += labels[i].length + 1; });
    }
    const COLOURS = [K.WHITE, K.CYAN, K.LGREEN, K.LBLUE, K.PURPLE, K.ORANGE, K.LRED, K.GREY, K.LGREY, K.GREY];
    if (sb.tab === 'local') {
      const newIndex = game.entry && !game.scoresFromTitle ? game.entry.newIndex : -1;
      for (let k = 0; k < TABLE_SIZE; k++) {
        const e = game.scores[k];
        const line = pad(k + 1, 2).replace(/^0/, ' ') + '. ' + (e ? e.name.padEnd(3) + ' ' + pad(e.score, 6) + ' LV' + pad(e.level, 2) + ' ' + (shortCode(e.code) || '---------').padEnd(9) : '... ...... .... .........');
        const sel = e && k === sb.sel && !game.scoresFromTitle;
        centre(line, 6 + k * 2, k === newIndex || sel ? (blink ? K.YELLOW : K.WHITE) : COLOURS[k]);
        if (sel) ctx.drawImage(sprite('arrow', C64_CYCLE[Math.floor(game.time * 30) % C64_CYCLE.length], SHARED.bolt), OX + 24, OY + (6 + k * 2) * 8 + 1);
      }
    } else {
      if (isDailyTab(sb.tab)) centre((sb.tab === 'daily' ? 'DAILY RUN ' : 'ENDLESS ') + Runs.dailyCode().slice(6), 6, K.LGREEN);
      const top = scoresTop(sb);
      if (sb.loading) centre('LOADING...', 12, K.GREY);
      else if (sb.error) centre("COULDN'T REACH THE WORLD TABLE", 12, K.LRED);
      else if (sb.rows && !sb.rows.length) centre(isDailyTab(sb.tab) ? 'NOBODY HAS PLAYED TODAY YET' : 'NO RUNS YET', 12, K.GREY);
      (sb.rows || []).forEach((e, k) => {
        const on = (game.onlineNames || []).includes(e.name); // playing right now: a star
        const line = pad(k + 1, 2).replace(/^0/, ' ') + '.' + (on ? '*' : ' ') + e.name.padEnd(3) + ' ' + pad(e.score, 6) + (endlessTab(sb.tab) ? ' FL' : ' LV') + pad(e.level, 2) + ' ' + shortCode(e.code).padEnd(9);
        const sel = k === sb.sel && !sb.onBack;
        centre(line, top + k, sel ? (blink ? K.YELLOW : K.WHITE) : COLOURS[k]);
        if (sel) ctx.drawImage(sprite('arrow', C64_CYCLE[Math.floor(game.time * 30) % C64_CYCLE.length], SHARED.bolt), OX + 24, OY + (top + k) * 8 + 1);
      });
    }
    const post = game.post && !game.scoresFromTitle ? game.post.status : null;
    if (post === 'sending') centre('POSTING YOUR RUN...', 20, K.GREY);
    if (post === 'sent') centre('ON THE WORLD TABLE: ' + showReplayCode(game.lastReplay.id), 20, K.LGREEN);
    if (post === 'failed') {
      centre("COULDN'T POST YOUR RUN", 20, K.LRED);
      centre('R: RETRY', 21, K.YELLOW);
    }
    if (game.scoresFromTitle || game.scoresAfterGame) centre('PRESS FIRE', 23, Math.floor(game.time * 2) % 2 ? K.LGREEN : K.DGREY);
    else {
      centre(sb.tab === 'local' ? 'R: PLAY THIS RUN CODE' : 'FIRE OR CLICK: RACE OR WATCH IT', 22, K.GREY);
      const back = sb.onBack ? '> BACK <' : 'DOWN: BACK';
      centre((boards.length > 1 ? 'LEFT/RIGHT: TABLE   ' : '') + back, 23, sb.onBack ? K.YELLOW : K.GREY);
    }
  }

  // ---------- demo scene ----------
  // In the style of a C64 crack intro: raster bars in the border, a starfield, a
  // bouncing colour-cycled logo, a ring of dancing sprites and a sine scroller.
  const STARS = Array.from({ length: 90 }, (_, i) => ({ x: (i * 97) % SCREEN_W, y: 4 + ((i * 53) % (SCREEN_H - 8)), layer: i % 3 }));
  // The demo is a crack intro: the "crew" that cracked the game shows off.
  const SCROLL_TEXT = '          YO! THE WTF CREW IS BACK WITH ANOTHER HOT ONE ...  BOTMAN INFINITE  ...  CRACKED, TRAINED AND' +
    ' PUT BACK TOGETHER BY WIEGERTHEFARMER ON A HOT SUMMER NIGHT WITH A 6502 MONITOR AND TOO MUCH COFFEE  ...  +3 TRAINER:' +
    ' ENDLESS LEVELS, A NEW TUNE EVERY TIME, AND GHOSTS OF YOUR BEST RUNS  ...  NO BOLTS WERE HARMED IN THE MAKING OF THIS CRACK' +
    '  ...  GREETINGS FLY OUT TO EVERY SID CHIP STILL SINGING, EVERYONE WHO EVER TYPED SYS 64738, AND ALL THE KIDS WHO WAITED' +
    ' FOR THE DRIVE TO STOP SPINNING  ...  CALL OUR BOARD AT 300 BAUD AND ASK FOR THE ROBOT  ...  PRESS ANY KEY  ...          ';
  // The release notes the crew types up, one line at a time.
  const NFO = NOTES.flatMap(({ title, lines }) => [title, ...lines]);
  const RASTER = [K.BLUE, K.LBLUE, K.CYAN, K.WHITE, K.CYAN, K.LBLUE, K.BLUE, K.BLACK, K.BROWN, K.ORANGE, K.YELLOW, K.WHITE, K.YELLOW, K.ORANGE, K.BROWN, K.BLACK,
    K.RED, K.LRED, K.PURPLE, K.WHITE, K.PURPLE, K.LRED, K.RED, K.BLACK];

  function drawDemo() {
    const t = game.time;
    // raster bars across the whole picture; the screen is then cut out of them
    for (let y = 0; y < CANVAS_H; y++) {
      const k = Math.floor(y / 2 + Math.sin(t * 1.7 + y / 40) * 12 + t * 20);
      ctx.fillStyle = C64[RASTER[((k % RASTER.length) + RASTER.length) % RASTER.length]];
      ctx.fillRect(0, y, CANVAS_W, 1);
    }
    ctx.fillStyle = C64[K.BLACK];
    ctx.fillRect(OX, OY, SCREEN_W, SCREEN_H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(OX, OY, SCREEN_W, SCREEN_H);
    ctx.clip();
    // starfield, three speeds
    for (const st of STARS) {
      const speed = [12, 30, 70][st.layer];
      const x = ((st.x - t * speed) % SCREEN_W + SCREEN_W) % SCREEN_W;
      ctx.fillStyle = C64[[K.DGREY, K.GREY, K.WHITE][st.layer]];
      ctx.fillRect(OX + Math.floor(x), OY + st.y, st.layer === 2 ? 2 : 1, 1);
    }
    // the crew's logo, bouncing, each letter its own colour
    const bounce = Math.abs(Math.sin(t * 2.2)) * 8;
    const logo = 'WTF CREW';
    const lx = OX + Math.floor((SCREEN_W - logo.length * 16) / 2);
    for (let i = 0; i < logo.length; i++) {
      const colour = BANNER[(i + Math.floor(t * 8)) % BANNER.length];
      const wob = Math.sin(t * 3 + i * 0.6) * 2;
      text(ctx, logo[i], lx + i * 16, OY + 12 + 10 - bounce + wob, colour, 2);
    }
    // the release notes, typed out a line at a time
    const line = Math.floor(t / 2.4) % NFO.length;
    centre('PATCH NOTES - N OR TAP HERE', 5, K.CYAN);
    const typed = NFO[line].slice(0, Math.floor((t % 2.4) * 30));
    text(ctx, typed, OX + Math.floor((SCREEN_W - NFO[line].length * 8) / 2), OY + 6 * 8, K.LGREEN);
    // a machine-code monitor, dumping memory as fast as it can
    const addr = (0xc000 + Math.floor(t * 40) * 8) & 0xffff;
    const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');
    for (let r = 0; r < 2; r++) {
      const a = (addr + r * 8) & 0xffff;
      let bytes = '';
      for (let b = 0; b < 8; b++) bytes += ' ' + hex((a * 73 + b * 151 + (a >> 3)) & 0xff, 2);
      text(ctx, '>' + hex(a, 4) + bytes, OX + 4 * 8, OY + (8 + r) * 8, r ? K.DGREY : K.GREY);
    }
    // a ring of robots, dancing
    for (let k = 0; k < 8; k++) {
      const a = t * 1.3 + (k * Math.PI * 2) / 8;
      const x = OX + SCREEN_W / 2 + Math.cos(a) * 110 - 8;
      const y = OY + 108 + Math.sin(a) * 18 - 6;
      const pose = ['walk1', 'cheer', 'walk2', 'arrive'][(Math.floor(t * 6) + k) % 4];
      ctx.drawImage(sprite(pose, [K.LGREEN, K.CYAN, K.YELLOW, K.LRED, K.PURPLE, K.ORANGE, K.LBLUE, K.WHITE][k], SHARED.player, Math.cos(a) < 0), Math.round(x), Math.round(y));
    }
    // copper bars behind the scroller
    for (let y = 0; y < 26; y++) {
      ctx.fillStyle = C64[[K.BLUE, K.BLUE, K.LBLUE, K.CYAN, K.WHITE, K.CYAN, K.LBLUE, K.BLUE][Math.floor((y + t * 20) % 8)]];
      ctx.fillRect(OX, OY + 150 + y, SCREEN_W, 1);
    }
    ctx.fillStyle = C64[K.BLACK];
    ctx.fillRect(OX, OY + 153, SCREEN_W, 20);
    // the sine scroller
    const pos = t * 90;
    const first = Math.floor(pos / 16);
    for (let i = 0; i < 22; i++) {
      const idx = (first + i) % SCROLL_TEXT.length;
      const x = i * 16 - (pos % 16);
      const y = 155 + Math.sin((x + t * 160) / 45) * 6;
      text(ctx, SCROLL_TEXT[idx], OX + Math.round(x), OY + Math.round(y), BANNER[(idx + Math.floor(t * 10)) % BANNER.length], 2);
    }
    ctx.restore();
    const blink = Math.floor(t * 2) % 2 === 0;
    // No "press for sound" nag: where the browser holds the sound back, the first
    // click or tap on the scene quietly starts its music.
    const touch = document.body.classList.contains('touch');
    if (blink) centre(touch ? 'PRESS JUMP TO START' : 'PRESS ANY KEY TO START', 23, K.YELLOW);
    // which build this is, so you can tell what version you're playing
    const build = String(window.BOTMAN_BUILD || 'DEV').toUpperCase().replace(/[^A-Z0-9 :.\-]/g, '').slice(0, 38);
    centre('BUILD ' + build, 24, K.DGREY);
  }

  // The title, laid out like a C64 text screen: 40 columns by 25 rows.
  function drawTitle() {
    const t = game.titleTime;
    const blink = Math.floor(game.time * 3) % 2 === 0;

    centre('WIEGERTHEFARMER', 1, K.WHITE);
    centre('PRESENTS', 3, K.WHITE);
    drawTitleRobot(t); // behind the bar, so it seems to climb out of it

    // Rainbow bar in inverse letters; its stripes drift slowly.
    const shift = Math.floor(t * 6);
    for (let c = BANNER_L; c <= BANNER_R; c++) {
      const col = BANNER[(c + shift) % BANNER.length];
      for (let r = 6; r <= 8; r++) cell(c, r, col);
    }
    const name = 'BOTMAN INFINITE';
    const nc = Math.floor((40 - name.length) / 2);
    for (let i = 0; i < name.length; i++) textAt(name[i], nc + i, 7, K.BLACK);

    const m = game.menu;
    centre('(C) 2026', 10, K.CYAN);
    if (game.tuneShown > 0 || game.titleTime < 4) textAt('TUNE ' + pad(game.tune, 3), 31, 10, K.GREY);
    const news = game.bestNews && game.time - game.bestNews.at < 12 ? game.bestNews : null;
    if (news && !m.run) centre('NEW CHALLENGER! ' + news.name + ' ' + pad(news.score, 6), 11, BANNER[Math.floor(game.time * 10) % BANNER.length]);
    else centre(m.run ? (m.lava ? 'ENDLESS ' + m.run.slice(6) + '  ' + hazardFor(m.run).name : runLabel(m.run)) : m.step !== 'mode' && m.lava ? 'ENDLESS: CLIMB, NEVER FALL IN!' : 'AN ENDLESS GIRDER CLIMB', 11, m.run ? K.YELLOW : K.CYAN);
    // the best scores: the world's all-time, today's daily run and today's endless
    const bestLine = (label, r, y, colour) => textAt(label.padEnd(9) + (r ? pad(r.score, 6) + ' ' + r.name : '   ---'), 11, y, colour);
    if (Online.on) {
      bestLine('WORLD', game.worldBest, 13, K.ORANGE);
      bestLine('DAILY', game.dailyBest, 14, K.YELLOW);
      bestLine('ENDLESS', game.endlessBest, 15, K.LRED);
      const n = Math.max(game.online || 0, (game.onlineNames || []).length);
      if (n > 0 && m.step === 'mode') {
        const names = (game.onlineNames || []).slice(0, 5).map((x) => '*' + x).join(' ');
        centre(n + ' ONLINE' + (names ? '  ' + names : ''), 22, K.LGREEN);
      }
    } else {
      const best = game.scores[0];
      centre(best ? 'HI SCORE ' + pad(best.score, 6) + ' ' + best.name : 'HI SCORE ' + pad(0, 6), 13, K.ORANGE);
    }
    if (m.step === 'mode' && loadSaved() && !game.paused) {
      const flash = Math.floor(game.time * 2) % 2 === 0;
      centre('C  CONTINUE SAVED RUN', CONTINUE_ROW, flash ? K.LGREEN : K.GREEN);
    }

    // The questions. Answered ones show their number; the current one blinks.
    const arrow = (row) => ctx.drawImage(sprite('arrow', C64_CYCLE[Math.floor(game.time * 30) % C64_CYCLE.length], SHARED.bolt), OX + 8, OY + row * 8 + 1);
    const hint = (str) => {
      if (sound.muted) centre('SOUND OFF - PRESS M', 24, K.LRED);
      else if (!sound.running && blink) centre('TAP OR CLICK HERE FOR SOUND', 24, K.LRED);
      else centre(str, 24, K.DGREY);
    };
    if (MENU[m.step]) {
      const q = { play: 'WHICH GAME ?', which: 'WHICH RUN ?' }[m.step];
      if (q) textAt(q, 8, MENU_ROW - 1, K.LBLUE);
      MENU[m.step].forEach((label, i) => {
        const sel = m.value === i + 1;
        const extra = (m.step === 'which' || m.step === 'play') && i === 1 ? '  ' + Runs.dailyCode().slice(6) : '';
        textAt((i + 1) + '  ' + label + extra, 8, MENU_ROW + i, sel ? K.YELLOW : K.LBLUE);
        if (sel) arrow(MENU_ROW + i);
      });
      if (!game.paused) hint(m.step === 'mode' ? 'FIRE: PICK  P: PAUSE' : 'UP/DOWN: CHOOSE  FIRE: PICK');
      return;
    }
    if (m.step === 'code') {
      textAt('ENTER A RUN CODE ?', 8, 18, K.LBLUE);
      const ce = m.code;
      for (let i = 0; i < 8; i++) {
        const col = 13 + i + (i >= 4 ? 1 : 0);
        const ch = ce.letters[i] === ' ' ? '.' : ce.letters[i];
        if (i === ce.pos && blink) { cell(col, 20, K.YELLOW); textAt(ch, col, 20, K.BLACK); } else textAt(ch, col, 20, K.WHITE);
      }
      textAt('-', 17, 20, K.GREY);
      arrow(20);
      centre('TYPE IT, OR UP/DOWN AND LEFT/RIGHT', 22, K.GREY);
      hint('FIRE: DONE   NOTHING TYPED: BACK');
      return;
    }
    const answer = (val, active, col, row, colour) => {
      if (active) {
        if (blink) { cell(col, row, colour); textAt(String(val), col, row, K.BLACK); } else textAt(String(val), col, row, colour);
      } else if (val) textAt(String(val), col, row, colour);
    };
    for (let i = 0; i < 1; i++) {
      const used = m.step === 'players' || i < m.players;
      const colour = used ? lookOf(i).body : K.DGREY;
      textAt('SPEED (1-8) ?', 9, 20 + i, colour);
      // each player's robot, in its own colours
      if (used) ctx.drawImage(sprite('life', lookOf(i).body, lookOf(i).trim), OX + 6 * 8 + 4, OY + (20 + i) * 8 + 2);
      const done = m.step === 'speed' && i < m.cur;
      const active = m.step === 'speed' && i === m.cur;
      if (used && (done || active)) answer(active ? m.value : m.speeds[i], active, 23, 20 + i, colour);
    }
    // Colour-cycling arrow pointing at the current question.
    textAt('BACK', 9, SPEED_BACK_ROW, m.onBack ? K.YELLOW : K.LBLUE);
    arrow(m.onBack ? SPEED_BACK_ROW : m.step === 'players' ? 18 : 20 + m.cur);
    hint(m.onBack ? 'UP: SPEED  FIRE: BACK' : 'LEFT/RIGHT: CHANGE  DOWN: BACK');
  }

  function runLabel(code) {
    return code.startsWith('DAILY-') ? 'DAILY RUN ' + code.slice(6) : 'RUN CODE ' + code;
  }

  function drawReplays() {
    const rv = game.rv;
    const favs = rv.mode === 'favs';
    centre(favs ? 'FAVOURITES' : 'REPLAYS', 1, K.YELLOW, 2);
    if (Online.on) centre(favs ? (loadName() ? 'YOURS (' + loadName() + '), NEWEST FIRST' : 'POST A RUN FIRST: YOUR INITIALS') : 'THE LATEST RUNS, NEWEST FIRST', 3, K.GREY);
    const rows = rv.rows;
    if (favs && rows.length) {
      textAt('LEVEL            RUN          LV', 3, 4, K.GREY);
      rows.forEach((f, i) => {
        const sel = i === rv.sel;
        const line = (f.kind === 'run' ? 'WHOLE RUN' : f.title || 'LEVEL').slice(0, 16).padEnd(16) + ' ' + shortCode(f.code).padEnd(12) + ' ' + pad(f.level, 2);
        textAt(line, 3, 6 + i, sel && !rv.onBack ? K.YELLOW : f.kind === 'run' ? K.LGREEN : K.LBLUE);
        if (sel && !rv.onBack) ctx.drawImage(sprite('arrow', C64_CYCLE[Math.floor(game.time * 30) % C64_CYCLE.length], SHARED.bolt), OX + 4, OY + (6 + i) * 8 + 1);
      });
      if (rv.message) centre(rv.message, 19, K.LRED);
      drawActions(replayActions(rv), rv.onBack ? 'back' : null);
      return;
    }
    if (!rows.length) {
      if (rv.loading) centre('LOADING...', 10, K.GREY);
      else if (rv.error) centre("COULDN'T REACH THE WORLD DATABASE", 10, K.LRED);
      else centre(!Online.on ? 'WORLD REPLAYS ARE OFFLINE' : favs ? 'NO FAVOURITES YET' : 'NO RUNS IN THE WORLD YET', 8, K.WHITE);
      if (favs && !rv.loading) centre('F ON A LEVEL CLEAR OR RUN SUMMARY', 10, K.GREY);
      drawActions(replayActions(rv), rv.onBack ? 'back' : null);
      return;
    }
    textAt('RUN        WHO  SCORE   LV  DATE', 3, 4, K.GREY);
    rows.forEach((r, i) => {
      const sel = i === rv.sel;
      const when = r.when ? new Date(r.when).toISOString().slice(5, 10) : '-----';
      const run = shortCode(r.code);
      const line = run.padEnd(10) + ' ' + (r.name || '???').padEnd(3) + '  ' + pad(r.score, 6) + '  ' + pad(r.level, 2) + '  ' + when;
      textAt(line, 3, 6 + i, sel && !rv.onBack ? K.YELLOW : K.LBLUE);
      if (sel && !rv.onBack) ctx.drawImage(sprite('arrow', C64_CYCLE[Math.floor(game.time * 30) % C64_CYCLE.length], SHARED.bolt), OX + 4, OY + (6 + i) * 8 + 1);
    });
    const cur = rows[rv.sel];
    if (cur) centre('REPLAY CODE ' + showReplayCode(cur.id), 19, K.WHITE);
    drawActions(replayActions(rv), rv.onBack ? 'back' : null);
  }
  const C64_CYCLE = [K.WHITE, K.RED, K.CYAN, K.PURPLE, K.GREEN, K.BLUE, K.YELLOW, K.ORANGE, K.BROWN, K.LRED, K.DGREY, K.GREY, K.LGREEN, K.LBLUE, K.LGREY];

  // The robot rises out of the bar in its spread-arms pose, then shows off its
  // moves along the top of it, over and over: it walks out, stops and blinks,
  // takes a running jump (the real arc), walks on and cheers, turns back, hops on
  // the spot, trips into a spinning tumble, lies dazed under its circling stars
  // and birds, springs up with its arms flung wide, and walks home.
  const BOUNCE_DY = [-2, -2, 0, 0, 2, 2];
  // When the title tune's opening notes sound, in seconds from its start (see the
  // opening in sid.js: a rest of 4 rows, a note every 9, then 13 rows of ringing, at
  // 0.12s a row): the robot rises out of the bar a third at a time on do, mi and
  // so, holds its arms wide while the chord rings, and sets off when the tune does.
  const TITLE_NOTES = [0.48, 1.56, 2.64], TITLE_MAIN = 4.2;
  const TITLE_SWAP = 60; // seconds on one tune before the robot falls apart and the next begins
  const BAR_SPAN = (BANNER_R + 1 - BANNER_L) * 8 - 24; // how far along the bar it can go

  // Its routine is made up as it goes, from its real moves, so no two visits to
  // the title look the same: walks of any length either way, blinks, looks round,
  // running jumps, jumping jacks, cheers, lying flat, and now and then a trip into
  // a spinning tumble and a daze.
  function titleMoves(rnd, x0, first) {
    const moves = [];
    let x = x0, t = 0;
    const add = (m) => { moves.push({ ...m, t0: t, x0: x }); t += m.time; x += m.dx || 0; };
    // first it runs the length of the bar (about game speed 5: twelve steps a
    // second), and only at the far end starts showing off
    if (first) { const steps = Math.floor((BAR_SPAN - x) / 4); add({ kind: 'walk', dir: 1, steps, time: steps / 12, dx: steps * 4 }); }
    const JUMP = Player.JUMP_DX.reduce((a, b) => a + b, 0);
    const room = (dir) => (dir > 0 ? BAR_SPAN - x : x);
    for (let n = 0; n < 12; n++) {
      const r = rnd();
      let dir = rnd() < 0.5 ? -1 : 1;
      if (room(dir) < 24) dir = -dir;
      if (r < 0.34) {
        const steps = Math.max(2, Math.min(Math.floor(room(dir) / 4), 3 + Math.floor(rnd() * 14)));
        add({ kind: 'walk', dir, steps, time: steps / (5 + rnd() * 4), dx: dir * steps * 4 });
      } else if (r < 0.48 && room(dir) > JUMP) add({ kind: 'jump', dir, time: Player.JUMP_DY.length / 12, dx: dir * JUMP });
      else if (r < 0.58) add({ kind: 'jump', dir: 0, face: dir, time: Player.JUMP_DY.length / 12 });
      else if (r < 0.66) add({ kind: 'blink', dir, time: 0.6 + rnd() * 0.8 });
      else if (r < 0.74) add({ kind: 'look', dir, time: 1.2 + rnd() });
      else if (r < 0.82) add({ kind: 'cheer', dir, time: 0.8 + rnd() });
      else if (r < 0.9) add({ kind: 'flat', dir, time: 0.8 + rnd() });
      else {
        add({ kind: 'tumble', dir, time: 0.75 });
        add({ kind: 'daze', dir, time: 1.6 + rnd() * 1.2 });
        add({ kind: 'spring', dir, time: 0.5 });
      }
    }
    return { moves, length: t, end: x };
  }

  function drawTitleRobot(t) {
    const top = OY + 6 * 8;                  // top edge of the bar
    const left = OX + BANNER_L * 8 + 8;
    if (game.titleSwapAt !== undefined && game.titleBotAt) {
      // coming apart: its parts fly up and away, then fall out of sight
      const u = t - game.titleSwapAt, img = sprite('stand', LOOKS[0].body, LOOKS[0].trim);
      PIECES.forEach(([sx, sy, w, h], k) => {
        const dir = k % 2 ? 1 : -1;
        const x = game.titleBotAt.x + sx + dir * (6 + k * 5) * u * 3;
        const y = game.titleBotAt.y + sy - 40 * u + 90 * u * u;
        ctx.drawImage(img, sx, sy, w, h, Math.round(x), Math.round(y), w, h);
      });
      return;
    }
    if (t < TITLE_MAIN) {
      // rising a third at a time, each step on one of the opening's notes
      const img = sprite('arrive', LOOKS[0].body, LOOKS[0].trim);
      let up = 0;
      TITLE_NOTES.forEach((at) => { if (t > at) up += Math.min(1, (t - at) / 0.35) / 3; });
      if (up > 0) ctx.drawImage(img, left, Math.round(top - img.height * up));
      return;
    }
    // the routine, made up a dozen moves at a time and carried on from where it got to
    const tb = game.titleBot || (game.titleBot = { from: TITLE_MAIN, part: titleMoves(Math.random, 0, true) });
    while (t >= tb.from + tb.part.length) { tb.from += tb.part.length; tb.part = titleMoves(Math.random, tb.part.end); }
    const lt = t - tb.from;
    const m = tb.part.moves.find((mv) => lt < mv.t0 + mv.time) || tb.part.moves[tb.part.moves.length - 1];
    const u = Math.min(1, (lt - m.t0) / m.time); // 0..1 through this move
    let flip = (m.face || m.dir) < 0;
    let name = 'stand', x = m.x0, lift = 0, rot = 0, eyes, daze;
    if (m.kind === 'walk') {
      const step = Math.min(m.steps - 1, Math.floor(u * m.steps));
      x = m.x0 + m.dir * 4 * (step + 1);
      name = ['walk1', 'walk2'][step % 2];
    } else if (m.kind === 'jump') {
      const k = Math.min(Player.JUMP_DY.length - 1, Math.floor(u * Player.JUMP_DY.length));
      for (let i = 0; i <= k; i++) { lift -= Player.JUMP_DY[i]; x += m.dir * Player.JUMP_DX[i]; }
      if (!m.dir) x = m.x0;
      name = m.dir ? 'leap' : 'arrive'; // straight up: a jumping jack
    } else if (m.kind === 'blink') {
      eyes = Math.floor(u * 10) & 1;
    } else if (m.kind === 'look') {
      flip = Math.floor(u * 4) % 2 ? !flip : flip; // looks one way, then the other
    } else if (m.kind === 'cheer') {
      name = 'cheer';
    } else if (m.kind === 'flat') {
      name = 'lie1';
    } else if (m.kind === 'tumble') {
      const k = Math.floor(u * 12);          // two spinning bounces, as when it dies
      name = 'climbB'; rot = (k >> 1) % 4;
      lift = -BOUNCE_DY.slice(0, (k % 6) + 1).reduce((a, b) => a + b, 0);
    } else if (m.kind === 'daze') {
      name = Math.floor(u * 12) % 2 ? 'lie1' : 'lie2';
      daze = (lt - m.t0) * 60;
    } else if (m.kind === 'spring') {
      name = 'arrive';
    }
    const img = sprite(name, LOOKS[0].body, LOOKS[0].trim, flip, rot);
    const x0 = Math.round(left + x), y0 = Math.round(rot ? top - 6 - img.height / 2 - lift : top - img.height - lift);
    game.titleBotAt = { x: x0, y: y0 + img.height - 12 }; // where it stands, should it come apart
    const ring = daze !== undefined && dazeRing(flip ? x0 + img.width - 3 : x0 + 3, y0 - 5, daze);
    if (ring) ring(false);
    ctx.drawImage(img, x0, y0);
    if (ring) ring(true);
    if (eyes !== undefined) {
      ctx.fillStyle = C64[eyes ? K.WHITE : K.YELLOW];
      ctx.fillRect(x0 + 4, y0 + 3, 2, 1);
      ctx.fillRect(x0 + 10, y0 + 3, 2, 1);
    }
  }

  function drawPractice() {
    const p = game.practiceMenu;
    centre('PRACTICE', 1, K.YELLOW, 2);
    if (p.edit) {
      centre('EDIT SEED', 5, K.LBLUE);
      centre('UP: NEXT CHARACTER', 8, K.GREY);
      for (let i = 0; i < 16; i++) {
        const selected = i === p.edit.pos;
        if (selected) cell(i + 12, 10, K.YELLOW);
        textAt(p.edit.chars[i] === ' ' ? '.' : p.edit.chars[i], i + 12, 10, selected ? K.BLACK : K.WHITE);
      }
      centre('DOWN: PREVIOUS CHARACTER', 12, K.GREY);
      centre('FIRE: USE SEED', 16, K.YELLOW);
      centre('ESC: CANCEL', 18, K.LBLUE);
      centre('TYPE A CODE OR A 32-BIT NUMBER', 22, K.GREY);
      return;
    }
    if (p.picker) {
      const { field, index } = p.picker;
      centre('SELECT ' + field.toUpperCase(), 3, K.CYAN);
      practiceChoices(p, field).forEach((label, i) => textAt((i === index ? '> ' : '  ') + label, 9, 5 + i, i === index ? K.YELLOW : K.LBLUE));
      centre('ESC: BACK', 22, K.LBLUE);
      centre('UP/DOWN: SELECT   FIRE: USE', 24, K.GREY);
      return;
    }
    centre(p.message.slice(0, 40), 4, p.message.startsWith('BAD') ? K.LRED : K.GREY);
    const field = p.mode ? 'hazard' : 'style';
    const rows = [
      'MODE     < ' + practiceChoices(p, 'mode')[p.mode] + ' >',
      field.toUpperCase().padEnd(9) + '< ' + practiceChoices(p, field)[p[field]] + ' >',
      'SEED       ' + p.seed,
      'LEVEL      < ' + String(p.level).padStart(4) + ' >',
      'SPEED      < ' + String(p.speed).padStart(4) + ' >',
      'NEW SEED', 'PLAY', 'BACK',
    ];
    rows.forEach((label, i) => textAt((p.sel === i ? '> ' : '  ') + label, 4, PRACTICE_ROWS[i], p.sel === i ? K.YELLOW : K.LBLUE));
    centre('ARROWS: CHANGE   FIRE: PICK', 24, K.GREY);
  }

  function drawPatchNotes() {
    const n = game.notes, note = NOTES[n.page];
    centre('PATCH NOTES', 1, K.YELLOW, 2);
    centre(note.title, 5, K.CYAN);
    note.lines.forEach((line, i) => textAt(line, 1, 8 + i, K.WHITE));
    centre('<  PAGE ' + (n.page + 1) + ' / ' + NOTES.length + '  >', 18, n.sel === 0 ? K.YELLOW : K.LBLUE);
    centre('FEEDBACK - GITHUB ISSUES', 20, n.sel === 1 ? K.YELLOW : K.LBLUE);
    centre('BACK', 22, n.sel === 2 ? K.YELLOW : K.LBLUE);
    centre('LEFT/RIGHT: PAGE   ESC: BACK', 24, K.GREY);
  }

  function drawReplayCode() {
    const ce = game.replayCode;
    centre('REPLAY CODE', 1, K.YELLOW, 2);
    centre('UP: NEXT DIGIT', 8, K.GREY);
    for (let i = 0; i < 12; i++) {
      const col = 13 + i + Math.floor(i / 4), selected = i === ce.pos;
      if (selected) cell(col, 10, K.YELLOW);
      textAt(ce.digits[i] === ' ' ? '.' : ce.digits[i], col, 10, selected ? K.BLACK : K.WHITE);
    }
    textAt('-', 17, 10, K.GREY);
    textAt('-', 22, 10, K.GREY);
    centre('DOWN: PREVIOUS DIGIT', 12, K.GREY);
    centre('FIRE: LOAD', 16, K.YELLOW);
    centre('ESC: BACK', 18, K.LBLUE);
    centre(ce.message || 'TYPE OR PASTE A REPLAY CODE', 22, ce.message ? K.LRED : K.GREY);
  }

  function drawReplayShare() {
    const share = game.replayShare;
    centre('SHARE REPLAY', 1, K.YELLOW, 2);
    centre(share.code, 8, K.WHITE, 2);
    centre('COPY CODE', 15, share.back ? K.LBLUE : K.YELLOW);
    centre('BACK', 17, share.back ? K.YELLOW : K.LBLUE);
    centre(share.message || 'SEND THIS CODE TO A FRIEND', 22, K.GREY);
  }

  // The store is a full-screen scene (src/shop.js); here is what goes in it.
  function storeCards() {
    const u = game.upgrades, r15 = game.run.rules >= 15, bank = game.crewBolts;
    const sp = u.spare || { shields: 0, boots: 0, rotors: 0 };
    const kit = (kind, title, cost, have, spare, max) => {
      const full = r15 ? have && spare >= MAX_SPARE : have >= max;
      const card = { kind, title, price: String(cost), bolt: true, level: kind === 'boots' && !r15 ? Math.min(MAX_BOOTS, u.boots + 1) : 1 };
      card.ok = !full && bank >= cost;
      if (full) { card.status = r15 ? 'FULL' : 'MAX'; card.statusColour = K.GREY; }
      else if (r15 && have) { card.status = spare ? 'SPARE ' + spare : 'FITTED'; card.statusColour = spare ? K.LBLUE : K.LGREEN; }
      else if (!r15 && kind !== 'shield' && have) card.status = 'LV ' + have + '/' + max;
      else if (!r15 && kind === 'shield' && have) card.status = 'HAVE ' + have;
      if (!full && bank < cost) { card.status = 'NEED ' + (cost - bank); card.statusColour = K.LRED; }
      return card;
    };
    return [
      kit('shield', 'SHIELD', SHIELD_COST, u.shields, sp.shields, Infinity),
      kit('boots', 'BOOTS', BOOTS_COST, u.boots, sp.boots, MAX_BOOTS),
      kit('rotor', 'ROTOR', ROTOR_COST, u.rotor > 0 ? (r15 ? 1 : u.rotor) : 0, sp.rotors, MAX_ROTOR),
      { kind: 'salvage', title: 'SALVAGE', price: '+' + lifeSalvage(), bolt: true, ok: game.lives > 1,
        ...(game.lives > 1 ? {} : { status: 'LAST', statusColour: K.LRED }) },
      { kind: 'go', title: 'GO', price: 'LEVEL', ok: true, status: String(game.shop.nextLevel), statusColour: K.WHITE },
    ];
  }

  // What the owner says: what you just bought, else a word about the part
  // you're looking at.
  function storeTalk() {
    const shop = game.shop, r15 = game.run.rules >= 15, u = game.upgrades;
    if (shop.message) return [shop.message];
    if (!shop.moved && shop.frame < 150) return ["AYE, WHAT'LL IT BE?", shop.damagedLegs ? 'THOSE LEGS LOOK ROUGH.' : 'LOOKING SHARP TODAY.'];
    switch (shop.choice) {
      case 0: return r15 && u.shields ? ['ONE SHIELD A BOT. ANOTHER', 'WAITS FOR YOUR NEXT ONE.'] : ['A SHIELD TAKES ONE HIT', 'SO YOU DON\'T HAVE TO.'];
      case 1: return r15 && u.boots ? ['ONE PAIR A BOT. ANOTHER', 'WAITS FOR YOUR NEXT ONE.'] : ['JUMP BOOTS: JUMP HIGHER', 'AND FURTHER.'];
      case 2: return r15 ? [ROTOR_GLIDES + ' GLIDES IN A ROTOR.', 'HOLD JUMP AS YOU FALL.'] : ['A ROTOR. HOLD JUMP', 'AS YOU FALL TO GLIDE.'];
      case 3: return game.lives > 1 ? ['SCRAP A SPARE BOT', 'FOR ' + lifeSalvage() + ' BOLTS OF PARTS?'] : ['NOT YOUR LAST BOT.', 'I WON\'T DO IT.'];
      default: return ['OFF YOU GO, THEN.', 'LEVEL ' + shop.nextLevel + '. MIND THE GAPS!'];
    }
  }

  function drawUpgradeStore() {
    const shop = game.shop, u = game.upgrades, r15 = game.run.rules >= 15;
    const said = storeTalk().join('|');
    if (said !== shop.said) { shop.said = said; shop.talkAt = shop.frame; }
    window.Shop.draw(ctx, OX, OY, {
      frame: shop.frame, look: myLook(), bolts: game.crewBolts, lives: game.lives, lifeBolts: LIFE_BOLTS,
      kit: { shield: u.shields > 0, boots: u.boots > 0, bootLevel: r15 ? 1 : u.boots, rotor: u.rotor > 0,
        glides: r15 ? u.rotor : 3, damaged: !!shop.damagedLegs },
      spare: r15 ? u.spare : null, cards: storeCards(), choice: shop.choice, say: storeTalk(),
      talking: shop.frame - shop.talkAt < 50, fit: shop.fit,
    });
  }

  function draw() {
    if (game.state === 'power') { drawPower(); return; }
    if (game.state === 'boot') { /* the demo draws its own border */ }
    else if (game.state === 'loading') drawLoadingBorder();
    else drawBorder(game.state === 'boot' ? K.LBLUE : ['title', 'entry', 'scores', 'replays', 'challenge', 'practice', 'notes', 'replayCode', 'replayShare'].includes(game.state) ? K.GREEN : game.scheme.border);

    switch (game.state) {
      case 'boot':
        drawDemo();
        return;
      case 'loading':
        centre('LOADING', 12, K.WHITE);
        return;
      case 'title':
        drawTitle();
        return;
      case 'entry':
        drawEntry();
        return;
      case 'scores':
        drawScores();
        return;
      case 'replays':
        drawReplays();
        return;
      case 'practice':
        drawPractice();
        return;
      case 'notes':
        drawPatchNotes();
        return;
      case 'replayCode':
        drawReplayCode();
        return;
      case 'replayShare':
        drawReplayShare();
        return;
      case 'upgradeStore':
        drawUpgradeStore();
        return;
      case 'challenge':
        drawChallenge();
        return;
    }

    const scroll = game.endless ? Math.round(game.endless.scroll) : 0;
    ctx.save();
    // the last life lost: close in on the robot, up to twice the size
    if (game.zoom) {
      ctx.beginPath(); ctx.rect(OX, OY + 16, SCREEN_W, SCREEN_H - 16); ctx.clip();
      const e = Math.min(1, game.zoom.t / 0.8);
      const k = 1 + e * e * (3 - 2 * e);
      const half = SCREEN_W / (2 * k), halfH = (SCREEN_H - 16) / (2 * k);
      const death = game.hazardDeath;
      const focusX = death ? death.hx : player.x;
      const focusY = death ? death.y : player.y;
      const tx = Math.max(half, Math.min(SCREEN_W - half, focusX));
      const ty = Math.max(16 + halfH, Math.min(SCREEN_H - halfH, focusY - 6 + scroll));
      const cx = SCREEN_W / 2 + (tx - SCREEN_W / 2) * e, cy = (SCREEN_H + 16) / 2 + (ty - (SCREEN_H + 16) / 2) * e;
      ctx.translate(OX + SCREEN_W / 2, OY + (SCREEN_H + 16) / 2);
      ctx.scale(k, k);
      ctx.translate(-(OX + cx), -(OY + cy));
    }
    // a hard landing shakes the screen, up and down only, like the C64's fine scroll
    if (game.shake > 0) ctx.translate(0, Math.round(Math.sin(game.time * 90) * Math.min(3, game.shake * 12)));
    // endless: the tower shows below the two HUD lines, gliding up as you climb
    if (game.endless) { ctx.beginPath(); ctx.rect(OX, OY + 16, SCREEN_W, SCREEN_H - 16); ctx.clip(); }
    ctx.translate(0, scroll);
    drawLevel();
    drawWalls();
    drawSwings();
    drawBolts();
    if (game.threats) drawThreats();
    drawCrawlers();
    // the screen's edges join up: near one, the robot (and its ghost) also shows
    // coming in at the other
    for (const dx of [-SCREEN_W, 0, SCREEN_W]) {
      ctx.save(); ctx.translate(dx, 0);
      drawGhost();
      drawPlayer();
      ctx.restore();
    }
    drawSparks();
    drawParticles();
    ctx.translate(0, -scroll);
    drawLava();
    if (game.state === 'dying' && game.hazardDeath) {
      ctx.translate(0, scroll);
      drawHazardDeath(game.hazardDeath);
    }
    ctx.restore();
    drawHud();
    if (game.repair) drawBoltStoreCutaway(game.repair);
    else if (game.state === 'play' && player.damagedLegs && !game.paused && !game.replay?.paused) {
      let message = 'LEGS DAMAGED';
      if (game.repair) message = 'REBUILD BAY  FITTING NEW LEGS';
      else if (game.repairHold) message = 'CALLING REBUILD BAY ' + Math.floor(game.repairHold * 100 / REPAIR_HOLD) + '%';
      else if (canCallForRepair() && game.run.rules >= 11) message = 'CROUCH + JUMP TO CALL  ' + game.crewBolts + '/' + REPAIR_COST;
      else if (canCallForRepair()) message = game.crewBolts >= REPAIR_COST
        ? 'HOLD UP TO REPAIR  ' + REPAIR_COST + ' BOLTS'
        : 'HOLD UP TO CALL   BOLTS ' + game.crewBolts + '/' + REPAIR_COST;
      else if (game.crewBolts < REPAIR_COST) message = 'LEGS DAMAGED  BOLTS ' + game.crewBolts + '/' + REPAIR_COST;
      const w = (message.length + 2) * 8;
      ctx.fillStyle = C64[K.BLACK];
      ctx.fillRect(OX + (SCREEN_W - w) / 2, OY + 24 * 8 - 1, w, 8);
      centre(message, 24, K.YELLOW);
    }

    const box = (rows, wide, frame) => {
      ctx.fillStyle = C64[K.BLACK];
      const w = wide ? 256 : 192, x = OX + (SCREEN_W - w) / 2, y = OY + rows[0] * 8 - 4, h = (rows[1] - rows[0] + 1) * 8 + 8;
      ctx.fillRect(x, y, w, h);
      if (frame === undefined) return;
      // a two-pixel border, a pixel in from the edge, like a C64 window
      ctx.fillStyle = C64[frame];
      ctx.fillRect(x + 1, y + 1, w - 2, 2); ctx.fillRect(x + 1, y + h - 3, w - 2, 2);
      ctx.fillRect(x + 1, y + 1, 2, h - 2); ctx.fillRect(x + w - 3, y + 1, 2, h - 2);
    };
    switch (game.state) {
      case 'intro':
        const teach = game.level === 1 && !game.replay && game.runsPlayed <= 3; // the first few runs: the controls
        // (rules 15: the bridge hint only on a player's first few bridge levels; a
        // new hazard or enemy says what it is the first time it turns up)
        const debut = introDebut();
        const bridge = game.lv.style === 'bridge' && !game.bolts[0].got && !debut && (game.run.rules < 15 || bridgeHintsSeen() <= 3);
        const transfer = game.lv.name === 'TRANSFER SHIFT';
        box([9.5, (teach ? 18 : bridge || transfer || debut ? 17 : game.ghost && !game.replay ? 16 : 15) + 0.5], true, K.LBLUE);
        if (teach) {
          const touch = document.body.classList.contains('touch');
          centre(touch ? 'STICK: MOVE   JUMP: JUMP' : 'ARROWS: MOVE   SPACE: JUMP', 17, K.LBLUE);
          centre(touch ? 'II: PAUSE' : 'DOWN: CROUCH   P: PAUSE', 18, K.LBLUE);
        }
        if (game.players.length > 1) centre('PLAYER #' + (game.cur + 1), 10, myLook().body);
        centre(game.endless ? game.endless.hazard.intro : game.bonusStage ? 'BONUS STAGE!  ' + BONUS_TIME + ' SECONDS' : 'LEVEL ' + game.level, 11, K.YELLOW);
        centre(game.bonusStage ? 'GET EVERY BOLT FOR AN EXTRA LIFE' : game.lv.name, 12, K.ORANGE);
        centre(game.practice ? 'PRACTICE  ' + game.practice.label : game.run.daily ? 'DAILY RUN ' + game.run.code.slice(6) : 'RUN ' + game.run.code, 15, K.GREY);
        centre(game.timer <= 0 && game.record && (game.record.target === undefined || game.weightsPending) ? 'CHECKING WORLD BEST' : 'GET READY', 13, Math.floor(game.time * 4) % 2 ? K.WHITE : K.LGREY);
        if (bridge) centre('CYAN BOLT OPENS THE BRIDGE', 17, K.CYAN);
        if (transfer && !debut) centre('WAIT FOR THE MOVING LADDER', 17, K.CYAN);
        if (debut) centre(debut, 17, Math.floor(game.time * 4) % 2 ? K.CYAN : K.WHITE);
        if (game.ghost && !game.replay) { centre('GHOST: ' + game.ghost.name + ' ' + pad(game.ghost.score, 6), 16, K.LGREY); }
        break;
      case 'clear':
        box([10.5, canFavourite() && !game.bonusStage ? 15.5 : 13.5], false, K.LBLUE);
        if (canFavourite() && !game.bonusStage) {
          const touch = document.body.classList.contains('touch');
          if (favLevelOn()) centre('* FAVOURITED *', 15, K.LGREEN);
          else centre(touch ? 'TAP HERE: FAVOURITE' : 'F: FAVOURITE IT', 15, K.GREY);
        }
        if (game.bonusStage) {
          const allBolts = game.bonusStage.result === 'clear';
          centre(allBolts ? 'EVERY BOLT!' : "TIME'S UP", 11, K.YELLOW);
          centre(allBolts ? 'BONUS ' + game.bonus + '  +1 LIFE' : 'ON TO LEVEL ' + (game.level + 1), 13, K.WHITE);
        } else {
          centre('LEVEL CLEAR!', 11, K.YELLOW);
          centre('BONUS ' + game.bonus, 13, K.WHITE);
        }
        break;
      case 'replayEnd':
        box([10.5, 12.5], false, K.LBLUE);
        centre('END OF REPLAY', 11, K.YELLOW);
        break;
      case 'over': {
        const n = game.players.length;
        const summary = game.run.rules >= 10 && !game.practice;
        // the summary lists only what was used: the equipment bought as icons
        const upgrades = game.upgrades;
        const kit = summary ? [['shield', upgrades.shieldsBought || 0], ['boots', upgrades.bootsBought || 0], ['rotor', upgrades.rotorsBought || 0]].filter(([, k]) => k > 0) : [];
        // (a row and a half apart, like the pause menu)
        let row = 11.5 + n;
        const next = () => (row += 1.5);
        const kitRow = kit.length ? next() : null;
        const salvageRow = summary && upgrades.livesSalvaged > 0 ? next() : null;
        const boltsRow = summary ? next() : null;
        game.favRow = canFavourite() && !game.summaryQuit ? Math.round(next()) : null;
        const pressRow = row + 2;
        box([8.5, pressRow + 0.5], true, K.LBLUE);
        centre(summary ? 'RUN SUMMARY' : 'GAME OVER', 9, K.LRED);
        game.players.forEach((P, i) => centre((n > 1 ? 'PLAYER #' + (i + 1) + '  ' : '') + pad(P.score, 6) + (game.endless ? '  FLOORS ' + pad(game.endless.climbed, 3) : '  LEVEL ' + pad(P.level, 2)), 11 + i, n > 1 ? lookOf(i).body : K.WHITE));
        if (kitRow !== null) {
          const each = 36, x0 = OX + Math.floor((SCREEN_W - (kit.length * each - 10)) / 2);
          kit.forEach(([kind, k], i) => {
            const x = x0 + i * each;
            window.Gfx.kitIcon(ctx, kind, x, OY + kitRow * 8, { level: kind === 'boots' ? Math.min(k, 3) : 1 });
            text(ctx, 'X' + k, x + 10, OY + kitRow * 8, K.WHITE);
          });
        }
        if (salvageRow !== null) centre('LIVES SALVAGED ' + upgrades.livesSalvaged, salvageRow, K.CYAN);
        if (boltsRow !== null) centre('BOLTS LEFT ' + game.crewBolts, boltsRow, K.WHITE);
        if (game.favRow !== null) {
          const touch = document.body.classList.contains('touch');
          centre(game.favRun ? '* RUN FAVOURITED *' : touch ? 'TAP HERE: FAVOURITE THIS RUN' : 'F: FAVOURITE THIS RUN', game.favRow, game.favRun ? K.LGREEN : K.GREY);
        }
        if (game.timer <= 0 && Math.floor(game.time * 2) % 2 === 0) centre('PRESS FIRE', pressRow, K.LGREEN);
        break;
      }
    }
    if (watchingReplay() && game.replay.paused) {
      box([10, 19], true);
      centre('REPLAY PAUSED', 10, K.YELLOW);
      centre('<  SPEED ' + REPLAY_RATES[game.replay.rate] + 'X  >', 13, K.LBLUE);
      centre('RESUME', 15, K.WHITE);
      centre('EXIT REPLAY', 17, K.LBLUE);
      centre('P: RESUME   LEFT/RIGHT: SPEED', 19, K.GREY);
    }
    if (game.paused && (game.state === 'play' || game.state === 'title')) {
      const items = pauseItems(), last = pauseRow(items.length - 1) + 2;
      const code = game.state === 'play' && game.run;
      box([9.5, last + (code ? 1.5 : 0) + 0.5], true, K.LBLUE);
      centre('PAUSED', 10, K.WHITE);
      items.forEach((label, i) => {
        const row = pauseRow(i);
        const sel = game.pauseSel === i;
        const str = (sel ? '> ' : '  ') + label + '  ';
        centre(str, row, sel ? K.YELLOW : K.GREY);
      });
      centre(document.body.classList.contains('touch') ? 'TAP TO PICK' : 'UP/DOWN: CHOOSE  FIRE: PICK', last, K.DGREY);
      if (code) centre(game.run.daily ? 'DAILY RUN ' + game.run.code.slice(6) : 'RUN ' + game.run.code, last + 1.5, K.GREY);
    }
  }

  // ---------- loop ----------
  let last = performance.now(), acc = 0;
  const PLAYING = new Set(['intro', 'play', 'dying', 'clear', 'over', 'replayEnd']);
  const MENUS = new Set(['upgradeStore', 'title', 'entry', 'scores', 'replays', 'practice', 'notes', 'replayCode', 'replayShare', 'challenge']);
  let previousMenuState;
  function present() {
    drawResuming();
    const inSubmenu = game.state !== 'title' && MENUS.has(game.state);
    const wasInSubmenu = previousMenuState !== 'title' && MENUS.has(previousMenuState);
    if (inSubmenu && !wasInSubmenu) {
      if (previousMenuState !== 'title') startMenuTheme(Math.max(0, game.tune));
      sound.setThemeEnding(true);
    }
    if (game.state === 'title' && previousMenuState !== 'title') sound.setThemeEnding(false);
    previousMenuState = game.state;
    const playing = PLAYING.has(game.state);
    const w = playing ? SCREEN_W : CANVAS_W, h = playing ? SCREEN_H : CANVAS_H;
    // Blow the picture up by a whole number first, so the browser's own scaling to the
    // window only has to shrink it slightly: pixels stay even instead of uneven.
    const shown = view.clientWidth * (window.devicePixelRatio || 1);
    const k = Math.max(1, Math.min(8, Math.ceil(shown / w)));
    if (view.width !== w * k || view.height !== h * k) { view.width = w * k; view.height = h * k; }
    vctx.imageSmoothingEnabled = false;
    document.body.classList.toggle('playing', playing);
    document.body.classList.toggle('ontitle', game.state === 'title' && game.menu && game.menu.step === 'mode');
    window.Crew.draw(view, playing ? {
      clock: game.time,
      state: game.state,
      bolts: game.crewBolts,
      transfers: game.crewTransfers.map((t) => ({ age: game.time - t.time, built: t.built })).filter((t) => t.age < 3.25),
      lifeBolts: LIFE_BOLTS,
      // (rules 15: a rotor shows as fitted with its glides left; spares wait in the Bot Bay)
      kit: game.run?.rules >= 15
        ? { shields: game.upgrades?.shields || 0, boots: game.upgrades?.boots || 0, rotor: game.upgrades?.rotor > 0 ? 1 : 0, glides: game.upgrades?.rotor || 0, guard: game.shieldGrace > 0, spare: game.upgrades?.spare }
        : { shields: game.upgrades?.shields || 0, boots: game.upgrades?.boots || 0, rotor: game.upgrades?.rotor || 0, guard: game.shieldGrace > 0 },
      forecast: game.fallForecast,
      pose: Player.pose(player),
      feed: { source: canvas, x: OX + player.x, y: OY + player.y - 6 + (game.endless ? Math.round(game.endless.scroll) : 0) },
      playerState: player.state,
      lives: game.lives,
      look: myLook(),
      lifeFlash: game.lifeFlash > 0,
      assembly: player.state === 'arrive' ? player.arriveClock / Player.ARRIVE_FRAMES : null,
      inbound: botInbound() === null ? null : botInbound() - INBOUND_AFTER,
      newBot: game.newBot && player.state === 'arrive',
      flying: game.newBot && player.state === 'arrive' && game.state === 'play' ? flyingParts() : null,
      repairing: game.repair?.stage === 'install',
      rebuilding: (game.state === 'dying' && game.lives > 0) || player.state === 'arrive',
      x: player.x,
      height: SCREEN_H - player.y + (game.endless ? game.endless.risen * TILE : (game.level - 1) * SCREEN_H),
    } : MENUS.has(game.state) ? { menu: true, clock: game.time } : null);
    if (playing) vctx.drawImage(canvas, OX, OY, SCREEN_W, SCREEN_H, 0, 0, w * k, h * k);
    else vctx.drawImage(canvas, 0, 0, w * k, h * k);
  }
  function frame(now) {
    acc += Math.min(0.1, (now - last) / 1000);
    last = now;
    const rate = replayRate();
    sound.setReplayRate(rate);
    const fast = game.replay?.paused ? 1 : rate;
    if (game.replay && game.replay.resume) {
      // continuing a saved run: race through its inputs, about 12ms of work a frame
      const t0 = performance.now();
      while (game.replay && game.replay.resume && performance.now() - t0 < 12) update(STEP);
      acc = 0;
    }
    // watching a favourite level: race silently through the run up to it
    const skipping = () => game.replay && game.replay.skipTo && game.level < game.replay.skipTo && game.state !== 'replayEnd';
    if (skipping()) {
      const t0 = performance.now();
      sound.hush = true;
      while (skipping() && performance.now() - t0 < 12) update(STEP);
      if (!skipping()) { sound.hush = false; if (game.replay) game.replay.skipTo = 0; }
      acc = 0;
    }
    while (acc >= STEP) {
      const replay = game.replay;
      for (let k = 0; k < fast; k++) {
        update(STEP);
        if (game.replay !== replay || game.replay?.paused) break;
      }
      acc -= STEP;
    }
    if (game.state === 'title') syncTitleTime();
    draw();
    present();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // The demo scene's music starts as soon as the page loads, if the browser allows
  // sound before the visitor has clicked or pressed anything.
  sound.init(); // the demo's music starts when the demo does

  // Exposed for automated smoke tests.
  window.__boltwalker = { game, player, startLevel, sound };
})();

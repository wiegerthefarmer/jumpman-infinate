// Rules 15 hazards and enemies inside a level (docs/RULES15.md): lava pits, live
// girders, gas vents, hell hands, drones, wall turrets, magnets and bolt stealers.
// The level generator places them (level.js, placeThreat15); this runs and draws
// them. Everything runs on the level's own clock, in seconds at the reference
// speed, so replays match. Works in the browser (window.Threats) and in Node.
(function (root) {
  'use strict';

  const TILE = 8;
  const frac = (x) => x - Math.floor(x);
  // Where each timed thing is in its cycle (0..1).
  const cycle = (t, o) => frac(t / o.period + o.phase);

  // Lava swells over its last 40% of a cycle, bubbling for a moment first.
  const PIT_RISE = 0.6, PIT_BUBBLE = 0.45, PIT_HIGH = 18;
  function lavaHeight(t, pit) {
    const u = cycle(t, pit);
    return u < PIT_RISE ? -5 : Math.max(-5, Math.sin(((u - PIT_RISE) / (1 - PIT_RISE)) * Math.PI) * PIT_HIGH);
  }
  // Live girders: off, crackling (a warning), live.
  function liveState(t, g) {
    const u = cycle(t, g);
    return u < 0.55 ? 'off' : u < 0.7 ? 'warn' : 'live';
  }
  // Gas vents: quiet, hissing, a puff straight up three tiles.
  function ventState(t, v) {
    const u = cycle(t, v);
    return u < 0.6 ? 'off' : u < 0.75 ? 'warn' : 'puff';
  }
  // Hell hands: fingers show, then the hand reaches up and sinks back.
  const HAND_UP = 22;
  function handReach(t, h) {
    const u = cycle(t, h);
    if (u < 0.6) return 0;
    if (u < 0.7) return 3;
    return Math.max(3, Math.sin(((u - 0.7) / 0.3) * Math.PI) * HAND_UP);
  }

  // The level's threats, ready to run.
  function create(lv) {
    return {
      t: 0,
      pits: (lv.pits || []).map((o) => ({ ...o })),
      live: (lv.live || []).map((o) => ({ ...o })),
      vents: (lv.vents || []).map((o) => ({ ...o })),
      hands: (lv.hands || []).map((o) => ({ ...o })),
      drones: (lv.drones || []).map((o) => ({ ...o, y: o.row * TILE - 11, mode: 'patrol', dir: 1, modeT: 0 })),
      turrets: (lv.turrets || []).map((o) => ({ ...o, last: 0 })),
      shots: [],
      magnets: (lv.magnets || []).map((o) => ({ ...o })),
      pull: 0,
      par: lv.par || 0,
      stealers: lv.stealers ? [] : null,
      nextStealer: 0,
    };
  }

  // One step. c: { dt, pace, player, standing(row), overlaps(x, y, hw, hh), hit(spent),
  //   alive, bolts, effects, sfx(name), W (screen width), walls, steal(bolt) }
  function update(st, c) {
    const dt = c.dt * c.pace;
    st.t += dt;
    const t = st.t, p = c.player;
    const feet = p.y, px = p.x;

    for (const pit of st.pits) {
      const x0 = pit.from * TILE, x1 = (pit.to + 1) * TILE, top = pit.row * TILE;
      if (!c.alive || px <= x0 || px >= x1) continue;
      const h = lavaHeight(t, pit);
      // in the lava (fell in, or the lava came up round the feet)
      if (feet > top + 2 || (h > 0 && feet > top - h)) c.hit(null, 'lava');
    }
    for (const g of st.live) {
      if (liveState(t, g) !== 'live' || !c.standing(g.row)) continue;
      if (px >= g.from * TILE - 2 && px <= (g.to + 1) * TILE + 2) c.hit(null, 'zap');
    }
    for (const v of st.vents) {
      if (ventState(t, v) === 'puff' && c.overlaps(v.x * TILE + 4, v.row * TILE - 12, 5, 12)) c.hit(null, 'gas');
    }
    for (const h of st.hands) {
      const r = handReach(t, h);
      const cx = ((h.from + h.to + 1) / 2) * TILE, hw = ((h.to - h.from + 1) * TILE) / 2;
      if (r > 4 && c.overlaps(cx, h.row * TILE - r / 2, hw - 1, r / 2)) c.hit(null, 'grab');
    }

    // Drones: drift along their floor; when the robot is on it, close in for a
    // while, then back off for a while. They never leave the screen.
    for (const d of st.drones) {
      d.modeT -= dt;
      const on = c.alive && Math.abs(feet - d.row * TILE) <= 4;
      let v = 0;
      if (d.stun > 0) d.stun -= dt;
      else if (d.mode === 'chase') {
        v = Math.sign(px - d.x) * 20;
        if (d.modeT <= 0 || !on) { d.mode = 'back'; d.modeT = 2; }
      } else if (d.mode === 'back') {
        v = -(Math.sign(px - d.x) || 1) * 26;
        if (d.modeT <= 0) d.mode = 'patrol';
      } else if (on) {
        d.mode = 'chase'; d.modeT = 3;
      } else {
        if (d.x < d.from * TILE + 4) d.dir = 1;
        if (d.x > (d.to + 1) * TILE - 4) d.dir = -1;
        v = d.dir * 12;
      }
      d.x = Math.max(8, Math.min(c.W - 8, d.x + v * dt));
      d.face = v ? Math.sign(v) : d.face || 1;
      d.y = d.row * TILE - 11 + Math.round(Math.sin(t * 4 + d.from) * 1.5);
      if (c.overlaps(d.x, d.y, 5, 3)) c.hit(() => { d.stun = 2; d.mode = 'back'; d.modeT = 2; }, 'drone');
    }

    // Turrets: flash, then fire a slow shot along the floor at leg height.
    for (const q of st.turrets) {
      const u = cycle(t, q);
      if (u < q.last) {
        st.shots.push({ x: q.side < 0 ? 5 : c.W - 5, y: q.row * TILE - 4, vx: -q.side * 46 });
        c.sfx('shot');
      }
      q.flash = u > 0.85;
      q.last = u;
    }
    for (const s of st.shots) {
      s.x += s.vx * dt;
      if (c.overlaps(s.x, s.y, 2, 1)) c.hit(() => { s.spent = true; }, 'shot');
    }
    st.shots = st.shots.filter((s) => !s.spent && s.x > -8 && s.x < c.W + 8);

    // Magnets pull a robot standing or walking on the floor below sideways
    // (crouching holds it still). The game moves it a pixel at a time.
    st.pull = 0;
    for (const m of st.magnets) {
      if (!c.alive || !c.standing(m.row) || p.state === 'crouch') continue;
      const mx = m.x * TILE + 4, d = mx - px;
      if (Math.abs(d) > m.range * TILE || Math.abs(d) < 1) continue;
      st.pull = Math.sign(d) * 14 * dt;
    }

    // Bolt stealers: once the par time is up, one now and every 10 seconds. Each
    // picks a bolt (never a switch), marks it, and flies to it; a stolen bolt is gone.
    if (st.stealers && st.par > 0 && t > st.par) {
      if (t >= st.nextStealer) {
        st.nextStealer = Math.max(t, st.par) + 10;
        const taken = new Set(st.stealers.filter((s) => s.mode === 'fly').map((s) => s.target));
        const switches = new Set(c.effects.filter((e) => e.type === 'bridge').map((e) => e.bolt));
        const free = c.bolts.map((b, i) => i).filter((i) => !c.bolts[i].got && !switches.has(i) && !taken.has(i));
        if (free.length) {
          // the bolt furthest from the robot: something to race for
          const far = free.reduce((a, b) => (dist2(c.bolts[b], px, feet) > dist2(c.bolts[a], px, feet) ? b : a));
          const b = c.bolts[far];
          st.stealers.push({ target: far, x: b.x * TILE + 4 < c.W / 2 ? c.W + 6 : -6, y: 14, mode: 'fly' });
          c.sfx('warn');
        }
      }
      for (const s of st.stealers) {
        const b = c.bolts[s.target];
        if (s.mode === 'fly' && b.got) s.mode = 'away'; // the robot got there first
        const tx = s.mode === 'fly' ? b.x * TILE + 4 : s.x, ty = s.mode === 'fly' ? b.row * TILE + 2 : -20;
        const dx = tx - s.x, dy = ty - s.y, len = Math.hypot(dx, dy);
        const v = 34 * dt;
        if (len <= v) {
          s.x = tx; s.y = ty;
          if (s.mode === 'fly') { c.steal(s.target); s.mode = 'away'; s.carry = true; }
        } else { s.x += (dx / len) * v; s.y += (dy / len) * v; }
      }
      st.stealers = st.stealers.filter((s) => s.y > -16);
    }
  }
  const dist2 = (b, x, y) => (b.x * TILE + 4 - x) ** 2 + (b.row * TILE - y) ** 2;

  // Seconds of par left (negative: over), or null when the level has no stealers.
  function parLeft(st) {
    return st && st.stealers && st.par > 0 ? st.par - st.t : null;
  }
  // Bolts the stealers are after (to mark them).
  function marked(st) {
    return st && st.stealers ? st.stealers.filter((s) => s.mode === 'fly').map((s) => s.target) : [];
  }

  // Drawing. d: { g (2d context), C64, K, S(x), SY(y), time, W, H }
  function draw(st, d) {
    const { g, C64, K, S, SY, time } = d;
    const t = st.t;
    const px = (x, y, w, h, col) => { g.fillStyle = C64[col]; g.fillRect(S(x), SY(y), w, h); };
    const blink = (hz) => Math.floor(time * hz) % 2 === 0;

    for (const pit of st.pits) {
      const x0 = pit.from * TILE, w = (pit.to - pit.from + 1) * TILE, top = pit.row * TILE;
      const h = lavaHeight(t, pit), u = cycle(t, pit);
      const surface = top - h;
      // a dark pit, the lava glowing in the bottom of it, rising over the top
      px(x0, top, w, 8, K.BLACK);
      px(x0, top, 1, 8, K.RED); px(x0 + w - 1, top, 1, 8, K.RED);
      px(x0, surface, w, Math.max(1, top + 8 - surface), h > 0 ? K.ORANGE : K.RED);
      for (let x = 0; x < w; x += 2) {
        const wave = Math.round(Math.sin(time * 6 + x * 0.7) * 1);
        px(x0 + x, surface + wave, 2, 1, h > 0 ? K.YELLOW : K.LRED);
      }
      if (u >= PIT_BUBBLE && u < PIT_RISE && blink(10)) for (let x = 1; x < w; x += 3) px(x0 + x, top - 1 - ((x * 7 + Math.floor(time * 12)) % 3), 1, 1, K.YELLOW);
    }

    for (const lg of st.live) {
      const s = liveState(t, lg), x0 = lg.from * TILE, w = (lg.to - lg.from + 1) * TILE, top = lg.row * TILE;
      // studs along the stretch, so it's known before it's live
      for (let x = 1; x < w; x += 4) px(x0 + x, top + 3, 2, 2, s === 'off' ? K.DGREY : K.YELLOW);
      if (s === 'warn' && blink(12)) for (let x = 0; x < w; x += 3) px(x0 + x, top - 1, 1, 1, K.LBLUE);
      if (s === 'live') {
        for (let x = 0; x < w; x += 2) {
          const k = (x * 13 + Math.floor(time * 30)) % 5;
          px(x0 + x, top - 1 - k, 1, k + 1, (x + Math.floor(time * 20)) % 3 ? K.CYAN : K.WHITE);
        }
      }
    }

    for (const v of st.vents) {
      const s = ventState(t, v), x = v.x * TILE, top = v.row * TILE;
      // a grille on the girder, a wisp always curling out of it
      px(x, top - 3, 8, 3, K.GREY);
      for (let k = 1; k < 8; k += 2) px(x + k, top - 2, 1, 2, K.DGREY);
      if (s === 'off' && Math.floor(time * 3 + v.x) % 3 === 0) px(x + 3 + (Math.floor(time * 6) % 2), top - 6, 2, 2, K.GREEN);
      if (s === 'warn') px(x + 2 + (Math.floor(time * 20) % 4), top - 5 - (Math.floor(time * 20) % 3), 2, 2, K.LGREEN);
      if (s === 'puff') {
        for (let k = 0; k < 10; k++) {
          const yy = top - 2 - ((k * 5 + Math.floor(time * 40)) % 24);
          const xx = x + 1 + ((k * 3 + Math.floor(time * 17)) % 6);
          px(xx, yy, 2, 2, k % 3 ? K.GREEN : K.LGREEN);
        }
      }
    }

    for (const h of st.hands) {
      const r = Math.round(handReach(t, h));
      const cx = Math.round(((h.from + h.to + 1) / 2) * TILE), top = h.row * TILE + 2;
      // a red glow down in the gap, so you know something's in there
      if (blink(2) || r > 0) px(h.from * TILE + 1, h.row * TILE + 6, (h.to - h.from + 1) * TILE - 2, 1, K.RED);
      if (r <= 0) continue;
      // an arm up from below the floor, fingers spread
      px(cx - 2, top - r + 3, 4, r - 1, K.RED);
      px(cx - 4, top - r, 1, 3, K.LRED); px(cx - 2, top - r - 1, 1, 3, K.LRED);
      px(cx, top - r - 1, 1, 3, K.LRED); px(cx + 2, top - r, 1, 3, K.LRED);
      px(cx + 3, top - r + 2, 1, 2, K.LRED);
    }

    for (const dr of st.drones) {
      const x = Math.round(dr.x), y = Math.round(dr.y), hot = dr.mode === 'chase';
      if (dr.stun > 0 && blink(16)) continue;
      // rotors, a body with an eye that glows red when it's after you
      const spin = Math.floor(time * 20) % 2;
      px(x - 6, y - 4, spin ? 5 : 3, 1, K.LGREY); px(x + (spin ? 1 : 3), y - 4, spin ? 5 : 3, 1, K.LGREY);
      px(x - 1, y - 3, 2, 1, K.GREY);
      px(x - 4, y - 2, 8, 4, K.GREY);
      px(x - 3, y + 2, 6, 1, K.DGREY);
      px(x + (dr.face < 0 ? -3 : 1), y - 1, 2, 2, hot ? K.LRED : K.LGREEN);
    }

    for (const q of st.turrets) {
      const y = q.row * TILE - 6, x = q.side < 0 ? 0 : d.W - 6;
      px(x, y, 6, 5, K.DGREY);
      px(q.side < 0 ? x + 4 : x - 2, y + 2, 4, 1, K.GREY);
      if (q.flash && blink(12)) px(q.side < 0 ? x + 2 : x + 1, y + 1, 3, 3, K.LRED);
    }
    for (const s of st.shots) {
      px(s.x - 2, s.y - 1, 4, 2, K.ORANGE);
      px(s.x - 2 - Math.sign(s.vx) * 3, s.y, 2, 1, K.BROWN);
    }

    for (const m of st.magnets) {
      const x = m.x * TILE, y = (m.ceil + 1) * TILE;
      // a horseshoe hanging under the girder, red and white poles
      px(x, y, 8, 2, K.DGREY);
      px(x + 1, y + 2, 2, 4, K.RED); px(x + 5, y + 2, 2, 4, K.RED);
      px(x + 1, y + 6, 2, 2, K.WHITE); px(x + 5, y + 6, 2, 2, K.WHITE);
      if (st.pull && blink(8)) {
        // field lines down to the floor below
        for (let yy = y + 10; yy < m.row * TILE - 2; yy += 4) px(x + 3, yy, 2, 1, K.LBLUE);
      }
    }

    for (const s of st.stealers || []) {
      const x = Math.round(s.x), y = Math.round(s.y), flap = Math.floor(time * 12) % 2;
      // a little magpie-ish thief with a sack
      px(x - 3, y - 2, 6, 4, K.PURPLE);
      px(x - 6, y - (flap ? 4 : 1), 3, 2, K.LGREY); px(x + 3, y - (flap ? 4 : 1), 3, 2, K.LGREY);
      px(x - 1, y - 1, 2, 1, K.YELLOW);
      if (s.carry) px(x - 1, y + 2, 3, 3, K.ORANGE);
    }
  }

  // Draw a ring round each bolt a stealer is after (called with the bolt's centre).
  function drawMark(d, x, y) {
    const { g, C64, K, S, SY, time } = d;
    if (Math.floor(time * 8) % 2) return;
    g.fillStyle = C64[K.LRED];
    g.fillRect(S(x - 6), SY(y - 6), 12, 1); g.fillRect(S(x - 6), SY(y + 5), 12, 1);
    g.fillRect(S(x - 6), SY(y - 6), 1, 12); g.fillRect(S(x + 5), SY(y - 6), 1, 12);
  }

  // What each threat's debut says, under the level's name on its intro.
  const DEBUT = {
    pit: 'LAVA PIT: HOP IT WHEN IT IS LOW',
    live: 'LIVE GIRDER: MIND THE SPARKS',
    vent: 'GAS VENT: WAIT FOR THE PUFF',
    hands: 'HANDS REACH UP THROUGH THE GAP',
    stealer: 'BEAT PAR OR BOLT STEALERS COME',
    drone: 'DRONE: IT CHASES, THEN BACKS OFF',
    turret: 'TURRET: JUMP ITS SHOTS',
    magnet: 'MAGNET: CROUCH TO HOLD ON',
  };

  const api = { create, update, draw, drawMark, parLeft, marked, lavaHeight, liveState, ventState, handReach, DEBUT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Threats = api;
})(typeof window !== 'undefined' ? window : globalThis);

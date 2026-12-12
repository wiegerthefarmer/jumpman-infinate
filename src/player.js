// Player movement, step by step, in the manner of early-80s C64 platformers:
// the character moves in fixed steps on a frame counter rather than with smooth
// physics. Measured motion it follows:
//   walk   4px a step, two leg poses alternating each step
//   climb  2px a step, four-pose limb cycle
//   jump   fixed arc, 2px up for 6 steps, hang 3, 2px down for 6; no steering in the air
//   fall   straight down, 2px every half step, no sideways drift
//   jump   catches any ladder it passes
//   chains catch you and climb you up on their own (hand over hand); poles only go down (slide)
//   ladder jump off at any height: direction + fire leaps, up + fire hops straight up;
//          within 12px under a floor, left/right steps off and climbs up through it
//   ledge  a sideways jump that brings the feet within 12px under a floor climbs onto it
//   death  each girder it falls onto knocks it into a spinning bounce (in place or
//          sideways); between girders it plummets in one pose, through everything,
//          to the bottom of the screen; one last bounce, then it lies dazed with
//          stars over its head; the next life assembles itself and cheers
// Works in the browser (window.Player) and in Node (module.exports) for tests.
(function (root) {
  'use strict';

  const FPS = 60;            // NTSC video frames per second: the step clock
  const STEP_X = 4;
  const CLIMB_Y = 2;
  const FALL_Y = 2;
  const JUMP_DY = [-2, -2, -2, -2, -2, -2, 0, 0, 0, 2, 2, 2, 2, 2, 2];
  const JUMP_DX = [4, 0, 4, 0, 4, 4, 4, 4, 4, 4, 4, 0, 4, 0, 4];
  // Death: a bounce is 6 half steps (dy below, 4px a half step sideways or none),
  // then 4 spinning half steps of fall before it settles into a plummet.
  const BOUNCE_DY = [-2, -2, 0, 0, 2, 2];
  const SPIN_FALL = 4;
  const BOUNCE_DIRS = [1, 0, 1, -1]; // measured order of sideways kicks, times facing
  const JUMP_APEX = -JUMP_DY.reduce((low, dy, i) => Math.min(low, JUMP_DY.slice(0, i + 1).reduce((a, b) => a + b, 0)), 0); // 12px
  const JUMP_SINK = 6;       // steps of extra sinking after the arc, before free fall
  const LEDGE_BAND = 12;     // within this many pixels under a floor, you can climb up onto it
  const LIE_FRAMES = 156;    // lying dazed while the death song plays (about 2.6 seconds)
  // A new life assembles itself: parts fly in one after another, feet first, and
  // clank into place; then the eyes power up and it strikes the arrival pose.
  const ASSEMBLY = { pieces: 8, stagger: 6, flight: 24 };
  const ASSEMBLED = (ASSEMBLY.pieces - 1) * ASSEMBLY.stagger + ASSEMBLY.flight; // last part lands
  const POWER_UP = ASSEMBLED + 16;   // eyes flash until here
  const ARRIVE_FRAMES = POWER_UP + 26; // then arms raised in a cheer, then control returns
  const LETHAL_FALL = 44;    // free fall in pixels: one floor (40px) is survivable, two are not
  const MAX_INJURY_FALL = 64;
  const MAX_INJURY_FALL_V12 = 56;
  const SAFE_FALL_V12 = 40; // rules 12: exactly one floor, measured from the highest point
  const safeFall = (rules) => (rules >= 12 ? SAFE_FALL_V12 : LETHAL_FALL);
  const PW = 8, PH = 12;     // hitbox

  function create(x, y, face, arriving) {
    return {
      x, y, face: face || 1, state: arriving ? 'arrive' : 'stand', arriveClock: 0,
      phase: null, phaseStep: 0, bounces: 0, bounceDir: 0, finalBounce: false, lastBounceRow: -1,
      stepClock: 0, fallClock: 0, fireLatch: false, tapX: 0, tapY: 0,
      walkPhase: 0, climbPhase: 0, ladder: null, damagedLegs: false, limpStep: 0,
      jumpStep: 0, jumpDir: 0, fallDist: 0,
      lieStep: 0, lieFrame: 0, rot: 0,
    };
  }

  function supported(env, x, y) {
    // (env.ground: a surface anywhere, not on the tile grid: hell's rising ground)
    if (env.ground !== undefined && y === env.ground) return true;
    if (y % env.TILE) return false;
    const r = y / env.TILE;
    const col = (px) => { const c = Math.floor(px / env.TILE); return ((c % env.W) + env.W) % env.W; }; // the edges join up
    return env.solid(col(x - PW / 2 + 1), r) || env.solid(col(x + PW / 2 - 1), r);
  }

  // A ladder the player can get onto from here going up (dir -1) or down (dir 1).
  // Chains only go up: they end in mid-air and can be reached from up to 16px
  // below their end. Poles only go down: you get on at the top.
  function ladderFor(env, x, y, dir) {
    for (const l of env.ladders) {
      const cx = l.x * env.TILE + env.TILE / 2;
      // Lifts and chains hang in open space: you can grab them from the girder tile beside them.
      if (Math.abs(x - cx) > (l.docks ? env.TILE + STEP_X : l.lift || l.rope ? env.TILE : STEP_X)) continue;
      if ((l.rope && dir > 0) || (l.pole && dir < 0)) continue;
      const top = l.top * env.TILE, bot = l.bottom * env.TILE;
      const reach = l.rope ? 16 : 0;
      if (dir < 0 && y > top && y <= bot + reach) return l;
      if (dir > 0 && y >= top && y < bot) return l;
    }
    return null;
  }

  // A ladder whose centre is here and whose span holds this height. Chains are
  // caught by the hands, so they reach PH below their end, and need no sideways move.
  // A sideways jump catches any ladder it passes. A straight-up jump catches one
  // the robot is lined up with (to within a step), but not the one it jumped off
  // until it's on the way down again (falling), so hopping off a ladder or a lift
  // and landing back on it works. Poles are only for sliding down, so a jump up
  // doesn't grab one.
  function ladderAt(env, x, y, sideways, falling, left, sideReach = 0) {
    for (const l of env.ladders) {
      if (!sideways && !l.rope && (l.pole || (l === left && !falling))) continue;
      const reach = l.rope ? PH : 0;
      const near = l.rope || !sideways ? STEP_X : sideReach;
      if (Math.abs(l.x * env.TILE + env.TILE / 2 - x) <= near &&
          y >= l.top * env.TILE && y <= l.bottom * env.TILE + reach) return l;
    }
    return null;
  }

  // A moving ladder close enough to catch: within a tile sideways and a little
  // beyond either end, since it won't wait to be lined up exactly.
  function liftAt(env, x, y, not) {
    if (env.rules !== undefined && env.rules < 2) return null; // rules 1: only by pressing up or down
    for (const l of env.ladders) {
      if (!l.lift || l === not) continue;
      if (Math.abs(l.x * env.TILE + env.TILE / 2 - x) <= env.TILE + (l.docks ? STEP_X : 0) && y >= l.top * env.TILE - 6 && y <= l.bottom * env.TILE + 6) return l;
    }
    return null;
  }
  function grabLift(p, l, env, ev) {
    p.state = 'climb'; p.ladder = l; p.fireLatch = false; p.climbDown = false;
    p.x = l.x * env.TILE + env.TILE / 2;
    p.y = Math.max(l.top * env.TILE, Math.min(l.bottom * env.TILE, p.y));
    ev.push('catch');
  }

  // A swinging rope (rules 13) hangs from the girder above a wide gap. Its end swings
  // like a pendulum on the level's clock: moveSwing puts it where it is this frame.
  const SWING_REACH = 7, SWING_REACH_Y = 11; // generous: grabbing a rope should feel good
  function moveSwing(s, frame) {
    const a = (2 * Math.PI * (frame + s.phase)) / s.period;
    const angle = s.amp * Math.sin(a);
    s.ex = s.ax + s.len * Math.sin(angle);
    s.ey = s.ay + s.len * Math.cos(angle);
    s.vx = s.amp * Math.cos(a); // which way (and how hard) it's swinging
  }
  function swingAt(env, p) {
    for (const s of env.swings) {
      if (s === p.leftSwing && p.state === 'jump' && p.jumpStep < 10) continue; // just let go of it
      if (s.ex === undefined) continue;
      if (Math.abs(s.ex - p.x) <= SWING_REACH && Math.abs(s.ey - (p.y - PH)) <= SWING_REACH_Y) return s;
    }
    return null;
  }
  function grabSwing(p, s, ev) {
    p.state = 'swing'; p.swing = s; p.ladder = null; p.fireLatch = false;
    p.fallDist = 0; p.leftSwing = null;
    p.x = s.ex; p.y = s.ey + PH;
    ev.push('catch');
  }

  function catchDuringFall(p, inp, env, ev) {
    if (!(env.rules >= 10) || !inp.up) return false;
    if (env.rules >= 11 && p.state === 'tumble' && p.tumbleCause !== 'fall') return false;
    const ladder = liftAt(env, p.x, p.y) || ladderAt(env, p.x, p.y, false, true);
    if (!ladder) return false;
    const tumbling = p.state === 'tumble';
    grabLift(p, ladder, env, ev);
    p.phase = null; p.rot = 0; p.fallDist = 0;
    if (tumbling) ev.push('rescued');
    return true;
  }

  // The left and right edges of the screen join up, like a tunnel: walking (or
  // jumping) off one side brings the robot in at the other. Only a tumbling robot
  // still bounces off the sides (clampX).
  // (rules 15: a walled level's edges stop it instead, WALL px in from each side)
  const WALL = 3;
  function wrapX(env, x) {
    const w = env.W * env.TILE;
    if (env.walls) return Math.max(WALL + PW / 2, Math.min(w - WALL - PW / 2, x));
    return ((x % w) + w) % w;
  }
  // Four steps to a stride: one leg out, passing, the other out, passing.
  const WALK_CYCLE = ['walk1', 'walk2', 'walk1', 'walk2']; // the classic two-step
  function clampX(env, x) {
    return Math.max(PW / 2, Math.min(env.W * env.TILE - PW / 2, x));
  }

  // Did moving from y0 down to y1 cross a girder top that supports us? Returns that y or -1.
  function landing(env, x, y0, y1) {
    let at = -1;
    for (let y = Math.floor(y0 / env.TILE + 1) * env.TILE; y <= y1; y += env.TILE) {
      if (y > y0 && supported(env, x, y)) { at = y; break; }
    }
    const g = env.ground;
    if (g !== undefined && g > y0 && g <= y1 && (at < 0 || g < at)) at = g;
    return at;
  }

  function startJump(p, dir) {
    p.state = 'jump'; p.jumpFrom = p.jumpTop = p.y; p.fallDist = 0; p.jumpStep = 0; p.jumpDir = dir; p.leftLadder = p.ladder; p.ladder = null;
    if (dir) p.face = dir;
  }

  function startFall(p, distance = 0) {
    p.state = 'fall'; p.fallDist = distance; p.fallClock = 0; p.ladder = null;
  }

  function alive(p) {
    return p.state !== 'tumble' && p.state !== 'dead' && p.state !== 'arrive';
  }

  // Shot, or landed too hard: the tumble starts with a bounce where it stands.
  function kill(p, cause) {
    if (!alive(p)) return false;
    p.state = 'tumble'; p.tumbleCause = cause; p.fallClock = 0; p.ladder = null; p.rot = 0; p.airTumble = false;
    p.bounces = 0; p.lastBounceRow = p.y % 8 === 0 ? p.y / 8 : -1;
    startBounce(p, false);
    return true;
  }

  function resolveFall(p, env, ev, land, distance, rotor = false) {
    const injuryLimit = env.rules >= 12 ? MAX_INJURY_FALL_V12 : MAX_INJURY_FALL;
    if (land >= 0) {
      p.y = land;
      if (distance <= safeFall(env.rules)) {
        p.state = 'stand'; p.rotorLanding = rotor;
        if (env.rules >= 12) p.fireLatch = false;
        ev.push('land');
      } else if (env.rules >= 10 && !env.bonus && distance <= injuryLimit && !p.damagedLegs) {
        p.damagedLegs = true;
        p.limpStep = 0;
        p.state = 'stand';
        ev.push('injured');
      } else { kill(p, 'fall'); ev.push('died'); }
      return true;
    }
    if (env.rules >= 12 && distance > injuryLimit) {
      kill(p, 'fall');
      p.phase = 'spin'; p.phaseStep = 0; p.bounces = 0;
      p.airTumble = true; // rules 12: it keeps tumbling head over heels all the way down
      ev.push('died');
      return true;
    }
    return false;
  }

  function startBounce(p, final) {
    p.phase = 'bounce'; p.phaseStep = 0; p.finalBounce = final;
    p.bounceDir = BOUNCE_DIRS[p.bounces++ % BOUNCE_DIRS.length] * p.face;
  }

  // One video frame. inp: {left, right, up, down, fire (held), firePressed (edge)}.
  // env: {speed 1-8, TILE, W, H, solid(c, r), ladders}. Returns sound/game events.
  function update(p, inp, env) {
    const ev = [];
    if (inp.firePressed) p.fireLatch = true;
    const speed = env.speed;
    const halfStep = Math.max(1, Math.round(speed / 2));
    const rotor = inp.fire && env.rotorLevel > 0 &&
      (p.state === 'fall' || (p.state === 'tumble' && p.tumbleCause === 'fall' && p.phase !== 'bounce'));
    p.rotor = rotor;
    if (!inp.fire) p.rotorLanding = false;
    if (rotor) p.fireLatch = false;
    if (rotor && p.state === 'tumble') {
      startFall(p); p.rot = 0; p.phase = null;
      ev.push('rescued');
    }
    p.stepClock++;
    p.fallClock++;
    const step = p.stepClock >= speed;
    if (step) p.stepClock = 0;
    const fallTick = p.fallClock >= halfStep + (rotor ? env.rotorLevel - 1 : 0);
    if (fallTick) p.fallClock = 0;
    // A tap shorter than a step still counts once: remember it until the next step.
    if (inp.tapX) p.tapX = inp.tapX;
    if (inp.tapY) p.tapY = inp.tapY;
    let dirX = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    let dirY = (inp.down ? 1 : 0) - (inp.up ? 1 : 0);
    if (step) {
      if (!dirX) dirX = p.tapX || 0;
      if (!dirY) dirY = p.tapY || 0;
      p.tapX = p.tapY = 0;
    }

    // Rules 13: a jump or fall that brings the hands to a swinging rope's end grabs it.
    if ((p.state === 'jump' || p.state === 'fall') && env.swings) {
      const s = swingAt(env, p);
      if (s) grabSwing(p, s, ev);
    }

    switch (p.state) {
      case 'swing': {
        const s = p.swing;
        p.x = s.ex; p.y = s.ey + PH;
        if (Math.abs(s.vx) > 0.05) p.face = Math.sign(s.vx);
        if (p.fireLatch) { // let go: leap off the way the rope is swinging
          p.fireLatch = false;
          const dir = Math.abs(s.vx) > 0.05 ? Math.sign(s.vx) : p.face;
          p.leftSwing = s;
          startJump(p, dir);
          ev.push('jump');
        }
        break;
      }
      case 'tumble': {
        if (!fallTick) break;
        const bottom = (env.bottom !== undefined ? env.bottom : env.H - 1) * env.TILE;
        const y0 = p.y;
        if (p.phase === 'bounce') {
          let dx = p.bounceDir * STEP_X;
          if (p.x + dx < PW || p.x + dx > env.W * env.TILE - PW) { p.bounceDir = -p.bounceDir; dx = -dx; } // off the walls
          p.x = clampX(env, p.x + dx);
          p.y = Math.min(bottom, p.y + BOUNCE_DY[p.phaseStep]);
          p.rot = (p.rot + 1) % 4;
          if (catchDuringFall(p, inp, env, ev)) break;
          if (++p.phaseStep >= BOUNCE_DY.length) {
            if (p.finalBounce) { p.y = bottom; p.state = 'dead'; p.lieStep = 0; ev.push('dazed'); break; }
            if (p.y >= bottom) { startBounce(p, true); ev.push('bounce'); break; }
            p.phase = 'spin'; p.phaseStep = 0;
          }
          break;
        }
        // Falling: spinning for a few half steps after a bounce, then a plummet.
        p.y = Math.min(bottom, p.y + FALL_Y);
        if (catchDuringFall(p, inp, env, ev)) break;
        if (p.phase === 'spin') { p.rot = (p.rot + 1) % 4; if (++p.phaseStep >= SPIN_FALL) { p.phase = 'plunge'; ev.push('plunge'); } }
        else if (p.airTumble && ++p.phaseStep % 2 === 0) p.rot = (p.rot + 1) % 4;
        if (p.y >= bottom) { startBounce(p, true); ev.push('bounce'); break; }
        // Any girder it falls onto knocks it into another bounce; it then falls on through.
        const r = p.y / env.TILE;
        if (p.y > y0 && Number.isInteger(r) && r !== p.lastBounceRow && supported(env, p.x, p.y)) {
          p.lastBounceRow = r;
          startBounce(p, false);
          ev.push('bounce');
        }
        break;
      }
      case 'arrive': {
        const t = ++p.arriveClock;
        const k = (t - ASSEMBLY.flight) / ASSEMBLY.stagger;
        if (k >= 0 && k < ASSEMBLY.pieces && Number.isInteger(k)) ev.push('clank');
        if (t === ASSEMBLED + 2) ev.push('power');
        if (t >= ARRIVE_FRAMES) p.state = 'stand';
        break;
      }
      case 'dead':
        if (step) p.lieFrame ^= 1; // the legs twitch once a step
        if (++p.lieStep === LIE_FRAMES) ev.push('done');
        break;

      case 'fall': {
        if (rotor && step && dirX) {
          p.x = wrapX(env, p.x + dirX * (2 + env.rotorLevel));
          p.face = dirX;
        }
        if (!fallTick) break;
        const y0 = p.y;
        const dy = rotor ? 1 : FALL_Y;
        p.y += dy;
        p.fallDist = rotor ? 0 : p.fallDist + dy;
        if (catchDuringFall(p, inp, env, ev)) break;
        // falling past a moving ladder catches it
        const lift = liftAt(env, p.x, p.y);
        if (lift) { grabLift(p, lift, env, ev); break; }
        const land = landing(env, p.x, y0, p.y);
        const distance = env.rules >= 12 && land >= 0 ? p.fallDist - (p.y - land) : p.fallDist;
        if (!resolveFall(p, env, ev, land, distance, rotor) && p.y > env.H * env.TILE + 24) {
          kill(p, 'fall'); ev.push('died');
        }
        break;
      }

      case 'jump': {
        if (!step) break;
        const k = p.jumpStep;
        const arc = k < JUMP_DY.length;
        // After the arc it keeps sinking 2px a step in the leap pose, then free falls.
        const boots = env.jumpBoots || 0;
        const dx = arc ? JUMP_DX[k] + boots : 0;
        const dy = arc ? JUMP_DY[k] * (1 + boots / 2) : 2;
        p.x = wrapX(env, p.x + dx * p.jumpDir);
        const y0 = p.y;
        p.y += dy;
        p.jumpStep++;
        if (env.rules >= 12) {
          // Measured from the top of the arc, but jump boots' extra height doesn't count.
          p.jumpTop = Math.max(p.jumpFrom - JUMP_APEX, Math.min(p.jumpTop, p.y));
          p.fallDist = Math.max(0, p.y - p.jumpTop);
          if (dy > 0 && catchDuringFall(p, inp, env, ev)) break;
        }
        // Feet just under a floor: climb up onto it.
        {
          // (straight up too: reach a floor's edge and the robot climbs onto it)
          const ledge = ledgeAbove(env, p.x, p.y);
          if (ledge >= 0) { startLedge(p, ledge, 0); p.fireLatch = false; ev.push('catch'); break; }
        }
        // Passing a ladder mid-jump catches it.
        {
          const lift = liftAt(env, p.x, p.y, dy > 0 ? null : p.leftLadder);
          if (lift) { grabLift(p, lift, env, ev); break; }
          const l = ladderAt(env, p.x, p.y, !!(p.jumpDir && dx), dy > 0, p.leftLadder, boots ? Math.ceil((STEP_X + boots) / 2) : 0);
          if (l) {
            p.state = 'climb'; p.ladder = l; p.fireLatch = false; p.climbDown = false;
            p.x = l.x * env.TILE + env.TILE / 2;
            p.y = Math.min(p.y, l.bottom * env.TILE);
            ev.push(l.pole ? 'pole' : 'catch');
            break;
          }
        }
        if (dy > 0) {
          const land = landing(env, p.x, y0, p.y);
          if (env.rules >= 12) {
            const distance = land >= 0 ? Math.max(0, p.fallDist - (p.y - land)) : p.fallDist;
            if (resolveFall(p, env, ev, land, distance)) break;
          } else if (land >= 0) { p.y = land; p.state = 'stand'; p.fireLatch = false; ev.push('land'); break; }
        }
        if (p.jumpStep >= JUMP_DY.length + JUMP_SINK) startFall(p, env.rules >= 12 ? p.fallDist : 0);
        else if (p.jumpStep === JUMP_DY.length && supported(env, p.x, p.y)) { p.state = 'stand'; ev.push('land'); }
        break;
      }

      case 'ledge':
        if (step) ledgeStep(p, p.ledgeDx ? (dirX || p.ledgeDx) : 0, env, ev);
        break;

      case 'climb': {
        const l = p.ladder;
        const top = l.top * env.TILE, bot = l.bottom * env.TILE;
        // Poles slide you down on their own, at falling speed; you stop at the bottom.
        if (l.pole) {
          if (!fallTick) break;
          p.y = Math.min(bot, p.y + FALL_Y);
          p.climbPhase = (p.climbPhase + 1) % 2;
          if (p.y >= bot) { p.state = 'stand'; p.ladder = null; ev.push('land'); }
          break;
        }
        if (!step) break;
        const atFloor = !l.lift && (p.y === top || p.y === bot); // a lift's ends are in mid-air
        const fire = inp.fire || p.fireLatch;
        p.fireLatch = false;
        if (fire && (dirX || dirY < 0)) { startJump(p, dirX); ev.push('jump'); break; }
        // Left/right at a floor (or up to 12px under one) steps off the ladder;
        // from under it, the robot climbs up through the floor as it goes. Holding
        // a diagonal (up or down with left or right) keeps climbing and steps off
        // the moment a floor on that side is in reach, so there's no need to let go
        // of up at just the right time; going down, only once the feet are level
        // with the floor (not back up onto the one just passed).
        if (dirX && !(dirY > 0 && floorBeside(env, p.x + STEP_X * dirX * 2, p.y) !== p.y)) {
          const exitTop = floorBeside(env, p.x + STEP_X * dirX * 2, p.y);
          if (exitTop === p.y || (atFloor && exitTop < 0)) { p.state = 'stand'; p.ladder = null; walkStep(p, dirX, env, ev); break; }
          if (exitTop >= 0) {
            p.ladder = null; p.face = dirX;
            startLedge(p, exitTop, dirX);
            ledgeStep(p, dirX, env, ev);
            break;
          }
        }
        // Chains climb you up on their own, hand over hand, and set you on the girder above.
        if (l.rope) {
          const fire = inp.fire || p.fireLatch;
          p.fireLatch = false;
          if (fire && dirX) { startJump(p, dirX); ev.push('jump'); break; }
          p.y = Math.max(top, p.y - CLIMB_Y);
          p.climbPhase = (p.climbPhase + 1) % 2;
          ev.push('rope');
          if (p.y <= top) { p.state = 'stand'; p.ladder = null; }
          break;
        }
        if (dirY) {
          const ny = Math.max(top, Math.min(bot, p.y + dirY * CLIMB_Y));
          if (ny !== p.y) { p.y = ny; p.climbDown = dirY > 0; p.climbPhase = (p.climbPhase + 1) % 4; ev.push('climb'); }
        }
        break;
      }

      case 'crouch': {
        if (!supported(env, p.x, p.y)) { startFall(p); break; } // the girder went out from under it
        if (!step) break;
        if (!(dirY > 0) || dirX) p.state = 'stand'; // let go of down (or walk) to get up
        break;
      }

      default: { // stand / walk
        if (!step) break;
        const fire = !p.rotorLanding && (inp.fire || p.fireLatch);
        p.fireLatch = false;
        if (fire) { startJump(p, dirX); ev.push('jump'); break; }
        if (dirY) {
          const l = ladderFor(env, p.x, p.y, dirY);
          if (l) {
            if (l.pole) ev.push('pole');
            p.state = 'climb'; p.ladder = l; p.climbDown = dirY > 0; p.x = l.x * env.TILE + env.TILE / 2;
            p.y = Math.min(p.y, l.bottom * env.TILE) + dirY * CLIMB_Y; // reaching up to a chain snaps onto its end
            p.climbPhase = (p.climbPhase + 1) % 4; ev.push('climb');
            break;
          }
        }
        // Down with no ladder or pole below: drop flat on the girder (bullets aimed
        // along the floor fly over), for as long as down is held.
        if (dirY > 0 && !dirX && supported(env, p.x, p.y)) { p.state = 'crouch'; ev.push('crouch'); break; }
        if (dirX) walkStep(p, dirX, env, ev);
        else {
          p.state = 'stand';
          if (!supported(env, p.x, p.y)) startFall(p); // the girder went out from under it
        }
      }
    }
    return ev;
  }

  // A floor at x whose top is level with the feet or up to LEDGE_BAND above them, or -1.
  function floorBeside(env, x, y) {
    const T = env.TILE;
    for (let top = Math.floor(y / T) * T; top >= y - LEDGE_BAND; top -= T) {
      if (supported(env, x, top)) return top;
    }
    return -1;
  }

  // The top of a floor between 1 and LEDGE_BAND pixels above the feet, or -1.
  function ledgeAbove(env, x, y) {
    const T = env.TILE;
    for (let top = Math.floor((y - 1) / T) * T; top >= y - LEDGE_BAND; top -= T) {
      if (top < y && supported(env, x, top)) return top;
    }
    return -1;
  }

  function startLedge(p, top, dx) {
    p.state = 'ledge'; p.ledgeTop = top; p.ledgeDx = dx; p.jumpDir = 0;
  }

  // Climbing up onto a floor: 2px up a step (and 4px sideways when stepping off a ladder).
  function ledgeStep(p, dx, env, ev) {
    if (dx) { p.face = dx; p.x = wrapX(env, p.x + STEP_X * dx); }
    p.y = Math.max(p.ledgeTop, p.y - CLIMB_Y);
    p.walkPhase ^= 1;
    ev.push('step');
    if (p.y === p.ledgeTop) p.state = 'stand';
  }

  function walkStep(p, dir, env, ev) {
    p.face = dir;
    if (p.damagedLegs && ++p.limpStep % 4 === 0) return;
    p.walkCycle = ((p.walkCycle || 0) + 1) % 4;
    p.x = wrapX(env, p.x + STEP_X * dir);
    p.walkPhase ^= 1;
    p.state = 'walk';
    ev.push('step');
    // rules 3: hills. A girder one row up under the leading foot is walked up onto,
    // one row down is walked down to, instead of a fall.
    if (env.rules === undefined || env.rules >= 3) {
      if (supported(env, p.x, p.y - env.TILE) && !(env.solid(Math.floor(p.x / env.TILE), p.y / env.TILE - 2))) p.y -= env.TILE;
      else if (!supported(env, p.x, p.y) && supported(env, p.x, p.y + env.TILE)) p.y += env.TILE;
    }
    if (!supported(env, p.x, p.y)) {
      const lift = liftAt(env, p.x, p.y); // walked off onto a moving ladder: hold on
      if (lift) grabLift(p, lift, env, ev); else startFall(p);
    }
  }

  // Which drawing to show: name, mirrored?, quarter-turns of rotation.
  // Rules 12 lifts dock: they wait flush with the platform at each end of the shaft.
  const LIFT_DOCK_STEPS = 24;
  function moveLift(lift, player, tileSize) {
    if (lift.wait > 0) { lift.wait--; return; }
    if (lift.y + lift.dir * 2 < lift.minY || lift.y + lift.h + lift.dir * 2 > lift.maxY) {
      lift.dir = -lift.dir;
      if (lift.docks) { lift.wait = LIFT_DOCK_STEPS - 1; return; }
    }
    lift.y += lift.dir * 2;
    lift.top = lift.y / tileSize;
    lift.bottom = (lift.y + lift.h) / tileSize;
    if (player.state === 'climb' && player.ladder === lift) {
      player.y = Math.max(lift.y, Math.min(lift.y + lift.h, player.y + lift.dir * 2));
    }
  }

  function pose(p) {
    switch (p.state) {
      case 'walk': return { name: WALK_CYCLE[(p.walkCycle || 0) % 4], flip: p.face < 0, rot: 0 };
      case 'ledge': return { name: p.walkPhase ? 'rope2' : 'rope1', flip: false, rot: 0 }; // same hand-over-hand climb as a chain
      case 'swing': return { name: 'ladderB', flip: p.face < 0, rot: 0 };
      case 'climb':
        if (p.ladder && p.ladder.rope) return { name: p.climbPhase ? 'rope2' : 'rope1', flip: false, rot: 0 };
        if (p.ladder && p.ladder.pole) return { name: 'pole', flip: false, rot: 0 };
        if (p.climbDown) return { name: 'ladderB', flip: false, rot: 0 }; // down: both hands up, sliding
        return { name: ['ladderA', 'ladderB', 'ladderA', 'ladderC'][p.climbPhase], flip: p.climbPhase === 2, rot: 0 };
      case 'jump': return { name: p.jumpDir ? 'leap' : 'arrive', flip: p.face < 0, rot: 0 }; // straight up: a jumping jack
      case 'fall': return { name: 'climbB', flip: false, rot: 0 };
      case 'tumble': return { name: 'climbB', flip: false, rot: p.phase === 'plunge' && !p.airTumble ? 1 : p.rot };
      case 'crouch': return { name: 'lie1', flip: p.face < 0, rot: 0 };
      case 'dead': return { name: p.lieFrame ? 'lie1' : 'lie2', flip: p.face < 0, rot: 0, daze: p.lieStep };
      case 'arrive':
        if (p.arriveClock < ASSEMBLED) return { name: 'assemble', flip: false, rot: 0, clock: p.arriveClock };
        if (p.arriveClock < POWER_UP) return { name: 'stand', flip: false, rot: 0, eyes: (p.arriveClock >> 2) & 1 };
        return { name: 'cheer', flip: false, rot: 0 };
      default: return { name: 'stand', flip: false, rot: 0 };
    }
  }

  // Rules 12: how this fall or jump ends if nothing is grabbed, played forward on a
  // copy of the robot. 'land' (fine), 'injured' (a hard landing) or 'tumble'.
  function forecast(p, env) {
    if (p.state !== 'fall' && p.state !== 'jump') return null;
    const q = { ...p };
    // swinging ropes move on during the forecast (copies, on the level's clock)
    const swings = env.swings && env.swings.map((s) => ({ ...s }));
    // (defined, not assigned: the game's env has a getter-only `swings`)
    const world = swings ? Object.create(env, { swings: { value: swings } }) : env;
    for (let i = 0; i < 600; i++) {
      if (swings) for (const s of swings) moveSwing(s, env.swingClock + (i + 1) * (env.swingRate || 1));
      const ev = update(q, {}, world);
      if (ev.includes('injured')) return 'injured';
      if (ev.includes('died') || q.state === 'tumble') return 'tumble';
      if (q.state !== 'fall' && q.state !== 'jump') return 'land';
    }
    return 'tumble';
  }

  // How tall the robot is right now: lying flat it's only two pixels high.
  const height = (p) => (p.state === 'crouch' ? 2 : PH);
  const api = { height, FPS, STEP_X, CLIMB_Y, FALL_Y, JUMP_DX, JUMP_DY, LETHAL_FALL, safeFall, LEDGE_BAND, LIE_FRAMES, ARRIVE_FRAMES, ASSEMBLY, ASSEMBLED, PW, PH, create, update, moveLift, pose, kill, alive, supported, ladderFor, forecast, moveSwing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Player = api;
})(typeof window !== 'undefined' ? window : globalThis);

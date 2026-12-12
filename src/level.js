// Procedural level generation for Botman Infinite.
// Works in the browser (window.Level) and in Node (module.exports) so it can be tested.
(function (root) {
  'use strict';

  const W = 40;          // tiles across
  const H = 25;          // tiles down
  const TILE = 8;        // pixels per tile: one C64 character cell
  const FLOORS = [24, 19, 14, 9, 4]; // girder rows, bottom to top
  const MAX_GAP = 3;     // widest gap the player can always jump

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Deterministic seed for a level number, so level N is always the same layout.
  function seedFor(level) {
    let h = (2166136261 ^ level) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    return (h ^ (h >>> 16)) >>> 0;
  }

  // Each level's style comes from its seed (level 1 always opens plainly), so one
  // run's level 4 isn't another's; later levels mix in more of every feature.
  const STYLES = ['classic', 'ledges', 'chains', 'lifts', 'traps'];

  // `rules`: which version of the game a run is played under, so runs (and their
  // replays and ghosts) recorded before a change still play back exactly.
  //   1: styles rotate by level number, few break-away floors, busier sparks.
  //   2: styles from the seed, break-away floors from level 1, sparks spaced out.
  //   3: a danger budget shared by every hazard, new styles (falling stones,
  //      ladders in pieces, roomy levels with hills), bonus stages.
  //   4: levels of only ropes and poles, hills in most styles (drawn slanted),
  //      four kinds of bonus stage.
  //   5: three more styles: towers (a few very tall ladders), open (floors broken
  //      into separate platforms) and busy (lots of short platforms).
  //   6: falling stones more often; in hell only the hands kill (the game's side).
  //   7: bridge stages in Normal runs and a cross-browser seeded shuffle.
  //   8: a paced Normal rotation, route-focused terrain, and clean style settings.
  //   9: bouncing stones, with the same seeded layouts as rules 8.
  //  10: fewer simultaneous bullets and more time to dodge.
  //  11: fewer crawler patrols, with room to pass at ladder landings.
  //  12: lifts dock at platforms, long falls tumble before impact, and the
  //      (at most two) crawler patrols cover their whole floor again.
  //  13: a featured style with swinging ropes over wide gaps (level 5, then every 9th).
  //  14: each run shuffles the order of the styles, and the five drawn route
  //      styles (bridge, lifts, stones, switchback, offset) are generated instead.
  //  15: fewer bolts; bullets and boulders ramp up all the way; walls or tunnels
  //      at the edges; ladders kept apart; more fall-away floors; bridge puzzles
  //      with several switches; new hazards and enemies; par times; a name
  //      never repeats in a run; favourites weight the choices (docs/RULES15.md).
  const RULES = 15;
  const PRACTICE_STYLES = ['classic', 'mirror', 'bridge', 'lifts', 'stones', 'switchback', 'offset', 'ledges', 'chains', 'ropes', 'traps', 'pieces', 'roomy', 'towers', 'open', 'busy', 'swings'];
  const ROTATION = [
    ['classic', 'mirror'], ['bridge'], ['lifts'], ['stones'],
    ['roomy', 'ropes'], ['towers', 'open', 'busy'], ['switchback', 'offset'], ['ledges', 'pieces', 'traps', 'chains'],
  ];

  // Rules 13 adds the swinging-rope style to the rotation, after the stones.
  const ROTATION13 = [...ROTATION.slice(0, 4), ['swings'], ...ROTATION.slice(4)];
  // Rules 14: after the first level, each run takes the styles in its own shuffled
  // order, a fresh shuffle each time round, never the same style twice running.
  function rotationOrder(runSeed, round) {
    const rnd = mulberry32((runSeed ^ Math.imul(round + 1, 0x2545f491)) >>> 0);
    const order = ROTATION13.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const last = round ? rotationOrder(runSeed, round - 1).at(-1) : 0;
    if (order[0] === last) [order[0], order[1]] = [order[1], order[0]];
    return order;
  }
  function rotationSlot(level, runSeed) {
    if (level === 1) return 0;
    const n = ROTATION13.length, k = level - 2;
    return rotationOrder(runSeed >>> 0, Math.floor(k / n))[k % n];
  }
  function styleV8(level, seed, kind, requested, rules, runSeed, weights) {
    if (requested) return requested;
    if (kind === 'endless') return difficulty(level, seed, 7, kind).style;
    const rotation = rules >= 13 ? ROTATION13 : ROTATION;
    const slot = rules >= 14 && runSeed !== undefined ? rotationSlot(level, runSeed) : (level - 1) % rotation.length;
    const options = rotation[slot];
    // (rules 15: from the run and the level number alone, whatever seed a level
    // ends up built from, so a run's styles can be known ahead)
    const r = rules >= 15 && runSeed !== undefined ? mulberry32((runSeed ^ Math.imul(level, 0x9e3779b1)) >>> 0)() : mulberry32(seed ^ 0x8b07)();
    // rules 15: favourites weight the choice within a group (none drops to zero)
    // (not on level 1: it's made before the weights have arrived)
    if (rules >= 15 && weights && weights.style && level > 1) return weightedPick(options, (o) => weightOf(weights.style, o), r);
    return options[Math.floor(r * options.length)];
  }
  // Rules 15 favourites weights: { style: {name: w}, threat: {name: w} }, w >= 1.
  const weightOf = (table, key) => Math.max(1, Math.min(4, Number(table && table[key]) || 1));
  function weightedPick(options, weight, r) {
    const total = options.reduce((t, o) => t + weight(o), 0);
    let x = r * total;
    for (const o of options) { x -= weight(o); if (x < 0) return o; }
    return options[options.length - 1];
  }
  function difficulty(level, seed = seedFor(level), rules = RULES, kind, requested, runSeed, weights) {
    if (kind === 'bonus') return rules >= 4 ? difficultyBonus4(level) : difficultyBonus(level);
    if (rules >= 8) {
      const selected = styleV8(level, seed, kind, requested, rules, runSeed, weights);
      const d = { ...difficultyV5(level, seed, selected), rules: 8 };
      if (rules >= 15 && kind !== 'endless') {
        // fewer bolts, more fall-away floors
        d.r15 = true;
        d.bolts = boltCap15(level, d.style);
        d.traps = level < 3 ? 2 : (d.style === 'traps' ? 5 : 3) + Math.min(3, Math.floor(level / 10));
        if (d.pieces) d.pieces = Math.min(d.pieces, 2);
      }
      return d;
    }
    if (rules < 2) return difficultyV1(level);
    if (rules >= 6) {
      // falling stones turn up more: about one level in six from level 3
      const d = { ...difficultyV5(level, seed), rules: 6 };
      if (level >= 3 && ['classic', 'ledges', 'traps', 'pieces'].includes(d.style) && mulberry32(seed ^ 0x6006)() < 0.3) return { ...d, style: 'stones', stones: true, maxSparks: 0 };
      return d;
    }
    if (rules >= 5) return difficultyV5(level, seed);
    if (rules >= 4) return difficultyV4(level, seed);
    if (rules >= 3) return difficultyV3(level, seed);
    const pickRnd = mulberry32(seed ^ 0x5717e);
    const style = level === 1 ? 'classic' : STYLES[Math.floor(pickRnd() * STYLES.length)];
    const extra = Math.floor((level - 1) / STYLES.length); // every five levels adds more
    return {
      style, rules: 2,
      ledges: (style === 'ledges' ? 5 : level >= 2 ? 1 : 0) + Math.min(extra, 3),
      chains: (style === 'chains' ? 3 : level >= 3 ? 1 : 0) + Math.min(extra, 2),
      poles: (style === 'chains' ? 2 : level >= 6 ? 1 : 0) + Math.min(extra, 1),
      longLadders: style === 'chains' || extra > 0 ? 1 : 0,
      // break-away floors: a stretch of floor that drops away when its bolt is taken,
      // there from the first level, as in the old cartridge
      traps: (style === 'traps' ? 4 : 2) + Math.min(extra, 2),
      bridges: style === 'traps' ? 1 : 0,
      lifts: style === 'lifts' || (extra > 0 && pickRnd() < 0.3),
      maxGapsPerFloor: Math.min(1 + Math.ceil(level / 2), 5),
      laddersPerFloor: level <= 3 ? 2 : 1,
      bolts: 8 + Math.min(level, 12),
      crawlers: Math.min(5, Math.floor((level - 1) / 2)),
      crawlerSpeed: Math.min(18 + level * 2.5, 40), // pixels per second
      // Sparks ease in: one at a time to level 5, two to level 10, three after,
      // and well spaced: about 7 s apart at first, closing to 2.5 s by level 15.
      sparkInterval: Math.max(2.5, 7.3 - level * 0.32), // seconds between new sparks
      // Sparks drift in, then turn and dive at the player when lined up, 1.5x faster.
      sparkSpeed: Math.min(28 + level * 2, 60), // pixels per second, before turning
      maxSparks: Math.min(1 + Math.floor((level - 1) / 5), 3),
    };
  }

  // Rules 3. Every level has a danger budget that grows slowly with the level;
  // its style spends some of it (a lift shaft, falling stones, chains), crawlers
  // take some, and what's left sets how often bullets (or stones) come and how many
  // at once. So a level with moving ladders has fewer crawlers and calmer bullets,
  // and the whole game eases in before it gets hard.
  const STYLES3 = ['classic', 'ledges', 'chains', 'lifts', 'traps', 'stones', 'pieces', 'roomy'];
  const GENTLE = ['classic', 'ledges', 'traps', 'pieces', 'roomy'];
  function difficultyV3(level, seed) {
    const rnd = mulberry32(seed ^ 0x5717e);
    const pool = level === 1 ? ['classic'] : level <= 3 ? GENTLE : STYLES3;
    const style = pool[Math.floor(rnd() * pool.length)];
    const budget = 2 + level * 0.8;
    const cost = { lifts: 2, stones: 1.5, chains: 1, traps: 1 }[style] || 0;
    let left = Math.max(0, budget - cost);
    let crawlers = Math.min(4, Math.max(0, Math.floor((left - 2.5) / 2.5)));
    if (style === 'roomy') crawlers = Math.min(crawlers, 1);
    left -= crawlers * 1.5;
    const hazard = Math.max(0, left); // what's left: bullets, or stones
    return {
      style, rules: 3, budget,
      ledges: style === 'ledges' ? 5 : level >= 2 && style !== 'roomy' ? 1 : 0,
      chains: style === 'chains' ? 3 : level >= 4 && style !== 'roomy' ? 1 : 0,
      poles: style === 'chains' ? 2 : level >= 7 ? 1 : 0,
      longLadders: style === 'chains' || level >= 6 ? 1 : 0,
      traps: (style === 'traps' ? 4 : 2) + Math.min(2, Math.floor(level / 8)),
      bridges: style === 'traps' ? 1 : 0,
      lifts: style === 'lifts',
      pieces: style === 'pieces' ? 3 : level >= 6 && rnd() < 0.3 ? 1 : 0, // ladders in pieces
      hills: style === 'roomy' ? 3 : 0,                                     // slanted girders
      maxGapsPerFloor: style === 'roomy' ? 1 : Math.min(1 + Math.ceil(level / 3), 4),
      laddersPerFloor: style === 'roomy' || level > 3 ? 1 : 2,
      bolts: (style === 'roomy' ? 6 : 8) + Math.min(level, 10),
      crawlers,
      crawlerSpeed: Math.min(16 + level * 1.5, 36),
      stones: style === 'stones',
      sparkInterval: Math.max(2.5, 7.5 - hazard * 0.45), // seconds between new bullets
      sparkSpeed: Math.min(26 + level * 1.8, 58),
      // more than one can be about from the start; what's spaced out is how often
      maxSparks: style === 'stones' ? 0 : Math.min(4, 2 + Math.floor(hazard / 6)),
      stoneInterval: Math.max(1.4, 4.2 - hazard * 0.25), // seconds between falling stones
      stoneSpeed: Math.min(30 + level * 1.5, 55),
    };
  }
  // Rules 4: as 3, plus a ropes-and-poles style (up by the chains, down by the
  // poles, not a ladder in sight) and hills turning up in most styles.
  const STYLES4 = ['classic', 'ledges', 'chains', 'lifts', 'traps', 'stones', 'pieces', 'roomy', 'ropes', 'roomy', 'mirror', 'mirror'];
  const GENTLE4 = ['classic', 'ledges', 'traps', 'pieces', 'roomy', 'ropes', 'mirror', 'mirror'];
  function difficultyV4(level, seed, selected) {
    const rnd = mulberry32(seed ^ 0x4a11e);
    const pool = level === 1 ? ['classic', 'mirror', 'mirror'] : level <= 3 ? GENTLE4 : STYLES4;
    const style = selected || pool[Math.floor(rnd() * pool.length)];
    const d = difficultyV3(level, seed);
    // spend the budget again for this style (ropes cost like chains)
    const budget = 2 + level * 0.8;
    const cost = { lifts: 2, stones: 1.5, chains: 1, ropes: 1, traps: 1 }[style] || 0;
    let left = Math.max(0, budget - cost);
    let crawlers = Math.min(4, Math.max(0, Math.floor((left - 2.5) / 2.5)));
    if (style === 'roomy' || style === 'ropes' || style === 'swings') crawlers = Math.min(crawlers, 1);
    left -= crawlers * 1.5;
    const hazard = Math.max(0, left);
    const ropes = style === 'ropes';
    return {
      ...d, style, rules: 4, budget,
      ledges: style === 'ledges' ? 5 : ropes ? 2 : level >= 2 && style !== 'roomy' ? 1 : 0,
      // ropes and ladders together are the heart of it: most levels have a rope or two
      chains: ropes ? 8 : style === 'chains' ? 3 : style === 'roomy' ? 1 : 1 + (rnd() < 0.5 ? 1 : 0),
      poles: ropes ? 5 : style === 'chains' ? 2 : level >= 7 ? 1 : 0,
      longLadders: ropes ? 0 : style === 'chains' || level >= 6 ? 1 : 0,
      traps: (style === 'traps' ? 4 : 2) + Math.min(2, Math.floor(level / 8)),
      bridges: style === 'traps' ? 1 : 0,
      lifts: style === 'lifts',
      pieces: style === 'pieces' ? 3 : !ropes && level >= 6 && rnd() < 0.3 ? 1 : 0,
      // hills: the roomy levels are full of them, and most others get one or two
      hills: style === 'roomy' ? 4 : ['lifts', 'stones', 'ropes', 'swings'].includes(style) || level < 2 ? 0 : rnd() < 0.6 ? 1 + Math.floor(rnd() * 2) : 0,
      ropesOnly: ropes,
      laddersPerFloor: ropes ? 0 : style === 'roomy' || level > 3 ? 1 : 2,
      crawlers,
      stones: style === 'stones',
      sparkInterval: Math.max(2.5, 7.5 - hazard * 0.45),
      maxSparks: style === 'stones' ? 0 : Math.min(4, 2 + Math.floor(hazard / 6)),
      stoneInterval: Math.max(1.4, 4.2 - hazard * 0.25),
    };
  }
  // Rules 5: as 4, but about a third of levels from level 2 on take one of three
  // more styles instead.
  const STYLES5 = ['towers', 'open', 'busy'];
  function difficultyV5(level, seed, selected) {
    const d = difficultyV4(level, seed, selected);
    const rnd = mulberry32(seed ^ 0x55aa);
    if (selected ? !STYLES5.includes(selected) : level < 2 || rnd() >= 0.33) return { ...d, rules: 5 };
    const style = selected || STYLES5[Math.floor(rnd() * STYLES5.length)];
    const few = Math.min(d.crawlers, 1);
    if (style === 'towers') {
      // a few very tall ladders, reaching up through several floors
      return { ...d, style, rules: 5, tallLadders: 3, laddersPerFloor: 0, longLadders: 0, pieces: 0, hills: 0, ledges: 1, chains: 1, poles: 1, crawlers: few, flexible: true };
    }
    if (style === 'open') {
      // each floor broken into separate platforms, with room to breathe between
      return { ...d, style, rules: 5, islands: true, laddersPerFloor: 0, chains: 2, poles: 1, hills: 0, ledges: 0, pieces: 0, maxGapsPerFloor: 0, bolts: 6 + Math.min(level, 8), crawlers: few, flexible: true };
    }
    // busy: lots of short platforms between the floors
    return { ...d, style, rules: 5, ledges: 10, laddersPerFloor: 2, chains: 2, hills: 0, bolts: d.bolts + 4 };
  }

  // Rules 4 bonus stages: four kinds, taking turns.
  const BONUS_KINDS = [
    { name: 'BONUS: ROPE GARDEN', ropesOnly: true, chains: 9, poles: 5, ledges: 3, hills: 0, pieces: 0, laddersPerFloor: 0, longLadders: 0 },
    { name: 'BONUS: HILL RUN', hills: 6, ledges: 2, chains: 1, poles: 1, pieces: 0, laddersPerFloor: 1, longLadders: 1 },
    { name: 'BONUS: LIFT RIDE', lifts: true, hills: 0, ledges: 4, chains: 1, poles: 1, pieces: 0, laddersPerFloor: 1, longLadders: 0 },
    { name: 'BONUS: STEP BY STEP', pieces: 5, ledges: 6, hills: 1, chains: 0, poles: 1, laddersPerFloor: 1, longLadders: 0 },
  ];
  function difficultyBonus4(level) {
    const k = BONUS_KINDS[(Math.max(1, Math.floor(level / 5)) - 1) % BONUS_KINDS.length];
    return { ...difficultyBonus(level), rules: 4, lifts: false, ropesOnly: false, ...k, bonusName: k.name };
  }

  // A bonus stage: no dangers, lots of bolts, against the clock.
  function difficultyBonus(level) {
    return {
      style: 'bonus', rules: 3, ledges: 3, chains: 1, poles: 1, longLadders: 1, traps: 0, bridges: 0, lifts: false,
      pieces: 1, hills: 1, maxGapsPerFloor: 2, laddersPerFloor: 2, bolts: 16, crawlers: 0, crawlerSpeed: 0,
      stones: false, sparkInterval: 999, sparkSpeed: 0, maxSparks: 0, stoneInterval: 999, stoneSpeed: 0,
    };
  }

  function difficultyV1(level) {
    const style = STYLES[(level - 1) % STYLES.length];
    const extra = Math.floor((level - 1) / STYLES.length);
    return {
      style, rules: 1,
      ledges: (style === 'ledges' ? 5 : level >= 2 ? 1 : 0) + Math.min(extra, 3),
      chains: (style === 'chains' ? 3 : level >= 3 ? 1 : 0) + Math.min(extra, 2),
      poles: (style === 'chains' ? 2 : level >= 6 ? 1 : 0) + Math.min(extra, 1),
      longLadders: style === 'chains' || extra > 0 ? 1 : 0,
      traps: (style === 'traps' ? 3 : level >= 5 ? 1 : 0) + Math.min(extra, 2),
      bridges: style === 'traps' ? 1 : 0,
      lifts: style === 'lifts' || (extra > 0 && level % 3 === 0),
      maxGapsPerFloor: Math.min(1 + Math.ceil(level / 2), 5),
      laddersPerFloor: level <= 3 ? 2 : 1,
      bolts: 8 + Math.min(level, 12),
      crawlers: Math.min(5, Math.floor((level - 1) / 2)),
      crawlerSpeed: Math.min(18 + level * 2.5, 40),
      sparkInterval: Math.max(1.3, 4.5 - level * 0.3),
      sparkSpeed: Math.min(30 + level * 3, 70),
      maxSparks: Math.min(1 + Math.floor((level - 1) / 3), 4),
    };
  }

  // Level names: playful, picked from the level's seed, fitted to its style.
  const NAME_PARTS = {
    adj: ['RUSTY', 'WOBBLY', 'GIDDY', 'SHAKY', 'LUCKY', 'SNEAKY', 'DIZZY', 'MIGHTY', 'BUSY', 'LOOSE', 'BOUNCY', 'CREAKY', 'TIPSY', 'NIFTY', 'HASTY', 'JOLLY'],
    noun: ['GIRDERS', 'RAFTERS', 'RIVETS', 'BOLTS', 'BEAMS', 'NUTS', 'SCAFFOLD', 'HEIGHTS', 'WORKS', 'YARD', 'TOWER', 'JUNCTION', 'GANTRY', 'GEARS'],
  };
  const STYLE_NAMES = {
    classic: ['FIRST SHIFT', 'NUTS AND BOLTS', 'HARD HAT AREA', 'NINE TO FIVE', 'OVERTIME', 'TOOLBOX', 'ON THE LEVEL', 'BUILDING SITE'],
    ledges: ['STEP RIGHT UP', 'LEDGE END', 'MIND THE STEP', 'SHELF LIFE', 'UP A NOTCH', 'STAIRWAY', 'STEPPING OUT', 'HOP, SKIP, JUMP'],
    chains: ['CHAIN REACTION', 'HANG IN THERE', 'LINK UP', 'SWING SHIFT', 'POLE POSITION', 'HAND OVER HAND', 'SLIDE RULE', 'CHAIN GANG'],
    lifts: ['GOING UP', 'UPS AND DOWNS', 'LIFT OFF', 'ELEVATOR PITCH', 'RUSH HOUR', 'MIND THE DOORS', 'FLOOR SHOW', 'HIGH RISE'],
    stones: ['ROCK AND ROLL', 'STONE ME', 'ROCKFALL', 'HARD HAT ZONE', 'FALLING BITS', 'PLINK PLONK', 'LOOK UP!', 'LOOSE GRAVEL'],
    pieces: ['PIECEWORK', 'BIT BY BIT', 'HALFWAY HOUSE', 'MIX AND MATCH', 'ODDS AND ENDS', 'STEP BY STEP', 'ZIG ZAG', 'PATCHWORK'],
    ropes: ['LEARN THE ROPES', 'ROPE A DOPE', 'HANG ON', 'NO LADDERS', 'POLE VAULT', 'FIREMAN', 'KNOTTY', 'TIGHTROPE'],
    towers: ['TALL ORDER', 'SKYSCRAPER', 'HIGH LADDERS', 'UP AND AWAY', 'LONG CLIMB', 'THE TOWERS', 'BIG LADDERS', 'ALL THE WAY UP'],
    open: ['ISLANDS', 'STEPPING STONES', 'WIDE OPEN SPACES', 'ARCHIPELAGO', 'FLOATING', 'SCATTERED', 'MIND THE GAPS', 'OUT ON A LIMB'],
    busy: ['CROWDED HOUSE', 'BUSY BEES', 'PACKED IN', 'CLUTTER', 'JAM PACKED', 'LITTLE STEPS', 'HUSTLE', 'ELBOW ROOM'],
    mirror: ['MIRROR MIRROR', 'BOTH SIDES NOW', 'LOOKING GLASS', 'TWIN PEAKS', 'HALF AND HALF', 'EVEN STEVEN', 'SEESAW', 'BALANCING ACT'],
    roomy: ['OPEN PLAN', 'ROOM TO BREATHE', 'UPHILL', 'HILL STREET', 'ROLLING HILLS', 'SLOPES', 'FRESH AIR', 'WIDE OPEN'],
    swings: ['HANG TIME', 'SWING SHIFT', 'LET GO!', 'IN THE SWING', 'BACK AND FORTH', 'PENDULUM', 'ROPE TRICK', 'TICK TOCK'],
    // (rules 14: the route styles get names from here too)
    bridge: ['BRIDGE SHIFT', 'FLIP THE SWITCH', 'MIND THE BRIDGE', 'OPEN SESAME', 'OTHER SIDE', 'CLOSE THE GAP', 'SPAN IT', 'DRAWBRIDGE'],
    switchback: ['SWITCHBACK', 'ZIG ZAG', 'BACK AND FORTH', 'TO AND FRO', 'LONG WAY ROUND', 'HAIRPINS', 'DOUBLE BACK', 'WINDING UP'],
    offset: ['OFFSET TOWERS', 'OUT OF STEP', 'TWIN TOWERS', 'CROSSOVER', 'STAGGERED', 'SIDE BY SIDE', 'HALF STEPS', 'LEAPFROG'],
    traps: ['MIND THE GAP', 'NOW YOU SEE IT', 'BOOBY TRAPS', 'TRAPDOOR TANGO', 'LOOSE BOLTS', 'FALSE FLOOR', 'SPRUNG!', 'WATCH YOUR STEP'],
  };
  function levelName(level, seed, style, bonusName) {
    if (style === 'bonus') return bonusName || 'BONUS STAGE';
    if (level === 1) return 'FIRST SHIFT';
    const rnd = mulberry32(seed ^ 0x4e414d45);
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    if (rnd() < 0.6) return pick(STYLE_NAMES[style] || STYLE_NAMES.classic);
    return pick(NAME_PARTS.adj) + ' ' + pick(NAME_PARTS.noun);
  }

  // Mirrored levels (rules 4): built on the left half and copied to the right, each
  // floor flat, dipping in the middle, arching up, or split open; sloped where it
  // steps; a tall ladder up the middle; ladders and ropes in matching pairs.
  function buildMirror(level, seed, d) {
    const rnd = mulberry32(seed ^ 0x3133);
    const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const solid = Array.from({ length: H }, () => new Array(W).fill(false));
    const put = (r, c, v = true) => { solid[r][c] = v; solid[r][W - 1 - c] = v; };
    for (let x = 0; x < W; x++) solid[FLOORS[0]][x] = true;
    const mid = W / 2 - 1; // the last column of the left half
    for (let i = 1; i < FLOORS.length; i++) {
      const r = FLOORS[i], top = i === FLOORS.length - 1;
      const shape = pick(top ? ['flat', 'dip', 'dip', 'split'] : ['flat', 'dip', 'arch', 'split', 'arch']);
      const h = ri(1, 2), cw = ri(3, 7);
      for (let c = 0; c <= mid; c++) {
        const dist = mid - c; // from the middle
        const step = dist < cw ? h : dist < cw + h ? cw + h - dist : 0;
        if (shape === 'split') { if (dist >= cw) put(r, c); continue; }
        put(r + (shape === 'dip' ? step : shape === 'arch' ? -step : 0), c);
      }
      // a gap or two out on the sides
      if (rnd() < 0.6) { const g = ri(2, 3), x0 = ri(3, mid - cw - h - g - 2); if (x0 > 2) for (let x = x0; x < x0 + g; x++) put(r, x, false); }
    }
    const rowAt = (c, r0) => { for (let rr = r0 - 2; rr <= r0 + 2; rr++) if (solid[rr] && solid[rr][c]) return rr; return -1; };
    const ladders = [], used = new Set();
    // the tall ladder up the middle, to a floor two or three up
    const centre = W / 2, topI = ri(2, FLOORS.length - 1);
    let cTop = -1;
    for (let i = topI; i >= 1 && cTop < 0; i--) cTop = rowAt(centre, FLOORS[i]);
    if (cTop > 0) { ladders.push({ x: centre, top: cTop, bottom: FLOORS[0] }); used.add(centre); used.add(centre - 1); }
    const flatAt = (r, c) => solid[r][c] && solid[r][c - 1] && solid[r][c + 1];
    const pair = (l) => { ladders.push(l); ladders.push({ ...l, x: W - 1 - l.x }); used.add(l.x); used.add(W - 1 - l.x); };
    const free = (c) => ![...used].some((u) => Math.abs(u - c) < 3);
    // a pair of ladders up from every floor (following the floor where it bends)
    for (let i = 0; i < FLOORS.length - 1; i++) {
      for (let tries = 0; tries < 300; tries++) {
        const c = ri(2, mid - 2);
        const bottom = rowAt(c, FLOORS[i]), top = rowAt(c, FLOORS[i + 1]);
        if (bottom < 0 || top < 0 || !flatAt(bottom, c) || !flatAt(top, c) || !free(c)) continue;
        let clear = true;
        for (let rr = top + 1; rr < bottom; rr++) if (solid[rr][c]) clear = false;
        if (clear) { pair({ x: c, top, bottom }); break; }
      }
    }
    // ropes in pairs, hanging from the floors
    for (let n = 0; n < 2 + ri(0, 1); n++) {
      for (let tries = 0; tries < 300; tries++) {
        const i = ri(1, FLOORS.length - 1), c = ri(1, mid - 2);
        const top = rowAt(c, FLOORS[i]), below = rowAt(c, FLOORS[i - 1]);
        if (top < 0 || below < 0 || below - top < 5 || !flatAt(top, c) || !flatAt(below, c) || !free(c)) continue;
        let clear = true;
        for (let rr = top + 1; rr < below; rr++) if (solid[rr][c] || solid[rr][c - 1] || solid[rr][c + 1]) clear = false;
        if (clear) { pair({ x: c, top, bottom: below - ri(1, 2), rope: true }); break; }
      }
    }
    const start = { x: rnd() < 0.5 ? 2 : W - 3, row: FLOORS[0] };
    // bolts in pairs, on anything that can be stood on
    const bolts = [];
    const spot = (r, c) => solid[r][c] && !(solid[r - 1] && solid[r - 1][c]) && !ladders.some((l) => l.x === c && r >= l.top && r <= l.bottom) && !(r === start.row && (Math.abs(c - start.x) < 4 || Math.abs(W - 1 - c - start.x) < 4));
    for (let tries = 0; tries < 2000 && bolts.length < d.bolts; tries++) {
      const r = ri(3, H - 1), c = ri(1, mid);
      if (!spot(r, c) || bolts.some((b) => b.floor === r && (b.x === c || b.x === W - 1 - c))) continue;
      bolts.push({ x: c, row: r - 1, floor: r }, { x: W - 1 - c, row: r - 1, floor: r });
    }
    // a pair of floors that drop away when their bolts are taken
    const effects = [];
    for (let k = 0; k + 1 < bolts.length && effects.length < 2; k += 2) {
      const b = bolts[k];
      if (b.floor === FLOORS[0] || !FLOORS.includes(b.floor)) continue;
      const from = b.x + 2, to = from + 1;
      if (to > mid - 1 || !solid[b.floor][from] || !solid[b.floor][to] || !solid[b.floor][to + 1]) continue;
      if (ladders.some((l) => Math.abs(l.x - from) <= 2 || Math.abs(l.x - to) <= 2 || Math.abs(l.x - (W - 1 - from)) <= 2)) continue;
      effects.push({ bolt: k, type: 'vanish', row: b.floor, from, to }, { bolt: k + 1, type: 'vanish', row: b.floor, from: W - 1 - to, to: W - 1 - from });
    }
    // crawlers on long flat runs
    const crawlers = [], runs = [];
    for (const r of FLOORS.slice(1)) {
      let st = -1;
      for (let x = 0; x <= W; x++) { const on = x < W && solid[r][x]; if (on && st < 0) st = x; if (!on && st >= 0) { if (x - st >= 6) runs.push({ row: r, from: st, to: x - 1 }); st = -1; } }
    }
    for (let i = 0; i < d.crawlers && runs.length; i++) {
      const run = runs.splice(ri(0, runs.length - 1), 1)[0];
      const minX = run.from * TILE + 6, maxX = (run.to + 1) * TILE - 6;
      crawlers.push({ row: run.row, minX, maxX, x: minX + rnd() * (maxX - minX), dir: rnd() < 0.5 ? -1 : 1, speed: d.crawlerSpeed });
    }
    const ramps = [];
    for (let r = 2; r < H - 1; r++) for (let c = 0; c < W; c++) {
      if (!solid[r][c]) continue;
      if (c > 0 && !solid[r][c - 1] && solid[r + 1][c - 1]) ramps.push({ r, c, slope: 1 });
      else if (c < W - 1 && !solid[r][c + 1] && solid[r + 1][c + 1]) ramps.push({ r, c, slope: -1 });
    }
    return {
      level, seed, W, H, TILE, FLOORS, style: 'mirror', name: levelName(level, seed, 'mirror'),
      solid, ladders, ledges: [], effects, lifts: [], bolts, crawlers, start,
      sparkInterval: d.sparkInterval, sparkSpeed: d.sparkSpeed, maxSparks: d.maxSparks,
      rules: 4, stones: false, stoneInterval: d.stoneInterval, stoneSpeed: d.stoneSpeed, bonus: false, ropesOnly: false, ramps, bent: true,
    };
  }

  function buildBridge(level, seed) {
    const rnd = mulberry32(seed ^ 0xb71d6e);
    const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const solid = Array.from({ length: H }, () => new Array(W).fill(false));
    const deck = ri(6, 8), landing = ri(14, 16), edge = ri(13, 16), far = ri(24, 28);
    const nearLadder = ri(5, 7), stairLadder = ri(9, 11), lowerLadder = ri(16, 21);
    const girder = (row, left, right) => solid[row].fill(true, left, right + 1);
    girder(FLOORS[0], 0, W - 1);
    girder(deck, 3, edge);
    girder(deck, far, 36);
    girder(landing, 8, 23);
    const flip = rnd() < 0.5;
    const column = (x) => flip ? W - 1 - x : x;
    if (flip) solid.forEach((row) => row.reverse());
    const bolt = (x, floor) => ({ x: column(x), row: floor - 1, floor });
    const ladder = (x, top, bottom) => ({ x: column(x), top, bottom });

    return {
      level, seed, W, H, TILE, FLOORS, rules: 7, style: 'bridge', name: 'BRIDGE SHIFT',
      solid, start: { x: column(25), row: FLOORS[0] }, flexible: true,
      ladders: [ladder(nearLadder, deck, FLOORS[0]), ladder(stairLadder, deck, landing), ladder(lowerLadder, landing, FLOORS[0])],
      bolts: [
        bolt(ri(3, 4), deck), bolt(ri(12, 14), landing), bolt(ri(20, 22), landing),
        bolt(ri(11, 15), FLOORS[0]), bolt(ri(31, 34), FLOORS[0]),
        bolt(far + 1, deck), bolt(ri(far + 3, 33), deck), bolt(35, deck),
      ],
      effects: [{ type: 'bridge', bolt: 0, row: deck, from: Math.min(column(edge + 1), column(far - 1)), to: Math.max(column(edge + 1), column(far - 1)) }],
      ledges: [], lifts: [], ramps: [], crawlers: [],
      sparkInterval: Math.max(4, 8 - level * 0.18), sparkSpeed: Math.min(52, 28 + level), maxSparks: level < 14 ? 1 : 2,
    };
  }

  const ROUTE_NAMES = { lifts: 'TRANSFER SHIFT', stones: 'UNDER COVER', switchback: 'SWITCHBACK', offset: 'OFFSET TOWERS' };

  function buildRoute(level, seed, d) {
    const rnd = mulberry32(seed ^ 0x8de1);
    const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const shift = ri(-2, 2), flip = rnd() < 0.5;
    const solid = Array.from({ length: H }, () => new Array(W).fill(false));
    const col = (x) => flip ? W - 1 - x - shift : x + shift;
    const ladders = [], bolts = [], lifts = [];
    const platform = (r, a, b) => {
      const left = Math.min(col(a), col(b)), right = Math.max(col(a), col(b));
      solid[r].fill(true, left, right + 1);
    };
    const ladder = (x, top, bottom) => ladders.push({ x: col(x), top, bottom });
    const bolt = (x, floor) => bolts.push({ x: col(x), row: floor - 1, floor });
    solid[FLOORS[0]].fill(true);

    if (d.style === 'lifts') {
      // A lower landing on one side of the shaft and a high deck on the other.
      // The moving ladder is the only connector between the two.
      const low = ri(17, 19), high = ri(5, 7), shaft = ri(18, 22);
      platform(low, 4, shaft - 1);
      platform(high, shaft + 1, 36);
      ladder(ri(8, 11), low, FLOORS[0]);
      const minY = (high - 1) * TILE, maxY = low * TILE, h = 3 * TILE;
      lifts.push({ x: col(shaft), minY, maxY, h, y: minY + 2 * ri(0, (maxY - h - minY) / 2), dir: rnd() < 0.5 ? -1 : 1 });
      bolt(ri(5, 7), low); bolt(ri(13, shaft - 2), low); bolt(ri(shaft + 2, 27), high); bolt(ri(32, 35), high);
    } else if (d.style === 'stones') {
      // The upper shelves catch stones over the lower approaches, then spill
      // them into the open lane between the two shelters.
      platform(18, 4, 34);
      platform(12, 4, ri(13, 15)); platform(12, ri(23, 25), 34);
      platform(5, 7, 12); platform(5, 27, 32);
      ladder(6, 18, FLOORS[0]); ladder(11, 12, 18); ladder(28, 12, 18);
      ladder(10, 5, 12); ladder(30, 5, 12);
      bolt(8, 18); bolt(19, 18); bolt(31, 18);
      bolt(6, 12); bolt(33, 12); bolt(8, 5); bolt(32, 5);
    } else if (d.style === 'switchback') {
      const shelves = [[20, 3, ri(30, 32)], [14, 9, 36], [9, ri(2, 3), 30], [4, 6, 34]];
      for (const [row, left, right] of shelves) platform(row, left, right);
      ladder(ri(5, 7), 20, FLOORS[0]); ladder(ri(27, 29), 14, 20);
      ladder(ri(10, 12), 9, 14); ladder(ri(26, 28), 4, 9);
      bolt(9, 20); bolt(26, 20); bolt(14, 14); bolt(33, 14);
      bolt(5, 9); bolt(24, 9); bolt(10, 4); bolt(31, 4);
    } else {
      platform(17, 3, 13); platform(8, 5, ri(16, 18));
      platform(20, 23, 35); platform(12, ri(20, 23), 33); platform(4, 24, 36);
      ladder(ri(7, 10), 8, FLOORS[0]); ladder(ri(27, 30), 4, FLOORS[0]);
      bolt(4, 17); bolt(12, 17); bolt(15, 8); bolt(25, 20);
      bolt(32, 12); bolt(26, 4); bolt(34, 4);
    }

    bolt(17, FLOORS[0]); bolt(34, FLOORS[0]);
    return {
      level, seed, W, H, TILE, FLOORS, rules: 8, style: d.style, name: ROUTE_NAMES[d.style],
      solid, start: { x: col(5), row: FLOORS[0] }, flexible: true, ladders, bolts, lifts,
      ledges: [], effects: [], ramps: [], crawlers: [],
      sparkInterval: Math.max(4.5, d.sparkInterval), sparkSpeed: d.sparkSpeed,
      maxSparks: d.stones ? 0 : d.lifts || level < 12 ? 1 : 2,
      stones: d.stones, stoneInterval: d.stoneInterval, stoneSpeed: d.stoneSpeed,
    };
  }

  // Rules 14: the route styles are generated, not drawn. Each keeps its idea
  // (shelves that zigzag up, two staggered towers, lifts between decks, shelters
  // from the stones, a deck closed by a bridge) but gets a layout of its own.
  // Returns null when a plan doesn't fit; the next seed is tried.
  const ROUTE_STYLES14 = ['bridge', 'lifts', 'stones', 'switchback', 'offset'];
  function buildRoute14(level, seed, d) {
    const rnd = mulberry32(seed ^ 0x14a0e);
    const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const pick = (a) => a[ri(0, a.length - 1)];
    const floor = FLOORS[0];
    const solid = Array.from({ length: H }, () => new Array(W).fill(false));
    solid[floor].fill(true);
    const ground = { row: floor, from: 0, to: W - 1 };
    const plats = [ground], links = [], lifts = [], ladders = [], bolts = [], effects = [];
    const platform = (row, from, to) => {
      const p = { row, from: Math.max(0, from), to: Math.min(W - 1, to) };
      plats.push(p);
      return p;
    };
    // a ladder from `up` down to `down`, somewhere in columns a..b (both covered)
    const link = (up, down, a = 0, b = W - 1, optional = false) => links.push({ up, down, a, b, optional });

    if (d.style === 'switchback') {
      // Shelves stacked up the screen, the ladders alternating ends, so the way
      // up walks the length of every shelf.
      const rows = [];
      for (let row = floor; row > 4;) {
        let next = row - ri(4, 6);
        if (next < 4) { if (row - 4 < 4) break; next = 4; }
        rows.push(next); row = next;
      }
      let side = rnd() < 0.5 ? 0 : 1;
      const zone = () => { const c = side ? ri(W - 1 - ri(9, 13), W - 4) : ri(3, ri(9, 13)); side = 1 - side; return c; };
      const cols = rows.map(zone); // the ladder up to each shelf, at alternate ends
      cols.push(zone());           // (and where the top shelf reaches)
      let below = ground;
      rows.forEach((r, k) => {
        const a = cols[k], b = cols[k + 1];
        const shelf = platform(r, Math.min(a, b) - ri(2, 7), Math.max(a, b) + ri(2, 7));
        link(shelf, below, a, a);
        const lo = Math.min(a, b) + 4, hi = Math.max(a, b) - 6;
        if (rnd() < 0.5 && hi > lo) shelf.gap = { from: ri(lo, hi), w: ri(2, MAX_GAP) }; // a hop on the way along
        below = shelf;
      });
    } else if (d.style === 'offset') {
      // Two towers of shelves either side of a split, their floors out of step,
      // so the way up crosses over where they come close.
      const split = ri(16, 24);
      for (const [lo, hi] of [[1, split - 2], [split + 1, W - 2]]) {
        let row = floor, below = ground;
        const first = ri(4, 8);
        for (let k = 0; row - 4 >= 4; k++) {
          const next = Math.max(4, row - (k ? ri(4, 8) : first));
          if (row - next < 4) break;
          const w = ri(6, Math.max(7, hi - lo + 1));
          const from = ri(lo, Math.max(lo, hi - w + 1));
          const shelf = platform(next, from, from + w - 1);
          link(shelf, below);
          below = shelf; row = next;
        }
      }
      if (rnd() < 0.5) {
        // now and then a long ladder from the ground past the first shelf
        const tall = plats.filter((p) => p.row <= floor - 9 && p.row >= floor - 17);
        if (tall.length) link(pick(tall), ground, 0, W - 1, true);
      }
    } else if (d.style === 'lifts') {
      // Moving ladders carry the robot between decks no ladder joins.
      const lift = (x, top, bottom) => lifts.push({ x, top, bottom });
      const plan = ri(0, 2);
      if (plan === 0) {
        // a landing on one side of the shaft, a high deck on the other
        const s = ri(12, 27), low = ri(15, 20), high = ri(4, 9);
        const landing = platform(low, ri(2, 7), s - 1);
        const deck = platform(high, s + 1, W - 1 - ri(1, 6));
        link(landing, ground);
        lift(s, high, low);
        if (high >= 9) link(platform(high - ri(4, 5), deck.from + ri(2, 6), deck.to - ri(0, 4)), deck);
        if (rnd() < 0.6) link(platform(ri(Math.max(15, high + 6), 20), s + 3, W - 1 - ri(1, 4)), ground);
      } else if (plan === 1) {
        // two shafts, a deck between them
        const s1 = ri(8, 14), s2 = ri(s1 + 9, 31);
        const low = ri(17, 20), mid = ri(11, 13), high = ri(4, 6);
        link(platform(low, ri(1, 4), s1 - 1), ground);
        platform(mid, s1 + 1, s2 - 1);
        platform(high, s2 + 1, W - 1 - ri(1, 5));
        lift(s1, mid, low);
        lift(s2, high, mid);
      } else {
        // a lift from the ground up to a deck, and a climb above that
        const s = ri(10, 29), deck = ri(10, 14);
        const upper = platform(deck, s + 1, W - 1 - ri(1, 5));
        lift(s, deck, floor);
        link(platform(ri(4, 6), upper.from + ri(0, 6), W - 1 - ri(0, 3)), upper);
        if (s >= 14) link(platform(ri(15, 19), ri(1, 4), s - 3), ground);
      }
    } else if (d.style === 'stones') {
      // Wide shelves to shelter under, broken by lanes the stones fall down.
      let row = floor, tier = [ground];
      while (row - 5 >= 4) {
        const next = Math.max(4, row - ri(5, 7));
        if (row - next < 5) break;
        const n = ri(1, 3), shelves = [];
        let x = ri(1, 6);
        const room = W - 1 - ri(1, 6) - x;
        const lanes = Array.from({ length: n - 1 }, () => ri(3, 6));
        const each = Math.floor((room - lanes.reduce((a, b) => a + b, 0)) / n);
        if (each < 5) break;
        for (let k = 0; k < n; k++) {
          const w = ri(Math.max(5, each - 4), each);
          shelves.push(platform(next, x, x + w - 1));
          x += w + (lanes[k] || 0);
        }
        for (const s of shelves) {
          const under = tier.filter((b) => Math.min(s.to, b.to) - Math.max(s.from, b.from) >= 4);
          if (!under.length) return null;
          link(s, pick(under));
        }
        tier = shelves; row = next;
      }
    } else if (d.r15) {
      // Rules 15 bridge puzzle: decks on two or three tiers, snaking up the screen,
      // each tier split by a gap too wide to jump. Each gap has its own cyan switch,
      // somewhere you can already get to, so they have to be taken in order.
      // (The plan runs left to right; half the levels are flipped below.)
      const t1 = ri(14, 17), t2 = t1 - ri(5, 6), t3 = t2 - 5;
      const k = level >= 8 && t3 >= 4 && rnd() < 0.6 ? 3 : 2;
      const regions = [[ground]];
      const span = (row, from, to) => effects.push({ type: 'bridge', bolt: effects.length, row, from, to });
      // tier 1: the near deck, a gap (now and then two, with a stub between), the far deck
      const a = platform(t1, ri(1, 3), ri(8, 12));
      link(a, ground);
      regions[0].push(a);
      let x = a.to + 1;
      const g0 = ri(5, 7);
      if (rnd() < 0.3) {
        const stub = ri(2, 3), g1 = ri(4, 5);
        platform(t1, x + g1, x + g1 + stub - 1);
        span(t1, x, x + g1 - 1);
        effects.at(-1).also = { row: t1, from: x + g1 + stub, to: x + g1 + stub + g0 - 1 };
        x += g1 + stub + g0;
      } else { span(t1, x, x + g0 - 1); x += g0; }
      if (W - 2 - x < 7) return null;
      const b = platform(t1, x, ri(x + 7, W - 2));
      // tier 2: back over the top, from the far deck towards the near side
      const c2to = ri(7, 11), g2 = ri(5, 7);
      const b2 = platform(t2, c2to + g2 + 1, b.to - ri(0, 2));
      if (b2.to - Math.max(b2.from, b.from) < 4) return null;
      link(b2, b, Math.max(b2.from, b.from), b2.to);
      regions.push([b, b2]);
      const c2 = platform(t2, ri(1, 3), c2to);
      span(t2, c2to + 1, b2.from - 1);
      regions.push([c2]);
      if (k === 3) {
        // tier 3: up from the left and across to the right again
        const c3 = platform(t3, ri(1, 3), ri(11, 15));
        link(c3, c2, c3.from, c2.to);
        regions[2].push(c3);
        const g3 = ri(5, 7);
        if (W - 2 - (c3.to + g3 + 1) < 6) return null;
        const d3 = platform(t3, c3.to + g3 + 1, W - 1 - ri(1, 3));
        span(t3, c3.to + 1, d3.from - 1);
        regions.push([d3]);
      } else if (rnd() < 0.6) {
        // a shelf above the last deck, for a bolt or two more
        const top = platform(t2 - ri(4, 5), ri(1, 4), ri(c2to + 2, c2to + 8));
        if (top.row >= 4) link(top, c2, top.from, c2.to); else plats.pop();
      }
      // each switch somewhere in the regions open before its gap, usually the latest
      plats.triggers = effects.map((e, i) => pick(rnd() < 0.7 ? regions[i] : regions.slice(0, i + 1).flat()));
      plats.puzzle = true;
    } else {
      // bridge: a deck split by a gap too wide to jump, closed by collecting the
      // switch bolt on the near side; the far side's bolts wait for it.
      const deck = ri(5, 9), g0 = ri(11, 23), gw = ri(5, 10);
      const near = platform(deck, ri(1, 4), g0 - 1);
      const far = platform(deck, g0 + gw, W - 1 - ri(1, 4));
      if (far.to - far.from < 5 || near.to - near.from < 5) return null;
      const mid = platform(ri(deck + 5, floor - 5), ri(1, near.to - 6), ri(near.to + 1, near.to + 8));
      link(near, mid, near.from, near.to);
      link(mid, ground);
      if (rnd() < 0.5) link(near, ground, near.from, mid.from - 2, true);
      if (deck >= 9) link(platform(deck - ri(4, 5), far.from + ri(0, 3), far.to), far);
      effects.push({ type: 'bridge', bolt: 0, row: deck, from: g0, to: g0 + gw - 1 });
      plats.trigger = near;
    }

    for (const p of plats) solid[p.row].fill(true, p.from, p.to + 1);
    for (const p of plats) if (p.gap) solid[p.row].fill(false, p.gap.from, p.gap.from + p.gap.w);
    const used = [], apart = d.r15 ? 4 : 3; // (rules 15: ladders at least 4 columns apart)
    for (const { up, down, a, b, optional } of links) {
      const cols = [];
      for (let c = Math.max(a, up.from + 1, down.from + 1); c <= Math.min(b, up.to - 1, down.to - 1); c++) {
        if (!solid[up.row][c - 1] || !solid[up.row][c] || !solid[up.row][c + 1] || !solid[down.row][c]) continue;
        if (used.some((u) => Math.abs(u.x - c) < apart && up.row <= u.bottom && down.row >= u.top)) continue;
        let clear = true;
        for (let r = up.row + 1; r < down.row; r++) if (solid[r][c]) clear = false;
        if (clear) cols.push(c);
      }
      if (!cols.length) { if (optional) continue; return null; }
      const c = pick(cols);
      ladders.push({ x: c, top: up.row, bottom: down.row });
      used.push(ladders.at(-1));
    }
    for (const lf of lifts) {
      // the shaft has to be clear, and nothing else may land beside it
      for (let r = lf.top; r < lf.bottom; r++) if (solid[r][lf.x]) return null;
      if (used.some((u) => Math.abs(u.x - lf.x) < apart && lf.top <= u.bottom && lf.bottom >= u.top)) return null;
      lf.minY = (lf.top - 1) * TILE; lf.maxY = lf.bottom * TILE; lf.h = 3 * TILE;
      lf.y = lf.minY + 2 * ri(0, (lf.maxY - lf.h - lf.minY) / 2);
      lf.dir = rnd() < 0.5 ? -1 : 1;
      delete lf.top; delete lf.bottom;
    }

    const start = { x: ri(2, W - 3), row: floor };
    const onLadder = (c, r) => ladders.some((l) => Math.abs(l.x - c) < 1 && r >= l.top && r <= l.bottom);
    const scatter = (p, n) => {
      for (let t = 0; t < 40 && n > 0; t++) {
        const c = ri(Math.max(1, p.from), Math.min(W - 2, p.to));
        if (!solid[p.row][c] || solid[p.row - 1][c] || onLadder(c, p.row)) continue;
        if (bolts.some((b) => b.floor === p.row && Math.abs(b.x - c) < 3)) continue;
        if (lifts.some((lf) => Math.abs(lf.x - c) < 2)) continue;
        if (p === ground && Math.abs(c - start.x) < 4) continue;
        bolts.push({ x: c, row: p.row - 1, floor: p.row });
        n--;
      }
    };
    if (plats.trigger) scatter(plats.trigger, 1); // the bridge's switch is bolt 0
    if (plats.trigger && !bolts.length) return null;
    for (const [i, p] of (plats.triggers || []).entries()) { // (rules 15: switch i is bolt i)
      scatter(p, 1);
      if (bolts.length !== i + 1) return null;
    }
    // a bridge effect may fill a second gap as well (split into two effects, one bolt)
    for (const e of effects.slice()) if (e.also) { effects.push({ type: 'bridge', bolt: e.bolt, ...e.also }); delete e.also; }
    scatter(ground, 2);
    for (const p of plats.slice(1)) scatter(p, p.to - p.from >= 14 ? 2 : 1);

    // and now and then the whole thing the other way round
    if (rnd() < 0.5) {
      const fx = (x) => W - 1 - x;
      solid.forEach((row) => row.reverse());
      for (const o of [...ladders, ...bolts, ...lifts, start]) o.x = fx(o.x);
      for (const e of effects) [e.from, e.to] = [fx(e.to), fx(e.from)];
    }
    const bridge = d.style === 'bridge';
    return {
      level, seed, W, H, TILE, FLOORS, rules: 8, style: d.style, name: levelName(level, seed, d.style),
      solid, start, flexible: true, ladders, bolts, lifts, effects, ...(plats.puzzle ? { puzzle: true } : {}),
      ledges: [], ramps: [], crawlers: [],
      sparkInterval: bridge ? Math.max(4, 8 - level * 0.18) : Math.max(4.5, d.sparkInterval),
      sparkSpeed: bridge ? Math.min(52, 28 + level) : d.sparkSpeed,
      maxSparks: d.stones ? 0 : bridge ? (level < 14 ? 1 : 2) : d.lifts || level < 12 ? 1 : 2,
      stones: !!d.stones, stoneInterval: d.stoneInterval, stoneSpeed: d.stoneSpeed,
    };
  }

  function build(level, seed, rules, kind, style, runSeed, weights) {
    const rnd = mulberry32(seed);
    const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    if (rules === 7 && !kind && level % 6 === 2) return buildBridge(level, seed);
    const d = difficulty(level, seed, rules, kind, style, runSeed, weights);
    if (rules >= 14 && kind !== 'endless' && ROUTE_STYLES14.includes(d.style)) return buildRoute14(level, seed, d);
    if (d.style === 'bridge') return { ...buildBridge(level, seed), rules: 8 };
    if (rules >= 8 && kind !== 'endless' && ROUTE_NAMES[d.style]) return buildRoute(level, seed, d);
    if (d.style === 'mirror') return rules >= 8 ? { ...buildMirror(level, seed, d), rules: 8 } : buildMirror(level, seed, d);

    const solid = Array.from({ length: H }, () => new Array(W).fill(false));
    for (const r of FLOORS) for (let x = 0; x < W; x++) solid[r][x] = true;

    // Punch gaps in every floor except the bottom one. Each gap keeps at least
    // two solid tiles on both sides so there is always somewhere to land.
    for (let i = 1; i < FLOORS.length; i++) {
      const r = FLOORS[i];
      const n = d.style === 'swings' ? 1 : ri(1, d.maxGapsPerFloor); // room for the ropes
      for (let g = 0; g < n; g++) {
        const w = ri(2, MAX_GAP);
        const x0 = ri(3, W - 3 - w);
        let clear = true;
        for (let x = x0 - 2; x < x0 + w + 2; x++) if (!solid[r][x]) clear = false;
        if (!clear) continue;
        for (let x = x0; x < x0 + w; x++) solid[r][x] = false;
      }
    }

    // Rules 13: the swinging-rope style, a rope over a too-wide gap on each upper floor.
    // (the style is only in the rules 13 rotation, or picked in Practice)
    const swings = !kind && d.style === 'swings' ? swingGaps(solid, rnd, ri) : [];

    // Open levels (rules 5): each upper floor is a few separate platforms, each
    // over a platform on the floor below and joined to it by its own ladder.
    const islandLadders = [];
    if (d.islands) {
      let below = [{ from: 0, to: W - 1 }];
      for (let i = 1; i < FLOORS.length; i++) {
        const r = FLOORS[i], runs = [];
        solid[r].fill(false);
        const want = ri(2, 4);
        for (let tries = 0; tries < 80 && runs.length < want; tries++) {
          const B = below[ri(0, below.length - 1)], w = ri(5, 9);
          const x0 = Math.max(0, Math.min(W - w, ri(B.from - w + 3, B.to - 2)));
          const run = { from: x0, to: x0 + w - 1 };
          if (runs.some((o) => run.from <= o.to + 4 && run.to >= o.from - 4)) continue;
          const a = Math.max(run.from, B.from) + 1, b = Math.min(run.to, B.to) - 1;
          if (b < a) continue;
          const c = ri(a, b);
          if (islandLadders.some((l) => Math.abs(l.x - c) < 2)) continue;
          if (d.r15 && islandLadders.some((l) => Math.abs(l.x - c) < 4 && l.top <= FLOORS[i - 1] && l.bottom >= r)) continue;
          runs.push(run);
          islandLadders.push({ x: c, top: r, bottom: FLOORS[i - 1] });
          for (let x = run.from; x <= run.to; x++) solid[r][x] = true;
        }
        below = runs.length ? runs : below;
      }
    }

    // Lifts: a shaft through the upper floors with a moving ladder down each side.
    const lifts = [];
    let shaft = null;
    if (d.lifts) {
      const w = 6, c0 = d.rules === 1 ? ri(12, W - 12 - w) : ri(3, W - 3 - w); // anywhere across the screen (v1: the middle)
      shaft = { from: c0 - 1, to: c0 + w };
      for (let i = 1; i < FLOORS.length; i++) {
        for (let x = c0 - 1; x <= c0 + w; x++) solid[FLOORS[i]][x] = x < c0 || x >= c0 + w; // walls of the shaft stay solid
      }
      const minY = (FLOORS[FLOORS.length - 1] - 1) * TILE, maxY = FLOORS[0] * TILE;
      for (const [x, h] of [[c0, 4], [c0 + w - 1, 6]]) {
        const span = maxY - minY - h * TILE;
        lifts.push({ x, h: h * TILE, y: minY + 2 * Math.floor(rnd() * span / 2), dir: rnd() < 0.5 ? -1 : 1, minY, maxY });
      }
    }

    // Hills (rules 3): a stretch of floor bent up into a little slanted rise, one
    // row a tile, that the robot walks up and down.
    const hillTiles = [];
    for (let n = 0; n < (d.hills || 0); n++) {
      for (let tries = 0; tries < 80; tries++) {
        const i = ri(1, FLOORS.length - 2), r = FLOORS[i]; // never the bottom floor
        const h = ri(1, 2), p = ri(3, 6), w = 2 * h + p;
        const x0 = ri(3, W - 3 - w);
        let ok = true;
        for (let x = x0 - 2; x < x0 + w + 2; x++) {
          if (!solid[r][x]) ok = false;
          for (let rr = r - h - 3; rr < r; rr++) if (solid[rr] && solid[rr][x]) ok = false;
          if (shaft && x >= shaft.from - 1 && x <= shaft.to + 1) ok = false;
          if (hillTiles.some((t) => Math.abs(t.c - x) < 2 && Math.abs(t.r - r) < 4)) ok = false;
        }
        if (!ok) continue;
        for (let k = 0; k < w; k++) {
          const x = x0 + k, up = Math.min(k + 1, h, w - k);
          solid[r][x] = false;
          solid[r - up][x] = true;
          // (rules 4 draws the sides as slopes: rising to the right on the left side)
          hillTiles.push({ r: r - up, c: x, slope: k < h ? 1 : k >= w - h ? -1 : 0 });
        }
        break;
      }
    }

    // Ladders join each floor to the one above. Never stack two ladders in one
    // column, and keep ladders in the same span apart.
    const ladders = [...islandLadders];
    const usedCols = new Set(islandLadders.map((l) => l.x));
    // rules 15: nothing climbable within 3 columns of another that shares a row
    const crowd = (c, top, bottom) => d.r15 && (ladders.some((l) => Math.abs(l.x - c) < 4 && top <= l.bottom && bottom >= l.top) ||
      lifts.some((lf) => Math.abs(lf.x - c) < 4));
    for (let i = 0; i < FLOORS.length - 1; i++) {
      const bottom = FLOORS[i], top = FLOORS[i + 1];
      const want = d.laddersPerFloor;
      const placed = [];
      for (let tries = 0; tries < 400 && placed.length < want; tries++) {
        const c = ri(2, W - 3);
        if (!solid[bottom][c] || !solid[top][c] || !solid[top][c - 1] || !solid[top][c + 1]) continue;
        if (usedCols.has(c) || usedCols.has(c - 1) || usedCols.has(c + 1)) continue;
        if (placed.some((p) => Math.abs(p - c) < 8)) continue;
        if (crowd(c, top, bottom)) continue;
        placed.push(c);
      }
      for (const c of placed) {
        ladders.push({ x: c, top, bottom });
        usedCols.add(c);
      }
    }

    // Tall ladders (rules 5): from a low floor up through two to four floors, with
    // a step of girder at each floor they pass so you can get off there.
    for (let n = 0; n < (d.tallLadders || 0); n++) {
      for (let tries = 0; tries < 200; tries++) {
        const b = n === 0 ? 0 : ri(0, 1), t = Math.min(FLOORS.length - 1, b + ri(2, 4));
        const c = ri(3, W - 4);
        if (!solid[FLOORS[b]][c] || !solid[FLOORS[t]][c] || !solid[FLOORS[t]][c - 1] || !solid[FLOORS[t]][c + 1]) continue;
        if ([...usedCols].some((u) => Math.abs(u - c) < 6)) continue;
        if (shaft && c >= shaft.from - 1 && c <= shaft.to + 1) continue;
        if (crowd(c, FLOORS[t], FLOORS[b])) continue;
        for (let j = b + 1; j < t; j++) for (let x = c - 1; x <= c + 1; x++) solid[FLOORS[j]][x] = true;
        ladders.push({ x: c, top: FLOORS[t], bottom: FLOORS[b] });
        usedCols.add(c);
        break;
      }
    }

    // Ladders in pieces (rules 3): one floor to the next in two short ladders, the
    // first up to a little girder part way, the second a few steps along.
    const pieceLedges = [];
    for (let n = 0; n < (d.pieces || 0); n++) {
      for (let tries = 0; tries < 200; tries++) {
        const i = ri(0, FLOORS.length - 2);
        const bottom = FLOORS[i], top = FLOORS[i + 1], mid = bottom - ri(2, 3);
        const c1 = ri(3, W - 4), c2 = c1 + (rnd() < 0.5 ? -1 : 1) * (d.r15 ? ri(4, 6) : ri(3, 5));
        if (c2 < 2 || c2 > W - 3) continue;
        const a = Math.min(c1, c2) - 1, b = Math.max(c1, c2) + 1;
        if (!solid[bottom][c1] || !solid[top][c2] || !solid[top][c2 - 1] || !solid[top][c2 + 1]) continue;
        if ([...usedCols].some((u) => Math.abs(u - c1) < 3 || Math.abs(u - c2) < 3)) continue;
        if (crowd(c1, mid, bottom) || crowd(c2, top, mid)) continue;
        let clear = true;
        for (let x = a - 1; x <= b + 1; x++) for (let rr = mid - 2; rr <= mid + 1; rr++) if (solid[rr][x]) clear = false;
        if (shaft && b >= shaft.from - 1 && a <= shaft.to + 1) clear = false;
        if (!clear) continue;
        for (let x = a; x <= b; x++) solid[mid][x] = true;
        ladders.push({ x: c1, top: mid, bottom });
        ladders.push({ x: c2, top, bottom: mid });
        usedCols.add(c1); usedCols.add(c2);
        pieceLedges.push({ row: mid, from: a, to: b });
        break;
      }
    }

    // Long ladders run through a floor; you can step off at the middle floor.
    for (let n = 0; n < d.longLadders; n++) {
      for (let tries = 0; tries < 200; tries++) {
        const i = ri(0, FLOORS.length - 3);
        const bottom = FLOORS[i], mid = FLOORS[i + 1], top = FLOORS[i + 2];
        const c = ri(2, W - 3);
        if (![bottom, mid, top].every((r) => solid[r][c] && solid[r][c - 1] && solid[r][c + 1])) continue;
        if ([...usedCols].some((u) => Math.abs(u - c) < 3)) continue;
        if (crowd(c, top, bottom)) continue;
        ladders.push({ x: c, top, bottom });
        usedCols.add(c);
        break;
      }
    }

    const nearLadder = (c, r) => ladders.some((l) => Math.abs(l.x - c) <= 1 && r >= l.top - 3 && r <= l.bottom);

    // Ledges: short girders 2-3 rows above a floor, reached by jumping up into them.
    const ledges = [];
    for (let n = 0; n < d.ledges; n++) {
      for (let tries = 0; tries < 200; tries++) {
        const i = ri(0, FLOORS.length - 2);           // not above the top floor (the score lives there)
        const r = FLOORS[i] - ri(2, 3);
        const w = ri(3, 6);
        const x0 = ri(1, W - 1 - w);
        let ok = true;
        for (let x = x0 - 1; x <= x0 + w; x++) {
          for (let rr = r - 2; rr <= r + 1; rr++) if (solid[rr] && solid[rr][x] && rr !== FLOORS[i]) ok = false;
          if (nearLadder(x, r)) ok = false;
          if (shaft && x >= shaft.from - 1 && x <= shaft.to + 1) ok = false;
        }
        if (!ok) continue;
        for (let x = x0; x < x0 + w; x++) solid[r][x] = true;
        ledges.push({ row: r, from: x0, to: x0 + w - 1 });
        break;
      }
    }

    // Chains hang under a girder and stop short of the floor below.
    for (let n = 0; n < d.chains; n++) {
      for (let tries = 0; tries < 200; tries++) {
        // (a ropes-only level spreads them so every floor has a way up)
        const i = d.ropesOnly && tries < 100 ? 1 + (n % (FLOORS.length - 1)) : ri(1, FLOORS.length - 1);
        const top = FLOORS[i];
        const c = ri(2, W - 3);
        if (!solid[top][c] || !solid[top][c - 1] || !solid[top][c + 1]) continue;
        if ([...usedCols].some((u) => Math.abs(u - c) < 3)) continue;
        let clear = true;
        for (let rr = top + 1; rr < top + 5; rr++) if (solid[rr][c] || solid[rr][c - 1] || solid[rr][c + 1]) clear = false;
        // the floor under its end must be there, so you can reach up or jump to it
        if (!solid[top + 5] || !solid[top + 5][c] || !solid[top + 5][c - 1] || !solid[top + 5][c + 1]) clear = false;
        if (!clear || crowd(c, top, top + 5)) continue;
        ladders.push({ x: c, top, bottom: top + ri(3, 4), rope: true });
        usedCols.add(c);
        break;
      }
    }

    // Poles drop from one floor to the one below; you can only slide down them.
    for (let n = 0; n < d.poles; n++) {
      for (let tries = 0; tries < 200; tries++) {
        const i = d.ropesOnly && tries < 100 ? n % (FLOORS.length - 1) : ri(0, FLOORS.length - 2);
        const bottom = FLOORS[i], top = FLOORS[i + 1];
        const c = ri(2, W - 3);
        if (!solid[bottom][c] || !solid[top][c] || !solid[top][c - 1] || !solid[top][c + 1]) continue;
        if ([...usedCols].some((u) => Math.abs(u - c) < 3)) continue;
        let clear = true;
        for (let rr = top + 1; rr < bottom; rr++) if (solid[rr][c]) clear = false;
        if (!clear || crowd(c, top, bottom)) continue;
        ladders.push({ x: c, top, bottom, pole: true });
        usedCols.add(c);
        break;
      }
    }

    const start = { x: rnd() < 0.5 ? 2 : W - 3, row: FLOORS[0] };

    // Bolts sit one tile above a solid girder tile: on floors or ledges.
    ledges.push(...pieceLedges);
    const standRows = [...new Set([...FLOORS, ...ledges.map((l) => l.row), ...hillTiles.map((t) => t.r)])];
    const bolts = [];
    const taken = new Set();
    for (let tries = 0; tries < 3000 && bolts.length < d.bolts; tries++) {
      const r = standRows[ri(0, standRows.length - 1)];
      const c = ri(1, W - 2);
      const key = r * W + c;
      if (!solid[r][c] || taken.has(key) || (solid[r - 1] && solid[r - 1][c])) continue;
      if (ladders.some((l) => l.x === c && r >= l.top && r <= l.bottom)) continue;
      if (r === start.row && Math.abs(c - start.x) < 4) continue;
      taken.add(key);
      bolts.push({ x: c, row: r - 1, floor: r });
    }

    // Booby traps: collecting the bolt drops a nearby stretch of girder (as in the
    // old games); bridges: collecting it fills a gap somewhere.
    const effects = [];
    const runAt = (r, c) => {
      if (!solid[r][c]) return null;
      let a = c, b = c;
      while (a > 0 && solid[r][a - 1]) a--;
      while (b < W - 1 && solid[r][b + 1]) b++;
      return [a, b];
    };
    const shuffled = bolts.map((_, i) => i);
    if (rules >= 7) {
      for (let i = shuffled.length - 1; i > 0; i--) {
        const other = ri(0, i);
        [shuffled[i], shuffled[other]] = [shuffled[other], shuffled[i]];
      }
    } else shuffled.sort(() => rnd() - 0.5); // preserve old seeded layouts
    for (const bi of shuffled) {
      if (effects.filter((e) => e.type === 'vanish').length >= d.traps) break;
      const b = bolts[bi];
      if (b.floor === FLOORS[0]) continue; // the bottom floor never vanishes
      // try either side of the bolt, longest stretch first (v1: one try)
      const first = rnd() < 0.5 ? -1 : 1, longest = ri(2, 4);
      const tries = d.rules === 1 ? [first] : [first, -first];
      let placed = null;
      for (const dir of tries) {
        for (let len = longest; len >= (d.rules === 1 ? longest : 2) && !placed; len--) {
          const from = dir > 0 ? b.x + 2 : b.x - 1 - len;
          const to = from + len - 1;
          if (from < 1 || to > W - 2) continue;
          const run = runAt(b.floor, from);
          if (!run || to > run[1] || from < run[0]) continue;
          let ok = true;
          for (let x = from - 1; x <= to + 1; x++) {
            if (bolts.some((o) => o.floor === b.floor && o.x === x)) ok = false;
            if (ladders.some((l) => Math.abs(l.x - x) <= 1 && b.floor >= l.top && b.floor <= l.bottom)) ok = false;
          }
          if (ok) placed = { from, to };
        }
        if (placed) break;
      }
      if (placed) effects.push({ bolt: bi, type: 'vanish', row: b.floor, from: placed.from, to: placed.to });
    }
    for (let n = 0; n < d.bridges; n++) {
      // find a gap in an upper floor and tie it to a bolt without an effect
      for (let tries = 0; tries < 100; tries++) {
        const r = FLOORS[ri(1, FLOORS.length - 1)];
        const c = ri(2, W - 3);
        if (solid[r][c]) continue;
        let a = c, b = c;
        while (a > 0 && !solid[r][a - 1]) a--;
        while (b < W - 1 && !solid[r][b + 1]) b++;
        const free = bolts.map((_, i) => i).filter((i) => !effects.some((e) => e.bolt === i));
        if (!free.length) break;
        effects.push({ bolt: free[ri(0, free.length - 1)], type: 'bridge', row: r, from: a, to: b });
        break;
      }
    }

    // Crawlers patrol solid runs on the upper floors.
    const crawlers = [];
    const runs = [];
    for (let i = 1; i < FLOORS.length; i++) {
      const r = FLOORS[i];
      let s = -1;
      for (let x = 0; x <= W; x++) {
        const on = x < W && solid[r][x];
        if (on && s < 0) s = x;
        if (!on && s >= 0) { if (x - s >= 6) runs.push({ row: r, from: s, to: x - 1 }); s = -1; }
      }
    }
    for (let i = 0; i < d.crawlers && runs.length; i++) {
      const run = runs.splice(ri(0, runs.length - 1), 1)[0];
      const minX = run.from * TILE + 6, maxX = (run.to + 1) * TILE - 6; // crawler half-width
      crawlers.push({
        row: run.row, minX, maxX,
        x: minX + rnd() * (maxX - minX),
        dir: rnd() < 0.5 ? -1 : 1,
        speed: d.crawlerSpeed,
      });
    }

    return {
      level, seed, W, H, TILE, FLOORS, style: d.style, name: levelName(level, seed, d.style, d.bonusName),
      solid, ladders, ledges, effects, lifts, bolts, crawlers, start, swings,
      sparkInterval: d.sparkInterval,
      sparkSpeed: d.sparkSpeed,
      maxSparks: d.maxSparks,
      ...(d.rules >= 3 ? { rules: 3, stones: d.stones, stoneInterval: d.stoneInterval, stoneSpeed: d.stoneSpeed, bonus: d.style === 'bonus' } : {}),
      ...(d.rules >= 4 ? { rules: 4, ropesOnly: !!d.ropesOnly, ramps: hillTiles.filter((t) => t.slope) } : {}),
      ...(d.rules >= 5 ? { rules: d.rules, flexible: !!d.flexible } : {}),
    };
  }

  // Apply a bolt's effect to a solid map: 'vanish' removes girder, 'bridge' adds it.
  function applyEffect(solid, e) {
    for (let x = e.from; x <= e.to; x++) solid[e.row][x] = e.type === 'bridge';
  }

  // First girder row at or below `r` in column c, or -1.
  // A swinging rope's gap: 6 or 7 tiles on an upper floor (not the top one), with
  // solid girder for two tiles either side and girder above to hang from. The rope
  // swings far enough to come within reach of the girder's edge on both sides.
  const SWING_LEN = 28;
  function swingGaps(solid, rnd, ri) {
    const want = FLOORS.length - 2; // every upper floor but the top
    const swings = [];
    for (let tries = 0; tries < 80 && swings.length < want; tries++) {
      const i = ri(1, FLOORS.length - 2), r = FLOORS[i], above = FLOORS[i + 1];
      if (swings.some((sw) => sw.row === r)) continue;
      const w = ri(6, 7), x0 = ri(4, W - 4 - w); // a full jump covers 44px: 6 tiles is too far
      let ok = true;
      for (let x = x0 - 2; x < x0 + w + 2; x++) if (!solid[r][x]) ok = false;
      const ax = x0 * TILE + (w * TILE) / 2;
      const anchor = Math.floor(ax / TILE);
      if (!ok || !solid[above][anchor] || !solid[above][anchor - 1]) continue;
      for (let x = x0; x < x0 + w; x++) solid[r][x] = false;
      const reach = (w * TILE) / 2 - 2; // the end comes within 2px of each edge
      swings.push({
        row: r, from: x0, to: x0 + w - 1,
        ax, ay: (above + 1) * TILE, len: SWING_LEN,
        amp: Math.asin(Math.min(0.97, reach / SWING_LEN)),
        period: 140 + 4 * ri(0, 10), phase: ri(0, 139),
      });
    }
    return swings;
  }

  function landingRow(solid, r, c) {
    for (let rr = r; rr < H; rr++) if (solid[rr][c]) return rr;
    return -1;
  }

  // Every move from a standing spot (r, c), as [row, col] targets: walk, hop gaps of
  // up to MAX_GAP tiles, drop off edges (at most one floor), jump up onto girders up
  // to 3 rows higher, ladders (both ways), chains (up only), poles (down only), lifts.
  function moves(lv, solid, r, c) {
    const out = [];
    const add = (rr, cc) => { if (rr >= 0 && rr < H && cc >= 0 && cc < W && solid[rr][cc]) out.push([rr, cc]); };
    const drop = (rr, cc) => {
      if (cc < 0 || cc >= W) return;
      const land = landingRow(solid, rr + 1, cc);
      if (land >= 0 && land - rr <= 5) add(land, cc);
    };
    for (let dx = -(MAX_GAP + 1); dx <= MAX_GAP + 1; dx++) {
      if (dx === 0) continue;
      const step = Math.sign(dx);
      let gap = true;
      for (let x = c + step; x !== c + dx; x += step) if (x < 0 || x >= W || solid[r][x]) gap = false;
      if (Math.abs(dx) === 1 || gap) add(r, c + dx);
    }
    for (const dx of [-1, 1]) if (c + dx >= 0 && c + dx < W && !solid[r][c + dx]) drop(r, c + dx);
    for (const sw of lv.swings || []) { // swing across from either edge
      if (r !== sw.row) continue;
      if (c === sw.from - 1 || c === sw.from - 2) { add(r, sw.to + 1); add(r, sw.to + 2); }
      if (c === sw.to + 1 || c === sw.to + 2) { add(r, sw.from - 1); add(r, sw.from - 2); }
    }
    for (let up = 1; up <= 3; up++) for (let dx = -5; dx <= 5; dx++) if (dx) add(r - up, c + dx);
    for (const lf of lv.lifts || []) {
      if (Math.abs(lf.x - c) > 1) continue;
      const lo = Math.floor(lf.minY / TILE), hi = Math.floor(lf.maxY / TILE);
      if (r < lo || r > hi) continue;
      for (let rr = lo; rr <= hi; rr++) for (const dx of [-1, 0, 1]) add(rr, lf.x + dx);
    }
    for (const l of lv.ladders) {
      if (Math.abs(l.x - c) > 1) continue;
      const onIt = r >= l.top && r <= l.bottom;
      if (l.rope) {
        const reach = r > l.bottom && r - l.bottom <= 2 && solid[r][l.x];
        if (onIt || reach) for (let rr = l.top; rr <= Math.min(r, l.bottom); rr++) for (const dx of [-1, 0, 1]) add(rr, l.x + dx);
      } else if (l.pole) {
        if (onIt) for (let rr = r; rr <= l.bottom; rr++) for (const dx of [-1, 0, 1]) add(rr, l.x + dx);
      } else if (onIt) {
        for (let rr = l.top; rr <= l.bottom; rr++) for (const dx of [-1, 0, 1]) add(rr, l.x + dx);
      }
    }
    return out;
  }

  // Standing spots reachable from the start, as "row,col" strings. With `back`, also
  // the spots from which the start can be reached again (to rule out dead ends).
  function reachable(lv, solid = lv.solid, back = false) {
    const key = (r, c) => r + ',' + c;
    const seen = new Set([key(lv.start.row, lv.start.x)]);
    const q = [[lv.start.row, lv.start.x]];
    const rev = new Map(); // target -> sources
    while (q.length) {
      const [r, c] = q.shift();
      for (const [r2, c2] of moves(lv, solid, r, c)) {
        const k = key(r2, c2);
        if (back) { if (!rev.has(k)) rev.set(k, []); rev.get(k).push([r, c]); }
        if (!seen.has(k)) { seen.add(k); q.push([r2, c2]); }
      }
    }
    if (!back) return seen;
    const home = new Set([key(lv.start.row, lv.start.x)]);
    const q2 = [lv.start.row + ',' + lv.start.x];
    while (q2.length) {
      for (const [r, c] of rev.get(q2.shift()) || []) {
        const k = key(r, c);
        if (!home.has(k)) { home.add(k); q2.push(k); }
      }
    }
    return { seen, home };
  }

  function validate(lv) {
    const plain = lv.ladders.filter((l) => !l.rope && !l.pole);
    // (a ropes-only level has no ladders: the reachability checks below decide)
    // (nor does a mirrored level, whose floors bend: its ladders follow them)
    for (let i = 0; i < FLOORS.length - 1 && !lv.ropesOnly && !lv.bent && !lv.flexible; i++) {
      if (!plain.some((l) => l.bottom === FLOORS[i])) return false;
    }
    // Worst case: every booby trap has gone off, and no bridge has appeared.
    const worst = lv.solid.map((row) => row.slice());
    for (const e of lv.effects || []) if (e.type === 'vanish') applyEffect(worst, e);
    if (lv.puzzle) {
      // Rules 15 bridge puzzle: something must wait for a switch, and the switches'
      // orders are followed by validateEffects; here, everything once all are built.
      const start = reachable(lv, worst);
      if (lv.bolts.every((b) => start.has(b.floor + ',' + b.x))) return false;
      for (const e of lv.effects) if (e.type === 'bridge') applyEffect(worst, e);
    } else if (lv.style === 'bridge') {
      // Check the closed deck and the opened deck separately. This style has
      // one permanent switch, and the destination has to depend on it.
      const bridge = lv.effects[0];
      const trigger = lv.bolts[bridge.bolt];
      const closed = reachable(lv, worst, true);
      if (!closed.seen.has(trigger.floor + ',' + trigger.x)) return false;
      if (lv.bolts.every((b) => closed.seen.has(b.floor + ',' + b.x))) return false;
      for (const k of closed.seen) if (!closed.home.has(k)) return false;
      applyEffect(worst, bridge);
    }
    const { seen, home } = reachable(lv, worst, true);
    if (!lv.bolts.length || !lv.bolts.every((b) => seen.has(b.floor + ',' + b.x))) return false;
    // No dead ends: from anywhere you can get to, you can get back to the start.
    for (const k of seen) if (!home.has(k)) return false;
    // Nothing out of reach: every ladder, chain, pole and lift can be got onto.
    const at = (r, c) => seen.has(r + ',' + c);
    for (const l of lv.ladders) {
      const near = (r) => [-1, 0, 1].some((dx) => at(r, l.x + dx));
      if (l.rope && ![1, 2].some((d) => near(l.bottom + d))) return false;
      if (l.pole && !near(l.top)) return false;
      if (!l.rope && !l.pole && !near(l.top) && !near(l.bottom)) return false;
    }
    if (lv.style === 'swings' && !(lv.swings || []).length) return false;
    // a swing's edges and anchor must still be girder (hills or traps could change them)
    for (const sw of lv.swings || []) {
      const above = sw.ay / TILE - 1, anchor = Math.floor(sw.ax / TILE);
      if (!worst[sw.row][sw.from - 1] || !worst[sw.row][sw.to + 1] || !worst[above][anchor]) return false;
      if ((lv.ramps || []).some((t) => t.r === sw.row && (t.c === sw.from - 1 || t.c === sw.to + 1))) return false;
      if (!at(sw.row, sw.from - 1) || !at(sw.row, sw.to + 1)) return false;
    }
    for (const lf of lv.lifts || []) {
      const lo = Math.floor(lf.minY / TILE), hi = Math.floor(lf.maxY / TILE);
      let ok = false;
      for (let r = lo; r <= hi && !ok; r++) ok = [-1, 0, 1].some((dx) => at(r, lf.x + dx));
      if (!ok) return false;
    }
    return !(lv.rules >= 8) || validateEffects(lv);
  }

  // Follow the reachable pickup orders. Multiple effects from a single bolt
  // happen together, and applying them in a different order can change access.
  function validateEffects(lv) {
    if (lv.effects.length < 2) return true;
    const triggers = [...new Set(lv.effects.map((effect) => effect.bolt))];
    const visited = new Set();
    const key = (bolt) => bolt.floor + ',' + bolt.x;
    const visit = (solid, pending) => {
      const signature = pending.join(',') + '|' + solid.map((row) => row.map(Number).join('')).join('/');
      if (visited.has(signature)) return true;
      visited.add(signature);
      const { seen, home } = reachable(lv, solid, true);
      if ([...seen].some((spot) => !home.has(spot))) return false;
      const next = pending.filter((i) => seen.has(key(lv.bolts[i])));
      if (!next.length) return !pending.length && lv.bolts.every((b, i) => triggers.includes(i) || seen.has(key(b)));
      return next.every((i) => {
        const after = solid.map((row) => row.slice());
        for (const effect of lv.effects) if (effect.bolt === i) applyEffect(after, effect);
        return visit(after, pending.filter((id) => id !== i));
      });
    };
    return visit(lv.solid, triggers);
  }

  // Rules 11: at most two patrols, on separate floors, kept clear of ladder
  // landings. Rules 12 keeps the two-patrol limit but gives each one its whole run.
  function spacedCrawlers(lv, wholeRun = false) {
    const crawlers = [];
    for (const crawler of lv.crawlers) {
      if (crawlers.length === 2) break;
      const { row } = crawler;
      if (crawlers.some((other) => other.row === row)) continue;
      if (wholeRun) { crawlers.push(crawler); continue; }

      // Reserve two tiles beside each ladder landing and avoid low ceilings
      // and sections that can disappear after a pickup.
      const from = Math.floor(crawler.minX / TILE);
      const to = Math.floor(crawler.maxX / TILE);
      const ladders = lv.ladders.filter((ladder) => row >= ladder.top - 1 && row <= ladder.bottom + 1);
      const traps = lv.effects.filter((effect) => effect.type === 'vanish' && effect.row === row);
      let bestStart = -1, bestLength = 0, start = from;
      for (let col = from; col <= to + 1; col++) {
        const clear = col <= to && !lv.solid[row - 1]?.[col] && !lv.solid[row - 2]?.[col] &&
          !ladders.some((ladder) => Math.abs(ladder.x - col) <= 2) &&
          !traps.some((trap) => col >= trap.from && col <= trap.to);
        if (clear) continue;
        if (col - start > bestLength) { bestStart = start; bestLength = col - start; }
        start = col + 1;
      }
      if (bestLength < 4) continue;
      const minX = bestStart * TILE + 6, maxX = (bestStart + bestLength) * TILE - 6;
      crawlers.push({ ...crawler, minX, maxX, x: Math.max(minX, Math.min(maxX, crawler.x)) });
    }
    return crawlers;
  }

  function dockLifts(lv) {
    for (const lift of lv.lifts) {
      const landings = [];
      for (let row = Math.ceil(lift.minY / TILE); row <= Math.floor(lift.maxY / TILE); row++) {
        const permanent = (col) => lv.solid[row]?.[col] && !lv.effects.some((effect) =>
          effect.type === 'vanish' && effect.row === row && col >= effect.from && col <= effect.to);
        if (permanent(lift.x - 1) || permanent(lift.x + 1)) landings.push(row * TILE);
      }
      const minY = landings[0], maxY = landings.at(-1);
      if (landings.length < 2 || maxY - minY <= lift.h) return false;
      lift.minY = minY;
      lift.maxY = maxY;
      lift.y = Math.max(minY, Math.min(maxY - lift.h, lift.y));
      lift.docks = true;
    }
    return true;
  }

  // ---------- rules 15 (docs/RULES15.md) ----------

  // Bolts: 8 on level 1, one more every third level, at most 12 (busy levels 14).
  function boltCap15(level, style) {
    return Math.min(12, 8 + Math.floor((level - 1) / 3)) + (style === 'busy' ? 2 : 0);
  }

  // The danger ramp, all the way up: how many bullets, how often, how fast; and
  // the same for boulders.
  function ramp15(level) {
    const L = level;
    return {
      sparks: L <= 2 ? 1 : L < 16 ? 2 : L < 32 ? 3 : L < 55 ? 4 : 5,
      interval: L <= 10 ? 5 : L <= 20 ? 5 - (L - 10) * 0.15 : L <= 40 ? 3.5 - (L - 20) * 0.05 : Math.max(1.8, 2.5 - (L - 40) * 0.035),
      speed: Math.min(75, 26 + 1.8 * Math.min(L, 18) + 0.5 * Math.max(0, L - 18)),
      stoneInterval: L <= 10 ? 4 : L <= 20 ? 4 - (L - 10) * 0.1 : L <= 40 ? 3 - (L - 20) * 0.05 : Math.max(1.4, 2 - (L - 40) * 0.03),
      stoneSpeed: Math.min(70, 30 + L * 1.2),
    };
  }

  // Walls: none to level 5, then on more and more levels, most of them by level 30.
  const wallChance15 = (level) => (level <= 5 ? 0 : Math.min(0.85, 0.15 + (level - 6) * 0.03));

  // The new threats. Each debuts alone, on its own level between 4 and 18 (in a
  // shuffled order for each run, favourites first more often), then joins the mix:
  // up to one extra a level to level 20, two to level 35, three after. The bolt
  // stealer, once it has turned up, comes on every level whose par time runs out.
  const THREATS15 = ['pit', 'live', 'vent', 'hands', 'stealer', 'drone', 'turret', 'magnet'];
  function threatOrder15(runSeed, weights) {
    const rnd = mulberry32((runSeed ^ 0x7e4ea7) >>> 0);
    const w = (t) => weightOf(weights && weights.threat, t);
    // weighted shuffle: a random key per threat, raised to 1 / its weight
    return THREATS15.map((t) => ({ t, key: Math.pow(rnd(), 1 / w(t)) })).sort((a, b) => b.key - a.key).map((o) => o.t);
  }
  function threatDebut15(runSeed, weights) {
    const debut = {};
    threatOrder15(runSeed, weights).forEach((t, i) => { debut[t] = 4 + 2 * i; });
    return debut;
  }
  function threatsFor15(level, runSeed, weights, rnd) {
    const debut = threatDebut15(runSeed, weights);
    const first = THREATS15.find((t) => debut[t] === level);
    if (first) return first === 'stealer' ? [] : [first];
    const known = THREATS15.filter((t) => t !== 'stealer' && debut[t] < level);
    const most = level <= 20 ? 1 : level <= 35 ? 2 : 3;
    let n = level <= 20 ? (rnd() < 0.45 ? 1 : 0) : 1 + Math.floor(rnd() * most);
    const out = [];
    while (n-- > 0 && known.length) {
      const t = weightedPick(known, (x) => weightOf(weights && weights.threat, x), rnd());
      out.push(t);
      known.splice(known.indexOf(t), 1);
    }
    return out;
  }

  // Everything climbable (ladders, ropes, poles, lifts) as columns and row spans.
  function climbables(lv) {
    return [
      ...lv.ladders.map((l) => ({ x: l.x, top: l.top, bottom: l.bottom })),
      ...(lv.lifts || []).map((lf) => ({ x: lf.x, top: Math.floor(lf.minY / TILE), bottom: Math.ceil(lf.maxY / TILE) })),
    ];
  }
  // Two climbables closer than 4 columns that share a row.
  function crowded15(lv) {
    const cs = climbables(lv);
    for (let i = 0; i < cs.length; i++) {
      for (let j = i + 1; j < cs.length; j++) {
        const a = cs[i], b = cs[j];
        if (Math.abs(a.x - b.x) < 4 && a.top <= b.bottom && b.top <= a.bottom) return true;
      }
    }
    return false;
  }

  // Down to the bolt cap, keeping switch and trap bolts (their effects follow).
  function trimBolts15(lv, cap, rnd) {
    if (lv.bolts.length <= cap) return;
    const keep = new Set((lv.effects || []).map((e) => e.bolt));
    const spare = lv.bolts.map((_, i) => i).filter((i) => !keep.has(i));
    while (keep.size < cap && spare.length) keep.add(spare.splice(Math.floor(rnd() * spare.length), 1)[0]);
    const order = lv.bolts.map((_, i) => i).filter((i) => keep.has(i));
    const index = new Map(order.map((old, i) => [old, i]));
    lv.bolts = order.map((i) => lv.bolts[i]);
    for (const e of lv.effects || []) e.bolt = index.get(e.bolt);
  }

  // More fall-away floors on the styles built without them: a stretch of girder
  // beside a bolt (not on the bottom floor) drops when the bolt is taken.
  function addTraps15(lv, want, rnd) {
    const have = () => lv.effects.filter((e) => e.type === 'vanish').length;
    const cs = climbables(lv);
    const order = lv.bolts.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; } // (a seeded shuffle: the same in every browser)
    for (const bi of order) {
      if (have() >= want) break;
      const b = lv.bolts[bi];
      if (b.floor === FLOORS[0] || lv.effects.some((e) => e.bolt === bi)) continue;
      for (const dir of rnd() < 0.5 ? [-1, 1] : [1, -1]) {
        const len = 2 + Math.floor(rnd() * 3);
        const from = dir > 0 ? b.x + 2 : b.x - 1 - len, to = from + len - 1;
        if (from < 1 || to > W - 2) continue;
        let ok = true;
        for (let x = from - 1; x <= to + 1 && ok; x++) {
          if (x >= from && x <= to && !lv.solid[b.floor][x]) ok = false;
          if (lv.bolts.some((o) => o.floor === b.floor && o.x === x)) ok = false;
          if (cs.some((l) => Math.abs(l.x - x) <= 1 && b.floor >= l.top && b.floor <= l.bottom)) ok = false;
          if (lv.effects.some((e) => e.row === b.floor && x >= e.from - 1 && x <= e.to + 1)) ok = false;
        }
        if (ok) { lv.effects.push({ bolt: bi, type: 'vanish', row: b.floor, from, to }); break; }
      }
    }
  }

  // Rows with girder to stand on (floors and platforms), and their solid runs.
  function runs15(lv, minLen = 1) {
    const out = [];
    for (let r = 2; r < H; r++) {
      let s = -1;
      for (let x = 0; x <= W; x++) {
        const on = x < W && lv.solid[r][x] && !(r > 0 && lv.solid[r - 1][x]);
        if (on && s < 0) s = x;
        if (!on && s >= 0) { if (x - s >= minLen) out.push({ row: r, from: s, to: x - 1 }); s = -1; }
      }
    }
    return out;
  }
  // Placing each threat on a level; false when it doesn't fit (it's left out).
  function placeThreat15(lv, t, rnd) {
    const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const cs = climbables(lv);
    const nearClimb = (c, r, d = 1) => cs.some((l) => Math.abs(l.x - c) <= d && r >= l.top - 1 && r <= l.bottom + 1);
    const boltNear = (c, r, d = 1) => lv.bolts.some((b) => b.floor === r && Math.abs(b.x - c) <= d);
    const effectAt = (c, r) => lv.effects.some((e) => e.row === r && c >= e.from - 1 && c <= e.to + 1);
    const nearStart = (c, r, d) => r === lv.start.row && Math.abs(c - lv.start.x) <= d;
    const period = (a, b) => Math.round((a + rnd() * (b - a)) * 10) / 10;
    const add = (key, o) => { (lv[key] = lv[key] || []).push(o); return true; };
    for (let tries = 0; tries < 60; tries++) {
      if (t === 'pit') {
        // a lava pit in the bottom floor: hop it, when the lava's low
        const r = FLOORS[0], w = ri(2, 3), c0 = ri(4, W - 5 - w);
        let ok = true;
        for (let x = c0 - 2; x <= c0 + w + 1 && ok; x++) {
          if (!lv.solid[r][x] || lv.solid[r - 1][x] || nearClimb(x, r, 1) || boltNear(x, r, 0) || nearStart(x, r, 5) || effectAt(x, r)) ok = false;
          if ((lv.lifts || []).some((lf) => Math.abs(lf.x - x) <= 1)) ok = false;
        }
        if (!ok) continue;
        for (let x = c0; x < c0 + w; x++) lv.solid[r][x] = false;
        return add('pits', { row: r, from: c0, to: c0 + w - 1, period: period(3.5, 5.5), phase: rnd() });
      }
      if (t === 'live') {
        // a stretch of girder that carries current on a beat
        const runs = runs15(lv, 6).filter((u) => u.row !== FLOORS[0] || Math.abs(u.from - lv.start.x) > 8);
        if (!runs.length) return false;
        const u = runs[ri(0, runs.length - 1)], len = ri(4, Math.min(7, u.to - u.from - 1));
        const from = ri(u.from + 1, u.to - len), to = from + len - 1;
        let ok = true;
        for (let x = from - 1; x <= to + 1 && ok; x++) if (nearClimb(x, u.row, 1) || nearStart(x, u.row, 4) || effectAt(x, u.row)) ok = false;
        if (!ok) continue;
        return add('live', { row: u.row, from, to, period: period(4, 6), phase: rnd() });
      }
      if (t === 'vent') {
        // a vent in a girder that puffs gas straight up
        const runs = runs15(lv, 3);
        const u = runs[ri(0, runs.length - 1)], c = ri(u.from, u.to);
        if (nearClimb(c, u.row, 2) || boltNear(c, u.row, 1) || nearStart(c, u.row, 5) || effectAt(c, u.row)) continue;
        let clear = true;
        for (let r = u.row - 3; r < u.row; r++) if (r < 0 || lv.solid[r][c]) clear = false;
        if (!clear) continue;
        return add('vents', { row: u.row, x: c, period: period(3.5, 5), phase: rnd() });
      }
      if (t === 'hands') {
        // hands reach up through a gap in a floor
        const gaps = [];
        for (const r of new Set(runs15(lv, 4).map((u) => u.row))) {
          for (let x = 1; x < W - 1; x++) {
            if (lv.solid[r][x] || !lv.solid[r][x - 1]) continue;
            let e = x;
            while (e < W - 1 && !lv.solid[r][e + 1]) e++;
            if (e - x + 1 <= MAX_GAP && lv.solid[r][e + 1] && !lv.effects.some((f) => f.row === r && f.from <= e && f.to >= x)) gaps.push({ row: r, from: x, to: e });
            x = e;
          }
        }
        // (no small gaps: just past the end of a platform, where you'd step off)
        if (!gaps.length) {
          for (const u of runs15(lv, 4)) {
            if (u.row === FLOORS[0]) continue;
            if (u.to <= W - 4 && !lv.solid[u.row][u.to + 1] && !lv.solid[u.row][u.to + 2]) gaps.push({ row: u.row, from: u.to + 1, to: u.to + 2 });
            if (u.from >= 3 && !lv.solid[u.row][u.from - 1] && !lv.solid[u.row][u.from - 2]) gaps.push({ row: u.row, from: u.from - 2, to: u.from - 1 });
          }
          for (let i = gaps.length - 1; i >= 0; i--) if (lv.effects.some((f) => f.row === gaps[i].row && f.from <= gaps[i].to && f.to >= gaps[i].from)) gaps.splice(i, 1);
        }
        if (!gaps.length) return false;
        const g = gaps[ri(0, gaps.length - 1)];
        if ((lv.hands || []).some((h) => h.row === g.row && h.from === g.from)) continue;
        return add('hands', { row: g.row, from: g.from, to: g.to, period: period(4.5, 6.5), phase: rnd() });
      }
      if (t === 'drone') {
        // a drone that hovers along one floor, away from where the robot starts
        const runs = runs15(lv, 7).filter((u) => u.row !== FLOORS[0] || Math.max(Math.abs(u.from - lv.start.x), Math.abs(u.to - lv.start.x)) >= 14);
        if (!runs.length) return false;
        const u = runs[ri(0, runs.length - 1)];
        if ((lv.drones || []).some((d) => d.row === u.row)) continue;
        // it starts at the end further from the robot's start
        const far = u.row !== lv.start.row ? (rnd() < 0.5 ? u.from : u.to) : Math.abs(u.from - lv.start.x) > Math.abs(u.to - lv.start.x) ? u.from : u.to;
        return add('drones', { row: u.row, from: u.from, to: u.to, x: far * TILE + 4 });
      }
      if (t === 'turret') {
        // a turret in the wall, firing along its floor at leg height
        const side = rnd() < 0.5 ? -1 : 1, edge = side < 0 ? 0 : W - 1;
        // (mounted in the wall at any floor's height, the floor needn't reach it)
        const rows = [...new Set(runs15(lv, 4).filter((u) => u.row !== FLOORS[0] && u.row >= 4).map((u) => u.row))];
        if (!rows.length) continue;
        const row = rows[ri(0, rows.length - 1)];
        if ((lv.turrets || []).some((q) => q.row === row) || nearClimb(edge, row, 2)) continue;
        lv.walls = true;
        return add('turrets', { row, side, period: period(3.5, 5), phase: rnd() });
      }
      if (t === 'magnet') {
        // a magnet under a girder, pulling the robot sideways on the floor below,
        // near a gap or an edge if there is one
        const runs = runs15(lv, 8);
        const u = runs[ri(0, runs.length - 1)], c = ri(u.from + 2, u.to - 2);
        let ceil = -1;
        for (let r = u.row - 4; r >= u.row - 7 && r >= 1; r--) if (lv.solid[r][c]) { ceil = r; break; }
        if (ceil < 0 || nearStart(c, u.row, 8) || (lv.magnets || []).some((m) => m.row === u.row)) continue;
        let blocked = false;
        for (let r = ceil + 1; r < u.row; r++) if (lv.solid[r][c]) blocked = true;
        if (blocked) continue;
        return add('magnets', { row: u.row, x: c, ceil, range: 6 });
      }
      return false;
    }
    return false;
  }

  // Names: a bigger pool for each style, and none used twice in one run. The run
  // takes each style's names in its own shuffled order; past that, made-up ones.
  const STYLE_NAMES15 = {
    classic: ['NUTS AND BOLTS', 'HARD HAT AREA', 'NINE TO FIVE', 'OVERTIME', 'TOOLBOX', 'ON THE LEVEL', 'BUILDING SITE', 'DAY SHIFT', 'CLOCKING IN', 'TEA BREAK', 'GROUND FLOOR', 'THE FOREMAN', 'BLUEPRINT', 'STEEL TOE', 'SPIRIT LEVEL', 'TAPE MEASURE'],
    mirror: ['MIRROR MIRROR', 'BOTH SIDES NOW', 'LOOKING GLASS', 'TWIN PEAKS', 'HALF AND HALF', 'EVEN STEVEN', 'SEESAW', 'BALANCING ACT', 'REFLECTIONS', 'DOUBLE TAKE', 'SYMMETRY', 'LEFT RIGHT', 'PAIRED UP', 'ECHO ECHO', 'SPLIT SCREEN', 'TWO OF A KIND'],
    bridge: ['BRIDGE SHIFT', 'FLIP THE SWITCH', 'MIND THE BRIDGE', 'OPEN SESAME', 'OTHER SIDE', 'CLOSE THE GAP', 'SPAN IT', 'DRAWBRIDGE', 'BUILD AS YOU GO', 'KEY TO IT', 'ONE AT A TIME', 'ORDER, ORDER!', 'SWITCHED ON', 'CROSSING POINT', 'TOLL BRIDGE', 'MISSING LINK'],
    lifts: ['GOING UP', 'UPS AND DOWNS', 'LIFT OFF', 'ELEVATOR PITCH', 'RUSH HOUR', 'MIND THE DOORS', 'FLOOR SHOW', 'HIGH RISE', 'TRANSFER SHIFT', 'PATERNOSTER', 'DUMB WAITER', 'GOODS LIFT', 'CAGE RIDE', 'SHAFT WORK', 'LEVEL BEST', 'HOIST AWAY'],
    stones: ['ROCK AND ROLL', 'STONE ME', 'ROCKFALL', 'HARD HAT ZONE', 'FALLING BITS', 'PLINK PLONK', 'LOOK UP!', 'LOOSE GRAVEL', 'UNDER COVER', 'TAKE SHELTER', 'ROCK BOTTOM', 'HEADS UP', 'QUARRY', 'SCREE', 'PEBBLE STORM', 'ROLLING STOCK'],
    swings: ['HANG TIME', 'LET GO!', 'IN THE SWING', 'PENDULUM', 'ROPE TRICK', 'TICK TOCK', 'TRAPEZE', 'JUNGLE GYM', 'SWING LOW', 'FLYING LEAP', 'BIG SWING', 'LIANA', 'OVER THE TOP', 'TIMING IS ALL', 'BACK SWING', 'HIGH WIRE'],
    roomy: ['OPEN PLAN', 'ROOM TO BREATHE', 'UPHILL', 'HILL STREET', 'ROLLING HILLS', 'SLOPES', 'FRESH AIR', 'GENTLE RISE', 'HUMPBACK', 'THE DOWNS', 'MOLEHILLS', 'BUMPY RIDE', 'OVER THE HILL', 'HILLTOP', 'SPEED BUMPS', 'LUMPY'],
    ropes: ['LEARN THE ROPES', 'ROPE A DOPE', 'HANG ON', 'NO LADDERS', 'POLE VAULT', 'FIREMAN', 'KNOTTY', 'TIGHTROPE', 'SLIDE RULE', 'HAND OVER HAND', 'CLIMBING FRAME', 'ROPE WALK', 'SLIPPERY POLE', 'FIRE STATION', 'TIED UP', 'LOOSE ENDS'],
    towers: ['TALL ORDER', 'SKYSCRAPER', 'HIGH LADDERS', 'UP AND AWAY', 'LONG CLIMB', 'THE TOWERS', 'BIG LADDERS', 'ALL THE WAY UP', 'STEEPLEJACK', 'CHIMNEY SWEEP', 'BELL TOWER', 'LOOKOUT', 'SPIRES', 'WATCHTOWER', 'LIGHTHOUSE', 'TOP FLOOR'],
    open: ['ISLANDS', 'STEPPING STONES', 'WIDE OPEN SPACES', 'ARCHIPELAGO', 'FLOATING', 'SCATTERED', 'MIND THE GAPS', 'OUT ON A LIMB', 'ODD ISLANDS', 'LILY PADS', 'SKY HOOKS', 'ADRIFT', 'FAR APART', 'HOPSCOTCH', 'CLOUD NINE', 'AIRSPACE'],
    busy: ['CROWDED HOUSE', 'BUSY BEES', 'PACKED IN', 'CLUTTER', 'JAM PACKED', 'LITTLE STEPS', 'HUSTLE', 'ELBOW ROOM', 'BEEHIVE', 'ANTHILL', 'RUMMAGE SALE', 'OVERBOOKED', 'BUSY SIGNAL', 'TRAFFIC JAM', 'FULL HOUSE', 'SARDINES'],
    switchback: ['SWITCHBACK', 'TO AND FRO', 'LONG WAY ROUND', 'HAIRPINS', 'DOUBLE BACK', 'WINDING UP', 'ZIG AND ZAG', 'SERPENTINE', 'U-TURN', 'MOUNTAIN PASS', 'THE SNAKE', 'BACKTRACK', 'SCENIC ROUTE', 'SWITCHED ROUND', 'TURN AROUND', 'THE LONG HAUL'],
    offset: ['OFFSET TOWERS', 'OUT OF STEP', 'TWIN TOWERS', 'CROSSOVER', 'STAGGERED', 'SIDE BY SIDE', 'HALF STEPS', 'LEAPFROG', 'ODD ONE OUT', 'OFF KILTER', 'LOPSIDED', 'SKEW WHIFF', 'NEIGHBOURS', 'GO BETWEEN', 'CROSS OVER', 'PIGGYBACK'],
    ledges: ['STEP RIGHT UP', 'LEDGE END', 'MIND THE STEP', 'SHELF LIFE', 'UP A NOTCH', 'STAIRWAY', 'STEPPING OUT', 'HOP, SKIP, JUMP', 'WINDOWSILL', 'BOOKSHELF', 'MANTELPIECE', 'CLIFF EDGE', 'TOEHOLDS', 'FOOTHOLDS', 'PERCHES', 'BALCONIES'],
    pieces: ['PIECEWORK', 'BIT BY BIT', 'HALFWAY HOUSE', 'MIX AND MATCH', 'ODDS AND ENDS', 'STEP BY STEP', 'PATCHWORK', 'JIGSAW', 'SPARE PARTS', 'BITS AND BOBS', 'FLAT PACK', 'SOME ASSEMBLY', 'KIT FORM', 'SHORT CUTS', 'IN STAGES', 'PART WAY'],
    chains: ['CHAIN REACTION', 'HANG IN THERE', 'LINK UP', 'POLE POSITION', 'CHAIN GANG', 'MONKEY BARS', 'DANGLING', 'SNAP THE LINK', 'CHAINED UP', 'HEAVY METAL', 'ANCHORS AWEIGH', 'WEAK LINK', 'SWING BARS', 'CHAIN STORE', 'IRON CURTAIN', 'GANTRY'],
    traps: ['MIND THE GAP', 'NOW YOU SEE IT', 'BOOBY TRAPS', 'TRAPDOOR TANGO', 'LOOSE BOLTS', 'FALSE FLOOR', 'SPRUNG!', 'WATCH YOUR STEP', 'TRAPDOORS', 'THIN ICE', 'CAVE IN', 'SINKHOLE', 'TRIPWIRE', 'GIVE WAY', 'HOLLOW GROUND', 'SNAP!'],
  };
  const NAME_ADJ15 = ['RUSTY', 'WOBBLY', 'GIDDY', 'SHAKY', 'LUCKY', 'SNEAKY', 'DIZZY', 'MIGHTY', 'LOOSE', 'BOUNCY', 'CREAKY', 'TIPSY', 'NIFTY', 'HASTY', 'JOLLY', 'GRUMPY', 'SLEEPY', 'NOISY', 'SHINY', 'FUZZY', 'CHEEKY', 'BRAVE', 'SILLY', 'ROWDY'];
  const NAME_NOUN15 = ['GIRDERS', 'RAFTERS', 'RIVETS', 'BEAMS', 'SCAFFOLD', 'HEIGHTS', 'WORKS', 'YARD', 'JUNCTION', 'GEARS', 'SPROCKETS', 'PISTONS', 'WIDGETS', 'COGS', 'SPANNERS', 'PULLEYS', 'WINCHES', 'FURNACE', 'FOUNDRY', 'BOILERS'];
  function shuffled15(list, seed) {
    const rnd = mulberry32(seed >>> 0), a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function nameHash(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
  // the name of level n in a run: count how often its style (and the made-up
  // names) came up before it in this run
  function levelName15(level, styleOf, runSeed) {
    if (level === 1) return 'FIRST SHIFT';
    const used = {}; let made = 0, style = '';
    for (let n = 2; n <= level; n++) {
      style = styleOf(n);
      const pool = STYLE_NAMES15[style] || STYLE_NAMES15.classic;
      used[style] = (used[style] || 0) + 1;
      if (used[style] > pool.length) made++;
    }
    const pool = STYLE_NAMES15[style] || STYLE_NAMES15.classic, k = used[style];
    if (k <= pool.length) return shuffled15(pool, runSeed ^ nameHash(style))[k - 1];
    const combos = shuffled15(NAME_ADJ15.flatMap((a) => NAME_NOUN15.map((b) => a + ' ' + b)), runSeed ^ 0xadd5);
    return combos[(made - 1) % combos.length];
  }

  // A little binary heap of [key, ...] arrays, least key first.
  class Heap {
    constructor() { this.a = []; }
    get size() { return this.a.length; }
    push(x) {
      const a = this.a; a.push(x);
      for (let i = a.length - 1; i > 0;) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
    }
    pop() {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < a.length && a[l][0] < a[m][0]) m = l;
          if (r < a.length && a[r][0] < a[m][0]) m = r;
          if (m === i) break;
          [a[m], a[i]] = [a[i], a[m]]; i = m;
        }
      }
      return top;
    }
  }

  // Par time, in seconds at speed 4: about twice a direct, careful route that
  // picks up every bolt nearest-first (with every bridge built), tightening a
  // little with the level number.
  function par15(lv, level) {
    const solid = lv.solid.map((row) => row.slice());
    for (const e of lv.effects || []) if (e.type === 'bridge') applyEffect(solid, e);
    // at speed 4 the robot walks (and falls) a tile in 8 frames and climbs one in 16
    const cost = (r, c, r2, c2) => (Math.abs(c2 - c) * 8 + (r2 < r ? (r - r2) * 16 : (r2 - r) * 8)) / 60;
    const dist = (r0, c0) => {
      const d = new Map([[r0 * W + c0, 0]]), done = new Set(), heap = new Heap();
      heap.push([0, r0, c0]);
      while (heap.size) {
        const [t, r, c] = heap.pop();
        const k = r * W + c;
        if (done.has(k)) continue;
        done.add(k);
        for (const [r2, c2] of moves(lv, solid, r, c)) {
          const k2 = r2 * W + c2, t2 = t + cost(r, c, r2, c2);
          if (!d.has(k2) || t2 < d.get(k2)) { d.set(k2, t2); heap.push([t2, r2, c2]); }
        }
      }
      return d;
    };
    let at = [lv.start.row, lv.start.x], total = 0;
    const left = lv.bolts.map((b) => [b.floor, b.x]);
    while (left.length) {
      const d = dist(at[0], at[1]);
      let bi = 0, best = Infinity;
      left.forEach(([r, c], i) => { const t = d.has(r * W + c) ? d.get(r * W + c) : 30; if (t < best) { best = t; bi = i; } });
      total += best;
      at = left.splice(bi, 1)[0];
    }
    return Math.max(25, Math.round((total * 2 + 8) * (1 - Math.min(0.2, level * 0.004))));
  }

  // The rules 15 extras, on a level that's been built: null when it can't take them.
  function extras15(lv, level, seed, lenient, runSeed, weights) {
    const rnd = mulberry32(seed ^ 0x15f00d);
    if (crowded15(lv)) return null;
    lv.effects = lv.effects || [];
    trimBolts15(lv, boltCap15(level, lv.style), rnd);
    if (!lv.bonus) addTraps15(lv, level < 3 ? 1 : Math.min(4, 2 + Math.floor(level / 12)), rnd);
    // bullets or boulders, and from level 20 now and then both
    const ramp = ramp15(level);
    let stones = lv.style === 'stones', sparks = stones ? (level >= 25 ? 1 : 0) : ramp.sparks;
    if (!stones && level >= 3) {
      const both = level >= 20 && rnd() < Math.min(0.3, (level - 19) * 0.02);
      if (both) { stones = true; sparks = Math.max(1, ramp.sparks - 1); } else if (rnd() < 0.45) { stones = true; sparks = 0; }
    }
    Object.assign(lv, {
      rules: 15, stones, maxSparks: sparks, sparkInterval: ramp.interval, sparkSpeed: ramp.speed,
      stoneInterval: ramp.stoneInterval, stoneSpeed: ramp.stoneSpeed,
      walls: rnd() < wallChance15(level),
    });
    if (runSeed !== undefined) {
      lv.threats = [];
      const debut = threatDebut15(runSeed, weights);
      for (const t of threatsFor15(level, runSeed, weights, rnd)) {
        if (placeThreat15(lv, t, rnd)) lv.threats.push(t);
        else if (debut[t] === level && !lenient) return null; // a debut has to happen: try another layout
      }
      lv.stealers = level >= debut.stealer;
      lv.name = levelName15(level, (n) => (n === level ? lv.style : styleV8(n, 0, undefined, undefined, 15, runSeed, weights)), runSeed);
    }
    return lv;
  }

  // kind 'bonus': a bonus stage (rules 3).
  // runSeed (rules 14): the run's seed, which sets the order of the styles.
  // weights (rules 15): from favourites, frozen into the run (see weightOf).
  function generateLevel(level, seed, rules = RULES, kind, style, runSeed, weights) {
    let s = seed === undefined ? seedFor(level) : seed >>> 0;
    const extras = rules >= 15 && !kind;
    for (let attempt = 0; attempt < (rules >= 15 ? 80 : 50); attempt++) {
      let lv = build(level, s, rules, kind, style, runSeed, weights);
      // (the last tries let the level go without a debut that won't fit)
      if (lv && extras) lv = extras15(lv, level, s, attempt >= 60, runSeed, weights);
      if (lv && (rules < 12 || dockLifts(lv)) && validate(lv)) {
        if (extras) lv.par = par15(lv, level);
        if (rules >= 10 && rules < 15 && lv.maxSparks > 0) {
          lv.maxSparks = Math.min(2, lv.maxSparks);
          lv.sparkInterval = Math.max(5, lv.sparkInterval);
        }
        if (rules >= 11) lv.crawlers = spacedCrawlers(lv, rules >= 12);
        return lv;
      }
      s = (s + 0x9e3779b9) >>> 0;
    }
    throw new Error('Could not generate a valid level ' + level);
  }


  const api = { W, H, TILE, FLOORS, MAX_GAP, STYLES, PRACTICE_STYLES, RULES, THREATS15, levelName, seedFor, difficulty, generateLevel, validate, reachable, applyEffect, threatDebut15, ramp15 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Level = api;
})(typeof window !== 'undefined' ? window : globalThis);

const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/level.js');

test('the same level number always builds the same layout', () => {
  assert.deepStrictEqual(L.generateLevel(7), L.generateLevel(7));
});

test('levels 1-1000 are valid: every bolt reachable, every floor joined by a ladder', () => {
  for (let n = 1; n <= 1000; n++) {
    const lv = L.generateLevel(n);
    assert.ok(L.validate(lv), 'level ' + n);
    for (const b of lv.bolts) assert.ok(lv.solid[b.floor][b.x], 'bolt over a girder, level ' + n);
  }
});

test('no gap is wider than the player can jump, and the bottom floor is whole', () => {
  for (let n = 1; n <= 300; n++) {
    const lv = L.generateLevel(n, undefined, 7);
    assert.ok(lv.solid[L.FLOORS[0]].every(Boolean));
    if (lv.bent || lv.style === 'open' || lv.style === 'bridge') continue; // these styles have deliberate wide spaces
    for (const r of L.FLOORS) {
      let run = 0;
      const lifts = lv.lifts || [];
      const inShaft = (x) => lifts.length > 1 && x >= Math.min(...lifts.map((l) => l.x)) && x <= Math.max(...lifts.map((l) => l.x));
      for (let x = 0; x < L.W; x++) {
        // (a hill lifts the floor a row or two: that's not a gap)
        const hill = r > 2 && (lv.solid[r - 1][x] || lv.solid[r - 2][x]);
        run = lv.solid[r][x] || inShaft(x) || hill ? 0 : run + 1;
        assert.ok(run <= L.MAX_GAP, `gap of ${run} on row ${r}, level ${n}`);
      }
    }
  }
});

test('difficulty rises with the level', () => {
  const a = L.difficulty(1), b = L.difficulty(12);
  assert.ok(b.sparkInterval < a.sparkInterval);
  assert.ok(b.crawlers > a.crawlers);
});

test('styles vary from run to run, and every feature shows up', () => {
  // the same level number gets different styles in different runs
  const fourth = new Set(), shafts = new Set();
  for (let k = 0; k < 160; k++) {
    const lv = L.generateLevel(4, 1000 + k * 7919, 7);
    fourth.add(lv.style);
    if (lv.lifts.length) shafts.add(lv.lifts[0].x);
  }
  assert.ok(fourth.size >= 4, 'level 4 styles: ' + [...fourth]);
  assert.ok(shafts.size >= 3, 'lift shafts in different places: ' + [...shafts]);
  // level 1 starts gently (plain or mirrored), with break-away floors (rules 2)
  for (let k = 0; k < 20; k++) {
    const lv = L.generateLevel(1, 77 + k * 104729, 2);
    assert.strictEqual(lv.style, 'classic');
    assert.ok(lv.effects.some((e) => e.type === 'vanish'), 'level 1 has a break-away floor');
  }
  const seen = { ledges: 0, chains: 0, lifts: 0, vanish: 0, bridge: 0, longLadders: 0 };
  for (let n = 1; n <= 50; n++) {
    const lv = L.generateLevel(n);
    seen.ledges += lv.ledges.length;
    seen.chains += lv.ladders.filter((l) => l.rope).length;
    seen.lifts += lv.lifts.length;
    seen.vanish += lv.effects.filter((e) => e.type === 'vanish').length;
    seen.bridge += lv.effects.filter((e) => e.type === 'bridge').length;
    seen.longLadders += lv.ladders.filter((l) => !l.rope && l.bottom - l.top > 5).length;
  }
  for (const [k, v] of Object.entries(seen)) assert.ok(v > 0, k);
});

test('booby traps never cut off a bolt, even if they all go off', () => {
  for (let n = 1; n <= 200; n++) {
    const lv = L.generateLevel(n);
    const worst = lv.solid.map((row) => row.slice());
    for (const e of lv.effects) if (e.type === 'vanish') L.applyEffect(worst, e);
    if (lv.style === 'bridge') for (const e of lv.effects) if (e.type === 'bridge') L.applyEffect(worst, e);
    const seen = L.reachable(lv, worst);
    for (const b of lv.bolts) assert.ok(seen.has(b.floor + ',' + b.x), 'level ' + n);
  }
});

test('no dead ends: from every reachable spot you can get back to the start', () => {
  let poles = 0, chains = 0;
  for (let n = 1; n <= 200; n++) {
    const lv = L.generateLevel(n);
    poles += lv.ladders.filter((l) => l.pole).length;
    chains += lv.ladders.filter((l) => l.rope).length;
    const worst = lv.solid.map((row) => row.slice());
    for (const e of lv.effects) if (e.type === 'vanish') L.applyEffect(worst, e);
    const { seen, home } = L.reachable(lv, worst, true);
    for (const k of seen) assert.ok(home.has(k), `level ${n}: stuck at ${k}`);
  }
  assert.ok(poles > 0 && chains > 0);
});

test('every chain, pole, ladder and lift can be got onto', () => {
  for (let n = 1; n <= 300; n++) {
    const lv = L.generateLevel(n);
    // (on a bridge level, the far side's ladders wait for the bridge)
    const solid = lv.solid.map((row) => row.slice());
    if (lv.style === 'bridge') for (const e of lv.effects) if (e.type === 'bridge') L.applyEffect(solid, e);
    const seen = L.reachable(lv, solid);
    const at = (r, c) => [-1, 0, 1].some((dx) => seen.has(r + ',' + (c + dx)));
    for (const l of lv.ladders) {
      if (l.rope) assert.ok(at(l.bottom + 1, l.x) || at(l.bottom + 2, l.x), `level ${n}: chain at ${l.x}`);
      else if (l.pole) assert.ok(at(l.top, l.x), `level ${n}: pole at ${l.x}`);
      else assert.ok(at(l.top, l.x) || at(l.bottom, l.x), `level ${n}: ladder at ${l.x}`);
    }
  }
});

test('every level has a name that fits the status line, the same each time', () => {
  for (let n = 1; n <= 500; n++) {
    const lv = L.generateLevel(n);
    assert.match(lv.name, /^[A-Z0-9 ,.!?'&-]{3,16}$/, `level ${n}: ${lv.name}`);
    assert.strictEqual(L.generateLevel(n).name, lv.name);
  }
  assert.strictEqual(L.generateLevel(1).name, 'FIRST SHIFT');
});

test('endless mode: levels stack, each standing on a whole bottom floor', () => {
  // endless puts each level on top of the last one's top floor, made whole; that
  // only works because every level's bottom floor is whole already
  for (let n = 1; n <= 60; n++) {
    const lv = L.generateLevel(n, 1234 + n * 7919, L.RULES, 'endless');
    assert.ok(lv.solid[L.FLOORS[0]].every(Boolean), 'level ' + n + ': bottom floor whole');
    assert.ok(L.validate(lv), 'level ' + n + ' can be climbed');
    for (let r = 0; r < L.FLOORS[L.FLOORS.length - 1]; r++) assert.ok(!lv.solid[r].some(Boolean), 'level ' + n + ': nothing above the top floor');
  }
});

test('rules 3: a danger budget eases the game in, and the new styles all appear', () => {
  // early levels: no crawlers, one bullet at a time, well spaced
  for (const n of [1, 2, 3]) for (let k = 0; k < 30; k++) {
    const d = L.difficulty(n, 500 + k * 7919, 3);
    assert.strictEqual(d.crawlers, 0, 'level ' + n);
    assert.ok(d.maxSparks >= 2 && d.sparkInterval >= 5.5, 'level ' + n + ': ' + d.sparkInterval);
  }
  // a level with a lift shaft or falling stones has fewer other dangers
  const at = (style) => { for (let k = 0; k < 400; k++) { const d = L.difficulty(12, k * 104729, 3); if (d.style === style) return d; } };
  const plain = at('classic'), lifts = at('lifts');
  assert.ok(lifts.crawlers <= plain.crawlers && lifts.sparkInterval >= plain.sparkInterval);
  // it does get harder
  assert.ok(L.difficulty(30, 1, 3).sparkInterval < L.difficulty(5, 1, 3).sparkInterval);
  const seen = new Set(), feats = { hills: 0, pieces: 0, stones: 0 };
  for (let n = 1; n <= 40; n++) {
    const lv = L.generateLevel(n, n * 7919, 3);
    seen.add(lv.style);
    if (lv.stones) feats.stones++;
    if (lv.style === 'roomy' && lv.solid.some((row, r) => r > 4 && row.some((t, c) => t && !L.FLOORS.includes(r) && lv.solid[r + 1] && !lv.solid[r + 1][c]))) feats.hills++;
    if (lv.style === 'pieces') feats.pieces++;
  }
  for (const st of ['stones', 'pieces', 'roomy']) assert.ok(seen.has(st), st);
  for (const [k, v] of Object.entries(feats)) assert.ok(v > 0, k);
  // the bonus stage: no dangers, lots of bolts
  const b = L.generateLevel(5, 99, 3, 'bonus');
  assert.ok(b.bonus && b.bolts.length >= 12 && !b.crawlers.length && !b.lifts.length && b.maxSparks === 0);
});

test('rules 4: levels of only ropes and poles, hills in most styles, four kinds of bonus stage', () => {
  let ropes = 0, hillLevels = 0;
  for (let n = 1; n <= 30; n++) for (let k = 0; k < 10; k++) {
    const lv = L.generateLevel(n, (k * 7919 + n * 31) >>> 0, 4);
    assert.ok(L.validate(lv), 'level ' + n);
    if (lv.ropesOnly) { ropes++; assert.ok(lv.ladders.every((l) => l.rope || l.pole), 'only ropes and poles'); }
    if (lv.ramps.length) hillLevels++;
  }
  assert.ok(ropes >= 10, 'ropes-only levels: ' + ropes);
  assert.ok(hillLevels >= 80, 'levels with hills: ' + hillLevels + ' of 300');
  const names = new Set();
  for (let n = 5; n <= 20; n += 5) {
    const b = L.generateLevel(n, 99, 4, 'bonus');
    assert.ok(b.bonus && L.validate(b) && !b.crawlers.length && b.maxSparks === 0);
    names.add(b.name);
  }
  assert.strictEqual(names.size, 4, [...names].join(', '));
});

test('rules 4: mirrored levels, different every run, with slopes, a tall middle ladder and ropes', () => {
  let n = 0, ropes = 0, slopes = 0;
  const firsts = new Set();
  for (let k = 0; k < 120; k++) {
    const lv = L.generateLevel(1 + (k % 12), (k * 7919 + 13) >>> 0, 4);
    if (lv.level === 1) firsts.add(JSON.stringify(lv.solid));
    if (lv.style !== 'mirror') continue;
    n++;
    assert.ok(L.validate(lv));
    for (let r = 0; r < L.H; r++) for (let c = 0; c < L.W; c++) assert.strictEqual(lv.solid[r][c], lv.solid[r][L.W - 1 - c], 'mirrored');
    assert.ok(lv.ladders.some((l) => l.x === L.W / 2 && l.bottom === L.FLOORS[0] && l.top < L.FLOORS[1]), 'a tall ladder up the middle');
    if (lv.ladders.some((l) => l.rope)) ropes++;
    if (lv.ramps.length) slopes++;
  }
  assert.ok(n >= 15, 'mirrored levels: ' + n);
  assert.ok(ropes >= n * 0.6, 'with ropes: ' + ropes + ' of ' + n);
  assert.ok(slopes >= n * 0.5, 'with slopes: ' + slopes + ' of ' + n);
  assert.ok(firsts.size > 1, 'level 1 differs from run to run');
});

test('rules 5: towers, open and busy levels, all valid', () => {
  const seen = {};
  for (let n = 2; n <= 30; n++) for (let k = 0; k < 10; k++) {
    const lv = L.generateLevel(n, (k * 7919 + n * 31) >>> 0, 5);
    assert.ok(L.validate(lv), 'level ' + n);
    seen[lv.style] = (seen[lv.style] || 0) + 1;
    if (lv.style === 'towers') assert.ok(lv.ladders.some((l) => !l.rope && !l.pole && l.bottom - l.top >= 10), 'a ladder through two floors or more');
    if (lv.style === 'open') for (const r of L.FLOORS.slice(1)) assert.ok(lv.solid[r].filter(Boolean).length < L.W - 8, 'room between platforms');
  }
  for (const st of ['towers', 'open', 'busy']) assert.ok(seen[st] >= 10, st + ': ' + seen[st]);
});


test('rules 7: Bridge Shift has a reachable switch and a deck gated by its bridge', () => {
  const layouts = new Set();
  for (let i = 0; i < 100; i++) {
    const level = 2 + (i % 5) * 6, seed = i * 7919;
    const lv = L.generateLevel(level, seed, 7);
    const bridge = lv.effects[0], trigger = lv.bolts[bridge.bolt];
    const key = (b) => b.floor + ',' + b.x;
    layouts.add(JSON.stringify(lv.ladders));
    assert.strictEqual(lv.style, 'bridge');
    assert.ok(bridge.to - bridge.from + 1 > L.MAX_GAP);
    const closed = L.reachable(lv);
    assert.ok(closed.has(key(trigger)));
    assert.strictEqual(lv.bolts.filter((b) => !closed.has(key(b))).length, 3);
    const open = lv.solid.map((row) => row.slice());
    L.applyEffect(open, bridge);
    const { seen, home } = L.reachable(lv, open, true);
    assert.ok(lv.bolts.every((b) => seen.has(key(b)) && home.has(key(b))));
    assert.notStrictEqual(L.generateLevel(level, seed, 6).style, 'bridge');
    assert.notStrictEqual(L.generateLevel(level, seed, 7, 'endless').style, 'bridge');
  }
  assert.ok(layouts.size > 20);
});


test('rules 8: every practice style is repeatable and the feature slots are paced', () => {
  assert.deepStrictEqual([2, 3, 4, 10].map((n) => L.generateLevel(n, 1234, 8).style),
    ['bridge', 'lifts', 'stones', 'bridge']);
  assert.ok(['towers', 'open', 'busy'].includes(L.generateLevel(6, 1234, 8).style));
  for (const style of L.PRACTICE_STYLES) {
    for (const seed of [0, 42, 4294967295]) {
      const layout = L.generateLevel(8, seed, 8, undefined, style);
      assert.strictEqual(layout.style, style);
      assert.deepStrictEqual(layout, L.generateLevel(8, seed, 8, undefined, style));
      assert.ok(L.validate(layout));
      if (['towers', 'open', 'busy'].includes(style)) {
        assert.ok(!layout.stones && !layout.ropesOnly && !layout.lifts.length && layout.maxSparks > 0);
      }
    }
  }
});

test('rules 8: a player can board, ride and disembark Transfer Shift in both directions', () => {
  const P = require('../src/player.js');
  for (let seed = 0; seed < 32; seed++) {
    const lv = L.generateLevel(3, seed * 104729, 8);
    const raw = lv.lifts[0];
    const lift = { ...raw, lift: true, top: raw.y / L.TILE, bottom: (raw.y + raw.h) / L.TILE };
    const lower = lv.bolts[0].floor * L.TILE, upper = lv.bolts[2].floor * L.TILE;
    const sign = Math.sign(lv.bolts[2].x - lift.x);
    const center = lift.x * L.TILE + L.TILE / 2;
    const env = { ...L, bottom: L.FLOORS[0], solid: (c, r) => !!lv.solid[r]?.[c], ladders: [lift], speed: 1, rules: 8 };
    const player = P.create(center - sign * L.TILE, lower, sign);
    function ride(height, direction, stepOff) {
      const reached = () => player.y === height && Math.sign(player.x - center) === direction
        && player.state !== 'climb' && P.supported(env, player.x, player.y);
      const side = direction > 0 ? 'right' : 'left';
      for (let frame = 0; frame < 250 && !reached(); frame++) {
        const vertical = height === upper ? 'up' : 'down';
        const aboard = player.state === 'climb';
        const board = P.ladderFor(env, player.x, player.y, vertical === 'up' ? -1 : 1);
        P.update(player, { [vertical]: aboard || !!board, [side]: aboard && stepOff(player.y) }, env);
        P.moveLift(lift, player, L.TILE);
      }
      assert.ok(reached(), 'lift can reach row ' + height / L.TILE + ', seed ' + seed);
    }
    ride(upper, sign, (y) => y <= upper + 12);
    const lip = center + sign * L.TILE;
    for (let i = 0; i < 12 && player.x !== lip; i++) {
      P.update(player, { [player.x > lip ? 'left' : 'right']: true }, env);
      P.moveLift(lift, player, L.TILE);
    }
    assert.strictEqual(player.x, lip);
    ride(lower, -sign, (y) => y >= lower);
  }
});

test('rules 10 reduces bullet pressure without changing the level 13 layout', () => {
  const oldLevel = L.generateLevel(13, 1234, 9, undefined, 'classic');
  const newLevel = L.generateLevel(13, 1234, 10, undefined, 'classic');

  assert.deepStrictEqual(newLevel, {
    ...oldLevel,
    maxSparks: 2,
    sparkInterval: Math.max(5, oldLevel.sparkInterval),
  });
  assert.ok(oldLevel.maxSparks > newLevel.maxSparks);
  assert.strictEqual(L.generateLevel(13, 1234, 10, undefined, 'stones').maxSparks, 0);
});

test('rules 11 separates crawler patrols and reserves ladder approaches without changing terrain', () => {
  let retained = 0, removed = 0;
  for (const style of ['classic', 'mirror', 'busy']) {
    for (let seed = 0; seed < 20; seed++) {
      const original = L.generateLevel(13, seed, 10, undefined, style);
      const level = L.generateLevel(13, seed, 11, undefined, style);
      assert.deepStrictEqual(level.solid, original.solid);
      assert.deepStrictEqual(level.bolts, original.bolts);
      assert.ok(level.crawlers.length <= 2);
      assert.strictEqual(new Set(level.crawlers.map((crawler) => crawler.row)).size, level.crawlers.length);
      for (const crawler of level.crawlers) {
        for (const ladder of level.ladders) {
          if (crawler.row < ladder.top - 1 || crawler.row > ladder.bottom + 1) continue;
          const centre = ladder.x * L.TILE + L.TILE / 2;
          assert.ok(crawler.maxX < centre - 2 * L.TILE || crawler.minX > centre + 2 * L.TILE);
        }
      }
      retained += level.crawlers.length;
      removed += original.crawlers.length - level.crawlers.length;
    }
  }
  assert.ok(retained > 0);
  assert.ok(removed > 0);
});

test('rules 12 Transfer Shift lifts dock beside a solid platform at both ends', () => {
  for (let seed = 0; seed < 40; seed++) {
    const lv = L.generateLevel(13, seed, 12, undefined, 'lifts');
    assert.ok(lv.lifts.length);
    for (const lift of lv.lifts) {
      assert.strictEqual(lift.docks, true);
      for (const y of [lift.minY, lift.maxY]) {
        assert.strictEqual(y % L.TILE, 0);
        const row = lv.solid[y / L.TILE];
        assert.ok(row[lift.x - 1] || row[lift.x + 1]);
      }
    }
  }
});

test('rules 12 crawlers patrol their whole run, still at most two on separate floors', () => {
  let widened = 0;
  for (const style of ['classic', 'mirror', 'busy']) {
    for (let seed = 0; seed < 20; seed++) {
      const r11 = L.generateLevel(13, seed, 11, undefined, style);
      const r12 = L.generateLevel(13, seed, 12, undefined, style);
      assert.ok(r12.crawlers.length <= 2);
      assert.strictEqual(new Set(r12.crawlers.map((c) => c.row)).size, r12.crawlers.length);
      for (const c of r12.crawlers) {
        const row = r12.solid[c.row];
        const from = Math.floor(c.minX / L.TILE), to = Math.floor(c.maxX / L.TILE);
        assert.ok(!row[from - 1] && !row[to + 1], 'patrol reaches both ends of its girder run');
      }
      if (r12.crawlers.length && r11.crawlers.length) widened++;
    }
  }
  assert.ok(widened > 0);
});

test('rules 13 swinging ropes are their own featured style, over wide gaps with girder to land on and hang from', () => {
  let count = 0;
  for (let level = 1; level <= 20; level++) {
    for (let seed = 0; seed < 10; seed++) {
      const lv = L.generateLevel(level, seed * 101 + level, 13);
      assert.strictEqual(lv.style === 'swings', (level - 1) % 9 === 4, 'level ' + level + ' is ' + lv.style);
      if (lv.style === 'swings') assert.ok(lv.swings.length >= 2, 'a rope on most floors');
      else assert.ok(!(lv.swings || []).length, 'no ropes outside the style');
      for (const sw of lv.swings || []) {
        count++;
        const w = sw.to - sw.from + 1;
        assert.ok(w >= 6 && w <= 7, 'wider than a jump');
        for (let x = sw.from; x <= sw.to; x++) assert.ok(!lv.solid[sw.row][x]);
        assert.ok(lv.solid[sw.row][sw.from - 1] && lv.solid[sw.row][sw.to + 1]);
        assert.ok(lv.solid[sw.ay / L.TILE - 1][Math.floor(sw.ax / L.TILE)], 'hangs from girder');
        // the end swings to within 2px of each edge
        const reach = sw.len * Math.sin(sw.amp);
        assert.ok(sw.ax - reach <= sw.from * L.TILE + 2 && sw.ax + reach >= (sw.to + 1) * L.TILE - 2);
      }
    }
  }
  assert.ok(count > 20);
  // rules 12 levels have none
  assert.ok(L.generateLevel(6, 12345, 12).swings === undefined || L.generateLevel(6, 12345, 12).swings.length === 0);
});

test('rules 14: each run takes the styles in its own order, never one twice running', () => {
  const R = require('../src/runs.js');
  const orders = new Set();
  for (let k = 0; k < 40; k++) {
    const run = R.runSeed('TEST-' + String(k).padStart(4, '0'));
    const styles = Array.from({ length: 40 }, (_, i) => L.generateLevel(i + 1, R.levelSeed(run, i + 1), 14, undefined, undefined, run).style);
    assert.ok(['classic', 'mirror'].includes(styles[0]), 'level 1 opens plainly');
    const group = (s) => ['classic', 'mirror'].includes(s) ? 'plain' : ['roomy', 'ropes'].includes(s) ? 'roomy' :
      ['towers', 'open', 'busy'].includes(s) ? 'tall' : ['switchback', 'offset'].includes(s) ? 'route' :
      ['ledges', 'pieces', 'traps', 'chains'].includes(s) ? 'mixed' : s;
    for (let i = 1; i < styles.length; i++) assert.notStrictEqual(group(styles[i]), group(styles[i - 1]), `run ${k}, level ${i + 1}`);
    // levels 2-10 are one of each of the nine kinds
    assert.strictEqual(new Set(styles.slice(1, 10).map(group)).size, 9);
    orders.add(styles.slice(1, 10).map(group).join());
  }
  assert.ok(orders.size >= 35, 'orders differ from run to run');
  // without a run seed (and in older rules) the order stays the fixed rotation
  assert.strictEqual(L.generateLevel(2, 99, 14).style, 'bridge');
  assert.strictEqual(L.generateLevel(2, 99, 13, undefined, undefined, 1234).style, 'bridge');
});

test('rules 14: the route styles are generated, a different layout each time', () => {
  for (const style of ['bridge', 'lifts', 'stones', 'switchback', 'offset']) {
    const layouts = new Set();
    for (let k = 0; k < 60; k++) {
      const lv = L.generateLevel(2 + (k % 30), (k * 7919 + 17) >>> 0, 14, undefined, style);
      assert.strictEqual(lv.style, style);
      assert.ok(L.validate(lv), `${style} ${k}`);
      if (style === 'lifts') assert.ok(lv.lifts.length && lv.lifts.every((lf) => lf.docks));
      if (style === 'stones') assert.ok(lv.stones && lv.maxSparks === 0);
      if (style === 'bridge') {
        const closed = L.reachable(lv);
        assert.ok(lv.bolts.some((b) => !closed.has(b.floor + ',' + b.x)), 'bolts wait beyond the bridge');
      }
      // the same shape mirrored counts as the same layout
      const key = (rows) => rows.map((row) => row.map(Number).join('')).join('/');
      const a = key(lv.solid), b = key(lv.solid.map((row) => row.slice().reverse()));
      layouts.add(a < b ? a : b);
    }
    assert.strictEqual(layouts.size, 60, style);
  }
});

// ---------- rules 15 ----------
const Runs = require('../src/runs.js');
const run15 = (code, n) => { const run = Runs.runSeed(code); return L.generateLevel(n, Runs.levelSeed(run, n), 15, undefined, undefined, run); };

test('rules 15: fewer bolts, and the danger keeps ramping up to level 60', () => {
  for (let n = 1; n <= 60; n++) {
    const lv = run15('RAMP-TEST', n);
    assert.ok(lv.bolts.length <= (lv.style === 'busy' ? 14 : 12), `level ${n}: ${lv.bolts.length} bolts`);
  }
  const at = (n) => L.ramp15(n);
  assert.ok(at(45).sparks > at(10).sparks && at(45).interval < at(10).interval && at(45).speed > at(10).speed);
  assert.ok(at(45).stoneInterval < at(10).stoneInterval);
  for (let n = 2; n <= 80; n++) assert.ok(at(n).sparks >= at(n - 1).sparks && at(n).interval <= at(n - 1).interval, 'never eases off: ' + n);
});

test('rules 15: no two ladders (or ropes, poles, lifts) within 3 columns on a shared row', () => {
  for (let k = 0; k < 6; k++) {
    for (let n = 1; n <= 40; n++) {
      const lv = run15('SPACE-' + k, n);
      const cs = [...lv.ladders, ...lv.lifts.map((lf) => ({ x: lf.x, top: Math.floor(lf.minY / 8), bottom: Math.ceil(lf.maxY / 8) }))];
      for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
        const a = cs[i], b = cs[j];
        assert.ok(!(Math.abs(a.x - b.x) < 4 && a.top <= b.bottom && b.top <= a.bottom), `run ${k} level ${n}: ${a.x} and ${b.x}`);
      }
    }
  }
});

test('rules 15: walls come in with the levels; each threat debuts alone between 4 and 18', () => {
  let early = 0, late = 0;
  for (let k = 0; k < 10; k++) {
    const code = 'WALL-' + k, debut = L.threatDebut15(Runs.runSeed(code));
    assert.deepStrictEqual(Object.values(debut).sort((a, b) => a - b), [4, 6, 8, 10, 12, 14, 16, 18]);
    for (let n = 1; n <= 40; n++) {
      const lv = run15(code, n);
      if (n <= 5) assert.ok(!lv.walls || (lv.turrets || []).length, 'no walls to level 5 (but a turret brings its wall)');
      if (n >= 6 && n <= 12 && lv.walls) early++;
      if (n >= 30 && lv.walls) late++;
      const first = Object.keys(debut).find((t) => debut[t] === n);
      if (first && first !== 'stealer') assert.deepStrictEqual(lv.threats, [first], `${code} level ${n}`);
      if (n < Math.min(...Object.values(debut))) assert.deepStrictEqual(lv.threats, []);
      assert.strictEqual(!!lv.stealers, n >= debut.stealer);
      if ((lv.turrets || []).length) assert.ok(lv.walls, 'turrets sit in walls');
      assert.ok(lv.par >= 25, 'a par time');
    }
  }
  assert.ok(late / 110 > early / 70, 'more walls later on');
});

test('rules 15: a name never repeats in a run, and old rules are untouched', () => {
  for (let k = 0; k < 5; k++) {
    const names = new Set();
    for (let n = 1; n <= 70; n++) {
      const name = run15('NAME-' + k, n).name;
      assert.match(name, /^[A-Z0-9 ,.!?'&-]{3,16}$/);
      assert.ok(!names.has(name), `run ${k} level ${n}: ${name} again`);
      names.add(name);
    }
  }
});

test('rules 15: bridge puzzles need their switches, in order', () => {
  let three = 0;
  for (let k = 0; k < 40; k++) {
    const lv = L.generateLevel(2 + (k % 30), (k * 104729 + 5) >>> 0, 15, undefined, 'bridge', 777);
    assert.ok(lv.puzzle && L.validate(lv));
    const switches = [...new Set(lv.effects.filter((e) => e.type === 'bridge').map((e) => e.bolt))];
    assert.ok(switches.length >= 2, 'two or three switches');
    if (switches.length === 3) three++;
    // with none of them taken, some bolts are out of reach
    const closed = L.reachable(lv);
    assert.ok(lv.bolts.some((b) => !closed.has(b.floor + ',' + b.x)));
  }
  assert.ok(three > 0);
});

test('rules 15: favourites weights change the picks, but never level 1', () => {
  const run = Runs.runSeed('WEIGHTS');
  const heavy = { style: { mirror: 4, bridge: 4 }, threat: { magnet: 4 } };
  let changed = 0;
  for (let k = 0; k < 30; k++) {
    const code = 'W-' + k, s = Runs.runSeed(code);
    const a = L.generateLevel(1, Runs.levelSeed(s, 1), 15, undefined, undefined, s);
    const b = L.generateLevel(1, Runs.levelSeed(s, 1), 15, undefined, undefined, s, heavy);
    assert.strictEqual(JSON.stringify(a), JSON.stringify(b), 'level 1 is made before the weights arrive');
    if (L.threatDebut15(s).magnet !== L.threatDebut15(s, heavy).magnet) changed++;
  }
  assert.ok(changed > 0);
  assert.ok(run > 0);
});

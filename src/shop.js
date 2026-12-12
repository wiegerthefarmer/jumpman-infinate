// The Bolt Store between levels: a full-screen cut-away of the repair shop.
// The owner works the counter, your bot stands on the turntable and wears what
// you buy, and behind them the shop carries on: the next bot on the press (as
// far as the bolt bank has built it), the spare bots charging in the rack,
// spare parts on the pegboard, and the small business of a workshop day.
//
// The look is a C64 "mixed" screen: the room is a multicolor bitmap, each 8x8
// cell allowed the black background and three colours of its own (drawn
// freely, then forced into those limits once), and everything that moves is a
// sprite drawn over it in double-wide pixels. All artwork here is original.
// Presentation only: nothing here changes the game.
(function (root) {
  'use strict';

  const { C64, sprite, text, kitIcon, colour: K } = root.Gfx;
  const W = 320, H = 200;
  const SCENE_H = 148;         // the room; the parts cards sit below it
  const CARD_Y = 150, CARD_W = 62, CARD_GAP = 2, CARD_H = 50;
  const COUNTER_Y = 100;       // the counter top
  const FLOOR_Y = 112;
  const OWNER_X = 18;          // left edge of the owner (52 pixels wide)
  const HERO_X = 212;          // centre of the turntable
  const HERO_FEET = 136;
  const FIT = 48;              // frames for the owner to fit a part

  let g = null;                // the context being drawn into
  let ox = 0, oy = 0;          // where the screen's top left is in it

  const R = (c, x, y, w, h) => { g.fillStyle = C64[c]; g.fillRect(ox + x, oy + y, w, h); };
  const say = (str, x, y, c) => text(g, str, ox + x, oy + y, c);

  // ---------------------------------------------------------------- the bitmap
  // Force a picture into multicolor bitmap limits: per 8x8 cell, black plus the
  // three colours used most there; any other colour becomes the nearest of
  // those. Transparent pixels (the front layer) stay transparent.
  const RGB = C64.map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  function clash(canvas) {
    const c = canvas.getContext('2d');
    const img = c.getImageData(0, 0, canvas.width, canvas.height), d = img.data;
    const index = new Map(RGB.map((rgb, i) => [rgb.join(','), i]));
    for (let cy = 0; cy < canvas.height; cy += 8) {
      for (let cx = 0; cx < canvas.width; cx += 8) {
        const count = new Array(16).fill(0);
        for (let y = cy; y < Math.min(cy + 8, canvas.height); y++) {
          for (let x = cx; x < Math.min(cx + 8, canvas.width); x++) {
            const p = (y * canvas.width + x) * 4;
            if (d[p + 3] < 128) continue;
            const i = index.get(d[p] + ',' + d[p + 1] + ',' + d[p + 2]);
            if (i > 0) count[i]++;
          }
        }
        const keep = [0, ...count.map((n, i) => [n, i]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 3).map(([, i]) => i)];
        for (let y = cy; y < Math.min(cy + 8, canvas.height); y++) {
          for (let x = cx; x < Math.min(cx + 8, canvas.width); x++) {
            const p = (y * canvas.width + x) * 4;
            if (d[p + 3] < 128) { d[p + 3] = 0; continue; }
            const i = index.get(d[p] + ',' + d[p + 1] + ',' + d[p + 2]);
            if (i !== undefined && keep.includes(i)) continue;
            let best = 0, bestD = Infinity;
            for (const k of keep) {
              const dist = (RGB[k][0] - d[p]) ** 2 + (RGB[k][1] - d[p + 1]) ** 2 + (RGB[k][2] - d[p + 2]) ** 2;
              if (dist < bestD) { bestD = dist; best = k; }
            }
            [d[p], d[p + 1], d[p + 2]] = RGB[best];
            d[p + 3] = 255;
          }
        }
      }
    }
    c.putImageData(img, 0, 0);
  }

  function layer(paint) {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = SCENE_H;
    const prev = [g, ox, oy];
    g = canvas.getContext('2d'); ox = 0; oy = 0;
    try { paint(); } finally { [g, ox, oy] = prev; }
    clash(canvas);
    return canvas;
  }

  // A checker of two colours, the C64's way to shade.
  function dither(a, b, x, y, w, h, phase = 0) {
    R(a, x, y, w, h);
    for (let yy = 0; yy < h; yy++) for (let xx = ((yy + phase) % 2) * 2; xx < w; xx += 4) R(b, x + xx, y + yy, 2, 1);
  }

  // ---------------------------------------------------------------- the room
  function backRoom() {
    // ceiling girder, its rivets and the shadow under it
    R(K.BLACK, 0, 0, W, SCENE_H);
    R(K.BROWN, 0, 10, W, 2); R(K.ORANGE, 0, 12, W, 2); R(K.BROWN, 0, 14, W, 1);
    for (let x = 4; x < W; x += 16) R(K.YELLOW, x, 12, 2, 1);
    // brick wall: dark grey courses with black mortar, the odd lighter brick
    for (let y = 16, row = 0; y < 78; y += 6, row++) {
      R(K.DGREY, 0, y, W, 5);
      for (let x = (row % 2) * 8 - 8; x < W; x += 16) {
        R(K.BLACK, x, y, 2, 5);
        if (((x * 7 + row * 13) & 31) === 3) R(K.GREY, x + 4, y + 1, 8, 2);
      }
    }
    // wood panelling below, a rail on top
    R(K.BROWN, 0, 78, W, FLOOR_Y - 78);
    for (let x = 0; x < W; x += 12) R(K.BLACK, x, 81, 2, FLOOR_Y - 81);
    for (let x = 6; x < W; x += 24) R(K.ORANGE, x, 84, 2, 6);
    R(K.ORANGE, 0, 78, W, 2); R(K.BLACK, 0, 80, W, 1);
    // floor: worn tiles, darker towards the back, an oil stain
    for (let y = FLOOR_Y, r = 0; y < SCENE_H; y += 6 + r, r++) {
      const h = Math.min(6 + r, SCENE_H - y);
      for (let x = 0, i = 0; x < W; x += 16, i++) R((i + r) % 2 ? K.GREY : K.DGREY, x - (r % 2) * 8, y, 16, h);
      R(K.BLACK, 0, y, W, 1);
    }
    R(K.BLACK, 132, 132, 22, 3); R(K.BLACK, 128, 134, 30, 2); R(K.DGREY, 136, 133, 6, 1);
    R(K.BLACK, 0, FLOOR_Y - 2, W, 2);

    // the shelf over the owner: tins, a box of bolts, a plant that refuses to die
    R(K.GREY, 2, 34, 84, 2); R(K.DGREY, 2, 36, 84, 1);
    R(K.RED, 6, 24, 8, 10); R(K.LRED, 6, 26, 8, 2);
    R(K.BLUE, 16, 26, 8, 8); R(K.LBLUE, 16, 28, 8, 2);
    R(K.ORANGE, 28, 28, 14, 6); R(K.YELLOW, 30, 29, 2, 1); R(K.YELLOW, 34, 30, 2, 1); R(K.YELLOW, 38, 29, 2, 1);
    R(K.BROWN, 74, 28, 8, 6); R(K.GREEN, 74, 22, 2, 6); R(K.LGREEN, 78, 18, 2, 10); R(K.GREEN, 80, 20, 2, 4); R(K.LGREEN, 72, 20, 2, 4);
    // the clock face (its hands move: they're sprites)
    R(K.GREY, 48, 18, 16, 14); R(K.WHITE, 50, 20, 12, 10); R(K.GREY, 54, 17, 4, 1);

    // the window: sky over the girder yards, where Botman works
    const wx = 250, wy = 18, ww = 64, wh = 28;
    R(K.LGREY, wx - 2, wy - 2, ww + 4, wh + 4);
    for (let y = 0; y < wh; y++) R(y < 10 ? K.BLUE : y < 18 ? K.LBLUE : K.CYAN, wx, wy + y, ww, 1);
    dither(K.BLUE, K.LBLUE, wx, wy + 8, ww, 3);
    dither(K.LBLUE, K.CYAN, wx, wy + 16, ww, 3);
    for (const [x, top] of [[4, 12], [18, 6], [34, 14], [48, 9]]) { // girder towers on the skyline
      R(K.BROWN, wx + x, wy + top, 2, wh - top); R(K.BROWN, wx + x + 8, wy + top, 2, wh - top);
      for (let y = top; y < wh; y += 5) R(K.ORANGE, wx + x, wy + y, 10, 1);
    }
    R(K.LGREY, wx + ww / 2 - 1, wy, 2, wh); R(K.LGREY, wx, wy + 13, ww, 2);
    R(K.GREY, wx - 4, wy + wh + 2, ww + 8, 2); // the sill

    // the press gantry: where the next bot is built
    R(K.GREY, 118, 38, 4, FLOOR_Y - 38); R(K.LGREY, 118, 38, 2, FLOOR_Y - 38);
    R(K.GREY, 168, 38, 4, FLOOR_Y - 38); R(K.LGREY, 168, 38, 2, FLOOR_Y - 38);
    R(K.GREY, 114, 34, 62, 6); R(K.LGREY, 114, 34, 62, 1);
    for (let x = 118; x < 172; x += 8) R(K.DGREY, x, 37, 2, 2);
    R(K.GREY, 128, 40, 2, 6); R(K.GREY, 160, 40, 2, 6); // the build display's hangers
    R(K.DGREY, 166, 74, 4, 8); R(K.GREY, 160, 76, 8, 4); // the welding arm's mount
    for (let x = 116; x < 176; x += 8) { R(K.YELLOW, x, FLOOR_Y - 4, 4, 4); R(K.BLACK, x + 4, FLOOR_Y - 4, 4, 4); }
    R(K.DGREY, 122, 46, 46, 12); R(K.BLACK, 124, 48, 42, 8); // the build display

    // the pegboard: painted outlines where the tools go, hooks for spare parts
    R(K.ORANGE, 176, 40, 64, 48); R(K.BROWN, 178, 42, 60, 44);
    for (let y = 46; y < 84; y += 6) for (let x = 182; x < 236; x += 6) R(K.BLACK, x, y, 2, 1);
    R(K.WHITE, 182, 46, 2, 14); R(K.WHITE, 180, 46, 6, 2); // wrench outline
    R(K.WHITE, 226, 46, 8, 3); R(K.WHITE, 229, 49, 2, 12);  // hammer outline
    R(K.WHITE, 182, 66, 2, 16); R(K.WHITE, 181, 64, 4, 2);   // screwdriver outline
    R(K.WHITE, 232, 66, 2, 12); R(K.WHITE, 230, 78, 6, 4);   // file outline

    // the charging rack: alcoves for the spare bots
    R(K.GREY, 248, 54, 70, 2);
    for (let row = 0; row < 2; row++) {
      const y = 56 + row * 28;
      for (let col = 0; col < 3; col++) {
        const x = 250 + col * 22;
        R(K.BLUE, x, y, 20, 24); R(K.DGREY, x, y, 20, 1);
        dither(K.BLUE, K.DGREY, x, y + 16, 20, 8);
        R(K.LGREY, x, y + 24, 20, 2);
      }
    }
    R(K.GREY, 248, 54, 2, 58); R(K.GREY, 316, 54, 2, 58);
    // the crate of spare parts for the next bot
    R(K.BLACK, 252, 125, 64, 22);
    R(K.BROWN, 254, 126, 60, 20); R(K.ORANGE, 254, 126, 60, 2); R(K.ORANGE, 254, 135, 60, 1);
    R(K.ORANGE, 254, 126, 2, 20); R(K.ORANGE, 312, 126, 2, 20);
    say('SPARE', 264, 137, K.YELLOW);
  }

  // The counter, in front of the owner.
  function counter() {
    R(K.LGREY, 0, COUNTER_Y, 114, 2); R(K.WHITE, 0, COUNTER_Y, 112, 1);
    R(K.GREY, 0, COUNTER_Y + 2, 114, 2);
    R(K.BROWN, 0, COUNTER_Y + 4, 112, SCENE_H - COUNTER_Y - 4);
    for (let x = 4; x < 112; x += 36) { R(K.ORANGE, x, 108, 32, 1); R(K.ORANGE, x, 108, 1, 34); R(K.BLACK, x + 31, 109, 1, 33); R(K.BLACK, x, 142, 32, 1); }
    R(K.BLACK, 112, COUNTER_Y + 4, 2, SCENE_H - COUNTER_Y - 4);
    say('REPAIRS', 28, 114, K.YELLOW);
    say('ALL MAKES', 20, 126, K.ORANGE);
    // the radio, and the bell for service
    R(K.BROWN, 84, 90, 22, 10); R(K.ORANGE, 84, 90, 22, 1);
    dither(K.BROWN, K.BLACK, 86, 92, 8, 6);
    R(K.YELLOW, 98, 92, 6, 3); R(K.LGREY, 100, 96, 2, 2); R(K.LGREY, 104, 82, 1, 8);
    R(K.LGREY, 6, 96, 8, 4); R(K.WHITE, 8, 95, 4, 1); R(K.GREY, 6, 99, 8, 1);
  }

  let rooms = null;
  function room() {
    if (!rooms) rooms = { back: layer(backRoom), front: layer(counter) };
    return rooms;
  }

  // ---------------------------------------------------------------- the owner
  // A big old shop bot: a dented boxy head, welding goggles pushed up, a grille
  // like a moustache, a leather apron with a wrench in the pocket. Drawn from
  // its top left in double-wide pixels; F() takes double-wide x and width.
  function owner(t, talking, reach) {
    const bob = Math.floor(t / 40) % 2;
    const X = OWNER_X, Y = 40 + bob;
    const F = (c, fx, y, fw, h) => R(c, X + fx * 2, Y + y, fw * 2, h);
    // shoulders and body (behind the head)
    F(K.BLACK, 0, 28, 26, 34);
    F(K.GREY, 1, 29, 24, 33); F(K.LGREY, 1, 29, 24, 2); F(K.DGREY, 23, 31, 2, 31);
    F(K.LGREY, 0, 28, 5, 8); F(K.GREY, 0, 34, 5, 2); F(K.WHITE, 1, 29, 2, 1); // shoulder pads
    F(K.LGREY, 21, 28, 5, 8); F(K.GREY, 21, 34, 5, 2);
    F(K.BROWN, 1, 31, 3, 3); // a rust patch
    F(K.WHITE, 2, 32, 1, 1); F(K.WHITE, 23, 32, 1, 1); // rivets
    // the apron and its straps
    F(K.BROWN, 6, 28, 2, 8); F(K.BROWN, 18, 28, 2, 8);
    F(K.BROWN, 6, 36, 14, 26); F(K.ORANGE, 6, 36, 14, 1);
    for (let y = 38; y < 60; y += 3) { F(K.ORANGE, 6, y, 1, 1); F(K.ORANGE, 19, y, 1, 1); }
    F(K.BLACK, 9, 46, 8, 1); F(K.BROWN, 9, 47, 8, 8); F(K.ORANGE, 9, 47, 8, 1); // the pocket
    F(K.LGREY, 10, 42, 1, 5); F(K.LGREY, 9, 41, 3, 1);  // a wrench in it
    F(K.YELLOW, 14, 43, 1, 4); F(K.PURPLE, 14, 42, 1, 1); // and a pencil
    // neck
    F(K.DGREY, 10, 24, 6, 5); F(K.GREY, 10, 25, 6, 1); F(K.GREY, 10, 27, 6, 1);
    // head
    F(K.BLACK, 4, 2, 18, 23);
    F(K.GREY, 5, 3, 16, 21); F(K.LGREY, 5, 3, 16, 2); F(K.LGREY, 5, 3, 1, 19); F(K.DGREY, 20, 5, 1, 19); F(K.DGREY, 5, 22, 16, 2);
    F(K.DGREY, 16, 5, 2, 1); F(K.LGREY, 16, 6, 2, 1); // a dent
    F(K.BROWN, 6, 20, 2, 2);
    // ear bolts
    F(K.DGREY, 3, 10, 2, 7); F(K.LGREY, 3, 12, 1, 3); F(K.DGREY, 21, 10, 2, 7); F(K.LGREY, 22, 12, 1, 3);
    // goggles pushed up on the forehead
    F(K.BROWN, 5, 6, 16, 2);
    F(K.DGREY, 7, 4, 5, 5); F(K.CYAN, 8, 5, 3, 3); F(K.WHITE, 8, 5, 1, 1);
    F(K.DGREY, 14, 4, 5, 5); F(K.CYAN, 15, 5, 3, 3); F(K.WHITE, 15, 5, 1, 1);
    // the eyes: an old green screen, blinking now and then
    F(K.BLACK, 7, 10, 12, 5);
    const blink = t % 190 > 182;
    const look = reach ? 1 : 0;
    if (!blink) { F(K.LGREEN, 8 + look, 11, 3, 2); F(K.LGREEN, 14 + look, 11, 3, 2); F(K.WHITE, 8 + look, 11, 1, 1); F(K.WHITE, 14 + look, 11, 1, 1); }
    else { F(K.GREEN, 8, 12, 3, 1); F(K.GREEN, 14, 12, 3, 1); }
    const brow = talking && Math.floor(t / 20) % 2 ? 1 : 0;
    F(K.DGREY, 7, 9 - brow, 4, 1); F(K.DGREY, 14, 9 - brow, 4, 1);
    // the grille moustache, and the mouth under it
    F(K.LGREY, 7, 16, 12, 3); for (let fx = 8; fx < 19; fx += 2) F(K.DGREY, fx, 17, 1, 2);
    F(K.WHITE, 7, 16, 12, 1);
    const open = talking && Math.floor(t / 5) % 2;
    F(K.BLACK, 10, 19, 6, open ? 3 : 1); if (open) F(K.RED, 11, 21, 4, 1);
    // antenna, bent, with a lamp
    F(K.GREY, 12, -2, 1, 4); F(K.GREY, 13, -4, 1, 3); F(K.GREY, 14, -5, 2, 1);
    F(t % 60 < 30 ? K.LRED : K.RED, 16, -6, 2, 2);
    // the arms: the left rests on the counter; the right is the telescopic one
    F(K.GREY, -2, 36, 3, 16); F(K.LGREY, -2, 36, 1, 16);
    F(K.DGREY, -2, 52, 4, 4);
    if (!reach) {
      F(K.GREY, 25, 36, 3, 16); F(K.LGREY, 25, 36, 1, 16);
      F(K.DGREY, 24, 52, 4, 4);
    }
    return { hand: [X + 54, Y + 36] };
  }

  // the owner's hands on the counter top, drawn over it
  function hands(t, reach) {
    const X = OWNER_X;
    R(K.LGREY, X - 6, COUNTER_Y - 4, 10, 4); R(K.WHITE, X - 6, COUNTER_Y - 4, 10, 1); R(K.GREY, X - 2, COUNTER_Y - 2, 2, 2);
    if (!reach) {
      // turning a mug of oil: steam curls off it
      R(K.LGREY, X + 48, COUNTER_Y - 4, 10, 4); R(K.WHITE, X + 48, COUNTER_Y - 4, 10, 1);
    }
    R(K.WHITE, 66, 92, 8, 8); R(K.LRED, 66, 94, 8, 2); R(K.WHITE, 74, 94, 2, 4); R(K.BLACK, 68, 92, 4, 1);
    const s = Math.floor(t / 8);
    for (let i = 0; i < 3; i++) R(K.GREY, 68 + ((s + i) % 3 === 0 ? 2 : 0), 88 - i * 3, 2, 2);
  }

  // The telescopic arm: out over the counter to where it works, a welder at the
  // end; k runs 0..1 out, 1 while it works, then back.
  function arm(from, to, k, t) {
    const [x0, y0] = from;
    const x1 = x0 + (to[0] - x0) * k, y1 = y0 + (to[1] - y0) * k;
    const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 4));
    for (let i = 0; i <= n; i++) {
      const x = Math.round((x0 + ((x1 - x0) * i) / n) / 2) * 2, y = Math.round(y0 + ((y1 - y0) * i) / n);
      R(i % 3 ? K.GREY : K.LGREY, x - 2, y - 2, 4, 4);
      if (i % 3 === 0) R(K.DGREY, x, y, 2, 1);
    }
    const ex = Math.round(x1 / 2) * 2, ey = Math.round(y1);
    R(K.DGREY, ex - 4, ey - 3, 8, 6); R(K.ORANGE, ex - 2, ey - 2, 4, 1); // the welder head
    return [ex, ey];
  }

  function sparks(x, y, t, n = 6) {
    for (let i = 0; i < n; i++) {
      const a = (i * 2.4 + t * 0.7) % 6.28, r = (t * 3 + i * 5) % 12;
      R(i % 2 ? K.YELLOW : K.WHITE, Math.round((x + Math.cos(a) * r) / 2) * 2, Math.round(y + Math.sin(a) * r * 0.6), 2, 1);
    }
  }

  // ---------------------------------------------------------------- Botman, up close
  // The in-game sprite's design drawn four times the size with the detail put
  // back: B body, D its shade, L its light, t and T the trim colours.
  const SHADE = { [K.LGREEN]: [K.GREEN, K.WHITE], [K.CYAN]: [K.LBLUE, K.WHITE], [K.LRED]: [K.RED, K.WHITE], [K.LBLUE]: [K.BLUE, K.CYAN], [K.LGREY]: [K.GREY, K.WHITE], [K.GREEN]: [K.DGREY, K.LGREEN], [K.BLUE]: [K.DGREY, K.LBLUE], [K.WHITE]: [K.LGREY, K.WHITE] };

  function hero(look, kit, t, fitting) {
    const B = look.body, [D, L] = SHADE[B] || [K.DGREY, K.WHITE], [t1, t2] = look.trim;
    const X = HERO_X - 24, Y = HERO_FEET - 64;
    const F = (c, fx, y, fw, h) => R(c, X + fx * 2, Y + y, fw * 2, h);
    const show = (kind) => kit[kind] && !(fitting && fitting.kind === kind && fitting.k < 0.5);
    // the shield's bubble, behind everything
    if (show('shield')) {
      for (let a = 0; a < 40; a++) {
        if ((a + Math.floor(t / 4)) % 5 === 0) continue;
        const th = (a / 40) * 6.283;
        R(a % 3 ? K.LBLUE : K.CYAN, Math.round((HERO_X + Math.cos(th) * 30) / 2) * 2, Math.round(HERO_FEET - 34 + Math.sin(th) * 38), 2, 1);
      }
    }
    // antenna (folded away under a rotor)
    if (!show('rotor')) {
      F(t2, 11, 0, 2, 3); F(t % 50 < 25 ? K.WHITE : t2, 11, 0, 1, 1);
      F(t1, 11, 3, 2, 7); F(t2, 11, 6, 2, 1);
    }
    // head
    F(K.BLACK, 5, 9, 14, 18);
    F(B, 6, 10, 12, 16); F(L, 6, 10, 12, 1); F(L, 6, 10, 1, 14); F(D, 17, 11, 1, 15); F(D, 6, 24, 12, 2);
    F(t1, 4, 14, 2, 7); F(t2, 4, 16, 1, 2); F(t1, 18, 14, 2, 7); // ear discs
    F(K.BLACK, 8, 13, 8, 8); F(K.DGREY, 8, 20, 8, 1); // the visor
    const blink = t % 160 > 154;
    if (!blink) {
      F(t2, 9, 14, 2, 4); F(t2, 13, 14, 2, 4);
      F(K.BLACK, 10, 16, 1, 2); F(K.BLACK, 14, 16, 1, 2); // pupils, looking at the owner
    } else { F(t2, 9, 17, 2, 1); F(t2, 13, 17, 2, 1); }
    F(D, 9, 22, 6, 1); F(D, 9, 23, 1, 1); F(D, 14, 23, 1, 1); // a grin
    // neck
    F(K.BLACK, 9, 26, 6, 5); F(t1, 10, 26, 4, 5); F(t2, 10, 27, 4, 1); F(t2, 10, 29, 4, 1);
    // torso and shoulders
    F(K.BLACK, 3, 30, 18, 16);
    F(B, 4, 31, 16, 14); F(L, 4, 31, 16, 1); F(D, 19, 32, 1, 13); F(D, 4, 43, 16, 2);
    F(D, 8, 34, 8, 1); F(D, 8, 34, 1, 6); F(D, 15, 34, 1, 6); F(D, 8, 39, 8, 1); // chest panel
    F(t2, 5, 32, 1, 1); F(t2, 18, 32, 1, 1);
    if (show('shield')) { // the emitter on its chest
      F(K.BLACK, 9, 35, 6, 4); F(K.LBLUE, 10, 35, 4, 4); F(t % 20 < 10 ? K.WHITE : K.CYAN, 11, 36, 2, 2);
    } else { F(K.DGREY, 10, 36, 4, 2); F(t % 90 < 45 ? K.LGREEN : K.GREEN, 11, 36, 1, 1); }
    // arms, hands
    F(K.BLACK, 0, 31, 4, 17); F(B, 1, 32, 3, 12); F(L, 1, 32, 1, 12); F(t1, 1, 44, 3, 4); F(t2, 1, 44, 1, 1);
    F(K.BLACK, 20, 31, 4, 17); F(B, 20, 32, 3, 12); F(D, 22, 32, 1, 12); F(t1, 20, 44, 3, 4); F(t2, 22, 44, 1, 1);
    // hips
    F(K.BLACK, 6, 45, 12, 5); F(t1, 7, 45, 10, 4); F(t2, 7, 45, 10, 1); F(K.YELLOW, 11, 46, 2, 2);
    // legs: one taped up if they're damaged
    const boots = show('boots') ? Math.max(1, kit.bootLevel || 1) : 0;
    const legTop = 49, legBottom = boots ? 54 : 59;
    F(K.BLACK, 6, legTop, 5, legBottom - legTop + 1); F(B, 7, legTop, 3, legBottom - legTop); F(L, 7, legTop, 1, legBottom - legTop);
    F(K.BLACK, 13, legTop, 5, legBottom - legTop + 1); F(kit.damaged ? K.DGREY : B, 14, legTop, 3, legBottom - legTop); F(kit.damaged ? K.GREY : D, 16, legTop, 1, legBottom - legTop);
    F(t1, 7, 53, 3, 1); F(t1, 14, 53, 3, 1); // knees
    if (kit.damaged) {
      F(K.WHITE, 13, 51, 5, 1); F(K.WHITE, 13, 55, 5, 1);
      if (t % 30 < 6) { R(K.YELLOW, X + 36, Y + 53, 2, 1); R(K.WHITE, X + 38, Y + 52, 2, 1); }
    }
    if (boots) { // piston boots, coloured by their level
      const c = [K.ORANGE, K.LRED, K.YELLOW][Math.min(boots, 3) - 1];
      const squash = Math.floor(t / 12) % 4 === 0 ? 1 : 0;
      for (const fx of [5, 13]) {
        F(K.LGREY, fx + 2, 54, 2, 2 + squash); F(K.GREY, fx + 2, 55, 2, 1);
        F(K.BLACK, fx, 56 + squash, 7, 8 - squash); F(c, fx + 1, 57 + squash, 5, 5 - squash);
        F(K.WHITE, fx + 1, 57 + squash, 2, 1); F(K.DGREY, fx, 62, 7, 2);
      }
    } else {
      F(K.BLACK, 5, 59, 7, 5); F(t1, 6, 60, 5, 3); F(t2, 6, 60, 2, 1);
      F(K.BLACK, 12, 59, 7, 5); F(t1, 13, 60, 5, 3); F(t2, 13, 60, 2, 1);
    }
    if (show('rotor')) { // the rotor mast on its head, glides lit on the hub
      F(K.GREY, 11, 3, 2, 7); F(K.LGREY, 11, 3, 1, 7);
      F(K.DGREY, 9, 2, 6, 3);
      for (let i = 0; i < 3; i++) F(i < kit.glides ? K.LGREEN : K.BLACK, 10 + i * 1.5, 3, 1, 1);
      const span = [11, 7, 2, 7][Math.floor(t / 10) % 4];
      F(K.CYAN, 12 - span, 0, span * 2, 1); F(K.WHITE, 12 - span, 0, 1, 1);
    }
    return { chest: [HERO_X, Y + 37], feet: [HERO_X, Y + 58], head: [HERO_X, Y + 6] };
  }

  function turntable(t) {
    const y = HERO_FEET;
    R(K.BLACK, HERO_X - 32, y - 1, 64, 12);
    R(K.LGREY, HERO_X - 30, y, 60, 2); R(K.GREY, HERO_X - 30, y + 2, 60, 2);
    for (let i = 0; i < 7; i++) {
      const x = HERO_X - 28 + i * 8;
      R(K.YELLOW, x, y + 4, 4, 4); R(K.BLACK, x + 4, y + 4, 4, 4);
    }
    const lit = Math.floor(t / 10) % 4;
    for (let i = 0; i < 4; i++) R(i === lit ? K.LGREEN : K.GREEN, HERO_X - 22 + i * 14, y + 1, 2, 1);
  }

  // ---------------------------------------------------------------- the shop at work
  function press(s, t) {
    const max = s.lifeBolts || 30, held = Math.max(0, Math.min(max, s.bolts));
    const img = sprite('stand', s.look.body, s.look.trim), ghost = sprite('stand', K.DGREY, [K.DGREY, K.DGREY]);
    const w = img.width * 2, h = img.height * 2, x = 144 - w / 2, floor = FLOOR_Y - 4;
    g.drawImage(ghost, ox + x, oy + floor - h, w, h);
    const rows = Math.round((img.height * held) / max);
    if (rows > 0) g.drawImage(img, 0, img.height - rows, img.width, rows, ox + x, oy + floor - rows * 2, w, rows * 2);
    // the welding arm works at the top of what's built so far
    const working = held < max && t % 240 < 70, top = floor - Math.max(2, rows * 2);
    const reachX = working ? 154 : 160;
    R(K.GREY, reachX, top - 1, 162 - reachX, 3); R(K.LGREY, reachX - 2, top - 2, 4, 4);
    if (working) sparks(reachX - 2, top, t, 5);
    const label = held + '/' + max;
    say(label, 145 - label.length * 4, 49, held >= max ? K.YELLOW : K.LGREEN);
  }

  function rack(s, t) {
    const spares = Math.max(0, Math.min(6, s.lives - 1));
    const img = sprite('stand', s.look.body, s.look.trim);
    for (let i = 0; i < 6; i++) {
      const col = i % 3, row = Math.floor(i / 3), x = 250 + col * 22, y = 56 + row * 28;
      if (i < spares) {
        g.drawImage(img, ox + x + 2, oy + y + 24 - img.height);
        R((t + i * 17) % 80 < 40 ? K.LGREEN : K.GREEN, x + 16, y + 2, 2, 1); // charging
      } else R(K.DGREY, x + 16, y + 2, 2, 1);
    }
  }

  // spare parts, piled on the crate for the next bot
  function crate(s) {
    const sp = s.spare || {};
    [['shield', sp.shields || 0], ['boots', sp.boots || 0], ['rotor', sp.rotors || 0]].forEach(([kind, n], i) => {
      for (let k = Math.min(n, 3) - 1; k >= 0; k--) {
        g.save();
        g.translate(ox + 258 + i * 20 + (k % 2) * 2, oy + 110 - k * 5);
        g.scale(2, 2);
        kitIcon(g, kind, 0, 0, { level: 1, spin: 4 });
        g.restore();
      }
    });
  }

  function clockHands() {
    const d = new Date(), cx = 56, cy = 25;
    const hand = (frac, len, c) => {
      const a = frac * 6.283 - 1.571;
      for (let r = 0; r <= len; r++) R(c, Math.round((cx + Math.cos(a) * r) / 2) * 2, Math.round(cy + Math.sin(a) * r * 0.8), 2, 1);
    };
    hand(((d.getHours() % 12) + d.getMinutes() / 60) / 12, 3, K.BLACK);
    hand(d.getMinutes() / 60, 4, K.RED);
  }

  function windowLife(t) {
    const wx = 250, wy = 18;
    g.save();
    g.beginPath(); g.rect(ox + wx, oy + wy, 64, 28); g.clip();
    for (const [speed, y, w, off] of [[0.12, 4, 14, 0], [0.08, 9, 10, 40], [0.1, 2, 8, 90]]) {
      const x = Math.round((((t * speed + off) % 100) - 18) / 2) * 2;
      R(K.WHITE, wx + x, wy + y, w, 2); R(K.LGREY, wx + x + 2, wy + y + 2, w - 4, 1);
    }
    const pass = t % 900; // now and then a delivery drone goes by
    if (pass < 140) {
      const x = Math.round((pass / 2 - 6) / 2) * 2;
      R(K.DGREY, wx + x, wy + 20 - (Math.floor(pass / 10) % 2), 6, 2); R(pass % 20 < 10 ? K.LRED : K.RED, wx + x + 2, wy + 19, 2, 1);
      R(K.ORANGE, wx + x + 2, wy + 22, 2, 2);
    }
    g.restore();
    R(K.LGREY, wx + 31, wy, 2, 28); R(K.LGREY, wx, wy + 13, 64, 2);
  }

  function lamps(t) {
    for (const x of [150, 214]) {
      R(K.DGREY, x, 15, 2, 6);
      R(K.GREY, x - 6, 21, 14, 3); R(K.DGREY, x - 6, 24, 14, 1);
      const flicker = x === 150 && t % 400 > 393;
      R(flicker ? K.BROWN : K.YELLOW, x - 2, 25, 6, 1);
    }
  }

  // the radio's music, drifting up
  function notes(t) {
    for (let i = 0; i < 2; i++) {
      const k = (t + i * 45) % 90, x = 96 + i * 6 + (Math.floor(k / 15) % 2) * 2, y = 86 - Math.floor(k / 3);
      if (y < 58) continue;
      const c = i ? K.LBLUE : K.CYAN;
      R(c, x, y, 2, 4); R(c, x - 2, y + 3, 2, 2); R(c, x + 2, y, 2, 1);
    }
  }

  // a little floor sweeper doing its rounds
  function sweeper(t) {
    const span = 50, k = t % (span * 8), back = k >= span * 4;
    const x = 118 + Math.round((back ? span * 8 - k : k) / 8) * 2;
    R(K.BLACK, x - 1, 140, 12, 6); R(K.DGREY, x, 140, 10, 4); R(K.GREY, x + 2, 139, 6, 1);
    R(t % 16 < 8 ? K.LGREEN : K.GREEN, x + (back ? 2 : 6), 141, 2, 1);
    R(K.BLACK, x, 144, 10, 1);
  }

  // ---------------------------------------------------------------- the talk and the cards
  function bubble(lines, t) {
    if (!lines || !lines.length) return;
    const width = Math.max(...lines.map((l) => l.length)) * 8 + 12;
    const x = 64, y = 16, h = lines.length * 10 + 6;
    R(K.BLACK, x - 1, y - 1, width + 2, h + 2);
    R(K.WHITE, x, y, width, h); R(K.BLACK, x + 2, y + 2, width - 4, h - 4);
    R(K.WHITE, x + 6, y + h, 6, 2); R(K.WHITE, x + 2, y + h + 2, 6, 2); R(K.WHITE, x - 2, y + h + 4, 4, 2);
    lines.forEach((l, i) => say(l, x + 6, y + 5 + i * 10, i === 0 ? K.WHITE : K.LBLUE));
  }

  function cardIcon(card, x, y, t, lit) {
    g.save();
    g.translate(ox + x, oy + y);
    g.scale(2, 2);
    if (['shield', 'boots', 'rotor'].includes(card.kind)) kitIcon(g, card.kind, 0, 0, { level: lit ? (card.level || 1) : 0, spin: Math.floor(t / 8) % 2 ? 3 : 4 });
    g.restore();
    if (card.kind === 'salvage') { // a spare bot under the spanner
      g.drawImage(sprite('stand', K.GREY, [K.DGREY, K.LGREY]), ox + x, oy + y + 4);
      R(K.LGREY, x + 10, y, 2, 8); R(K.LGREY, x + 8, y, 6, 2);
    } else if (card.kind === 'go') { // the door out
      R(K.BROWN, x + 2, y, 12, 16); R(K.ORANGE, x + 4, y + 2, 8, 14); R(K.YELLOW, x + 10, y + 8, 2, 2);
      if (Math.floor(t / 15) % 2) { R(K.LGREEN, x + 18, y + 6, 4, 4); R(K.LGREEN, x + 22, y + 7, 2, 2); }
    }
  }

  function cards(list, choice, t) {
    R(K.BLACK, 0, SCENE_H, W, H - SCENE_H);
    list.forEach((card, i) => {
      const x = 2 + i * (CARD_W + CARD_GAP), sel = i === choice, y = CARD_Y - (sel ? 2 : 0);
      R(sel ? K.YELLOW : K.DGREY, x, y, CARD_W, CARD_H);
      R(sel ? K.BLUE : K.BLACK, x + 1, y + 1, CARD_W - 2, CARD_H - 2);
      for (let k = 0; k < 2; k++) R(sel ? K.LBLUE : K.DGREY, x + 3 + k * (CARD_W - 8), y + 3, 2, 2); // screws
      const title = card.title;
      say(title, x + Math.floor((CARD_W - title.length * 8) / 2), y + 3, sel ? K.WHITE : card.ok ? K.LGREY : K.GREY);
      cardIcon(card, x + 23, y + 13, t, card.ok);
      const price = card.price, pc = card.ok ? K.YELLOW : K.LRED;
      if (card.bolt) g.drawImage(sprite('bolt', K.ORANGE, root.Gfx.SHARED.bolt), ox + x + Math.floor((CARD_W - price.length * 8) / 2) - 6, oy + y + 31);
      say(price, x + Math.floor((CARD_W - price.length * 8) / 2) + (card.bolt ? 4 : 0), y + 31, pc);
      if (card.status) say(card.status, x + Math.floor((CARD_W - card.status.length * 8) / 2), y + 41, card.statusColour ?? K.LGREEN);
    });
  }

  // which card a click at screen pixel (x, y) is on, or -1
  function cardAt(x, y, n = 5) {
    if (y < CARD_Y - 2 || y >= CARD_Y + CARD_H) return -1;
    const i = Math.floor((x - 2) / (CARD_W + CARD_GAP));
    return i >= 0 && i < n ? i : -1;
  }

  // Where the owner's arm reaches for each job.
  function target(fit, spots) {
    if (fit.kind === 'salvage') return [260 + ((fit.slot || 0) % 3) * 22, 70 + Math.floor((fit.slot || 0) / 3) * 28];
    if (fit.spare) return [266 + ['shield', 'boots', 'rotor'].indexOf(fit.kind) * 20, 112];
    return fit.kind === 'shield' ? spots.chest : fit.kind === 'boots' ? spots.feet : spots.head;
  }

  // ---------------------------------------------------------------- the screen
  // s: { frame, look, bolts, lives, lifeBolts, kit: { shield, boots, bootLevel,
  // rotor, glides, damaged }, spare, cards, choice, say: [lines], fit, header }
  function draw(ctx, x0, y0, s) {
    const prev = [g, ox, oy];
    g = ctx; ox = x0; oy = y0;
    try {
      const t = s.frame, { back, front } = room();
      g.drawImage(back, ox, oy);
      windowLife(t); clockHands(); lamps(t);
      press(s, t); rack(s, t); crate(s);
      sweeper(t);
      const fitK = s.fit ? Math.min(1, (t - s.fit.at) / FIT) : 1;
      const fitting = s.fit && fitK < 1 ? { kind: s.fit.kind, spare: s.fit.spare, k: fitK } : null;
      const reach = !!fitting;
      const talking = !!s.talking;
      const me = owner(t, talking, reach);
      // the arm: behind the hero when the job is elsewhere, in front when it's on him
      const onHero = fitting && !fitting.spare && fitting.kind !== 'salvage';
      const work = (spots) => {
        const k = fitting.k, out = k < 0.33 ? k / 0.33 : k < 0.67 ? 1 : (1 - k) / 0.33;
        const [ex, ey] = arm(me.hand, target(s.fit, spots), out, t);
        if (k >= 0.33 && k < 0.67) {
          sparks(ex, ey, t, 8);
          if (Math.floor(t / 3) % 2) R(K.WHITE, ex - 2, ey - 1, 4, 2);
        }
      };
      if (fitting && !onHero) work(null);
      turntable(t);
      const spots = hero(s.look, s.kit, t, onHero ? fitting : null);
      g.drawImage(front, ox, oy);
      hands(t, reach);
      notes(t);
      if (onHero) work(spots);
      // the sign over it all, and the bank
      R(K.BLACK, 0, 0, W, 10);
      say('BOLTS ' + s.bolts, 2, 1, K.YELLOW);
      const lives = 'LIVES ' + s.lives;
      say(lives, W - 2 - lives.length * 8, 1, K.LGREEN);
      const sign = 'BOLT STORE', on = t % 300 < 280 || t % 6 < 3;
      say(sign, (W - sign.length * 8) / 2, 1, on ? K.LRED : K.RED);
      bubble(s.say, t);
      cards(s.cards, s.choice, t);
    } finally {
      [g, ox, oy] = prev;
    }
  }

  root.Shop = { draw, cardAt, FIT };
})(window);

// The off-screen maintenance crew. Everything drawn here is presentation only.
(function (root) {
  'use strict';

  const canvas = document.getElementById('crew');
  let ctx = canvas.getContext('2d');
  const { C64, sprite, SHARED, LOOKS, text, colour: K } = root.Gfx;
  const reducedMotion = root.matchMedia('(prefers-reduced-motion: reduce)');
  const landscapeControls = root.matchMedia('(orientation: landscape) and (max-height: 600px)');
  const portrait = root.matchMedia('(orientation: portrait)');
  const stick = document.getElementById('stick');
  const jump = document.getElementById('fire');
  const corner = document.querySelector('.playbtns');
  const ROOM = 108;
  const ROOM_H = 48;
  const ROOM_GAP = 7;
  const COLUMN_H = 4 * ROOM_H + 3 * ROOM_GAP;

  function rect(colour, x, y, w, h) {
    ctx.fillStyle = C64[colour];
    ctx.fillRect(Math.round(x), Math.round(y), w, h);
  }

  function label(value, x, y, colour = K.LBLUE) {
    text(ctx, value, Math.round(x), Math.round(y), colour);
  }

  function robot(pose, look, x, floor, flip = false, size = 1) {
    const image = sprite(pose, look.body, look.trim, flip);
    const w = Math.ceil(image.width * size), h = Math.ceil(image.height * size);
    ctx.drawImage(image, Math.round(x - w / 2), Math.round(floor - h), w, h);
  }

  function cargo(pose, x, y, colour = K.ORANGE, trim = SHARED.bolt) {
    ctx.drawImage(sprite(pose, colour, trim), Math.round(x - 4), Math.round(y - 3));
  }

  function parallax(w, h, cameraX, cameraY, detail = true) {
    const fill = (colour, x, y, width, height) => {
      ctx.fillStyle = colour;
      ctx.fillRect(Math.round(x), Math.round(y), width, height);
    };
    fill('#080d18', 0, 0, w, h);
    for (const [i, spacing, colour] of (detail ? [[0.09, 54, '#121e2f'], [0.24, 92, '#1a2a3c']] : [[0.09, 54, '#121e2f']])) {
      const offsetX = (cameraX * i) % spacing, offsetY = (cameraY * i) % spacing;
      for (let x = -spacing; x < w + spacing; x += spacing) {
        fill(colour, x - offsetX, 0, 2, h);
        for (let y = -spacing; y < h + spacing; y += spacing) {
          fill(colour, x - offsetX, y + offsetY, spacing, 2);
          fill('#23354a', x - offsetX + 4, y + offsetY + 6, 2, 2);
        }
      }
    }
  }

  function room(x, y, active, title) {
    rect(K.BLACK, x, y, ROOM, ROOM_H);
    rect(K.DGREY, x, y, ROOM, 2);
    rect(K.DGREY, x, y + 14, ROOM, 1);
    rect(K.GREY, x, y + ROOM_H - 3, ROOM, 1);
    rect(K.DGREY, x, y + ROOM_H - 2, ROOM, 2);
    label(title, x + 4, y + 4);
    rect(active ? K.YELLOW : K.DGREY, x + ROOM - 7, y + 6, 3, 3);
  }

  function belt(x, y, w, t) {
    rect(K.DGREY, x, y, w, 5);
    rect(K.GREY, x, y + 4, w, 1);
    for (let i = Math.floor(t * 12) % 8; i < w; i += 8) rect(K.GREY, x + i, y + 1, 2, 1);
  }

  // One collected bolt's trip through the factory, in seconds since it was picked up:
  // it teleports into the store, rides the belt to the Rebuild Bay and is pressed
  // into the next bot. Every LIFE_BOLTS bolts finish that bot: it rides the lift
  // to the Bot Bay, or with the bay full it's cashed in for points.
  const TELEPORT = 0.5, SHIPPED = 0.9, PRESSED = 1.3, FINISHED = 1.6, DEPLOYED = 2.4;

  // How many bolts the bot on the press holds right now, counting only parts that
  // have reached it, and whether one was just finished.
  function build(scene) {
    const max = scene.lifeBolts || 30;
    const pending = scene.transfers.filter((tr) => tr.age < PRESSED).length;
    const done = scene.transfers.find((tr) => tr.built && tr.age < DEPLOYED);
    let held = scene.bolts - pending;
    if (done && done.age < PRESSED) held += max; // it isn't finished yet on screen
    return { max, held: Math.max(0, Math.min(max, held)), done };
  }

  function stores(x, y, scene, t, receiving, cheer, thumbsUp = false) {
    room(x, y, receiving.length > 0, 'BOLT STORE');
    belt(x + 3, y + 35, 102, t);
    // the teleport pad: each bolt beams in, then drops onto the belt
    rect(K.DGREY, x + 6, y + 33, 16, 2);
    rect(K.DGREY, x + 6, y + 16, 16, 2);
    const stored = Math.max(0, scene.bolts - receiving.length);
    label(String(stored).slice(-3), x + 25, y + 18, K.LGREY);
    // the display case: what the current bot has fitted, bought here
    if (scene.kit) {
      rect(K.DGREY, x + 67, y + 16, 38, 1);
      rect(K.DGREY, x + 67, y + 16, 1, 18);
      rect(K.DGREY, x + 104, y + 16, 1, 18);
      kitIcons(x + 70, y + 18, scene.kit, t, 'below');
    }
    for (const age of receiving) {
      if (age < 0.25) { // a beam between the emitter and the pad, the bolt fading in
        const flick = Math.floor(age * 40) % 2;
        rect(flick ? K.CYAN : K.WHITE, x + 8, y + 18, 1, 15);
        rect(flick ? K.WHITE : K.CYAN, x + 19, y + 18, 1, 15);
        if (age > 0.1) cargo(flick ? 'spark1' : 'bolt', x + 14, y + 29, K.YELLOW);
      } else {
        const travel = reducedMotion.matches ? 1 : (age - 0.25) / (TELEPORT - 0.25);
        cargo('bolt', x + 15 + travel * 86, y + 31, K.YELLOW);
      }
    }
    robot(thumbsUp ? 'thumbsUp' : cheer ? 'cheer' : Math.floor(t * 4) % 2 ? 'walk1' : 'walk2', LOOKS[3], x + 57, y + 35);
  }

  // The crew watch Botman on a monitor, and react to how it's going.
  function tvRoom(x, y, scene, t, cheer) {
    const alarm = scene.forecast || scene.playerState === 'tumble';
    room(x, y, alarm || cheer, 'TV ROOM');
    // the set: a live close-up of the game around Botman
    const SW = 54, SH = 26;
    rect(K.DGREY, x + 44, y + 16, 62, 30);
    rect(K.GREY, x + 44, y + 16, 62, 1);
    const sx = x + 46, sy = y + 18;
    rect(K.BLACK, sx, sy, SW, SH);
    rect(alarm && Math.floor(t * 6) % 2 ? K.LRED : K.LGREEN, x + 102, y + 20, 2, 2);
    const off = scene.playerState === 'dead' || !scene.feed; // static once he's in pieces
    if (off) {
      for (let i = 0; i < 90; i++) {
        const h = Math.abs(Math.sin(i * 12.9898 + Math.floor(t * 20) * 78.233) * 43758.5453) % 1;
        rect(h > 0.5 ? K.LGREY : K.DGREY, sx + Math.floor(h * 1000) % SW, sy + Math.floor(h * 7919) % SH, 1, 1);
      }
    } else {
      const { source, x: fx, y: fy } = scene.feed;
      const cx = Math.max(0, Math.min(source.width - SW, Math.round(fx - SW / 2)));
      const cy = Math.max(0, Math.min(source.height - SH, Math.round(fy - SH / 2)));
      ctx.drawImage(source, cx, cy, SW, SH, sx, sy, SW, SH);
      ctx.globalAlpha = 0.22;
      for (let r = 1; r < SH; r += 2) rect(K.BLACK, sx, sy + r, SW, 1);
      ctx.globalAlpha = 1;
    }
    // the audience on a bench
    rect(K.BROWN, x + 4, y + 38, 36, 3);
    for (let i = 0; i < 2; i++) {
      const bx = x + 13 + i * 18;
      const pose = alarm ? 'arrive' : cheer ? 'cheer' : Math.floor(t * 1.5 + i) % 6 === 0 ? 'walk1' : 'stand';
      robot(pose, LOOKS[i ? 1 : 0], bx, y + 38, i === 1);
      if (alarm && Math.floor(t * 4 + i) % 2) label('!', bx - 3, y + 16, K.YELLOW);
    }
  }

  function workshop(x, y, t, scene, cheer, repairing, fromLeft = false) {
    const { max, held, done } = build(scene);
    const arriving = scene.transfers.filter((tr) => tr.age >= SHIPPED && tr.age < PRESSED);
    const press = repairing || scene.transfers.some((tr) => tr.age >= PRESSED - 0.1 && tr.age < PRESSED + 0.15);
    room(x, y, repairing || arriving.length > 0 || !!done, 'REBUILD BAY');
    if (fromLeft) {
      belt(x + 2, y + 39, 64, t);
      for (const tr of arriving) cargo('bolt', x + 4 + ((tr.age - SHIPPED) / (PRESSED - SHIPPED)) * 70, y + 35);
    } else {
      belt(x + 86, y + 39, 20, t);
      for (const tr of arriving) cargo('bolt', x + 104 - ((tr.age - SHIPPED) / (PRESSED - SHIPPED)) * 22, y + 35);
    }
    // the press, and under it the next bot, built up from the feet as parts arrive
    rect(K.DGREY, x + 66, y + 16, 26, 3);
    rect(K.LGREY, x + 77, y + 19, 4, press ? 6 : 2);
    const finished = done && done.age >= PRESSED && done.age < FINISHED;
    const look = scene.look;
    const shown = finished ? max : held;
    const ghost = sprite('stand', K.DGREY, [K.DGREY, K.DGREY]);
    const real = sprite(finished ? 'cheer' : 'stand', look.body, look.trim);
    const fx = x + 79 - real.width / 2, floor = y + 40;
    ctx.drawImage(ghost, Math.round(fx), floor - ghost.height);
    const rows = Math.round((real.height * shown) / max);
    if (rows > 0) ctx.drawImage(real, 0, real.height - rows, real.width, rows, Math.round(fx), floor - rows, real.width, rows);
    if (press) cargo('spark2', x + 79, y + 26, K.YELLOW);
    label(shown + '/' + max, x + 6, y + 18, shown >= max ? K.YELLOW : K.LGREY);
    // with the Bot Bay full, the finished bot is cashed in
    if (done && done.built === 'points' && done.age >= PRESSED) {
      const rise = Math.floor((done.age - PRESSED) * 14);
      label('+1000', x + 58, y + 26 - rise, Math.floor(t * 10) % 2 ? K.YELLOW : K.WHITE);
    }
    robot(cheer || finished ? 'cheer' : press ? 'climbB' : 'stand', LOOKS[1], x + 38, y + 39);
  }

  // The Bot Bay: the next bot waits in the lift, the rest in storage, so the
  // two together are the spare lives. A new bot rides the lift up from the
  // Rebuild Bay. When Botman is lost, the lift takes the waiting bot up to the
  // hatch, and as the new one appears its parts fly out to where it stands;
  // the empty lift goes back down and the next bot in storage steps in.
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  let hatch = null; // where the hatch was last drawn, in the window's pixels
  function botBay(x, y, scene, t, cheer) {
    const { done } = build(scene);
    const lifting = done && done.built === 'life' && done.age >= FINISHED ? (done.age - FINISHED) / (DEPLOYED - FINISHED) : null;
    const lives = Math.max(0, scene.lives);
    let level = 0, aboard = lives > 0, launching = false; // level: 0 at the bottom, 1 at the hatch
    if (scene.inbound !== null && scene.inbound !== undefined && lives > 0) {
      level = clamp01(scene.inbound / 0.8);
      launching = true;
    } else if (scene.newBot) {
      level = 1 - clamp01(((scene.assembly || 0) - 0.3) / 0.4);
      aboard = lives > 0 && level === 0;
    } else if (lifting !== null) level = lifting;
    else if (done && done.built === 'life') aboard = lives > 1; // the new one is still on the press
    const active = launching || scene.newBot || lifting !== null;
    room(x, y, active, 'BOT BAY');
    // (a bot still being built is counted in the lives already: it isn't here yet,
    // and while it rides up the lift, the one that was waiting moves to storage)
    const pressing = lifting === null && done && done.built === 'life';
    const stored = Math.max(0, lifting !== null ? lives - 1 : lives - (pressing ? 1 : 0) - (aboard ? 1 : 0));
    rect(K.DGREY, x + 4, y + 29, 86, 2);
    for (let i = 0; i < Math.min(stored, 5); i++) robot('stand', scene.look, x + 10 + i * 13, y + 28, false, 0.72);
    label(String(lives), x + 5, y + 34, K.LGREEN);
    if (launching) label('GO!', x + 16, y + 34, Math.floor(t * 6) % 2 ? K.YELLOW : K.WHITE);
    else if (lives >= 6) label('FULL', x + 16, y + 34, K.YELLOW);

    // the lift shaft, with the hatch at the top
    const top = y + 37 - Math.floor(level * 19);
    rect(K.DGREY, x + 92, y + 17, 1, 26);
    rect(K.DGREY, x + 104, y + 17, 1, 26);
    const open = launching && level >= 1 || (scene.newBot && level > 0.9);
    rect(open ? (Math.floor(t * 10) % 2 ? K.YELLOW : K.WHITE) : K.GREY, x + 93, y + 15, 11, 2);
    rect(active ? K.YELLOW : K.GREY, x + 93, top + 4, 11, 2);
    if (aboard || lifting !== null) robot('stand', scene.look, x + 98, top + 4, false, 0.72);
    robot(cheer ? 'cheer' : active || Math.floor(t * 2) % 2 ? 'climbA' : 'stand', LOOKS[2], x + 70, y + 44, true);
    hatch = { x: (x + 98) * scale, y: (y + 14) * scale };
  }

  // The new bot's parts, out where they cross the crew's side of the window.
  function flying(scene) {
    if (!scene.flying) return;
    const img = sprite('stand', scene.look.body, scene.look.trim);
    for (const pc of scene.flying) {
      ctx.drawImage(img, pc.sx, pc.sy, pc.w, pc.h, pc.x / scale, pc.y / scale, pc.w * pc.scale / scale, pc.h * pc.scale / scale);
    }
  }

  // Little pictures of the upgrades, 8 pixels square, lit when fitted.
  const shieldIcon = (x, y, on, flash) => root.Gfx.kitIcon(ctx, 'shield', Math.round(x), Math.round(y), { level: on ? 1 : 0, flash });
  const bootIcon = (x, y, level) => root.Gfx.kitIcon(ctx, 'boots', Math.round(x), Math.round(y), { level });
  const rotorIcon = (x, y, level, t) => root.Gfx.kitIcon(ctx, 'rotor', Math.round(x), Math.round(y), { level, spin: Math.floor(t * 8) % 2 ? 3 : 4 });
  // numbers: 'below' each icon, or false for icons alone
  function kitIcons(x, y, kit, t, numbers) {
    // (rules 15: the rotor's number is its glides left, and spares waiting for
    // the next bot show as dots under the number)
    const spare = kit.spare || {};
    const slots = [
      [(sx) => shieldIcon(sx, y, kit.shields > 0 || kit.guard, kit.guard && Math.floor(t * 12) % 2), kit.shields, spare.shields],
      [(sx) => bootIcon(sx, y, kit.boots), kit.boots, spare.boots],
      [(sx) => rotorIcon(sx, y, kit.rotor, t), kit.glides !== undefined ? kit.glides : kit.rotor, spare.rotors],
    ];
    slots.forEach(([icon, n, extra], i) => {
      const sx = x + i * (numbers ? 12 : 10);
      icon(sx);
      if (numbers) label(n ? String(n) : '-', sx, y + 9, n ? K.WHITE : K.DGREY);
      if (numbers && extra > 0) {
        ctx.fillStyle = C64[K.LGREEN];
        for (let k = 0; k < extra; k++) ctx.fillRect(Math.round(sx + k * 3), Math.round(y + 16), 2, 1);
      }
    });
  }

  const CARD_WIDTH = 72;
  const CARD_GAP = 4;
  const STATIONS = ['BOLTS', 'TV', 'REBUILD', 'BOT BAY'];

  function horizontalRail(bounds, width) {
    const h = 22, total = CARD_WIDTH * STATIONS.length + CARD_GAP * (STATIONS.length - 1);
    const pixels = Math.min(1, (width - 12) / total, (bounds.top - 24) / h);
    if (pixels < 0.68) return null;
    const left = (width / pixels - total) / 2;
    const y = Math.floor((bounds.top - 6) / pixels - h);
    return { pixels, h, positions: STATIONS.map((_, i) => [left + i * (CARD_WIDTH + CARD_GAP), y]) };
  }

  // Portrait phones: the four rooms in a 2x2 grid in the space above the game.
  const GRID_GAP = 8;
  const PHONE_ROOMS = 1.2; // the most the rooms are blown up on a phone held upright
  function portraitGrid(bounds, width) {
    if (!portrait.matches) return null;
    const ceiling = Math.max(8, corner.getBoundingClientRect().bottom + 4);
    const avail = bounds.top - ceiling - 6;
    const gridW = 2 * ROOM + GRID_GAP, gridH = 2 * ROOM_H + ROOM_GAP;
    // (no bigger than the rooms beside the game on a phone held sideways)
    const pixels = Math.min(PHONE_ROOMS, (width - 8) / gridW, avail / gridH);
    if (pixels < 1) return null;
    const x = Math.round((width / pixels - gridW) / 2);
    const y = Math.round(ceiling / pixels + (avail / pixels - gridH) / 2);
    return { pixels, x, y };
  }

  function drawGrid(grid, scene, t, receiving, shipping, cheer) {
    const { x, y } = grid, x2 = x + ROOM + GRID_GAP, y2 = y + ROOM_H + ROOM_GAP;
    // the belt runs on from the store across to the press
    belt(x + ROOM - 2, y + 35, GRID_GAP + 6, t);
    for (const age of shipping) cargo('bolt', x + ROOM - 2 + ((age - TELEPORT) / (SHIPPED - TELEPORT)) * (GRID_GAP + 4), y + 32);
    stores(x, y, scene, t, receiving, cheer);
    workshop(x2, y, t, scene, cheer, scene.repairing, true);
    tvRoom(x, y2, scene, t, cheer);
    botBay(x2, y2, scene, t, cheer);
  }

  // Landscape phones: two whole rooms either side of the game, in the space
  // above the stick and the Jump button (null if they wouldn't be readable).
  function sideRooms(bounds, width) {
    if (!landscapeControls.matches) return null;
    const stickBox = stick.getBoundingClientRect(), jumpBox = jump.getBoundingClientRect();
    if (!stickBox.width || !jumpBox.width) return null;
    const gap = 6, colH = 2 * ROOM_H + ROOM_GAP;
    // (the pause and boss buttons sit in the two top corners: both columns start below them)
    const leftTop = corner.getBoundingClientRect().bottom + gap, rightTop = leftTop;
    // (the stick and the button sit inside the notch's safe area: so do the rooms)
    const leftW = bounds.left - gap - stickBox.left, rightW = jumpBox.right - bounds.right - gap;
    const leftH = stickBox.top - gap - leftTop, rightH = jumpBox.top - gap - rightTop;
    const pixels = Math.min(3, leftW / ROOM, rightW / ROOM, leftH / colH, rightH / colH);
    if (pixels < 1) return null;
    const place = (left, w, top, h) => [Math.round((left + (w - ROOM * pixels) / 2) / pixels), Math.round((top + (h - colH * pixels) / 2) / pixels)];
    const h = Math.min(leftH, rightH); // the same height on both sides, so the rooms line up
    return { pixels, left: place(stickBox.left, leftW, leftTop, h), right: place(bounds.right + gap, rightW, rightTop, h) };
  }

  function drawSides(sides, scene, t, receiving, cheer) {
    const [lx, ly] = sides.left, [rx, ry] = sides.right, step = ROOM_H + ROOM_GAP;
    stores(lx, ly, scene, t, receiving, cheer);
    tvRoom(lx, ly + step, scene, t, cheer);
    workshop(rx, ry, t, scene, cheer, scene.repairing, true);
    botBay(rx, ry + step, scene, t, cheer);
  }

  function touchRail(bounds, width) {
    if (!landscapeControls.matches) return horizontalRail(bounds, width);
    const stickBox = stick.getBoundingClientRect();
    const jumpBox = jump.getBoundingClientRect();
    if (!stickBox.width || !jumpBox.width) return null;

    // Measure the actual touch areas and corner buttons, including safe-area
    // padding. Two small stations fit above each control.
    const gap = 8;
    const ceiling = Math.max(gap, corner.getBoundingClientRect().bottom + 4);
    const floor = Math.min(stickBox.top, jumpBox.top) - gap;
    const availableWidth = Math.min(bounds.left - stickBox.left, jumpBox.right - bounds.right) - gap;
    const h = floor - ceiling < 2 * 22 + CARD_GAP ? 18 : 22;
    const pixels = Math.min(1, availableWidth / CARD_WIDTH, (floor - ceiling) / (2 * h + CARD_GAP));
    if (pixels < 0.68) return horizontalRail(bounds, width);

    const panelWidth = CARD_WIDTH * pixels;
    const align = (box, min, max) => Math.max(min, Math.min(max, box.left + (box.width - panelWidth) / 2)) / pixels;
    const left = align(stickBox, stickBox.left, bounds.left - gap - panelWidth);
    const right = align(jumpBox, bounds.right + gap, jumpBox.right - panelWidth);
    const y = Math.floor(floor / pixels - (2 * h + CARD_GAP));
    return { pixels, h, positions: [[left, y], [left, y + h + CARD_GAP], [right, y], [right, y + h + CARD_GAP]] };
  }

  function drawRail(rail, scene, t, receiving, cheer) {
    const { max, held, done } = build(scene);
    const pressing = scene.repairing || scene.transfers.some((tr) => tr.age >= SHIPPED && tr.age < FINISHED);
    for (let i = 0; i < STATIONS.length; i++) {
      const [x, y] = rail.positions[i], name = STATIONS[i], h = rail.h;
      rect(K.BLACK, x, y, CARD_WIDTH, h);
      rect(K.DGREY, x, y, CARD_WIDTH, 1);
      rect(K.GREY, x, y + h - 1, CARD_WIDTH, 1);
      label(name, x + 3, y + 2);
      const floor = y + h - 2, line = y + h - 9;
      if (i === 0) {
        cargo(receiving.length ? 'spark1' : 'bolt', x + 8, floor - 3, K.YELLOW);
        label(String(scene.bolts).slice(-5), x + 16, line, K.LGREY);
      } else if (i === 1) { // a little monitor showing Botman
        const alarm = scene.forecast || scene.playerState === 'tumble';
        rect(K.DGREY, x + 4, line - 2, 22, 12);
        rect(alarm && Math.floor(t * 6) % 2 ? K.RED : K.BLUE, x + 6, line - 1, 18, 10);
        const ps = scene.pose || { name: 'stand', flip: false, rot: 0 };
        const img = sprite(ps.name === 'assemble' ? 'stand' : ps.name, scene.look.body, scene.look.trim, ps.flip, ps.rot || 0);
        ctx.drawImage(img, x + 15 - img.width * 0.3, line + 9 - img.height * 0.6, img.width * 0.6, img.height * 0.6);
        if (alarm) label('!', x + 29, line, K.YELLOW);
      } else if (i === 2) {
        rect(K.DGREY, x + 7, floor - 6, 20, 6);
        rect(K.GREY, x + 12, floor - 6, 6, pressing ? 5 : 2);
        if (pressing) cargo('spark2', x + 24, floor - 3, K.YELLOW);
        label(done && done.built === 'points' ? '+1000' : held + '/' + max, x + 29, line, done ? K.YELLOW : K.LGREY);
      } else {
        cargo('life', x + 8, floor - 3, scene.look.body, scene.look.trim);
        label(String(Math.max(0, scene.lives)), x + 20, line, K.LGREEN);
        if ((done && done.built === 'life') || scene.rebuilding) cargo('spark1', x + 39, floor - 3, K.YELLOW);
        else if (scene.kit) kitIcons(x + 26, line, scene.kit, t, false);
      }
      const pose = cheer ? 'cheer' : Math.floor(t * 4 + i) % 2 ? 'walk1' : 'walk2';
      robot(pose, LOOKS[i], x + 61, floor, i > 1, 0.58);
    }
  }

  function masthead(w, top, touch, centre = w / 2) {
    if (top < 9 || (touch && landscapeControls.matches)) return; // (landscape phones: no room for it)
    const name = 'BOTMAN INFINITE';
    const portrait = touch && !landscapeControls.matches;
    if (portrait) {
      // centred across the screen, level with the pause and boss buttons
      const box = corner.getBoundingClientRect();
      label(name, Math.round(w / 2 - name.length * 4), Math.round((box.top + box.bottom) / 2 / scale - 4), K.LGREY);
      return;
    }
    label(name, centre - name.length * 4, Math.min(7, Math.floor(top - 9)), K.LGREY);
  }

  let scale = 1; // window pixels to one of ours
  function draw(view, scene) {
    hatch = null;
    canvas.hidden = !scene;
    if (!scene) return;
    const bounds = view.getBoundingClientRect();
    const touch = document.body.classList.contains('touch') && !scene.menu;
    const grid = touch ? portraitGrid(bounds, canvas.clientWidth) : null;
    const sides = touch && !grid ? sideRooms(bounds, canvas.clientWidth) : null;
    const rail = touch && !grid && !sides ? touchRail(bounds, canvas.clientWidth) : null;
    // desktop: the rooms stack in one column to the right of the game
    const side = canvas.clientWidth - bounds.right;
    const fit = Math.min(3, (side - 8) / (ROOM + 14), (canvas.clientHeight - 16) / COLUMN_H);
    const pixels = grid ? grid.pixels : sides ? sides.pixels : rail ? rail.pixels : fit >= 1 ? fit : 2;
    scale = pixels;
    const w = Math.ceil(canvas.clientWidth / pixels), h = Math.ceil(canvas.clientHeight / pixels);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.imageSmoothingEnabled = false;
    const left = bounds.left / pixels, right = bounds.right / pixels;
    const top = bounds.top / pixels, bottom = bounds.bottom / pixels;
    const compact = fit < 1;
    if (scene.menu) {
      parallax(w, h, reducedMotion.matches ? 0 : scene.clock * 12, 0, !compact);
      return;
    }
    const centre = (left + right) / 2;
    if (!rail && !grid && !sides && (compact || touch)) {
      rect(K.BLACK, 0, 0, w, h);
      masthead(w, top, touch, centre);
      return;
    }

    const t = reducedMotion.matches ? 0 : scene.clock;
    parallax(w, h, reducedMotion.matches ? 0 : scene.x, reducedMotion.matches ? 0 : scene.height, !rail && !grid && !sides);
    masthead(w, top, touch, centre);
    const receiving = scene.transfers.filter((tr) => tr.age < TELEPORT).map((tr) => tr.age);
    const shipping = scene.transfers.filter((tr) => tr.age >= TELEPORT && tr.age < SHIPPED).map((tr) => tr.age);
    const cheer = scene.state === 'clear' || scene.lifeFlash;
    if (rail) {
      drawRail(rail, scene, t, receiving, cheer);
      const [bx, by] = rail.positions[3];
      hatch = { x: (bx + 39) * pixels, y: by * pixels };
      flying(scene);
      return;
    }
    if (sides) {
      drawSides(sides, scene, t, receiving, cheer);
      flying(scene);
      return;
    }
    if (grid) {
      drawGrid(grid, scene, t, receiving, shipping, cheer);
      flying(scene);
      return;
    }

    // One column, in the order the parts flow: store, press, bay; then the TV room.
    const x = Math.round(right + (w - right - ROOM - 8) / 2);
    const y = Math.max(4, Math.round((top + bottom - COLUMN_H) / 2));
    const step = ROOM_H + ROOM_GAP;
    // The chute: from the end of the store's belt down to the press.
    const chuteX = x + ROOM + 3, chuteTop = y + 35, chuteBottom = y + step + 36;
    rect(K.DGREY, x + ROOM - 1, y + 35, 6, 3);
    rect(K.DGREY, chuteX - 1, chuteTop, 4, chuteBottom - chuteTop);
    rect(K.GREY, chuteX, chuteTop, 1, chuteBottom - chuteTop);
    rect(K.DGREY, x + ROOM - 1, chuteBottom - 2, 6, 3);
    for (const age of shipping) {
      cargo('bolt', chuteX + 1, chuteTop + ((age - TELEPORT) / (SHIPPED - TELEPORT)) * (chuteBottom - chuteTop - 4));
    }
    stores(x, y, scene, t, receiving, cheer);
    workshop(x, y + step, t, scene, cheer, scene.repairing);
    botBay(x, y + step * 2, scene, t, cheer);
    tvRoom(x, y + step * 3, scene, t, cheer);
    flying(scene);
  }

  const storePicture = document.createElement('canvas');
  storePicture.width = ROOM;
  storePicture.height = ROOM_H;
  const storeContext = storePicture.getContext('2d');

  function boltStorePicture(bolts, time, thumbsUp) {
    const previous = ctx;
    ctx = storeContext;
    try {
      stores(0, 0, { bolts, transfers: [] }, time, [], false, thumbsUp);
    } finally {
      ctx = previous;
    }
    return storePicture;
  }

  root.Crew = { draw, boltStorePicture, hatch: () => hatch };
})(window);

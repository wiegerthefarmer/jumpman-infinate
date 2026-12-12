// A small software SID (MOS 6581-style) and a 50Hz music/sfx driver.
// Everything lives inside sidModule() so the same code can run in an
// AudioWorklet (via a Blob URL), in a ScriptProcessor fallback, or in Node tests.
(function (root) {
  'use strict';

  function sidModule() {
    const CLOCK = 985248; // PAL C64 clock in Hz
    const MUSIC_VOLUME = 0.6;
    const FRAME_HZ = 50;  // PAL vertical blank: the music driver ticks here
    const ATTACK_MS = [2, 8, 16, 24, 38, 56, 68, 80, 100, 250, 500, 800, 1000, 3000, 5000, 8000];
    const DECAY_MS = ATTACK_MS.map((v) => v * 3);
    const TRI = 0x10, SAW = 0x20, PULSE = 0x40, NOISE = 0x80;
    const GATE = 0x01, SYNC = 0x02, RING = 0x04, TEST = 0x08;
    const LP = 0x10, BP = 0x20, HP = 0x40;

    // ---------------------------------------------------------------- chip
    function makeVoice() {
      return { freq: 0, pw: 0x800, ctrl: 0, ad: 0, sr: 0, acc: 0, lfsr: 0x7ffff8, env: 0, state: 'release', wrapped: false };
    }

    class SidChip {
      constructor(sampleRate) {
        this.sr = sampleRate;
        this.inc = CLOCK / sampleRate;
        this.v = [makeVoice(), makeVoice(), makeVoice()];
        this.cutoff = 0x400; this.res = 0; this.filtMask = 0; this.mode = LP; this.vol = 15;
        this.low = 0; this.band = 0; this.dc = 0;
      }

      setControl(i, ctrl) {
        const v = this.v[i];
        const was = v.ctrl & GATE, now = ctrl & GATE;
        if (now && !was) v.state = 'attack';
        if (!now && was) v.state = 'release';
        v.ctrl = ctrl;
        if (ctrl & TEST) { v.acc = 0; v.lfsr = 0x7ffff8; }
      }

      // Decay and release run on an exponential curve, as on the real chip.
      // The listed times cover the whole curve: 796 counter steps from 255 to 0.
      expStep(env, ms) {
        const div = env >= 93 ? 1 : env >= 54 ? 2 : env >= 26 ? 4 : env >= 14 ? 8 : env >= 6 ? 16 : 30;
        return 796 / ((ms * this.sr) / 1000) / div;
      }

      envelope(v) {
        if (v.state === 'attack') {
          v.env += 255 / ((ATTACK_MS[v.ad >> 4] * this.sr) / 1000);
          if (v.env >= 255) { v.env = 255; v.state = 'decay'; }
        } else if (v.state === 'decay') {
          const s = (v.sr >> 4) * 17;
          if (v.env > s) v.env = Math.max(s, v.env - this.expStep(v.env, DECAY_MS[v.ad & 15]));
        } else if (v.env > 0) {
          v.env = Math.max(0, v.env - this.expStep(v.env, DECAY_MS[v.sr & 15]));
        }
      }

      clock() {
        const vs = this.v;
        for (let i = 0; i < 3; i++) {
          const v = vs[i];
          v.wrapped = false;
          if (v.ctrl & TEST) continue;
          const prev = v.acc;
          v.acc += v.freq * this.inc;
          // The noise shift register clocks on each rising edge of accumulator bit 19.
          let rises = Math.floor((v.acc + 0x80000) / 0x100000) - Math.floor((prev + 0x80000) / 0x100000);
          if (rises > 16) rises = 16;
          for (let k = 0; k < rises; k++) {
            const bit = ((v.lfsr >> 22) ^ (v.lfsr >> 17)) & 1;
            v.lfsr = ((v.lfsr << 1) | bit) & 0x7fffff;
          }
          if (v.acc >= 0x1000000) { v.acc %= 0x1000000; v.wrapped = true; }
        }
        let filtered = 0, direct = 0;
        for (let i = 0; i < 3; i++) {
          const v = vs[i];
          const src = vs[(i + 2) % 3]; // voice 1 is modulated by voice 3, 2 by 1, 3 by 2
          if ((v.ctrl & SYNC) && src.wrapped) v.acc = 0;
          this.envelope(v);
          const w = v.ctrl & 0xf0;
          if (!w || (i === 2 && (this.mode & 0x80))) continue;
          const acc = Math.floor(v.acc);
          let out = 0xfff;
          if (w & TRI) {
            let msb = acc & 0x800000;
            if ((v.ctrl & RING) && (Math.floor(src.acc) & 0x800000)) msb ^= 0x800000;
            out &= ((msb ? ~acc : acc) >> 11) & 0xfff;
          }
          if (w & SAW) out &= acc >> 12;
          if (w & PULSE) out &= (acc >> 12) >= (v.pw & 0xfff) ? 0xfff : 0;
          if (w & NOISE) {
            const l = v.lfsr;
            out &= (((l >> 22) & 1) << 11) | (((l >> 20) & 1) << 10) | (((l >> 16) & 1) << 9) | (((l >> 13) & 1) << 8) |
              (((l >> 11) & 1) << 7) | (((l >> 7) & 1) << 6) | (((l >> 4) & 1) << 5) | (((l >> 2) & 1) << 4);
          }
          const s = ((out - 2048) / 2048) * (v.env / 255);
          if (this.filtMask & (1 << i)) filtered += s; else direct += s;
        }
        // State-variable filter, roughly following the 6581's cutoff range.
        const fc = Math.min(30 + this.cutoff * 5.8, this.sr * 0.2);
        const f = 2 * Math.sin((Math.PI * fc) / this.sr);
        const damp = 1.4 - this.res * 0.075;
        this.low += f * this.band;
        const high = filtered - this.low - damp * this.band;
        this.band += f * high;
        let fout = 0;
        if (this.mode & LP) fout += this.low;
        if (this.mode & BP) fout += this.band;
        if (this.mode & HP) fout += high;
        const mix = (direct + fout) * (this.vol / 15) * 0.22;
        // Gentle DC blocker, like the output capacitor.
        this.dc += (mix - this.dc) * 0.0005;
        return Math.max(-1, Math.min(1, mix - this.dc));
      }
    }

    // ---------------------------------------------------------------- notes
    const NAMES = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
    function note(name) {
      const m = /^([a-g])(#?)(\d)$/.exec(name);
      if (!m) throw new Error('bad note ' + name);
      return NAMES[m[1]] + (m[2] ? 1 : 0) + Number(m[3]) * 12;
    }
    function freqReg(n) {
      const hz = 440 * Math.pow(2, (n - 57) / 12);
      return Math.max(0, Math.min(0xffff, Math.round((hz * 16777216) / CLOCK)));
    }

    // ---------------------------------------------------------------- instruments
    // table: one step per 50Hz frame, the last step repeats.
    //   w = waveform bits, n = semitone offset, f = absolute frequency register.
    // arp: semitone offsets cycled every frame (the classic C64 "chord").
    // pw/pwSweep: pulse width and its per-frame sweep (bounces 0x100..0xF00).
    // vib: [delay frames, depth in semitones, period in frames]. slide: semitones per frame.
    // gate: frames before the gate is released automatically.
    const INST = {
      bass: { ad: 0x0a, sr: 0x9a, table: [{ w: PULSE, n: 12 }, { w: PULSE }], pw: 0x280, pwSweep: 0x18 },
      kick: {
        ad: 0x08, sr: 0x00, gate: 4, pw: 0x800,
        table: [{ w: NOISE, f: 0x3000 }, { w: PULSE, f: 0x0d00 }, { w: PULSE, f: 0x0900 }, { w: PULSE, f: 0x0600 }, { w: PULSE, f: 0x0480 }, { w: PULSE, f: 0x0300 }],
      },
      brass: { ad: 0x16, sr: 0xa9, table: [{ w: PULSE, n: 12 }, { w: PULSE }], pw: 0x600, pwSweep: 0x18, vib: [12, 0.2, 6] },
      hat: { ad: 0x00, sr: 0x00, gate: 1, table: [{ w: NOISE, f: 0xf800 }, { w: NOISE, f: 0xe000 }] },
      demoBass: { ad: 0x08, sr: 0x6a, table: [{ w: PULSE, n: 12 }, { w: SAW }], pw: 0x400 },
      demoLead: { ad: 0x0a, sr: 0xb9, table: [{ w: PULSE, n: 12 }, { w: PULSE, n: 7 }, { w: PULSE }], pw: 0x200, pwSweep: 0x50, vib: [6, 0.3, 4] },
      demoSaw: { ad: 0x0a, sr: 0xb9, table: [{ w: SAW, n: 12 }, { w: SAW }], vib: [6, 0.25, 4] },
      echo: { ad: 0x0a, sr: 0x59, table: [{ w: SAW }], vib: [6, 0.25, 4] },
      arpMin7: { ad: 0x03, sr: 0x86, table: [{ w: PULSE }], arp: [0, 3, 7, 10], pw: 0x300, pwSweep: 0x40 },
      arpMaj7: { ad: 0x03, sr: 0x86, table: [{ w: PULSE }], arp: [0, 4, 7, 11], pw: 0x300, pwSweep: 0x40 },
      snare: {
        ad: 0x00, sr: 0xf9, gate: 3, pw: 0x800,
        table: [{ w: NOISE, f: 0x4400 }, { w: PULSE, f: 0x1800 }, { w: NOISE, f: 0x2c00 }, { w: NOISE, f: 0x2600 }, { w: NOISE, f: 0x2200 }],
      },
      arpMin: { ad: 0x05, sr: 0x76, table: [{ w: PULSE }], arp: [0, 3, 7], pw: 0x500, pwSweep: 0x28 },
      arpMaj: { ad: 0x05, sr: 0x76, table: [{ w: PULSE }], arp: [0, 4, 7], pw: 0x500, pwSweep: 0x28 },
      lead: { ad: 0x18, sr: 0xa9, table: [{ w: PULSE, n: 12 }, { w: PULSE, n: 12 }, { w: PULSE }], pw: 0x380, pwSweep: 0x30, vib: [10, 0.22, 6] },
      lead2: { ad: 0x08, sr: 0xa8, table: [{ w: SAW, n: 12 }, { w: SAW }], vib: [8, 0.18, 5] },
      jingle: { ad: 0x05, sr: 0x99, table: [{ w: PULSE, n: 12 }, { w: PULSE }], arp: [0, 12], pw: 0x600, pwSweep: 0x40 },
      tri: { ad: 0x08, sr: 0xa8, table: [{ w: TRI }] },
      // Classical colours: a plucked, harpsichord-like pulse, a soft rolling
      // triangle for Alberti bass, a sustained string line and a flute with a
      // gentle vibrato.
      harpsi: { ad: 0x01, sr: 0x6a, pw: 0x180, table: [{ w: PULSE, n: 12 }, { w: PULSE }] },
      alberti: { ad: 0x02, sr: 0x68, gate: 3, table: [{ w: TRI }] },
      strings: { ad: 0x58, sr: 0xa9, pw: 0x700, pwSweep: 0x10, table: [{ w: PULSE }], vib: [14, 0.14, 7] },
      flute: { ad: 0x28, sr: 0xa9, table: [{ w: TRI }], vib: [10, 0.2, 6], glide: 2 },
      // the bonus stage's buzzing tune: a bright pulse with a quick, narrow wobble
      bee: { ad: 0x00, sr: 0x99, pw: 0x300, pwSweep: 0x48, table: [{ w: PULSE }], vib: [3, 0.12, 2] },
      pluck: { ad: 0x00, sr: 0x40, gate: 2, pw: 0x400, table: [{ w: PULSE }] },
      // Plain, nearly square pulse for the opening's long held notes: instant
      // attack, steady sustain, quick release; no filter, sweep or vibrato.
      hold: { ad: 0x00, sr: 0x91, pw: 0x888, table: [{ w: PULSE }] },
      // The funeral march: each note struck then fading (so repeated notes are
      // clear), a slow gentle vibrato, and a long ring at the end.
      dirge: { ad: 0x09, sr: 0x6a, pw: 0x800, table: [{ w: PULSE }], vib: [16, 0.12, 9] },
      toll: { ad: 0x0a, sr: 0x5a, table: [{ w: TRI }] },
      rock: { ad: 0x08, sr: 0x48, table: [{ w: TRI }] },

      // The shop's easy-going tune: a soft plucked bass, chords strummed as quick
      // seventh-chord arpeggios, and a mellow vibraphone-like lead.
      softBass: { ad: 0x08, sr: 0x48, pw: 0x500, table: [{ w: PULSE, n: 12 }, { w: TRI }] },
      comp7M: { ad: 0x02, sr: 0x46, gate: 5, pw: 0x600, pwSweep: 0x20, table: [{ w: PULSE }], arp: [0, 4, 7, 11] },
      comp7m: { ad: 0x02, sr: 0x46, gate: 5, pw: 0x600, pwSweep: 0x20, table: [{ w: PULSE }], arp: [0, 3, 7, 10] },
      comp7: { ad: 0x02, sr: 0x46, gate: 5, pw: 0x600, pwSweep: 0x20, table: [{ w: PULSE }], arp: [0, 4, 7, 10] },
      vibes: { ad: 0x06, sr: 0x59, pw: 0x800, table: [{ w: PULSE, n: 12 }, { w: TRI }], vib: [12, 0.12, 7] },

      // sound effects
      jump: { ad: 0x09, sr: 0x00, table: [{ w: PULSE }], pw: 0x300, slide: 0.9, gate: 6 },
      step: { ad: 0x01, sr: 0x00, table: [{ w: NOISE, f: 0x9000 }], gate: 1 },
      climb: { ad: 0x02, sr: 0x00, table: [{ w: PULSE }, { w: TRI }], pw: 0x400, gate: 1 },
      // down a ladder: a slide-whistle glide, retriggered each step at the pitch it had reached
      ladderSlide: { ad: 0x00, sr: 0xf0, table: [{ w: TRI }] },
      land: { ad: 0x03, sr: 0x00, table: [{ w: NOISE, f: 0x1800 }, { w: PULSE, f: 0x0600 }], pw: 0x800, gate: 2 },
      bolt: {
        ad: 0x00, sr: 0xa9, gate: 9, pw: 0x800,
        table: [{ w: PULSE }, { w: PULSE }, { w: PULSE, n: 4 }, { w: PULSE, n: 4 }, { w: PULSE, n: 7 }, { w: PULSE, n: 7 }, { w: PULSE, n: 12 }],
      },
      warn: { ad: 0x00, sr: 0xf0, gate: 9, pw: 0x800, table: [{ w: SAW }, { w: SAW }, { w: SAW }, { w: 0 }, { w: 0 }, { w: SAW }, { w: SAW }, { w: SAW }, { w: 0 }] },
      spark: { ad: 0x04, sr: 0x00, table: [{ w: NOISE }], slide: -1.2, gate: 1 },
      clank: { ad: 0x03, sr: 0x00, gate: 2, pw: 0x300, table: [{ w: NOISE, f: 0x5000 }, { w: PULSE }, { w: PULSE, n: -5 }] },
      // a bullet firing: a sharp crack of noise falling away, over a low thump
      shot: { ad: 0x08, sr: 0x00, gate: 2, pw: 0x800, table: [{ w: NOISE, f: 0xc000 }, { w: NOISE, f: 0x7000 }, { w: NOISE, f: 0x3800 }, { w: PULSE, f: 0x0500 }, { w: NOISE, f: 0x1c00 }, { w: NOISE, f: 0x1400 }, { w: NOISE, f: 0x0e00 }] },
      // a stretch of floor giving way: a low rumble of grit falling away
      crumble: {
        ad: 0x04, sr: 0x00, gate: 28,
        table: [0x2400, 0x2000, 0x1a00, 0x1600, 0x1300, 0x1000, 0x0d00, 0x0b00, 0x0900].map((f) => ({ w: NOISE, f })),
      },
      power: { ad: 0x05, sr: 0x99, gate: 22, pw: 0x400, pwSweep: 0x60, table: [{ w: PULSE }], arp: [0, 4, 7, 12], slide: 0.25 },
      // Death tumble, as measured: a converging two-octave "boing" per bounce, a
      // crash and a two-tone clang on each girder, a whistle that falls with height.
      boing: {
        ad: 0x00, sr: 0x60, gate: 20,
        table: [17152, 17152, 2144, 2144, 14432, 14432, 2544, 2544, 12128, 12128, 3032, 3032, 10176, 10176, 3608, 3608, 8576, 8576, 4288, 4288].map((f) => ({ w: SAW, f })),
      },
      crash: { ad: 0x1a, sr: 0x00, gate: 24, table: [{ w: NOISE, f: 8096 }] },
      clang: {
        ad: 0x00, sr: 0x60, gate: 24, pw: 0x800,
        table: [17152, 17152, 17152, 12832, 12832, 12832].map((f) => ({ w: PULSE, f })), loop: true,
      },
      whistle: { ad: 0x00, sr: 0x40, pw: 0x800, table: [{ w: PULSE }] },
      thud: { ad: 0x00, sr: 0x50, gate: 30, pw: 0x800, table: [...Array(14).fill({ w: PULSE, f: 2144 }), { w: PULSE, f: 1604 }] },
      slide: { ad: 0x00, sr: 0x90, table: [{ w: NOISE }], slide: -0.35 },
      twinkle: { ad: 0x00, sr: 0x99, gate: 30, table: [{ w: TRI }], arp: [0, 7, 12, 19, 24, 19, 12, 7] },
      // menu and game cues
      blip: { ad: 0x00, sr: 0x00, gate: 4, pw: 0x300, table: [{ w: PULSE }, { w: PULSE }, { w: PULSE, n: -5 }] },
      pauseOn: { ad: 0x00, sr: 0x00, gate: 8, pw: 0x600, table: [{ w: PULSE, n: 12 }, { w: PULSE, n: 12 }, { w: PULSE, n: 12 }, { w: PULSE, n: 7 }, { w: PULSE, n: 7 }, { w: PULSE, n: 7 }, { w: PULSE }] },
      pauseOff: { ad: 0x00, sr: 0x00, gate: 8, pw: 0x600, table: [{ w: PULSE }, { w: PULSE }, { w: PULSE }, { w: PULSE, n: 7 }, { w: PULSE, n: 7 }, { w: PULSE, n: 7 }, { w: PULSE, n: 12 }] },
      // an extra life: a soft rising chime, three quick notes on a triangle
      oneup: { ad: 0x00, sr: 0x48, gate: 12, table: [0, 0, 0, 4, 4, 4, 7, 7, 7, 12].map((n) => ({ w: TRI, n })) },
      // endless hazards taking the robot
      splash: { ad: 0x0a, sr: 0x00, gate: 26, table: [{ w: NOISE, f: 0x3000 }, { w: NOISE, f: 0x2400 }, { w: NOISE, f: 0x1a00 }, { w: NOISE, f: 0x1200 }, { w: NOISE, f: 0x0c00 }] },
      sucked: { ad: 0x00, sr: 0xa0, gate: 60, table: [{ w: TRI }], slide: -0.7, vib: [2, 1.2, 4] },
      zap: { ad: 0x00, sr: 0xa0, gate: 30, pw: 0x400, table: [{ w: NOISE, f: 0xc000 }, { w: PULSE }, { w: NOISE, f: 0xa000 }, { w: PULSE, n: 7 }], loop: true },
      cough: { ad: 0x02, sr: 0x00, gate: 40, table: [{ w: NOISE, f: 0x1600 }, { w: NOISE, f: 0x1600 }, { w: 0 }, { w: 0 }, { w: 0 }, { w: NOISE, f: 0x1300 }, { w: NOISE, f: 0x1300 }, { w: 0 }, { w: 0 }, { w: 0 }, { w: NOISE, f: 0x1000 }] },
      grab: { ad: 0x08, sr: 0x00, gate: 40, table: [{ w: SAW }], slide: -0.5, vib: [3, 0.6, 5] },
      die: {
        ad: 0x00, sr: 0xfa, gate: 48,
        table: [{ w: NOISE, n: 24 }, { w: NOISE, n: 12 }, { w: NOISE, n: 6 }, { w: SAW }], slide: -0.45, vib: [4, 0.8, 3],
      },
    };

    const SFX = {
      jump: { inst: 'jump', note: note('c4'), len: 12, voice: 1 },
      step: { inst: 'step', note: 0, len: 2, voice: 0 },
      climb: { inst: 'climb', note: note('g4'), len: 3, voice: 0 },
      ladderSlide: { inst: 'ladderSlide', note: 0, len: 4, voice: 0 },
      land: { inst: 'land', note: 0, len: 4, voice: 0 },
      bolt: { inst: 'bolt', note: note('c6'), len: 22, voice: 2 },
      warn: { inst: 'warn', note: note('a3'), len: 12, voice: 1 },
      spark: { inst: 'spark', note: note('c7'), len: 22, voice: 0 },
      die: { inst: 'die', note: note('c5'), len: 80, voice: 2 },
      dazed: { inst: 'thud', note: 0, len: 40, voice: 1 },
      boing: { inst: 'boing', note: 0, len: 26, voice: 0 },
      slide: { inst: 'slide', note: note('c7'), len: 60, voice: 2 },
      crash: { inst: 'crash', note: 0, len: 40, voice: 1 },
      clang: { inst: 'clang', note: 0, len: 30, voice: 2 },
      whistle: { inst: 'whistle', note: 0, len: 600, voice: 2 },
      clank: { inst: 'clank', note: note('g3'), len: 6, voice: 0 },
      power: { inst: 'power', note: note('c4'), len: 40, voice: 2 },
      shot: { inst: 'shot', note: 0, len: 18, voice: 2 },
      crumble: { inst: 'crumble', note: 0, len: 40, voice: 1 },
      back: { inst: 'blip', note: note('g4'), len: 8, voice: 0 },
      pauseOn: { inst: 'pauseOn', note: note('c4'), len: 12, voice: 2 },
      pauseOff: { inst: 'pauseOff', note: note('c4'), len: 12, voice: 2 },
      oneup: { inst: 'oneup', note: note('c6'), len: 24, voice: 2 },
      lastBolt: { inst: 'twinkle', note: note('c5'), len: 40, voice: 1 },
      splash: { inst: 'splash', note: 0, len: 40, voice: 1 },
      sucked: { inst: 'sucked', note: note('c6'), len: 80, voice: 1 },
      zap: { inst: 'zap', note: note('c5'), len: 40, voice: 1 },
      cough: { inst: 'cough', note: 0, len: 50, voice: 1 },
      grab: { inst: 'grab', note: note('c3'), len: 50, voice: 1 },
    };

    // ---------------------------------------------------------------- songs
    // Track tokens, one per row: "a4" new note, "a4:lead" new note + instrument,
    // "." hold, "-" release, "K"/"S" kick and snare.
    function parse(str) {
      return str.trim().split(/\s+/).map((t) => {
        if (t === '.') return null;
        if (t === '-') return { off: true };
        if (t === 'K') return { n: note('c3'), i: 'kick' };
        if (t === 'S') return { n: note('c3'), i: 'snare' };
        if (t === 'H') return { n: note('c3'), i: 'hat' };
        const [n, i] = t.split(':');
        return { n: note(n), i };
      });
    }

    // ---------------------------------------------------------------- title themes
    // A theme is a spec: eight chords, a bass style, an arpeggio rhythm and two
    // eight-bar melodies. From it come the main arrangement and its opening (the
    // theme's home chord built one slow note at a time: do... mi... so...).
    // Tune 0 is written by hand; every other tune number is generated from its seed.
    const PCS = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
    const nn = (n) => PCS[((n % 12) + 12) % 12] + Math.floor(n / 12);
    const pcOf = (name) => note(name + '0');

    const THEME0 = { // a bright fanfare in C major
      speed: 5, bass: 'drive', arps: 'pulse', leads: ['brass', 'lead2'],
      chords: [['c', 'M'], ['g', 'M'], ['a', 'm'], ['f', 'M'], ['c', 'M'], ['f', 'M'], ['g', 'M'], ['g', 'M']].map(([r, q]) => [pcOf(r), q]),
      melodyA: [
        'c5 . . e5 g5 . . . c6 . . . g5 . e5 .',
        'd5 . . g5 b5 . . . d6 . . . b5 . g5 .',
        'e5 . . a5 c6 . . . e6 . . . c6 . a5 .',
        'f5 . . a5 c6 . . . f6 . . . e6 . d6 .',
        'e6 . . . d6 . c6 . g5 . . . e5 . g5 .',
        'a5 . . . g5 . f5 . c6 . . . a5 . f5 .',
        'g5 . b5 . d6 . . . g6 . f6 . d6 . b5 .',
        'd6 . . . . . . . g5 . b5 . d6 . . -',
      ],
      melodyB: [
        'g5 . g5 . c6 . g5 . e5 . . . g5 . c6 .',
        'b5 . b5 . d6 . b5 . g5 . . . b5 . d6 .',
        'c6 . c6 . e6 . c6 . a5 . . . c6 . e6 .',
        'f6 . . . e6 . . . d6 . . . c6 . a5 .',
        'c6 . . . e6 . . . g6 . . . e6 . c6 .',
        'a5 . c6 . f6 . . . e6 . c6 . a5 . c6 .',
        'd6 . b5 . g5 . b5 . d6 . g6 . f6 . d6 .',
        'g6 . . . . . . . - . . . g5 . b5 .',
      ],
    };

    function mulberry(seed) {
      let a = seed >>> 0;
      return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    // Generate a theme. Chords come from familiar progressions in a minor or major
    // key; the melody follows the chords, repeats its first half's shape in its
    // second half, and ends each half on a held note.
    function themeSpec(index) {
      if (!index) return THEME0;
      const rnd = mulberry(Math.imul(index, 2654435761) ^ 0x51d1);
      const pick = (a) => a[Math.floor(rnd() * a.length)];
      // Mostly major keys and bright progressions; the odd heroic minor one.
      // every third tune takes its manner from classical music: Alberti bass,
      // flowing eighths and a turn to the dominant key in its second half
      const classical = index % 3 === 2;
      const minor = rnd() < 0.15 || (classical && mulberry(index * 7919)() < 0.25);
      const key = pick([0, 2, 4, 5, 7, 9, 10]);
      const scale = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
      const progs = minor
        ? [[0, 5, 6, 0], [0, 6, 5, 6], [0, 3, 6, 2], [5, 6, 0, 0]]
        : [[0, 3, 4, 0], [0, 4, 5, 3], [0, 3, 0, 4], [0, 5, 3, 4], [3, 4, 0, 0], [0, 2, 3, 4], [0, 4, 3, 4]];
      const degrees = [...pick(progs), ...pick(progs)];
      degrees[7] = 4; // end on the dominant, leading back round
      const chords = degrees.map((d) => {
        const root = (key + scale[d]) % 12;
        const third = (scale[(d + 2) % 7] - scale[d] + 12) % 12;
        const quality = minor && d === 4 ? 'M' : third === 3 ? 'm' : 'M'; // a major V in minor keys
        return [root, quality];
      });
      const tones = ([root, q]) => [root, root + (q === 'm' ? 3 : 4), root + 7].map((n) => n % 12);
      const inScale = (n) => scale.map((x) => (key + x) % 12).includes(((n % 12) + 12) % 12);

      // Fanfare rhythms: dotted figures and strong downbeats.
      const RHYTHMS = ['x..xx...x...x...', 'x..x..x.x...x.x.', 'x...x.x.x.......', 'x..xx.x.x...x...', 'x.x.x...x..x..x.', 'x...x..xx...x...'];
      const CADENCES = ['x.......x......-', 'x..x..x.x......-', 'x.x.x..........-'];

      function melody(lo, hi, rhythm, cadence) {
        let prev = lo + 7;
        const near = (pcs, from, maxJump) => {
          const c = [];
          for (let n = lo; n <= hi; n++) if (pcs.includes(n % 12) && Math.abs(n - from) <= maxJump) c.push(n);
          return c.length ? pick(c) : from;
        };
        const stepFrom = (from) => {
          const dir = rnd() < 0.5 ? -1 : 1;
          for (let k = 1; k <= 2; k++) { const n = from + dir * k; if (n >= lo && n <= hi && inScale(n)) return n; }
          return from;
        };
        const bars = [];
        const shapes = [];
        for (let b = 0; b < 8; b++) {
          const pattern = b % 4 === 3 ? cadence : rhythm;
          const t = tones(chords[b]);
          const out = [];
          for (let r = 0; r < 16; r++) {
            const c = pattern[r];
            if (c === '.') { out.push('.'); continue; }
            if (c === '-') { out.push('-'); continue; }
            let n;
            if (b >= 4 && shapes[b - 4] && shapes[b - 4][r] !== undefined) {
              // the second half echoes the first half's shape over the new chords
              n = chords[b][0] + shapes[b - 4][r];
              while (n < lo) n += 12;
              while (n > hi) n -= 12;
              if (!inScale(n) && !t.includes(n % 12)) n += 1;
            } else if (r % 8 === 0 || rnd() < 0.6) {
              // strong beats leap up to a chord tone more often than down: it climbs
              const up = [];
              for (let m = prev; m <= Math.min(hi, prev + 9); m++) if (t.includes(m % 12)) up.push(m);
              n = r % 8 === 0 && up.length > 1 && rnd() < 0.65 ? pick(up.slice(1)) : near(t, prev, r % 8 === 0 ? 7 : 5);
            } else n = stepFrom(prev);
            if (b % 4 === 3 && r >= 8) n = near(t, prev, 5); // cadences land on chord tones
            (shapes[b] = shapes[b] || [])[r] = n - chords[b][0];
            prev = n;
            out.push(nn(n));
          }
          bars.push(out.join(' '));
        }
        return bars;
      }

      // the classical tunes flow in even eighths, with the odd dotted figure
      const FLOWING = ['x.x.x.x.x.x.x...', 'x...x.x.x.x.x...', 'x..xx.x.x.x.x...', 'x.x.x...x.x.x.x.'];
      const R = classical ? FLOWING : RHYTHMS;
      const ra = pick(R);
      let rb = pick(R);
      if (rb === ra) rb = R[(R.indexOf(ra) + 1) % R.length];
      if (classical) {
        return {
          style: 'classical', speed: 6, bass: 'alberti', arps: 'strings', leads: ['harpsi', 'flute'], lift: 7,
          chords,
          melodyA: melody(60, 79, ra, pick(CADENCES)),
          melodyB: melody(62, 81, rb, pick(CADENCES)),
        };
      }
      return {
        speed: pick([5, 5, 6]),
        bass: pick(['bounce', 'drive', 'drive']),
        arps: pick(['syncop', 'pulse', 'pulse']),
        leads: rnd() < 0.6 ? ['brass', 'lead2'] : ['lead', 'brass'],
        chords,
        melodyA: melody(60, 79, ra, pick(CADENCES)),
        melodyB: melody(64, 84, rb, pick(CADENCES)),
      };
    }

    function buildMain(spec) {
      const bassBar = ([root, q]) => {
        const r2 = nn(24 + root), r3 = nn(36 + root), f2 = nn(31 + root);
        if (spec.bass === 'alberti') {
          // the broken chord of the classical keyboard: low, high, middle, high
          const lo = 36 + root, mid = lo + (q === 'm' ? 3 : 4), hi = lo + 7;
          const figure = [lo, hi, mid, hi].map(nn);
          return [0, 1, 2, 3].map((k) => figure.map((n, j) => (k === 0 && j === 0 ? n + ':alberti' : n)).join(' ')).join(' ');
        }
        if (spec.bass === 'drive') return `K ${r2}:bass ${r2} ${r2} S ${r2}:bass ${r2} ${r2} K ${r2}:bass ${r2} ${r2} S ${r2}:bass ${r3} ${r2}`;
        if (spec.bass === 'walk') return `K . ${r2}:bass . S . ${f2}:bass . K . ${r3}:bass . S . ${f2}:bass ${r2}`;
        return `K . ${r2}:bass ${r3} S . ${r2}:bass ${r3} K . ${r2}:bass ${r3} S . ${r3}:bass ${r2}`;
      };
      const arpBar = ([root, q]) => {
        const c = nn((root >= 7 ? 36 : 48) + root) + ':' + (q === 'm' ? 'arpMin' : 'arpMaj');
        if (spec.arps === 'strings') {
          // a sustained line: the chord's root, then its third, half a bar each
          const r4 = 48 + root, t4 = r4 + (q === 'm' ? 3 : 4);
          return `${nn(r4)}:strings . . . . . . . ${nn(t4)} . . . . . . .`;
        }
        if (spec.arps === 'pulse') return `${c} . . . ${c} . . . ${c} . . . ${c} . . .`;
        if (spec.arps === 'held') return `${c} . . . . . . . . . . . . . . -`;
        return `${c} . . . . . ${c} . . . - . ${c} . . -`;
      };
      const lead = (bars, inst) => bars.map((bar, i) => (i === 0 ? bar.replace(/^(\S+)/, '$1:' + inst) : bar));
      // The opening leads straight in: the tune starts on the downbeat, over the
      // chord the opening built, on the high "do" just above its last note.
      const melodyA = spec.melodyA.slice();
      melodyA[0] = melodyA[0].replace(/^\S+/, nn(homeChord(spec)[0] + 12));
      if (spec.style === 'classical') {
        // the second half turns to the dominant key, a fifth up, as classical
        // pieces do, and the tune comes home again at the top
        const up = spec.lift;
        const lifted = spec.chords.map(([r, q]) => [(r + up) % 12, q]);
        const shift = (bar) => bar.replace(/([a-g]#?)(\d)/g, (m) => nn(note(m) + up));
        return {
          speed: spec.speed, loopRow: 0,
          tracks: [
            parse([...spec.chords, ...lifted].map(bassBar).join(' ')),
            parse([...spec.chords, ...lifted].map(arpBar).join(' ')),
            parse([...lead(melodyA, spec.leads[0]), ...lead(spec.melodyB.map(shift), spec.leads[1])].join(' ')),
          ],
          filter: { mask: 0, cutoff: 0x400, res: 0, mode: LP },
        };
      }
      const groove = [...spec.chords, ...spec.chords];
      return {
        speed: spec.speed, loopRow: 0,
        tracks: [
          parse(groove.map(bassBar).join(' ')),
          parse(groove.map(arpBar).join(' ')),
          parse([...lead(melodyA, spec.leads[0]), ...lead(spec.melodyB, spec.leads[1])].join(' ')),
        ],
        filter: { mask: 1, cutoff: 0x2a0, res: 11, mode: LP, wobble: 0x120 },
      };
    }

    // The opening, in the old cartridge style: a beat of quiet, then the theme's
    // home chord built one long note at a time, about a second apart (root, third,
    // fifth: do... mi... so...), each held under the next. The full chord rings
    // right up to the downbeat, where the upbeat theme takes over without a gap.
    const INTRO = { rest: 4, gap: 9, ring: 13 }; // rows of 0.12 s
    function homeChord(spec) {
      const [root, q] = spec.chords[0];
      const base = (root >= 8 ? 36 : 48) + root;
      return [base, base + (q === 'm' ? 3 : 4), base + 7];
    }
    function buildIntro(spec) {
      const length = INTRO.rest + 2 * INTRO.gap + INTRO.ring;
      const tracks = homeChord(spec).map((n, k) => {
        const start = INTRO.rest + k * INTRO.gap;
        return parse(['- '.repeat(start).trim(), nn(n) + ':hold', '. '.repeat(length - start - 1).trim()].join(' '));
      });
      return { speed: 6, next: 'main', tracks, filter: { mask: 0, cutoff: 0x400, res: 0, mode: LP } };
    }

    function makeTheme(index) {
      const spec = themeSpec(index);
      return { spec, intro: buildIntro(spec), main: buildMain(spec) };
    }

    // The demo scene's own tune, in the manner of 1980s C64 demo music: fast, in
    // E minor, a pumping octave bass with the drums and hi-hats on the same voice
    // under a sweeping filter, seventh-chord arpeggios, a vibrato lead and, in the
    // second half, an echo of the lead on the arpeggio voice.
    function demoSong() {
      const chords = [['e', 'm'], ['c', 'M'], ['d', 'M'], ['b', 'm'], ['e', 'm'], ['c', 'M'], ['a', 'm'], ['b', 'M']];
      const bassBar = ([r]) => `K ${r}2:demoBass H ${r}3:demoBass S ${r}2:demoBass H ${r}3:demoBass K ${r}2:demoBass H ${r}2:demoBass S ${r}3:demoBass H ${r}2:demoBass`;
      const arpBar = ([r, q]) => {
        const c = (r === 'b' || r === 'a' ? r + '3' : r + '4') + ':' + (q === 'm' ? 'arpMin7' : 'arpMaj7');
        return `${c} . . ${c} . . ${c} . . . ${c} . . ${c} . .`;
      };
      const melodyA = [
        'e5 . . . g5 . b5 . a5 g5 f#5 . e5 . d5 .',
        'e5 . . . . . c5 . e5 . g5 . c6 . b5 .',
        'a5 . . . f#5 . d5 . f#5 . a5 . d6 . c6 .',
        'b5 . . . . . f#5 . d5 . f#5 . b5 . a5 .',
        'g5 . . . e5 . b4 . e5 . g5 . b5 . e6 .',
        'd6 . c6 . b5 . c6 . g5 . e5 . c5 . e5 .',
        'a5 . . . c6 . a5 . e5 . a5 . c6 . e6 .',
        'd#6 . . . . . b5 . f#5 . d#5 . b4 . . -',
      ];
      const melodyB = [
        'b5 . a5 b5 . . g5 . e5 . g5 . a5 . b5 .',
        'c6 . b5 c6 . . g5 . e5 . c5 . e5 . g5 .',
        'd6 . c6 d6 . . a5 . f#5 . d5 . f#5 . a5 .',
        'f#6 . . . d6 . b5 . f#5 . . . b5 . . .',
        'e6 . d6 e6 . . b5 . g5 . e5 . g5 . b5 .',
        'e6 . d6 c6 . . g5 . e5 . g5 . c6 . e6 .',
        'c6 . b5 a5 . . e5 . c5 . e5 . a5 . c6 .',
        'b5 . . . a5 . . . f#5 . . . d#5 . . -',
      ];
      const tag = (bars, inst) => bars.map((bar, i) => (i === 0 ? bar.replace(/^(\S+)/, '$1:' + inst) : bar));
      const rest = '- . . . . . . . . . . . . . . .';
      // the echo: part B again, three rows late, quieter, on the arpeggio voice
      const b = tag(melodyB, 'echo').join(' ').split(' ');
      const echo = ['-', '.', '.', ...b.slice(0, b.length - 3)].join(' ');
      const intro = [chords[0], chords[0]];
      return {
        speed: 3, loopRow: 32,
        tracks: [
          parse([...intro, ...chords, ...chords].map(bassBar).join(' ')),
          parse([rest, rest, ...chords.map(arpBar)].join(' ') + ' ' + echo),
          parse([rest, rest, ...tag(melodyA, 'demoLead'), ...tag(melodyB, 'demoSaw')].join(' ')),
        ],
        filter: { mask: 1, cutoff: 0x200, res: 10, mode: LP, wobble: 0x1c0 },
      };
    }

    // While the robot lies dazed with stars over its head, and on while it is put
    // back together: the opening of Chopin's funeral march (public domain, in its
    // own key, B flat minor), slow and plain. Each part keeps to its own register
    // so the tune stays clear: the melody alone on a hollow square tone, a round
    // low toll on the half bars, and the march's dark rocking between F and G flat.
    const DEATH = { speed: 7 }; // frames (50Hz) per sixteenth: about 0.14 s
    function deathSong() {
      // in sixteenths: 4 | 3 1 4 | 3 1 3 1 3 1 8, then it rings out
      const tune = [['a#4', 4], ['a#4', 3], ['a#4', 1], ['a#4', 4], ['c#5', 3], ['c5', 1], ['c5', 3], ['a#4', 1], ['a#4', 3], ['a4', 1], ['a#4', 8]];
      const melody = tune.map(([n, len], i) => [n + (i === 0 ? ':dirge' : ''), ...Array(len - 1).fill('.')].join(' ')).join(' ') + ' -';
      const toll = 'a#2:toll . . . . . . . f2 . . . . . . . a#2 . . . . . . . a#2 . . . . . . . -';
      const rock = 'f3:rock . . . f#3 . . . f3 . . . f#3 . . . f3 . . . f#3 . . . f3 . . . . . . . -';
      return { speed: DEATH.speed, tracks: [parse(toll), parse(melody), parse(rock)], filter: { mask: 0, cutoff: 0x400, res: 0, mode: LP } };
    }

    // The bonus stage: Rimsky-Korsakov's Flight of the Bumblebee (1900, public
    // domain), its famous buzzing chromatic run, at a gallop: the bee on a bright
    // pulse, plucked bass on the beats, chords between.
    function bumblebeeSong() {
      const run = [
        'e6:bee d#6 d6 c#6 d6 c#6 c6 b5 c6 b5 a#5 a5 g#5 g5 f#5 f5',
        'e5 f5 e5 d#5 d5 c#5 c5 b4 c5 c#5 d5 d#5 e5 f5 e5 d#5',
        'e5 f5 e5 d#5 d5 c#5 c5 b4 c5 c#5 d5 d#5 e5 f5 e5 d#5',
        'e5 f5 e5 d#5 e5 f5 e5 d#5 e5 f5 f#5 g5 g#5 a5 a#5 b5',
        'e6 d#6 d6 c#6 d6 c#6 c6 b5 c6 b5 a#5 a5 g#5 g5 f#5 f5',
        'e5 f5 e5 d#5 d5 c#5 c5 b4 c5 c#5 d5 d#5 e5 f5 e5 d#5',
        'a5 g#5 g5 f#5 g5 f#5 f5 e5 f5 e5 d#5 d5 c#5 c5 b4 a#4',
        'a4 . . . e5 . . . a5 . . . . . . -',
      ];
      const bass = [
        'a2:pluck . . . e2 . . . a2 . . . e2 . . .',
        'a2 . . . e2 . . . a2 . . . e2 . . .',
        'a2 . . . e2 . . . a2 . . . e2 . . .',
        'e2 . . . g#2 . . . b2 . . . e3 . . .',
        'a2 . . . e2 . . . a2 . . . e2 . . .',
        'a2 . . . e2 . . . a2 . . . e2 . . .',
        'd3 . . . a2 . . . e3 . . . e2 . . .',
        'a2 . . . e2 . . . a2 . . . . . . -',
      ];
      const chord = (c) => `${c} . . . ${c} . . . ${c} . . . ${c} . . .`;
      const chords = [chord('a3:arpMin'), chord('a3:arpMin'), chord('a3:arpMin'), chord('e3:arpMaj'), chord('a3:arpMin'), chord('a3:arpMin'),
        'd3:arpMin . . . d3:arpMin . . . e3:arpMaj . . . e3:arpMaj . . .', 'a3:arpMin . . . e3:arpMaj . . . a3:arpMin . . . . . . -'];
      return {
        speed: 3, loopRow: 0,
        tracks: [parse(bass.join(' ')), parse(chords.join(' ')), parse(run.join(' '))],
        filter: { mask: 0, cutoff: 0x400, res: 0, mode: LP },
      };
    }

    // The Bolt Store's tune: a relaxed bossa in C, sixteen bars round and round.
    function shopSong() {
      const CH = [ // root, chord colour: A section then B
        ['c', '7M'], ['a', '7m'], ['d', '7m'], ['g', '7'], ['e', '7m'], ['a', '7'], ['d', '7m'], ['g', '7'],
        ['f', '7M'], ['f', '7m'], ['e', '7m'], ['a', '7'], ['d', '7m'], ['g', '7'], ['c', '7M'], ['g', '7'],
      ];
      const fifth = (r) => PCS[(PCS.indexOf(r) + 7) % 12];
      const low = (r) => r + (PCS.indexOf(r) >= 7 ? '2' : '3');
      const lowFifth = (r) => { const f = fifth(r); return f + (PCS.indexOf(f) >= 7 ? '2' : '3'); };
      // bossa bass: the root, then the fifth across the bar, a hat ticking between
      const bass = CH.map(([r]) => `${low(r)}:softBass . . . H . ${lowFifth(r)}:softBass . ${lowFifth(r)}:softBass . . . H . ${low(r)}:softBass .`);
      const comp = CH.map(([r, q]) => {
        const c = r + (PCS.indexOf(r) >= 7 ? '3' : '4') + ':comp' + q;
        return `${c} . . ${c} . . ${c} . . . ${c} . ${c} . . -`;
      });
      const melody = [
        'e5:vibes . g5 . b5 . . a5 . . g5 . . . - .',
        'c6 . . b5 . a5 . . e5 . . . - . . .',
        'f5 . a5 . c6 . . b5 . . a5 . . . f5 .',
        'g5 . . . . . - . b4 . d5 . f5 . a5 .',
        'g5 . . e5 . . d5 . e5 . . . - . b4 .',
        'c#5 . e5 . g5 . . a5 . . c#6 . . . - .',
        'd6 . . c6 . . a5 . f5 . . . a5 . c6 .',
        'b5 . . . a5 . g5 . f5 . . d5 . . - .',
        'a5 . . c6 . . e6 . . . c6 . a5 . . .',
        'g#5 . . c6 . . d#6 . . . c6 . g#5 . . .',
        'g5 . . b5 . . d6 . . . b5 . g5 . e5 .',
        'e5 . g5 . a5 . c#6 . . . e6 . . . - .',
        'f6 . . e6 . . d6 . c6 . . a5 . . . .',
        'b5 . . a5 . . g5 . f5 . . d5 . . - .',
        'e5 . . . g5 . . . c6 . . . . . . .',
        '. . . . - . . . g5 . a5 . b5 . d6 .',
      ];
      return {
        speed: 6, loopRow: 0,
        tracks: [parse(bass.join(' ')), parse(comp.join(' ')), parse(melody.join(' '))],
        filter: { mask: 1, cutoff: 0x480, res: 4, mode: LP },
      };
    }

    const theme0 = makeTheme(0);
    const SONGS = {
      title: { ...theme0.intro, next: 'titleMain' },
      titleMain: theme0.main,
      demo: demoSong(),
      death: deathSong(),
      bumblebee: bumblebeeSong(),
      shop: shopSong(),
      start: {
        speed: 4,
        tracks: [
          parse('c3:bass . g2 . c3 . . . . . . . . . . -'),
          parse('e4:jingle . g4 . e4 . g4 . c5 . . . . . . -'),
          parse('c5:jingle . e5 . g5 . c6 . . . e6 . c6 . . -'),
        ],
        filter: { mask: 1, cutoff: 0x300, res: 8, mode: LP },
      },
      clear: {
        speed: 4,
        tracks: [
          parse('c3:bass . . . f3 . . . g3 . . . c3 . . . . . . -'),
          parse('e4:arpMaj . . . f4 . . . g4 . . . c5 . . . . . . -'),
          parse('g5:jingle a5 b5 c6 . . a5 . b5 . d6 . c6 . . . . . . -'),
        ],
        filter: { mask: 1, cutoff: 0x300, res: 8, mode: LP },
      },
      over: {
        speed: 9,
        tracks: [
          parse('c3:bass . b2 . a#2 . a2 . . . . -'),
          parse('e4:tri . d#4 . d4 . c#4 . . . . -'),
          parse('g4:lead . f#4 . f4 . e4 . . . . -'),
        ],
        filter: { mask: 1, cutoff: 0x200, res: 12, mode: LP },
      },
    };

    // ---------------------------------------------------------------- driver
    class Engine {
      constructor(sampleRate) {
        this.chip = new SidChip(sampleRate);
        // Sound effects play on a second chip of their own, so the music never
        // drops out under them (a C64 would steal a music voice; this one doesn't).
        this.fxChip = new SidChip(sampleRate);
        this.fxChip.filtMask = 0;
        this.samplesPerFrame = sampleRate / FRAME_HZ;
        this.countdown = 0;
        this.music = [0, 1, 2].map(() => ({ inst: null, n: 0, frame: 0, gate: false, retrig: false, pw: 0x800, pwDir: 1 }));
        this.sfx = [null, null, null];
        this.song = null;
        this.musicGain = 1;
        this.finishTheme = false;
        this.replayRate = 1;
        this.muted = false;
        this.paused = false;
        this.frameCount = 0;
      }

      command(m) {
        if (m.cmd === 'song') this.playSong(m.name);
        else if (m.cmd === 'theme') this.playTheme(m.index);
        else if (m.cmd === 'finishTheme') {
          this.finishTheme = !!m.value;
          if (!this.finishTheme) {
            if (!this.song && this.musicGain === 0) this.playSong('main');
            this.musicGain = 1;
          }
        }
        else if (m.cmd === 'stop') this.stopSong();
        else if (m.cmd === 'sfx') this.playSfx(m.name, m.note, m.opts);
        else if (m.cmd === 'silence') this.sfx = [null, null, null];
        else if (m.cmd === 'mute') this.muted = !!m.value;
        else if (m.cmd === 'replayRate') this.replayRate = m.value;
        else if (m.cmd === 'pause') this.paused = !!m.value;
      }

      playTheme(index) {
        const t = makeTheme(index);
        this.custom = { intro: t.intro, main: t.main };
        this.playSong('intro');
      }

      playSong(name) {
        const s = (this.custom && this.custom[name]) || SONGS[name];
        if (!s) return;
        this.musicGain = 1;
        this.song = { def: s, row: 0, tick: 0, filter: s.filter };
        for (const ch of this.music) { ch.inst = null; ch.gate = false; }
        const f = s.filter;
        this.chip.filtMask = f.mask; this.chip.res = f.res; this.chip.mode = f.mode; this.chip.cutoff = f.cutoff;
      }

      stopSong() {
        this.song = null;
        for (const ch of this.music) ch.gate = false;
      }

      // opts: { freq: absolute start frequency register, fslide: change per frame }
      playSfx(name, n, opts) {
        const d = SFX[name];
        if (!d) return;
        const inst = INST[d.inst];
        this.sfx[d.voice] = {
          inst, n: n === undefined ? d.note : n, frame: 0, len: (opts && opts.len) || d.len, gate: true, retrig: true, pw: inst.pw || 0x800, pwDir: 1,
          freq: opts && opts.freq, fslide: opts && opts.fslide,
        };
      }

      triggerNote(ch, tok) {
        if (tok.off) { ch.gate = false; return; }
        const prev = ch.n, sounding = ch.gate && ch.inst;
        if (tok.i) ch.inst = INST[tok.i];
        if (!ch.inst) return;
        // a gliding instrument slides from the note still sounding (legato: no new attack)
        const glide = ch.inst.glide && sounding && !tok.i;
        ch.from = glide ? prev : undefined;
        ch.n = tok.n; ch.frame = 0; ch.gate = true; ch.retrig = !glide;
        if (tok.i || ch.inst.pwSweep === undefined) ch.pw = ch.inst.pw || 0x800;
      }

      runChannel(i, ch, chip = this.chip) {
        const v = chip.v[i];
        const I = ch.inst;
        if (!I) { chip.setControl(i, v.ctrl & ~GATE); return; }
        const step = I.table[I.loop ? ch.frame % I.table.length : Math.min(ch.frame, I.table.length - 1)];
        let n = ch.n + (step.n || 0);
        if (I.arp) n += I.arp[ch.frame % I.arp.length];
        if (I.slide) n += I.slide * ch.frame;
        if (I.glide && ch.from !== undefined && ch.frame < I.glide) n += (ch.from - ch.n) * (1 - ch.frame / I.glide);
        if (I.vib && ch.frame > I.vib[0]) n += Math.sin(((ch.frame - I.vib[0]) * 2 * Math.PI) / I.vib[2]) * I.vib[1];
        v.freq = step.f !== undefined ? step.f
          : ch.freq !== undefined ? Math.max(0, Math.min(0xffff, Math.round(ch.freq + (ch.fslide || 0) * ch.frame)))
          : freqReg(n);
        if (I.pwSweep) {
          ch.pw += I.pwSweep * ch.pwDir;
          if (ch.pw > 0xf00 || ch.pw < 0x100) { ch.pwDir = -ch.pwDir; ch.pw = Math.max(0x100, Math.min(0xf00, ch.pw)); }
        }
        v.pw = ch.pw;
        v.ad = I.ad; v.sr = I.sr;
        const gate = ch.gate && !(I.gate && ch.frame >= I.gate);
        if (ch.retrig) { chip.setControl(i, step.w); ch.retrig = false; }
        chip.setControl(i, step.w | (gate ? GATE : 0));
        ch.frame++;
      }

      tickMusic() {
        const s = this.song;
        if (s) {
          const tracks = s.def.tracks;
          const len = tracks[0].length;
          const { speed } = s.def;
          const finishTheme = this.finishTheme && s.def === this.custom?.main;
          if (finishTheme) {
            const framesLeft = (len - s.row) * speed + (s.tick === 0 ? 0 : speed - s.tick);
            this.musicGain = Math.min(1, framesLeft / (2 * FRAME_HZ));
          }
          if (s.tick === 0) {
            if (s.row >= len) {
              if (s.def.loopRow !== undefined && !finishTheme) s.row = s.def.loopRow;
              else if (s.def.next) { this.playSong(s.def.next); return this.tickMusic(); }
              else { this.stopSong(); }
            }
            if (this.song) {
              for (let i = 0; i < 3; i++) {
                const tok = tracks[i][s.row];
                if (tok) this.triggerNote(this.music[i], tok);
              }
              s.row++;
            }
          }
          if (this.song) {
            s.tick = (s.tick + 1) % s.def.speed;
            const f = s.filter;
            this.chip.cutoff = f.cutoff + (f.wobble ? Math.round(Math.sin(this.frameCount / 23) * f.wobble) : 0);
          }
        }
        for (let i = 0; i < 3; i++) this.runChannel(i, this.music[i]);
      }

      tick() {
        this.frameCount++;
        const rate = this.song?.def === SONGS.death ? this.replayRate : 1;
        for (let i = 0; i < rate; i++) this.tickMusic();
        for (let i = 0; i < 3; i++) {
          const fx = this.sfx[i];
          if (fx) {
            this.runChannel(i, fx, this.fxChip);
            if (fx.frame >= fx.len) this.sfx[i] = null;
          } else {
            this.fxChip.setControl(i, this.fxChip.v[i].ctrl & ~GATE);
          }
        }
        this.chip.vol = this.fxChip.vol = this.muted ? 0 : 15;
      }

      render(out) {
        if (this.paused) { out.fill(0); return; }
        for (let k = 0; k < out.length; k++) {
          if (this.countdown <= 0) { this.tick(); this.countdown += this.samplesPerFrame; }
          this.countdown--;
          out[k] = Math.max(-1, Math.min(1, this.chip.clock() * MUSIC_VOLUME * this.musicGain + this.fxChip.clock()));
        }
      }
    }

    return { CLOCK, SidChip, Engine, SONGS, SFX, INST, note, freqReg, makeTheme, themeSpec, TRI, SAW, PULSE, NOISE };
  }

  // ---------------------------------------------------------------- browser glue
  class SidAudio {
    constructor() { this.ctx = null; this.node = null; this.port = null; this.muted = false; this.paused = false; this.pending = []; }

    // Must be called from inside a key, click or tap handler: browsers only allow
    // sound to start from a user gesture, and iPhones/iPads only on a finished tap.
    init() {
      if (this.ctx) { this.unlock(); return; }
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      // iOS 16.4+: play through the speaker even when the ring/silent switch is on.
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* not supported */ }
      this.ctx = new AC();
      this.unlock();
      this.connect();
    }

    unlock() {
      const ctx = this.ctx;
      if (!ctx) return;
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      // Playing a short silent buffer inside the gesture is what unlocks older iOS.
      try {
        const b = ctx.createBufferSource();
        b.buffer = ctx.createBuffer(1, 1, 22050);
        b.connect(ctx.destination);
        b.start(0);
      } catch (e) { /* ignore */ }
    }

    get running() { return !!(this.ctx && this.ctx.state === 'running' && this.port); }

    get themeTime() {
      if (!this.ctx) return null;
      if (this.themeStartedAt === undefined) return 0;
      return Math.max(0, this.ctx.currentTime - this.themeStartedAt);
    }

    async connect() {
      try {
        if (!this.ctx.audioWorklet) throw new Error('no AudioWorklet');
        const code = `const M=(${sidModule.toString()})();
          class SidProcessor extends AudioWorkletProcessor{
            constructor(){super();this.e=new M.Engine(sampleRate);this.port.onmessage=(ev)=>this.e.command(ev.data);}
            process(_i,outputs){const o=outputs[0];this.e.render(o[0]);for(let c=1;c<o.length;c++)o[c].set(o[0]);return true;}
          }
          registerProcessor('sid',SidProcessor);`;
        const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
        // Some sandboxed pages never settle this promise, so give up after 2 seconds.
        await Promise.race([
          this.ctx.audioWorklet.addModule(url),
          new Promise((_, reject) => setTimeout(() => reject(new Error('worklet timeout')), 2000)),
        ]);
        this.node = new AudioWorkletNode(this.ctx, 'sid', { outputChannelCount: [1] });
        this.port = this.node.port;
      } catch (err) {
        // Fallback: run the same engine on the main thread.
        const engine = new (sidModule().Engine)(this.ctx.sampleRate);
        this.node = this.ctx.createScriptProcessor(2048, 0, 1);
        this.node.onaudioprocess = (e) => engine.render(e.outputBuffer.getChannelData(0));
        this.port = { postMessage: (m) => engine.command(m) };
      }
      this.node.connect(this.ctx.destination);
      if (this.muted) this.port.postMessage({ cmd: 'mute', value: true });
      for (const m of this.pending) {
        if (m.cmd === 'theme') this.themeStartedAt = this.ctx.currentTime;
        this.port.postMessage(m);
      }
      if (this.paused) this.port.postMessage({ cmd: 'pause', value: true });
      if (this.replayRate) this.port.postMessage({ cmd: 'replayRate', value: this.replayRate });
      if (this.finishTheme) this.port.postMessage({ cmd: 'finishTheme', value: true });
      this.pending = [];
    }

    send(m) {
      if (this.hush && m.cmd !== 'mute') return; // fast-forwarding a saved run: silence
      if (this.port) this.port.postMessage(m);
      else if (m.cmd !== 'sfx' && m.cmd !== 'silence') { this.pending = this.pending.filter((p) => p.cmd === 'mute'); this.pending.push(m); }
    }
    song(name) { this.send({ cmd: 'song', name }); }
    theme(index) {
      this.themeStartedAt = this.port ? this.ctx.currentTime : undefined;
      this.send({ cmd: 'theme', index });
    }
    setThemeEnding(value) {
      this.finishTheme = value;
      if (this.port) this.port.postMessage({ cmd: 'finishTheme', value });
    }
    stop() { this.send({ cmd: 'stop' }); }
    sfx(name, note, opts) { this.send({ cmd: 'sfx', name, note, opts }); }
    silence() { this.send({ cmd: 'silence' }); }
    setReplayRate(value) {
      if (value === this.replayRate) return;
      this.replayRate = value;
      if (this.port) this.port.postMessage({ cmd: 'replayRate', value });
    }
    setPaused(value) {
      this.paused = value;
      if (this.port) this.port.postMessage({ cmd: 'pause', value });
    }
    toggleMute() { this.muted = !this.muted; this.send({ cmd: 'mute', value: this.muted }); }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { sidModule };
  else { root.sidModule = sidModule; root.SidAudio = SidAudio; }
})(typeof window !== 'undefined' ? window : globalThis);

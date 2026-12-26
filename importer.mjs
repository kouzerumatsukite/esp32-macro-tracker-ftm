// FamiTracker modules (.ftm, .0cc, .dnm: 2A03, VRC6 and MMC5) as ESP32 Macro Tracker projects. See docs/conversion.md.
// One file without imports: a library for Node and pages, and by itself a Web Worker, which is how the tracker runs it.
//
// The module is played the way FamiTracker's driver does, one tick at a time: periods, instrument sequences,
// slides, vibrato, fine pitch, delays and cuts. Each event starts a macro that holds what the channel does from
// there on, so rows, notes and the volume column stay where they were written. Pitch keeps the chip's own tuning.
// PWM has no triangle or saw: the triangle becomes a square, the saw a narrow pulse, about as loud as they were.
// DPCM samples are decoded and followed tick by tick: their strongest pitch becomes a pulse, the rest noise.
//
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Kouzerumatsukite. The channel driver follows Dn-FamiTracker, Copyright (C) 2020-2026 D.P.C.M.,
// 0CC-FamiTracker, Copyright (C) 2014-2018 HertzDevil, and FamiTracker, Copyright (C) 2005-2020 Jonathan Liss.
export const API = 1, NOISE_TOP = 32000;                               // the tracker's plugin protocol, and its fastest noise clock

export const KINDS = ['2A03', '2A03', 'TRI', 'NOISE', 'DPCM', 'VRC6', 'VRC6', 'SAW', 'MMC5', 'MMC5'];
const VOICE_NAMES = ['Pulse 1', 'Pulse 2', 'Triangle', 'Noise', 'Samples', 'VRC6 pulse 1', 'VRC6 pulse 2', 'VRC6 saw', 'MMC5 pulse 1', 'MMC5 pulse 2'];
const LABELS = {'2A03': 'pulse', MMC5: 'pulse', VRC6: 'pulse', SAW: 'saw', TRI: 'triangle', NOISE: 'noise', DPCM: 'sample'};
const [SPEED, JUMP, SKIP, HALT, EVOL, PORTA, PORTA_OFF, SWEEP_UP, SWEEP_DOWN, ARPEGGIO, VIBRATO, TREMOLO, PITCH, DELAY, DAC, UP, DOWN, DUTY, OFFSET, SLIDE_UP, SLIDE_DOWN, VOLUME_SLIDE, CUT, RETRIGGER, DELAYED_VOLUME]
  = Array.from({length: 25}, (_, i) => i + 1);
const NOTE_RELEASE = 36, TRANSPOSE = 38, HARMONIC = 43, VOLUME_TARGET = 44;                         // 0CC and Dn
const FROM_FILE = {33: 36, 34: 37, 35: 38, 36: 39, 37: 40, 38: 41, 39: 33, 40: 34, 41: 35};        // files number these effects in another order
const LETTERS = {[EVOL]: 'Exx'};
const DPCM_ONLY = new Set([OFFSET, RETRIGGER]);
const VOL = 0, ARP = 1, PIT = 2, HIP = 3, DUT = 4, RELEASE = 13, NOTE_OFF = 14, ECHO = 15, EMPTY = 64, HOLD = 255;
const starts = note => note > 0 && note < 13 || note === ECHO;
const mod = (n, m) => (n % m + m) % m, clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const even = n => {const f = Math.floor(n), d = n - f; return d > .5 || d === .5 && f % 2 ? f + 1 : f;};   // halves go to the even side

// ---- The file ----
const MAGIC = ['FamiTracker Module', 'Dn-FamiTracker Module'];
const latin = bytes => String.fromCharCode(...bytes);
export const isFamiTracker = bytes => MAGIC.some(text => latin(bytes.subarray(0, text.length)) === text);
const BLOCKS = {PARAMS: 6, HEADER: 3, INSTRUMENTS: 6, SEQUENCES: 6, SEQUENCES_VRC6: 6, SEQUENCES_N163: 1, SEQUENCES_S5B: 1, FRAMES: 3, PATTERNS: 5, 'DPCM SAMPLES': 1};
class Reader {
  constructor(bytes, name) {this.bytes = bytes; this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length); this.p = 0; this.name = name;}
  need(n) {if (n < 0 || this.p + n > this.bytes.length) throw new Error('This FamiTracker module is damaged' + (this.name ? ' in ' + this.name : '') + '.');}
  byte() {this.need(1); return this.bytes[this.p++];}
  signed() {this.need(1); return this.view.getInt8(this.p++);}
  int() {this.need(4); this.p += 4; return this.view.getInt32(this.p - 4, true);}
  take(n) {this.need(n); this.p += n; return this.bytes.subarray(this.p - n, this.p);}
  text() {const start = this.p; while (this.byte()); return latin(this.bytes.subarray(start, this.p - 1));}
  get left() {return this.bytes.length - this.p;}
}
export function readFamiTracker(bytes) {
  if (!isFamiTracker(bytes)) throw new Error('This is not a FamiTracker module.');
  const file = new Reader(bytes), blocks = {};
  file.p = MAGIC.find(text => latin(bytes.subarray(0, text.length)) === text).length + 4;
  while (file.left >= 24 && latin(bytes.subarray(file.p, file.p + 3)) !== 'END') {
    const name = latin(file.take(16)).replace(/\0[^]*$/, ''), version = file.int();
    blocks[name] = {version, data: file.take(file.int())};
  }
  const open = (name, optional) => {
    const block = blocks[name];
    if (!block) {if (optional) return null; throw new Error('This FamiTracker module has no ' + name + ' block.');}
    if (block.version !== BLOCKS[name]) throw new Error('This module was saved by another version of FamiTracker (' + name + ' ' + block.version + '). Only files like those of FamiTracker 0.4.6 can be opened.');
    return new Reader(block.data, name);
  };
  const m = {}, params = open('PARAMS'), chips = params.byte();
  const other = [[2, 'VRC7'], [4, 'FDS'], [16, 'N163'], [32, 'S5B']].filter(([bit]) => chips & bit).map(([, name]) => name);
  if (other.length) throw new Error('This module uses ' + other.join(' and ') + '. Only 2A03, VRC6 and MMC5 can be converted so far.');
  const count = params.int();
  m.pal = params.int() === 1; m.rate = params.int() || (m.pal ? 50 : 60);
  m.newVibrato = params.int() === 1; params.int(); params.int(); m.split = params.int();
  if (count < 5 || count > KINDS.length || m.rate < 12 || m.rate > 1920) throw new Error('This FamiTracker module has settings that make no sense.');
  const info = blocks.INFO?.data ?? new Uint8Array(96), string = i => latin(info.subarray(i * 32, i * 32 + 32)).replace(/\0[^]*$/, '').trim();
  m.title = string(0); m.artist = string(1); m.copyright = string(2);

  const header = open('HEADER'), songs = header.byte() + 1;
  m.songs = Array.from({length: songs}, () => ({name: header.text().trim(), columns: [], patterns: new Map()}));
  m.channels = Array.from({length: count}, () => {const id = header.byte(); for (const song of m.songs) song.columns.push(header.byte() + 1); return id;});
  if (m.channels.some(id => id >= KINDS.length)) throw new Error('This module has channels that can not be converted.');

  const sequences = new Map();
  for (const [name, chip] of [['SEQUENCES', '2A03'], ['SEQUENCES_VRC6', 'VRC6']]) {
    const r = open(name, true); if (!r) continue;
    const list = Array.from({length: r.int()}, () => {
      const index = r.int(), kind = r.int(), size = r.byte(), loop = r.int(), s = {loop, items: Array.from({length: size}, () => r.signed())};
      sequences.set(chip + index + '/' + kind, s); return s;
    });
    for (const s of list) {s.release = r.int(); s.setting = r.int();}
  }
  for (const chip of ['N163', 'S5B']) {
    const r = open('SEQUENCES_' + chip, true); if (!r) continue;
    for (let n = r.int(); n > 0; n--) {
      const index = r.int(), kind = r.int(), size = r.byte();
      sequences.set(chip + index + '/' + kind, {loop: r.int(), release: r.int(), setting: r.int(), items: Array.from({length: size}, () => r.signed())});
    }
  }
  m.instruments = new Map();
  const r = open('INSTRUMENTS');
  for (let n = r.int(); n > 0; n--) {
    const index = r.int(), type = r.byte(), chip = {1: '2A03', 2: 'VRC6', 3: 'VRC7', 4: 'FDS', 5: 'N163', 6: 'S5B'}[type];
    if (!chip) throw new Error('This FamiTracker module is damaged in INSTRUMENTS.');
    // Instruments for other chips stay in a module when their chip is switched off. Those with sequences can be played here too.
    const flags = chip === 'VRC7' || chip === 'FDS' ? [] : Array.from({length: r.int()}, () => [r.byte(), r.byte()]);
    if (chip === 'VRC7') r.take(12);
    if (chip === 'FDS') {r.take(64 + 32 + 12); for (let i = 0; i < 3; i++) {const size = r.byte(); r.take(12 + size);}}
    if (chip === 'N163') {const size = r.int(); r.int(); r.take(size * r.int());}
    // Which DPCM sample each key plays, how fast, and from where: [sample from 1, rate and loop bit, first level].
    const keys = type === 1 ? r.take(288) : null;
    const name = latin(r.take(r.int())).trim();
    m.instruments.set(index, {chip, name, keys, sequences: Array.from({length: 5}, (_, kind) => flags[kind]?.[0] ? sequences.get(chip + flags[kind][1] + '/' + kind) ?? null : null)});
  }
  const d = blocks['DPCM SAMPLES']?.version === BLOCKS['DPCM SAMPLES'] ? open('DPCM SAMPLES') : null; m.samples = new Map();
  if (d) for (let n = d.byte(); n > 0; n--) {const index = d.byte(), name = latin(d.take(d.int())).trim(); m.samples.set(index, {name, bits: d.take(d.int())});}
  const f = open('FRAMES');
  for (const song of m.songs) {
    const frames = f.int(); Object.assign(song, {speed: f.int(), tempo: f.int(), rows: f.int()});
    if (song.rows < 1 || song.rows > 256 || frames < 1 || frames > 256 || song.speed < 0 || song.speed > 255 || song.tempo < 0 || song.tempo > 255) throw new Error('This FamiTracker module is damaged in FRAMES.');
    song.frames = Array.from({length: frames}, () => [...f.take(count)]);
  }
  const p = open('PATTERNS');
  while (p.left) {
    const song = m.songs[p.int()], channel = p.int(), index = p.int(), rows = new Map();
    for (let n = p.int(); n > 0; n--) {
      const row = p.int(), [note, octave, inst, vol] = p.take(4), fx = Array.from({length: song?.columns[channel] ?? 1}, () => [p.byte(), p.byte()]);
      rows.set(row, {note, octave, inst, vol, fx: fx.filter(e => e[0]).map(([e, p]) => [FROM_FILE[e] ?? e, p])});
    }
    song?.patterns.set(channel + '/' + index, rows);
  }
  return m;
}
const cellAt = (song, frame, channel, row) => song.patterns.get(channel + '/' + song.frames[frame][channel])?.get(row);

// ---- The driver ----
// Behaves like the channel handlers of Dn-FamiTracker, checked against them tick by tick; the comments name what is easy to
// get wrong. Effects and sequences work on the same period, effects first, so a sequence may overrule a slide.
const DEPTH = [1, 1.5, 2.5, 4, 5, 7, 10, 12, 14, 17, 22, 30, 44, 64, 96, 128], OLD_DEPTH = [1, 1, 2, 3, 4, 7, 8, 15, 16, 31, 32, 63, 64, 127, 128, 255];
export class Channel {                                               // exported for its test
  constructor(m, kind) {
    Object.assign(this, {m, kind, note: 0, period: 0, gate: false, released: false, volume: 127, defaultVolume: 120, inst: EMPTY, chip: '2A03', instVolume: 0, duty: 0, defaultDuty: 0, fine: 0x80,
      effect: 0, param: 0, speed: 0, target: 0, arpStep: 0, vibSpeed: 0, vibDepth: 0, vibPhase: m.newVibrato ? 0 : 48, tremSpeed: 0, tremDepth: 0, tremPhase: 0, harmonic: 1,
      slide: 0, slideTarget: -1, cut: 0, release: 0, transpose: 0, transposeBy: 0, delay: 0, delayed: null, volumeDelay: -1, newVolume: 0, wide: false, sequences: [null, null, null, null, null], at: [-1, -1, -1, -1, -1], fixed: false, dac: 0,
      sweeping: 0, sweep: 0, swept: 0, sweepWait: 0, half: null, negates: 0, echo: [null, null, null, null]});
  }
  copy() {const c = Object.assign(Object.create(Channel.prototype), this); c.sequences = [...this.sequences]; c.at = [...this.at]; c.echo = [...this.echo]; return c;}
  key() {
    const waves = this.m.newVibrato;
    return [this.note, this.period, +this.gate, +this.released, this.volume, this.instVolume, this.duty, this.fine, this.effect, this.speed, this.target, this.effect === ARPEGGIO && this.param ? this.param + ':' + this.arpStep : 0,
      this.vibSpeed, this.vibDepth, this.vibDepth || !waves ? this.vibPhase : 0, this.tremSpeed, this.tremDepth, this.tremDepth || !waves ? this.tremPhase : 0,
      this.slide, this.slideTarget, this.cut, this.release, this.transpose, this.delay, Math.max(0, this.volumeDelay), this.harmonic, this.sweep, this.sweep && this.swept, this.sweep && this.sweepWait, this.at].join();
  }
  get instrument() {return this.m.instruments.get(this.inst);}
  get limit() {return this.kind === 'VRC6' || this.kind === 'SAW' ? 4095 : 2047;}
  of(note) {
    if (this.kind === 'NOISE') return note | 0x100;
    return Math.round(this.m.cpu / ((this.kind === 'SAW' ? 14 : 16) * 440 * 2 ** ((clamp(note, 0, 95) - 45) / 12)) - 1);
  }
  set(period) {this.period = this.kind === 'NOISE' ? period : clamp(period, 0, this.limit);}
  // 3xx, Qxy and Rxy aim at the note that sounds now. On a row without a note this pulls the pitch back to it.
  aim() {
    const {effect, param} = this, noise = this.kind === 'NOISE';
    if (effect === PORTA) {this.speed = param; if (noise) this.target = this.note; else if (this.gate) this.target = this.of(this.note);}
    else if (effect === SLIDE_UP || effect === SLIDE_DOWN) {
      this.note += effect === SLIDE_UP ? param & 15 : -(param & 15); this.speed = ((param & 0xF0) >> 3) + 1; this.target = noise ? this.note : this.of(this.note);
    }
  }
  row(cell) {
    if (this.delay) {this.delay = 0; this.play(this.delayed);}         // a new row overtakes a waiting note
    const wait = cell.fx.find(([e, p]) => e === DELAY && p)?.[1];
    if (wait) {this.delay = wait + 1; this.delayed = {...cell, fx: cell.fx.filter(e => e[0] !== DELAY)};} else this.play(cell);
  }
  effectOf(e, p) {
    if (e === PORTA) {this.param = p; this.effect = PORTA; this.aim(); if (!p) this.target = 0;}
    else if (e === UP || e === DOWN) {this.speed = this.param = p; this.effect = e;}
    else if (e === ARPEGGIO) {this.param = p; this.effect = ARPEGGIO;}  // 000 leaves the pitch where the arpeggio was
    else if (e === SLIDE_UP || e === SLIDE_DOWN) {this.param = p; this.effect = e; this.aim();}
    else if (e === VIBRATO) {this.vibSpeed = p >> 4; this.vibDepth = p & 15; if (!p) this.vibPhase = this.m.newVibrato ? 0 : 48;}
    else if (e === TREMOLO) {this.tremSpeed = p >> 4; this.tremDepth = p & 15; if (!p) this.tremPhase = 0;}
    else if (e === PITCH) this.fine = p;
    else if (e === DUTY) this.defaultDuty = this.duty = p;
    else if (e === VOLUME_SLIDE) {this.slide = p; this.slideTarget = -1; if (!p) this.defaultVolume = this.volume;}
    else if (e === VOLUME_TARGET) {this.slide = p >> 4; this.slideTarget = p ? (p & 15) << 3 : -1; if (!p) this.defaultVolume = this.volume;}
    else if (e === CUT) {if (p < 128) this.cut = p + 1;}
    else if (e === NOTE_RELEASE) {if (p < 128) this.release = p + 1;}
    else if (e === DELAYED_VOLUME) {if (p >> 4 && p & 15) {this.volumeDelay = (p >> 4) + 1; this.newVolume = (p & 15) << 3;}}
    else if (e === TRANSPOSE) {this.transpose = (p >> 4 & 7) + 1; this.transposeBy = p & 128 ? -(p & 15) : p & 15;}
    else if (e === HARMONIC) this.harmonic = p;
    else if (e === SWEEP_UP || e === SWEEP_DOWN) {if (this.kind === '2A03') this.sweeping = (e === SWEEP_UP ? 0x88 : 0x80) | p & 0x77;}
  }
  play(cell) {
    this.sweeping = 0;
    let {note, octave} = cell, none = false; const trigger = starts(note) && cell.inst !== HOLD, before = this.inst, noise = this.kind === 'NOISE';
    if (note === ECHO && octave < 4) {
      const old = this.echo[octave];
      if (old === null) {note = 0; none = true;} else if (old === 'off') note = NOTE_OFF; else {note = old % 12 + 1; octave = Math.floor(old / 12);}
    }
    if (note && note !== RELEASE || none) {
      let value = null;
      if (note === NOTE_OFF) value = 'off';
      else if (note) {
        const last = cell.fx.findLast(([e]) => e === SLIDE_UP || e === SLIDE_DOWN || e === TRANSPOSE);
        value = clamp(octave * 12 + note - 1 + (last ? (last[1] & 15) * (last[0] === SLIDE_DOWN || last[0] === TRANSPOSE && last[1] & 128 ? -1 : 1) : 0), 0, 95);
      }
      this.echo = [value, ...this.echo.slice(0, 3)];
    }
    if (note) {
      this.cut = this.release = 0;
      if (trigger && !this.volumeDelay && !this.slide) {this.volume = this.defaultVolume; this.volumeDelay = -1;}     // Mxy lasts until the next note
      this.transpose = 0;
    }
    if (trigger && (this.effect === SLIDE_UP || this.effect === SLIDE_DOWN)) this.effect = 0;
    for (const [e, p] of cell.fx) {
      this.effectOf(e, p);
      if (e === VOLUME_SLIDE && !p && trigger && !this.volumeDelay) {this.volume = this.defaultVolume; this.volumeDelay = -1;}
    }
    if (cell.vol < 16) {
      this.volume = this.defaultVolume = cell.vol << 3;
      if (this.slideTarget >= 0 && !cell.fx.some(([e]) => e === VOLUME_TARGET)) {this.slide = 0; this.slideTarget = -1;}
    }
    if (note !== NOTE_OFF && note !== RELEASE && cell.inst < EMPTY) this.inst = cell.inst;
    if (trigger && this.inst === EMPTY) this.inst = 0;                 // no instrument yet: FamiTracker takes the selected one
    if (note === NOTE_OFF) {this.released = false; this.off();}
    else if (note === RELEASE) this.letGo();
    else if (note) {
      this.note = octave * 12 + note - 1; let period = this.of(this.note);
      const glide = this.effect === PORTA && this.speed;
      if (glide && this.gate) {this.period ||= period; this.target = period;} else this.period = period;      // after a cut there is nothing to slide from
      if (noise) {
        period = this.note = this.note & 15 | 0x100;
        if (glide) {this.period ||= period; this.target = period;} else this.period = period;
      }
      this.gate = true; this.released = false; this.duty = this.defaultDuty;
    }
    if (trigger && (this.effect === SLIDE_UP || this.effect === SLIDE_DOWN)) this.aim();
    if (trigger || !note && this.sweeping) this.sweep = this.sweeping;  // it goes on until a note without one
    const instrument = this.instrument;
    if (!instrument || !trigger && this.inst === before) return;
    this.chip = instrument.chip;
    if (this.inst !== before) for (let k = 0; k < 5; k++) {
      const s = instrument.sequences[k] ?? null;
      if (s !== this.sequences[k]) {this.sequences[k] = s; this.at[k] = s?.items.length ? 0 : -1;}
    }
    if (trigger) {
      this.sequences.forEach((s, k) => {if (s?.items.length) this.at[k] = 0;});
      if (this.gate) this.instVolume = 15;
      this.wide = this.sequences[VOL]?.setting === 1;
    }
  }
  off() {this.gate = false; this.period = this.target = 0;}
  letGo() {
    if (this.released) return;
    this.released = true; this.sequences.forEach((s, k) => {if (s && this.at[k] >= 0 && s.release >= 0) this.at[k] = s.release;});
  }
  tick() {
    if (this.delay && !--this.delay) this.play(this.delayed);
    if (this.cut && !--this.cut) this.off();
    if (this.release && !--this.release) this.letGo();
    if (this.volumeDelay > 0 && !--this.volumeDelay) {this.volume = this.newVolume; if (this.slideTarget >= 0) {this.slideTarget = -1; this.slide = 0;}}
    if (this.transpose && !--this.transpose) {this.note += this.transposeBy; this.set(this.of(this.note));}
    if (this.slideTarget < 0) this.volume = clamp(clamp(this.volume - (this.slide & 15), 0, 127) + (this.slide >> 4), 0, 127);
    else {
      const up = this.volume <= this.slideTarget; this.volume += up ? this.slide & 15 : -(this.slide & 15);
      if (up ? this.volume >= this.slideTarget : this.volume <= this.slideTarget) {this.volume = this.slideTarget; this.slide = 0; this.slideTarget = -1;}
    }
    this.vibPhase = this.vibPhase + this.vibSpeed & 63; this.tremPhase = this.tremPhase + this.tremSpeed & 63; this.fixed = false;
    const e = this.effect;
    if (e === ARPEGGIO) {
      if (this.param) {
        this.set(this.of(this.note + [0, this.param >> 4, this.param & 15][this.arpStep]));
        this.arpStep = this.arpStep === 1 && !(this.param & 15) ? 0 : (this.arpStep + 1) % 3;
      }
    } else if (e === UP) this.set(this.period - this.speed);
    else if (e === DOWN) this.set(this.period + this.speed);
    else if (e && this.speed && this.target && this.period !== this.target) {
      const down = this.period > this.target; this.set(this.period + (down ? -this.speed : this.speed));
      if (down ? this.period <= this.target : this.period >= this.target) {this.set(this.target); if (e !== PORTA) this.effect = this.speed = this.target = 0;}
    }
    if (this.gate) for (let k = 0; k < 5; k++) this.step(k);
    const out = this.out(); this.half = null;
    return this.sweep && this.gate ? this.bend(out) : out;
  }
  // Hxx and Ixx: the chip bends the period by itself, 120 times a second, so the second half of a tick sounds different.
  // On short notes that makes two pitches out of one channel. FamiTracker writes the period once and leaves it alone.
  bend([period, duty, level]) {
    const up = this.sweep & 8, shift = this.sweep & 7, wait = this.sweep >> 4 & 7;
    if (this.sweep & 128) {this.swept = period; this.sweepWait = wait; this.sweep &= 127;}
    const now = () => {
      const silent = this.swept < 8 || !up && this.swept + (this.swept >> shift) > 2047, sound = [this.swept, duty, silent ? 0 : level];
      if (this.sweepWait) this.sweepWait--;
      else {this.sweepWait = wait; if (shift && !silent) this.swept += up ? -(this.swept >> shift) - this.negates : this.swept >> shift;}
      return sound;
    };
    const out = now(); this.half = now(); return out;
  }
  step(k) {
    let i = this.at[k]; if (i < 0) return;
    const s = this.sequences[k], size = s.items.length;
    if (i >= size) {                                                   // the tick after the last item
      if (k === ARP && s.setting === 1) this.set(this.of(this.note));
      this.at[k] = -1; return;
    }
    let v = s.items[i];
    if (k === VOL) this.instVolume = v;
    else if (k === ARP) {
      if (s.setting === 1) {this.set(this.of(v)); this.fixed = true;}
      else if (s.setting === 2) {this.note += v; this.set(this.of(this.note));}
      else {
        if (s.setting === 3) {                                         // a scheme takes its steps from 0xy
          const x = this.effect === ARPEGGIO ? this.param : 0, scheme = (v & 255) >> 6; v &= 63; if (v > 36) v -= 64;
          v += [0, x >> 4, x & 15, -(x & 15)][scheme];
        }
        this.set(this.of(this.note + v));
      }
    } else if (k === PIT) this.set((s.setting === 1 ? this.of(this.note) : this.period) + v);
    else if (k === HIP) this.set(this.period + (v << 4));
    else {
      const {chip} = this;                                             // instruments made for another chip
      this.duty = this.kind === 'VRC6' && chip === '2A03' ? [1, 3, 7, 3][v & 3] : (this.kind === '2A03' || this.kind === 'MMC5') && chip === 'VRC6' ? [0, 0, 1, 1, 1, 1, 2, 2][v & 7] : v;
    }
    i++;
    if (i === s.release + 1 || i >= size) {
      if (s.loop !== -1 && s.loop < s.release && !this.released) i = s.loop;
      else if (i >= size) {if (s.loop >= s.release && s.loop !== -1) i = s.loop;}
      else if (!this.released) i--;                                    // waits for the release
    }
    this.at[k] = i;
  }
  wave(phase, depth) {
    const quarter = phase >> 4, j = quarter % 2 ? 15 - (phase & 15) : phase & 15;
    return this.m.newVibrato ? Math.trunc(Math.sin(j / 16 * (3.1415 / 2)) * DEPTH[depth]) : Math.trunc(j * OLD_DEPTH[depth] / 16 + 1);
  }
  vibrato() {
    let v = this.wave(this.vibPhase, this.vibDepth); if (this.vibPhase >> 4 > 1) v = -v;
    return this.m.newVibrato ? v : v + this.wave(15, this.vibDepth) + 1 >> 1;
  }
  // The level never falls to 0 by dividing, only when the instrument or the column says 0.
  level(value, max) {
    value = clamp(Math.trunc(value) - (this.wave(this.tremPhase >> 1, this.tremDepth) >> 1), 0, max);
    return value || +(this.instVolume > 0 && this.volume > 0);
  }
  // [period, duty, level]: level 0-15, for the saw the step of its accumulator, 0-63.
  out() {
    const {kind} = this, volume = this.volume >> 3; let level = 0;
    if (this.gate) {
      if (kind === 'TRI') level = this.instVolume > 0 && this.volume > 0 ? 15 : 0;
      else if (kind !== 'SAW') level = this.level(this.instVolume * volume / 15, 15);
      else if (this.wide) level = this.level(((this.instVolume + 1) * (volume + 1) - 1) / 16, 63);
      else level = (this.level(this.instVolume * volume / 15, 63) << 1 | (this.duty & 1) << 5) & 63;
    }
    let period = this.period - this.vibrato() + 0x80 - this.fine;
    period = this.harmonic ? Math.floor((period >>> 0) / this.harmonic) | 0 : this.limit;      // divided without a sign: past the top it falls to the bottom
    if (kind === 'NOISE') return [period & 15 ^ 15, this.duty & 1, level];
    return [clamp(period, 0, this.limit), this.duty, level];
  }
}

// ---- The order: frames as they play, up to the loop ----
function playOrder(m, song) {
  const order = [], seen = new Map(); let frame = 0, start = 0;
  for (;;) {
    const key = frame + '/' + start;
    if (seen.has(key)) return {order, loop: seen.get(key)};
    seen.set(key, order.length);
    let end = song.rows, next = (frame + 1) % song.frames.length, row = 0, stop = false;
    for (let r = start; r < song.rows; r++) {
      const fx = m.channels.flatMap((_, c) => cellAt(song, frame, c, r)?.fx ?? []), find = e => fx.findLast(x => x[0] === e)?.[1];
      const jump = find(JUMP), skip = find(SKIP); stop = find(HALT) !== undefined;
      if (jump === undefined && skip === undefined && !stop) continue;
      end = r + 1; if (jump !== undefined) next = Math.min(jump, song.frames.length - 1); if (skip < song.rows) row = skip;
      break;
    }
    order.push({frame, start, end}); if (stop) return {order, loop: null};
    if (order.length > 256) throw new Error('This song plays more than 256 frames before it repeats.');
    frame = next; start = row;
  }
}

// ---- What each chip level sounds like as PWM ----
// The levels are those of FamiTracker's mixer, where two pulses share one output, and the triangle, the noise and the samples
// another: whoever is loud there pushes the others down. A macro does not know the others, so they count as half loud.
const pulses = n => n ? 95.88 / (8128 / n + 100) : 0, rest = (t, n, d) => {const s = t / 8227 + n / 12241 + d / 22638; return s ? .928 * 159.79 / (1 / s + 100) : 0;};
const pulseLevel = Array.from({length: 16}, (_, n) => (pulses(n) + pulses(n + 6) - pulses(6)) / 2);
const noiseLevel = [0, 10].map(d => Array.from({length: 16}, (_, n) => (rest(3, n, d) - rest(3, 0, d) + rest(12, n, d) - rest(12, 0, d)) / 2));
const VRC6_UNIT = .0099, FULL = .195;                                  // FULL is what macro volume 255 stands for
const NOISE_PERIOD = [4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068];
const NOISE_PAL = [4, 8, 14, 30, 60, 88, 118, 148, 188, 236, 354, 472, 708, 944, 1890, 3778];
// The pulse [duty, height] whose harmonics come closest to the saw of an accumulator step.
const sawPulses = new Map();
function sawPulse(step) {
  if (sawPulses.has(step)) return sawPulses.get(step);
  const harmonics = parts => Array.from({length: 24}, (_, i) => {
    const w = 2 * Math.PI * (i + 1); let re = 0, im = 0;
    for (const [a, b, v] of parts) {re += v * (Math.cos(w * b) - Math.cos(w * a)); im -= v * (Math.sin(w * b) - Math.sin(w * a));}
    return Math.hypot(re, im) / w * 2;
  });
  const wave = []; for (let i = 0, sum = 0; i < 7; i++) {wave.push([i / 7, (i + 1) / 7, (sum >> 3) * VRC6_UNIT]); sum = sum + step & 255;}
  const want = harmonics(wave), sum = (list, f) => list.reduce((total, x, i) => total + f(x, i), 0); let best = null;
  for (let d = 26; d < 129; d += 2) {
    const shape = harmonics([[0, d / 255, 1]]), height = sum(want, (w, i) => w * shape[i]) / sum(shape, s => s * s);
    const error = sum(want, (w, i) => Math.abs(w - shape[i] * height) ** 2 * (i + 1) ** .8);
    if (!best || error < best[0]) best = [error, d];
  }
  const power = list => Math.sqrt(sum(list, (h, i) => (h * Math.min(1, (i + 1) / 3)) ** 2)), d = best[1];
  sawPulses.set(step, [d, power(want) / power(harmonics([[0, d / 255, 1]]))]);
  return sawPulses.get(step);
}
// Zxx on the sample channel is known as the volume control of the triangle: the higher that level stands, the less is left for
// triangle and noise. 7F makes them 7 dB quieter.
const under = Array.from({length: 128}, (_, d) => (rest(15, 0, d) - rest(0, 0, d)) / rest(15, 0, 0));
// [pitch * 256 + fine as one number, duty, height, noise value or null]
function pwm(m, kind, [period, duty, level], dac = 0) {
  if (kind === 'NOISE') {
    const rate = m.cpu / (m.pal ? NOISE_PAL : NOISE_PERIOD)[period];
    // The LFSR here runs at 32 kHz at most. Faster noise spreads above hearing, so it gets quieter.
    return [0, 255, noiseLevel[+(m.samples?.size > 0)][level] * under[dac] * Math.min(1, Math.sqrt(NOISE_TOP / rate) * 1.05), clamp(even(254 * Math.log(rate / 16) / Math.log(NOISE_TOP / 16)), 0, 254)];
  }
  const f = m.cpu / (({TRI: 32, SAW: 14})[kind] ?? 16) / (period + 1), pitch = clamp(even(48 * 256 * Math.log2(f / 32.7032)), -128 * 256, 382 * 256);
  if (kind === 'TRI') return [pitch, 128, level ? .115 * under[dac] : 0, null];
  if (kind === 'SAW') return level ? [pitch, ...sawPulse(level), null] : [pitch, 64, 0, null];
  return [pitch, even(255 * (kind === 'VRC6' ? ((duty & 7) + 1) / 16 : [1, 2, 4, 6][duty & 3] / 8)), kind === 'VRC6' ? level * VRC6_UNIT : pulseLevel[level] * (kind === 'MMC5' ? 1.13 : 1), null];
}

// ---- Samples ----
const TAU = Math.PI * 2;
const DPCM_RATES = [428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54];
const DPCM_PAL = [398, 354, 316, 298, 276, 236, 210, 198, 176, 148, 132, 118, 98, 78, 66, 50];
const noiseValue = hz => clamp(even(254 * Math.log(hz / 16) / Math.log(NOISE_TOP / 16)), 0, 254);
const sampleRate = (m, setting) => m.cpu / (m.pal ? DPCM_PAL : DPCM_RATES)[setting & 15];
function sampleWave(bits, level) {
  const wave = new Float32Array(bits.length * 8);
  for (let i = 0; i < wave.length; i++) {const to = level + (bits[i >> 3] >> (i & 7) & 1 ? 2 : -2); if (to >= 0 && to < 128) level = to; wave[i] = level;}
  return wave;
}
// One step per tick, [pitch, duty, volume, fine, noise or null, absolute], for a sample played with this setting.
function sampleSteps(m, {bits}, setting, first) {
  const hz = sampleRate(m, setting), wave = sampleWave(bits, first).map(level => rest(7.5, 0, level)), length = wave.length;
  const tick = hz / m.rate, count = clamp(Math.ceil(length / tick - .25), 1, 255), steps = [];
  // Samples drift, so a straight line is taken away first.
  const level0 = list => {
    const n = list.length, middle = (n - 1) / 2; let mean = 0, slope = 0, square = 1e-9;
    for (let i = 0; i < n; i++) mean += list[i] / n;
    for (let i = 0; i < n; i++) {slope += (i - middle) * (list[i] - mean); square += (i - middle) ** 2;}
    return Float32Array.from(list, (x, i) => x - mean - slope / square * (i - middle));
  };
  const ticks = Array.from({length: count}, (_, k) => {
    // How loud: this tick. How high: at least a wave of 45 Hz, with soft edges.
    const from = Math.floor(k * tick), to = Math.min(length, Math.ceil((k + 1) * tick)), more = Math.ceil(Math.max(0, hz / 45 - tick) / 2);
    const own = level0(wave.subarray(from, to)), power = own.reduce((sum, x) => sum + x * x, 0) / own.length;
    const wide = level0(wave.subarray(Math.max(0, from - more), Math.min(length, to + more))).map((x, i, all) => x * (1 - Math.cos(TAU * (i + .5) / all.length)));
    const strength = f => {let re = 0, im = 0; const w = TAU * f / hz; for (let i = 0; i < wide.length; i++) {re += wide[i] * Math.cos(w * i); im += wide[i] * Math.sin(w * i);} return Math.hypot(re, im);};
    // The strongest frequency from 45 to 1400 Hz, half a semitone apart and then finer; or the one an octave below, if that is there too.
    let best = 0, f = 45;
    for (let i = 0; i < 119; i++) {const at = 45 * 2 ** (i / 24), now = strength(at); if (now > best) {best = now; f = at;}}
    for (let i = -4, middle = f; i <= 4; i++) {const at = middle * 2 ** (i / 96), now = strength(at); if (now > best) {best = now; f = at;}}
    const pure = best * best * 2 / wide.length / wide.reduce((sum, x) => sum + x * x, 1e-9);       // about .6 for a steady tone
    if (f > 180 && strength(f / 2) > best * .6) f /= 2;
    let crossings = 0; for (let i = 1; i < own.length; i++) if (own[i] >= 0 !== own[i - 1] >= 0) crossings++;
    return {power, f, pure, rough: crossings / own.length * hz};
  });
  // Hiss has a strongest frequency too, only another one every time. One tick may be unclear, the whole sample tells more.
  const whole = ticks.reduce((sum, t) => sum + t.pure * t.power, 0) / ticks.reduce((sum, t) => sum + t.power, 1e-9);
  for (const {power, f, pure, rough} of ticks) {
    // A square whose first harmonic is as strong as the sample, or noise with the same power.
    const rms = Math.sqrt(power), tone = (pure + 2 * whole) / 3 > .42, volume = Math.min(255, even(255 * rms * (tone ? 2.2 : 2) / FULL));
    if (rms < .004 || volume < 2) {steps.push([0, 0, 0, 0, null, false]); continue;}
    if (!tone) {steps.push([0, 255, volume, 0, noiseValue(clamp(rough * 2, 16, NOISE_TOP)), false]); continue;}
    const pitch = clamp(even(48 * 256 * Math.log2(f / 32.7032)), 0, 255 * 256), at = Math.floor((pitch + 128) / 256);
    steps.push([Math.min(255, at), 128, volume, pitch - at * 256, null, true]);
  }
  if (!(setting & 128)) steps.push([0, 0, 0, 0, null, false]);
  return steps;
}
const dacOf = cell => {const p = cell.fx.findLast(([e]) => e === DAC)?.[1]; return p === undefined ? undefined : p & 127;};
// Notes on the DPCM channel are keys: each plays its own sample. They stay as written, and the macro brings the pitch.
class Samples {
  // A sample starts from the level where the one before it stopped, unless its key says otherwise.
  constructor(m) {this.m = m; this.inst = 0; this.made = new Map(); this.still = 0; this.playing = null; this.ticks = 0;}
  get level() {
    if (!this.playing) return this.still;
    const {wave, tick, loop} = this.playing, at = Math.floor(this.ticks * tick); return wave[loop ? at % wave.length : Math.min(wave.length - 1, at)];
  }
  row(cell) {
    if (cell.inst < EMPTY) this.inst = cell.inst;
    if (!this.playing) this.still = dacOf(cell) ?? this.still;
  }
  tick() {this.ticks++;}
  find(cell, inst = this.inst) {
    const key = cell.octave * 12 + cell.note - 1, set = this.m.instruments.get(inst)?.keys?.subarray(key * 3, key * 3 + 3);
    return set?.[0] && this.m.samples.get(set[0] - 1)?.bits.length ? {sample: this.m.samples.get(set[0] - 1), setting: set[1], first: set[2]} : null;
  }
  event(cell, voice, bank) {
    if (cell.note > 12) {if (cell.note === NOTE_OFF) {this.playing = null; this.still = 0;} if (!voice.sounding) return null; voice.sounding = false; return {base: 0, macro: 0, note: true};}
    const found = cell.note > 0 && this.find(cell); if (!found) return null;
    const {sample, setting} = found, first = dacOf(cell) ?? (found.first < 128 ? found.first : this.level), id = [sample.name, setting, first].join('/');
    if (!this.made.has(id)) {const steps = sampleSteps(this.m, sample, setting, first); this.made.set(id, bank.add(steps, setting & 128 ? 0 : steps.length - 1, (sample.name.replace(/\.dmc$/i, '') || 'Sample') + ' · sample'));}
    this.playing = {wave: sampleWave(sample.bits, first), tick: sampleRate(this.m, setting) / this.m.rate, loop: setting & 128}; this.ticks = 0;
    const result = {base: Math.min(255, (cell.octave * 12 + cell.note - 1) * 4), macro: this.made.get(id), note: true};
    if (voice.volume !== 15) voice.volume = result.volume = 15;
    voice.sounding = true; return result;
  }
}

// ---- Events and their macros. A step is [pitch, duty, volume, fine, noise or null, absolute]. ----
const pitchOf = s => s[0] * 256 + s[3];
// A macro may hold each step for two ticks: slow = 2.
const indexAt = ({steps, loop, slow}, tick) => {const k = Math.floor(tick / slow); return k < steps.length ? k : loop + (k - loop) % (steps.length - loop);};
const stepAt = (macro, tick) => macro.steps[indexAt(macro, tick)];
class Bank {
  constructor(slow) {this.macros = []; this.ids = new Map(); this.slow = slow;}
  add(steps, loop, name, slow = this.slow) {
    const tail = steps.slice(loop), text = tail.map(s => s.join());
    for (let n = 1; n <= tail.length; n++) {
      if (tail.length % n || !text.every((t, i) => t === text[i % n])) continue;
      while (loop && steps[loop - 1].join() === steps[loop - 1 + n].join()) loop--;
      steps = steps.slice(0, loop + n); break;
    }
    const key = slow + '|' + loop + '|' + steps.join('|');
    if (!this.ids.has(key)) {this.ids.set(key, this.macros.length); this.macros.push({name, loop, steps, slow});}
    return this.ids.get(key);
  }
}
function label(name, kind, out, loop) {
  let text = name + ' · ' + LABELS[kind];
  if (kind === 'NOISE' || kind === 'TRI' || kind === 'SAW') return text;
  const loud = out.filter(s => s[2]), pitches = loud.map(pitchOf), tail = pitches.slice(loop);
  if (new Set(loud.map(s => s[1])).size === 1) text += ' ' + even(loud[0][1] / 2.55) + '%';
  if (new Set(tail).size > 1 && Math.max(...tail) - Math.min(...tail) < 4000) text += ' vibrato'; else if (new Set(pitches).size > 1) text += ' slide';
  if (out[0][2] > Math.max(1, out[loop][2])) text += ' fade';
  return text;
}
function makeEvent(m, ch, cell, voice, bank, force = false) {
  const {kind} = ch, trigger = starts(cell.note), state = ch.copy(), seen = new Map(), steps = [];
  let key, halves = false;
  while (!seen.has(key = state.key()) && steps.length < 256) {
    seen.set(key, steps.length); const out = [...pwm(m, kind, state.tick(), ch.dac), state.fixed];
    if (state.half && !halves && steps.length < 128) {               // from here on two steps per tick
      halves = true; for (const [k, at] of seen) seen.set(k, at * 2);
      steps.splice(0, steps.length, ...steps.flatMap(s => [s, s]));
    }
    steps.push(out); if (halves) steps.push(state.half ? [...pwm(m, kind, state.half, ch.dac), state.fixed] : out);
  }
  const loop = seen.get(key) ?? steps.length - 1, waiting = ch.delay ? ch.delayed : null;
  let volume = kind === 'NOISE' || kind === 'TRI' ? 15 : ch.volume >> 3;
  if (waiting?.vol < 16) volume = waiting.vol;
  volume ||= 15;
  if (ch.volumeDelay > 0 && !(cell.vol < 16)) volume = Math.max(volume, ch.newVolume >> 3);
  // The note as written; a slide or a waiting note is part of the macro.
  const note = waiting && waiting.note > 0 && waiting.note < 13 ? waiting.octave * 12 + waiting.note - 1 : ch.note;
  let base = kind === 'NOISE' ? 48 : Math.max(0, note * 4 - (kind === 'TRI' ? 48 : 0));
  while (base > 255) base -= 48;                                       // written an octave lower, the macro sounds higher
  // The volume column stays as written, unless the sound would need more than a full macro volume.
  volume = Math.min(15, Math.max(volume, Math.ceil(Math.max(...steps.map(s => s[2])) / FULL * 15 - .4)));
  const out = steps.map(([pitch, duty, height, noise, fixed]) => {
    const level = Math.min(255, even(255 * height / FULL * 15 / volume));
    if (!level) return [0, 0, 0, 0, null, false];                      // silent steps carry no pitch
    if (noise !== null) return [0, duty, level, 0, noise, false];
    // Notes that an arpeggio sequence fixes are absolute, so one drum serves every note it is written on.
    let whole = Math.floor((pitch + 128) / 256), fine = pitch - whole * 256;       // -128...+127 is left for fine
    if (fixed && whole < 0) whole = fine = 0;
    if (fixed && whole <= 255) return [whole, duty, level, fine, null, true];
    const offset = whole - base;
    return offset >= -128 && offset <= 127 ? [offset, duty, level, fine, null, false] : [clamp(whole, 0, 255), duty, level, fine, null, true];
  });
  if (!out.some(s => s[2])) {
    if (!voice.sounding && !trigger && !force) return null;
    voice.sounding = false; return {base: trigger ? base : 0, macro: 0, note: trigger || cell.note === NOTE_OFF || cell.note === RELEASE};
  }
  const name = m.instruments.get(waiting?.inst < EMPTY ? waiting.inst : ch.inst)?.name || 'Instrument';
  const result = {base, macro: bank.add(out, loop, label(name, kind, out, loop), halves ? 1 : bank.slow), note: trigger || force};
  if (voice.volume !== volume || cell.vol < 16) voice.volume = result.volume = volume;
  voice.sounding = true; return result;
}
// An event without a note whose sound is already playing, at most at another volume, needs no macro.
function follow(patterns, macros, count) {
  const events = [], open = []; const level = []; let tick = 0;
  for (const {rows, frames, extra} of patterns) rows.forEach((row, r) => {
    row.forEach((cell, v) => {
      if (!cell) return;
      if (cell.volume !== undefined) level[v] = cell.volume;
      if (open[v]) open[v].heard = tick - open[v].start;
      events.push(open[v] = {cell, v, start: tick, heard: 0, volume: level[v] ?? 15, extra});
    });
    tick += frames[r];
  });
  for (const e of open) if (e) e.heard = tick - e.start;
  const last = [];
  return events.filter(e => {
    const before = last[e.v], {cell} = e;
    if (before && !cell.note) {
      const a = macros[cell.macro], b = macros[before.cell.macro], since = e.start - before.start; let same = true;
      for (let k = 0; same && k < e.heard; k++) {
        const x = stepAt(a, k), y = stepAt(b, since + k), silent = !x[2] && !y[2];
        const cents = Math.abs(pitchOf(x) - pitchOf(y) + (x[5] ? 0 : (cell.base - before.cell.base) * 256)) * 25 / 256;
        same = silent || x[1] === y[1] && x[4] === y[4] && x[5] === y[5] && cents <= 1.5 && Math.abs(x[2] * e.volume - y[2] * e.volume) <= 18;
      }
      if (same) {
        if (cell.volume === undefined && e.volume !== before.volume) cell.volume = e.volume;
        cell.macro = cell.base = null; before.volume = e.volume; before.heard = e.start + e.heard - before.start; return false;
      }
    }
    last[e.v] = e; return true;
  });
}
// How different two steps sound, about as the square of cents: 10 % of the level or a tenth of a semitone weigh the same.
function unlike(x, y) {
  if (!x[2] && !y[2]) return 0;
  if (!x[2] || !y[2]) return 2500;
  if (x[4] !== y[4] || x[5] !== y[5]) return 1e6;
  const cents = Math.min(300, Math.abs(pitchOf(x) - pitchOf(y)) * 25 / 256), part = 100 * (x[2] - y[2]) / Math.max(x[2], y[2]);
  return cents * cents + (Math.abs(x[2] - y[2]) > 1 ? part * part : 0) + (x[1] === y[1] ? 0 : 900);
}
// At most `most` macros. Pitches stay as they are; macros that sound alike for as long as they are heard become one, those
// that are missed least first. Each closed macro moves its events to the open one that comes closest.
function share(patterns, macros, count, most) {
  const events = follow(patterns, macros, count).filter(e => e.cell.macro), used = [...new Set(events.map(e => e.cell.macro))], n = used.length;
  const weight = used.map(() => []);
  for (const e of events) {const w = weight[used.indexOf(e.cell.macro)], part = (e.extra ? .1 : 1) * (e.volume + 5) / 20; for (let k = 0; k < Math.min(512, e.heard); k++) w[k] = (w[k] ?? 0) + part;}
  const total = weight.map(w => w.reduce((a, b) => a + b, 0));
  const cost = used.map((a, i) => {
    const w = weight[i], steps = w.map((_, k) => stepAt(macros[a], k)), nearly = 1e4 * Math.max(1, total[i]);
    return used.map((b, j) => {if (i === j) return 0; let sum = 0; for (let k = 0; k < w.length && sum < nearly; k++) sum += w[k] * unlike(steps[k], stepAt(macros[b], k)); return sum < nearly ? sum : Infinity;});
  });
  const open = new Set(used.keys()), home = used.map((_, i) => i), next = used.map((_, i) => i);
  const nearest = i => {let best = -1; for (const j of open) if (j !== home[i] && (best < 0 || cost[i][j] < cost[i][best])) best = j; return best;};
  for (let i = 0; i < n; i++) next[i] = nearest(i);
  let moved = 0;
  while (open.size > 1) {
    const loss = Array(n).fill(0), size = Array(n).fill(0);
    for (let i = 0; i < n; i++) {loss[home[i]] += cost[i][next[i]] - cost[i][home[i]]; size[home[i]] += total[i];}
    let shut = -1; for (const j of open) if (shut < 0 || loss[j] < loss[shut]) shut = j;
    if (open.size < most ? loss[shut] > 4 * size[shut] : loss[shut] === Infinity) break;       // 2 cents are free
    open.delete(shut); moved += loss[shut];
    for (let i = 0; i < n; i++) {if (home[i] === shut) {home[i] = next[i]; next[i] = nearest(i);} else if (next[i] === shut) next[i] = nearest(i);}
  }
  // A macro that several share takes the middle of their pitches, step by step.
  const middle = i => {
    const macro = macros[used[i]], {steps} = macro, sum = steps.map(() => 0), all = steps.map(() => 0);
    if (home.filter(j => j === i).length < 2) return macro;
    used.forEach((a, j) => {if (home[j] === i) weight[j].forEach((w, k) => {
      const at = indexAt(macro, k), x = stepAt(macros[a], k), y = steps[at], by = pitchOf(x) - pitchOf(y);
      if (x[2] && y[2] && x[5] === y[5] && x[4] === null && Math.abs(by) < 512) {sum[at] += w * by; all[at] += w;}
    });});
    return {...macro, steps: steps.map((x, k) => {
      const pitch = all[k] && pitchOf(x) + even(sum[k] / all[k]), whole = Math.floor((pitch + 128) / 256);
      return !all[k] || (x[5] ? whole < 0 || whole > 255 : whole < -128 || whole > 127) ? x : [whole, x[1], x[2], pitch - whole * 256, x[4], x[5]];
    })};
  };
  const best = new Map([[0, macros[0]], ...[...open].map(i => [used[i], middle(i)])]);
  const order = [0, ...[...open].map(i => used[i]).sort((a, b) => a - b)], names = new Map(), to = new Map(used.map((a, i) => [a, order.indexOf(used[home[i]])]));
  for (const e of events) e.cell.macro = to.get(e.cell.macro);
  return {needed: n + 1, off: Math.sqrt(moved / Math.max(1, total.reduce((a, b) => a + b, 0))), macros: order.map(i => {
    const {name} = macros[i], k = (names.get(name) ?? 0) + 1; names.set(name, k);
    return {...best.get(i), name: name.slice(0, 74) + (k > 1 ? ' ' + k : '')};
  })};
}

function convert(m, song, most = 256) {
  const {order, loop} = playOrder(m, song), notes = new Set(), used = new Set(order.map(o => o.frame));
  const extra = song.frames.map((_, frame) => frame).filter(frame => !used.has(frame) && m.channels.some((_, c) => song.patterns.get(c + '/' + song.frames[frame][c])?.size));
  const heard = c => song.frames.some((_, frame) => [...song.patterns.get(c + '/' + song.frames[frame][c])?.values() ?? []].some(x => x.note > 0 && x.note < 13));
  m = {...m, cpu: m.pal ? 1662607 : 1789773};
  const isSample = c => KINDS[m.channels[c]] === 'DPCM', samples = new Samples(m);
  // The sample channel is a voice when at least one of its notes has a sample.
  const playsSample = c => {
    let inst = 0;
    return order.some(({frame}) => [...song.patterns.get(c + '/' + song.frames[frame][c])?.entries() ?? []].sort((a, b) => a[0] - b[0]).some(([, x]) => {if (x.inst < EMPTY) inst = x.inst; return x.note > 0 && x.note < 13 && samples.find(x, inst);}));
  };
  const ids = m.channels.map((_, c) => c).filter(c => heard(c) && (!isSample(c) || (playsSample(c) ? notes.add('DPCM samples became pulses and noise') : !notes.add('DPCM notes without a sample were left out'))));
  if (!ids.length) throw new Error('This song has no notes that can be converted.');
  const channels = ids.map(c => isSample(c) ? samples : Object.assign(new Channel(m, KINDS[m.channels[c]]), {negates: +(m.channels[c] === 0)})), voices = ids.map(() => ({sounding: false}));
  // A song with sweeps runs on two ticks for each of FamiTracker's. Everything else holds its steps for both.
  const sweeps = ids.some(c => KINDS[m.channels[c]] === '2A03' && order.some(({frame}) => [...song.patterns.get(c + '/' + song.frames[frame][c])?.values() ?? []].some(x => x.fx.some(([e, p]) => (e === SWEEP_UP || e === SWEEP_DOWN) && p & 7))));
  const parts = sweeps && m.rate <= 960 ? 2 : 1, bank = new Bank(parts);
  bank.add([[0, 0, 0, 0, null, false]], 0, 'Silence');
  // Tempo 0 (0CC and Dn) switches the tempo off: a row is as many ticks as the speed says, and Fxx is always a speed.
  const free = !song.tempo;
  let speed = song.speed, tempo = song.tempo || 2.5 * m.rate, debt = 0;
  // The level that Zxx left. A sample moves it all the time, so after one the usual loudness counts again.
  const dpcm = m.channels.findIndex(c => KINDS[c] === 'DPCM'), keys = new Samples(m); let dac = 0, ticks = 0;
  const patterns = [...order, ...extra.map(frame => ({frame, start: 0, end: song.rows, extra: true}))].map(({frame, start, end, extra}, number) => {
    const rows = [], frames = [], speeds = [], hex = frame.toString(16).toUpperCase().padStart(2, '0');
    for (const v of voices) v.volume = undefined;                      // every pattern states its volumes
    for (let r = start; r < end; r++) {
      const cells = m.channels.map((_, c) => cellAt(song, frame, c, r));
      for (const cell of cells) for (const [e, p] of cell?.fx ?? []) {
        if (e === SPEED && p) {if (free || p < m.split) speed = p; else {tempo = p; debt = 0;}}
        else if (LETTERS[e]) notes.add('the effect ' + LETTERS[e] + ' was ignored');
        else if (e > DELAYED_VOLUME && ![NOTE_RELEASE, TRANSPOSE, HARMONIC, VOLUME_TARGET].includes(e)) notes.add('an effect of a newer FamiTracker was ignored');
        else if (DPCM_ONLY.has(e)) notes.add('DPCM effects were ignored');
      }
      // speed * 2.5 * rate / tempo ticks per row, with the remainder carried on
      const ideal = speed * 2.5 * m.rate, length = Math.max(1, Math.ceil((ideal - debt) / tempo)); debt += length * tempo - ideal;
      if ((ticks += length) > 1e6) throw new Error('This song is hours long, which is too much for a project.');
      frames.push(length * parts); speeds.push(speed + '/' + tempo);
      const key = dpcm < 0 ? null : cells[dpcm], before = dac;
      if (key) {keys.row(key); dac = key.note === NOTE_OFF || key.note > 0 && key.note < 13 && keys.find(key) ? 0 : dacOf(key) ?? dac;}
      rows.push(ids.map((c, v) => {
        const cell = cells[c], filled = cell && (cell.note || cell.inst < EMPTY || cell.vol < 16 || cell.fx.length);
        const {kind} = channels[v], quieter = dac !== before && (kind === 'TRI' || kind === 'NOISE');
        if (quieter) channels[v].dac = dac;
        const known = r === start && number === loop;                  // the loop starts from a known state
        if (!filled && !quieter && !known) return null;
        if (filled) channels[v].row(cell);
        if (channels[v] === samples) return filled ? samples.event(cell, voices[v], bank) : null;
        return makeEvent(m, channels[v], filled ? cell : {note: 0, inst: EMPTY, vol: 16, fx: []}, voices[v], bank, known && !filled);
      }));
      for (const ch of channels) for (let i = 0; i < length; i++) ch.tick();
    }
    return {name: 'Frame ' + hex + (extra ? ' (not in the song)' : ''), rows, frames, speeds, extra};
  });
  if (extra.length) notes.add(extra.length === 1 ? 'one frame that the song never reaches is kept as an extra pattern' : extra.length + ' frames that the song never reaches are kept as extra patterns');
  const {macros, needed, off} = share(patterns, bank.macros, ids.length, most);
  return {patterns, macros, needed, off, parts, names: ids.map(c => VOICE_NAMES[m.channels[c]]), loop, count: order.length, voices: ids.length, notes: [...notes], ticks: patterns.slice(0, order.length).reduce((n, p) => n + p.frames.reduce((a, b) => a + b), 0)};
}

// The project of one song, and what was left out in words.
export function famiTrackerProject(m, number = 0) {
  const song = m.songs[number], {patterns, macros, loop, count, notes, needed, off, parts, ...result} = convert(m, song);
  if (macros.length > 256) throw new Error('This song needs ' + needed + ' different macros, and a project holds 256.');
  if (off > 3) notes.push(needed + ' different sounds share 256 macros, about ' + Math.round(off) + ' cents off');
  const playing = patterns.slice(0, count), steady = playing.every(p => new Set(p.speeds).size === 1), tempos = new Set(patterns.flatMap(p => p.speeds.map(s => Number(s.split('/')[1]))));
  const tempo = [...tempos][0], simple = parts === 1 && steady && tempos.size === 1 && m.rate === 60 && tempo >= 32 && tempo <= 255;
  const speeds = playing.map(p => Number(p.speeds[0].split('/')[0])), often = speeds.toSorted((a, b) => speeds.filter(s => s === b).length - speeds.filter(s => s === a).length || speeds.indexOf(a) - speeds.indexOf(b))[0];
  const groove = simple ? often : Math.max(1, Math.round(result.ticks / playing.reduce((n, p) => n + p.rows.length, 0)));
  const fill = (list, value) => [...list, ...Array(256 - list.length).fill(value)];
  const clean = cell => !cell || cell.macro === null && cell.volume === undefined ? null : {base: cell.base, macro: cell.macro, ...(cell.volume === undefined ? {} : {volume: cell.volume})};
  const title = (m.title || 'FamiTracker song') + (m.songs.length > 1 ? ' · ' + (song.name || 'Song ' + (number + 1)) : '');
  const project = {
    schema: 1, noiseTop: NOISE_TOP, voiceCount: result.voices, timingHz: m.rate * parts, framesPerRow: groove, groove: [groove], tempo: simple ? tempo : 150, autoMacro: true,
    name: title.slice(0, 80), ...(m.artist ? {artist: m.artist} : {}), subtitle: ((m.artist ? 'By ' + m.artist + ' · ' : '') + 'from FamiTracker').slice(0, 120),
    macros: macros.map(({name, steps, loop, slow}) => ({name, loopstart: loop, loopend: steps.length, rate: 1 / slow, releaseMacro: null,
      pitches: fill(steps.map(s => s[0] & 255), 0), relative: fill(steps.map(s => !s[5]), true), duties: fill(steps.map(s => s[1]), 0), volumes: fill(steps.map(s => s[2]), 255),
      ...(steps.some(s => s[4] !== null) ? {noiseFreq: fill(steps.map(s => s[4] === null ? 0 : s[4] + 1), 0)} : {}), ...(steps.some(s => s[3]) ? {fine: fill(steps.map(s => s[3] & 255), 0)} : {})})),
    patterns: patterns.map(p => ({name: p.name, loop: true, loopstart: 0, loopend: p.rows.length, ...(simple || p.frames.every(n => n === groove) ? {} : {frames: p.frames}), rows: p.rows.map(row => row.map(clean))})),
    mixer: result.names.map(name => ({name})), playMode: 'song', songLoop: loop !== null, songLoopStart: loop ?? 0, songOrder: playing.map((_, i) => i),
    ...(simple && speeds.some(s => s !== often) ? {songSlots: speeds.map(s => s === often ? null : {groove: [s]})} : {})
  };
  return {project, notes};
}

// tetris.0cc is called tetris.
export const fileTitle = name => String(name ?? '').replace(/^.*[\\/]/, '').replace(/(\.(ftm|0cc|dnm))+$/i, '').replaceAll('_', ' ').trim();

// ---- The plugin ----
// Asked with {api, name, bytes, song}: bytes is the file, song the number of the wanted song if it was asked before.
// Answers {project, notes}, or {songs: [name]} if there are several and none was chosen, or {error}. Plain data only.
export function answer({api, name, bytes, song}) {
  try {
    if (api !== API) throw new Error('This tracker and the FamiTracker importer do not know each other yet. Reload the page, or update the older one.');
    const module = readFamiTracker(new Uint8Array(bytes));
    module.title ||= fileTitle(name);                                  // many modules have no title of their own
    if (module.songs.length > 1 && song === undefined) return {songs: module.songs.map((s, i) => s.name || 'Song ' + (i + 1))};
    if (!module.songs[song ?? 0]) throw new Error('This module has no such song.');
    return famiTrackerProject(module, song ?? 0);
  } catch (error) {return {error: error.message};}
}
if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) globalThis.onmessage = event => globalThis.postMessage(answer(event.data));

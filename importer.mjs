// FamiTracker modules (.ftm, .0cc, .dnm and their text exports: 2A03, VRC6, VRC7, MMC5, N163 and 5B) as ESP32 Macro Tracker projects. See docs/conversion.md.
// One file without imports: a library for Node and pages, and by itself a Web Worker, which is how the tracker runs it.
//
// The module is played the way FamiTracker's driver does, one tick at a time: periods, instrument sequences,
// slides, vibrato, fine pitch, delays and cuts. Each event starts a macro that holds what the channel does from
// there on, so rows, notes and the volume column stay where they were written. Pitch keeps the chip's own tuning.
// PWM has no triangle or saw: the triangle becomes a square, the saw a narrow pulse, about as loud as they were.
// FM voices and wavetables are worked out as waves, and each wave becomes the pulse that comes closest.
// DPCM samples are decoded and followed tick by tick: their strongest pitch becomes a pulse, the rest noise.
//
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Kouzerumatsukite. The channel driver follows Dn-FamiTracker, Copyright (C) 2020-2026 D.P.C.M.,
// 0CC-FamiTracker, Copyright (C) 2014-2018 HertzDevil, and FamiTracker, Copyright (C) 2005-2020 Jonathan Liss.
export const API = 1, NOISE_TOP = 32000;                               // the tracker's plugin protocol, and its fastest noise clock

export const KINDS = ['2A03', '2A03', 'TRI', 'NOISE', 'DPCM', 'VRC6', 'VRC6', 'SAW', 'MMC5', 'MMC5', null, ...Array(8).fill('N163'), null, ...Array(6).fill('VRC7'), ...Array(3).fill('S5B')];
const VOICE_NAMES = ['Pulse 1', 'Pulse 2', 'Triangle', 'Noise', 'Samples', 'VRC6 pulse 1', 'VRC6 pulse 2', 'VRC6 saw', 'MMC5 pulse 1', 'MMC5 pulse 2', '',
  ...Array.from({length: 8}, (_, i) => 'N163 wave ' + (i + 1)), 'FDS', ...Array.from({length: 6}, (_, i) => 'VRC7 FM ' + (i + 1)), ...Array.from({length: 3}, (_, i) => '5B square ' + (i + 1))];
const LABELS = {'2A03': 'pulse', MMC5: 'pulse', VRC6: 'pulse', SAW: 'saw', TRI: 'triangle', NOISE: 'noise', DPCM: 'sample', N163: 'wave', VRC7: 'FM', S5B: 'square'};
const [SPEED, JUMP, SKIP, HALT, EVOL, PORTA, PORTA_OFF, SWEEP_UP, SWEEP_DOWN, ARPEGGIO, VIBRATO, TREMOLO, PITCH, DELAY, DAC, UP, DOWN, DUTY, OFFSET, SLIDE_UP, SLIDE_DOWN, VOLUME_SLIDE, CUT, RETRIGGER, DELAYED_VOLUME]
  = Array.from({length: 25}, (_, i) => i + 1);
const DPCM_RATE = 29, ENV_SHAPE = 30, ENV_HIGH = 31, ENV_LOW = 32, S5B_NOISE = 33, FM_PORT = 34, FM_WRITE = 35;
const NOTE_RELEASE = 36, GROOVE = 37, TRANSPOSE = 38, HARMONIC = 43, VOLUME_TARGET = 44;                         // 0CC and Dn
const FROM_FILE = {33: 36, 34: 37, 35: 38, 36: 39, 37: 40, 38: 41, 39: 33, 40: 34, 41: 35};        // files number these effects in another order
const LETTERS = {[EVOL]: 'Exx'};
const KNOWN = new Set([DPCM_RATE, ENV_SHAPE, ENV_HIGH, ENV_LOW, S5B_NOISE, FM_PORT, FM_WRITE, NOTE_RELEASE, GROOVE, TRANSPOSE, HARMONIC, VOLUME_TARGET]);
const DPCM_ONLY = new Set([OFFSET, RETRIGGER]);
const VOL = 0, ARP = 1, PIT = 2, HIP = 3, DUT = 4, RELEASE = 13, NOTE_OFF = 14, ECHO = 15, EMPTY = 64, HOLD = 255;
const starts = note => note > 0 && note < 13 || note === ECHO;
const mod = (n, m) => (n % m + m) % m, clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const even = n => {const f = Math.floor(n), d = n - f; return d > .5 || d === .5 && f % 2 ? f + 1 : f;};   // halves go to the even side

// ---- The file ----
const MAGIC = ['FamiTracker Module', 'Dn-FamiTracker Module'];
// A malformed module must not allocate arrays from unchecked 32-bit counts or tie up a worker forever.
export const MAX_MODULE_BYTES = 16 * 1024 * 1024;
const MAX_BLOCKS = 128, MAX_PATTERN_CELLS = 262144, MAX_SAMPLE_BYTES = 16384,
  MAX_RAW_MACROS = 4096, MAX_RAW_STEPS = 1000000, MAX_CONVERSION_WORK = 4000000, MAX_SHARE_WORK = 200000000, MAX_SAMPLE_TICKS = 32768, MAX_DRAWN = 524288;   // real songs were seen to need up to 2951, 320 thousand, 930 thousand, 84 million, 7550 and 324 thousand
const tooMuch = () => {throw new Error('This module is too complex to convert safely. Try a smaller song or the usual conversion choices.');};
const latin = bytes => {let text = ''; for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096)); return text;};
export const isFamiTracker = bytes => MAGIC.some(text => latin(bytes.subarray(0, text.length)) === text);
export const isFamiTrackerText = bytes => /^(?:\xef\xbb\xbf)?\s*#\s*(?:\w+-)?FamiTracker text export/i.test(latin(bytes.subarray(0, 200)));
// Block versions from FamiTracker 0.3.5 on, and those of 0CC and Dn.
const BLOCKS = {PARAMS: [2, 9], HEADER: [2, 4], INSTRUMENTS: [2, 7], SEQUENCES: [3, 6], SEQUENCES_VRC6: [3, 6], SEQUENCES_N163: [0, 1], SEQUENCES_N106: [0, 1], SEQUENCES_S5B: [0, 1], FRAMES: [2, 3], PATTERNS: [2, 6], 'DPCM SAMPLES': [1, 1]};
class Reader {
  constructor(bytes, name) {this.bytes = bytes; this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length); this.p = 0; this.name = name;}
  damaged() {throw new Error('This FamiTracker module is damaged' + (this.name ? ' in ' + this.name : '') + '.');}
  need(n) {if (!Number.isInteger(n) || n < 0 || this.p + n > this.bytes.length) this.damaged();}
  count(max, least = 1) {const n = this.int(); if (n < 0 || n > max || n * least > this.left) this.damaged(); return n;}
  range(n, min, max) {if (!Number.isInteger(n) || n < min || n > max) this.damaged(); return n;}
  byte() {this.need(1); return this.bytes[this.p++];}
  signed() {this.need(1); return this.view.getInt8(this.p++);}
  int() {this.need(4); this.p += 4; return this.view.getInt32(this.p - 4, true);}
  take(n) {this.need(n); this.p += n; return this.bytes.subarray(this.p - n, this.p);}
  text() {const start = this.p; while (this.byte()) if (this.p - start > 4096) this.damaged(); return latin(this.bytes.subarray(start, this.p - 1));}
  get left() {return this.bytes.length - this.p;}
}
function readLevels(m, json) {
  try {for (const [key, value] of Object.entries(JSON.parse(json))) if (/^(apu1|apu2|vrc6|vrc7|mmc5|n163|s5b)-offset$/.test(key) && Math.abs(value) <= 240) m.levels[key.slice(0, -7)] = value / 10;} catch {}
}
const NO_FDS = 'This module uses the FDS. Every other chip can be converted, but not this one so far.';
// The numbers of the channels that a set of chips has, in the order of FamiTracker.
function channelsOf(chips, n163) {
  const span = (from, n) => Array.from({length: n}, (_, i) => from + i);
  return [span(0, 5), chips & 1 ? span(5, 3) : [], chips & 8 ? span(8, 2) : [], chips & 16 ? span(11, n163) : [], chips & 2 ? span(20, 6) : [], chips & 32 ? span(26, 3) : []].flat();
}
export function readFamiTracker(bytes) {
  if (!(bytes instanceof Uint8Array) || !isFamiTracker(bytes) && !isFamiTrackerText(bytes)) throw new Error('This is not a FamiTracker module.');
  if (bytes.byteLength > MAX_MODULE_BYTES) throw new Error('This FamiTracker module is larger than 16 MiB.');
  if (isFamiTrackerText(bytes)) return readText(bytes);
  const file = new Reader(bytes), blocks = Object.create(null);
  file.p = MAGIC.find(text => latin(bytes.subarray(0, text.length)) === text).length;
  file.int();
  let numberOfBlocks = 0;
  while (file.left >= 24 && latin(bytes.subarray(file.p, file.p + 3)) !== 'END') {
    const name = latin(file.take(16)).replace(/\0[^]*$/, ''), version = file.int();
    if (!name || Object.hasOwn(blocks, name) || ++numberOfBlocks > MAX_BLOCKS) file.damaged();
    blocks[name] = {version, data: file.take(file.int())};
  }
  if (!/^[^]{0,4}END/.test(latin(bytes.subarray(file.p, file.p + 7)))) file.damaged();   // some converters leave a byte too many before it
  const open = (name, optional) => {
    const block = blocks[name];
    if (!block) {if (optional) return null; throw new Error('This FamiTracker module has no ' + name + ' block.');}
    const [oldest, newest] = BLOCKS[name];
    if (block.version < oldest || block.version > newest) throw new Error('This module was saved by ' + (block.version < oldest ? 'a very old' : 'an unknown') + ' version of FamiTracker (' + name + ' ' + block.version + ').' + (block.version < oldest ? ' Save it again with FamiTracker 0.4.6 or newer.' : ''));
    return Object.assign(new Reader(block.data, name), {version: block.version});
  };
  const m = {}, params = open('PARAMS'), chips = params.byte(), {version} = params;
  const count = params.int();
  if (chips & 4 && count > 5) throw new Error(NO_FDS);
  m.pal = params.int() === 1;
  if (version >= 7) {const type = params.int(), rate = params.int(); m.rate = type === 1 && rate ? Math.round(1e6 / rate) : 0;} else m.rate = params.int();
  m.rate ||= m.pal ? 50 : 60;
  m.newVibrato = version > 2 && params.int() === 1; if (version >= 9) params.int();
  if (version > 3 && version < 7) {params.int(); params.int();}
  m.n163 = version >= 5 && chips & 16 ? params.int() : 1;              // N163 channels: the more there are, the lower each one's rate
  m.split = version >= 6 ? params.int() : 21;
  m.tuning = version === 8 ? params.signed() + params.signed() / 100 : 0;
  if (count < 5 || count > KINDS.length || m.rate < 12 || m.rate > 1920 || m.n163 < 1 || m.n163 > 8) throw new Error('This FamiTracker module has settings that make no sense.');
  const info = blocks.INFO?.data ?? new Uint8Array(96), string = i => latin(info.subarray(i * 32, i * 32 + 32)).replace(/\0[^]*$/, '').trim();
  m.title = string(0); m.artist = string(1); m.copyright = string(2);
  // 0CC and Dn: slides in steps of 1/32 semitone, the tuning of the whole song, and in Dn how loud each chip is, in 1/10 dB.
  m.linear = false; m.levels = {};
  if (blocks.PARAMS_EXTRA) {const r = new Reader(blocks.PARAMS_EXTRA.data, 'PARAMS_EXTRA'); m.linear = r.int() !== 0; if (blocks.PARAMS_EXTRA.version >= 2) m.tuning = r.signed() + r.signed() / 100;}
  if (blocks.JSON && blocks.JSON.data.length <= 1024 * 1024) readLevels(m, latin(blocks.JSON.data).replace(/\0[^]*$/, ''));

  const header = open('HEADER'), songs = header.byte() + 1;
  m.songs = Array.from({length: songs}, () => ({name: header.version >= 3 ? header.text().trim() : '', columns: [], patterns: new Map()}));
  m.channels = Array.from({length: count}, () => {const id = header.byte(); for (const song of m.songs) song.columns.push(header.range(header.byte(), 0, 3) + 1); return id;});
  // FamiTracker goes by the chips and does not read the numbers of the channels, which some converters leave wrong.
  const order = channelsOf(chips, m.n163);
  if (count === order.length) m.channels = order;
  if (count > 5) m.pal = false;                                        // these chips only exist on NTSC
  if (m.channels.some(id => !KINDS[id]) || new Set(m.channels).size !== m.channels.length) throw new Error('This module has channels that can not be converted.');

  const sequences = new Map();
  for (const [name, chip] of [['SEQUENCES', '2A03'], ['SEQUENCES_VRC6', 'VRC6'], ['SEQUENCES_N163', 'N163'], ['SEQUENCES_N106', 'N163'], ['SEQUENCES_S5B', 'S5B']]) {
    const r = open(name, true); if (!r) continue;
    const inside = r.version === 4 || chip === 'N163' || chip === 'S5B', list = Array.from({length: r.count(640, 13)}, () => {
      const index = r.range(r.int(), 0, 127), kind = r.range(r.int(), 0, 4), size = r.byte(), s = {loop: r.int(), release: -1, setting: 0, items: []};
      if (inside) {s.release = r.int(); s.setting = r.int();}
      s.items = Array.from({length: size}, () => r.signed()); if (s.loop < 0 || s.loop >= size) s.loop = -1;
      sequences.set(chip + index + '/' + kind, s); return s;
    });
    if (!inside && r.version === 5) for (let index = 0; index < 128; index++) for (let kind = 0; kind < 5; kind++) {
      const release = r.int(), setting = r.int(), s = sequences.get(chip + index + '/' + kind); if (s) Object.assign(s, {release, setting});
    }
    if (!inside && r.version >= 6) for (const s of list) {s.release = r.int(); s.setting = r.int();}
    for (const s of list) if (s.release < 0 || s.release >= s.items.length) s.release = -1;
  }
  m.instruments = new Map();
  const r = open('INSTRUMENTS');
  for (let n = r.count(64, 9); n > 0; n--) {
    const index = r.range(r.int(), 0, 63), type = r.byte(), chip = {1: '2A03', 2: 'VRC6', 3: 'VRC7', 4: 'FDS', 5: 'N163', 6: 'S5B'}[type];
    if (!chip || m.instruments.has(index)) r.damaged();
    // Instruments for other chips stay in a module when their chip is switched off. Those with sequences can be played here too.
    const flags = chip === 'VRC7' || chip === 'FDS' ? [] : Array.from({length: r.count(5, 2)}, () => [r.byte(), r.byte()]);
    let keys = null, patch = null, waves = null;
    if (chip === 'VRC7') {const number = r.range(r.int(), 0, 15); patch = {number, own: [...r.take(8)]};}
    if (chip === 'FDS') {r.take(64 + 32 + 12); for (let i = 0; i < 3; i++) {const size = r.byte(); r.take(12 + size);}}
    if (chip === 'N163') {
      const size = r.int(); r.int(); if (r.version >= 8) r.int();
      const number = r.int(); if (size < 4 || size > 256 || number < 1 || number > 64) throw new Error('This FamiTracker module is damaged in INSTRUMENTS.');
      waves = Array.from({length: number}, () => [...r.take(size)].map(x => x & 15));
    }
    // Which DPCM sample each key plays, how fast, and from where: [sample from 1, rate and loop bit, first level].
    if (chip === '2A03') {
      keys = new Uint8Array(288).fill(255);
      const list = r.version >= 7 ? Array.from({length: r.count(96, 4)}, () => null) : Array(96).fill(null);
      list.forEach((_, i) => {const key = r.version >= 7 ? r.byte() : i, sample = r.byte(), setting = r.byte(), first = r.version > 5 ? r.byte() : 255; if (key < 96) keys.set([sample, setting, first], key * 3);});
      for (let k = 0; k < 288; k += 3) if (keys[k] === 255) keys[k] = 0;
    }
    const name = latin(r.take(r.count(4096))).trim();
    m.instruments.set(index, {chip, name, keys, patch, waves, sequences: Array.from({length: 5}, (_, kind) => flags[kind]?.[0] ? sequences.get(chip + flags[kind][1] + '/' + kind) ?? null : null)});
  }
  const d = open('DPCM SAMPLES', true); m.samples = new Map();
  if (d) for (let n = d.range(d.byte(), 0, 64); n > 0; n--) {
    const index = d.byte(), name = latin(d.take(d.count(4096))).trim(), bits = d.take(d.count(MAX_SAMPLE_BYTES));
    if (m.samples.has(index)) d.damaged();
    m.samples.set(index, {name, bits});
  }
  const f = open('FRAMES');
  for (const song of m.songs) {
    const frames = f.int(); Object.assign(song, {speed: f.int(), tempo: f.version >= 3 ? f.int() : m.pal ? 125 : 150});
    if (f.version < 3 && song.speed >= 20) {song.tempo = song.speed; song.speed = 6;}
    song.rows = f.int();
    if (song.rows < 1 || song.rows > 256 || frames < 1 || frames > 256 || song.speed < 0 || song.speed > 255 || song.tempo < 0 || song.tempo > 255) throw new Error('This FamiTracker module is damaged in FRAMES.');
    song.frames = Array.from({length: frames}, () => [...f.take(count)]);
  }
  // Grooves of 0CC: speeds that take turns, row by row.
  m.grooves = new Map();
  if (blocks.GROOVES) {
    const r = new Reader(blocks.GROOVES.data, 'GROOVES');
    for (let n = r.byte(); n > 0; n--) {const index = r.byte(), size = r.range(r.byte(), 1, 255); m.grooves.set(index, [...r.take(size)].map(x => x || 1));}
    const flags = r.byte(); m.songs.forEach((song, i) => {if (i < flags && r.byte() === 1) song.groove = song.speed;});
  }
  const p = open('PATTERNS'); let cellsRead = 0;
  while (p.left) {
    const song = m.songs[p.range(p.int(), 0, songs - 1)], channel = p.range(p.int(), 0, count - 1), index = p.range(p.int(), 0, 255), rows = new Map(), short = p.version >= 6;
    const cells = p.count(256, 5); if ((cellsRead += cells) > MAX_PATTERN_CELLS) tooMuch();
    if (song.patterns.has(channel + '/' + index)) p.damaged();
    for (let n = cells; n > 0; n--) {
      const row = short ? p.byte() : p.range(p.int(), 0, 255), [note, octave, inst, vol] = p.take(4), fx = Array.from({length: short ? 4 : song.columns[channel]}, () => {const e = p.byte(); return [e, short && !e ? 0 : p.byte()];});
      if (note > 15 || (starts(note) && octave > (note === ECHO ? 3 : 7)) || inst > EMPTY && inst !== HOLD || vol > 16 || rows.has(row)) p.damaged();
      const old = ([e, x]) => p.version > 2 ? [e, x] : e === PORTA_OFF ? [PORTA, 0] : e === PORTA && x < 255 ? [e, x + 1] : [e, x];
      const kind = KINDS[m.channels[channel]], turned = p.version === 3 && kind === 'VRC7' ? {[UP]: DOWN, [DOWN]: UP} : {};
      rows.set(row, {note, octave, inst, vol, fx: fx.filter(e => e[0]).map(old).map(([e, p]) => [turned[e] ?? FROM_FILE[e] ?? e, p])});
    }
    song?.patterns.set(channel + '/' + index, rows);
  }
  return m;
}

// ---- The text form ----
// What File > Export text of FamiTracker, 0CC and Dn writes: a line for each thing, a keyword and its values. Read as strictly as they do,
// and into the same module as the binary form. Keywords that change nothing here (comments, bookmarks, the FDS) are passed over.
const NOTES = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11}, EFFECTS = {F: SPEED, B: JUMP, D: SKIP, C: HALT, E: EVOL, 3: PORTA, H: SWEEP_UP, I: SWEEP_DOWN, 0: ARPEGGIO, 4: VIBRATO, 7: TREMOLO, P: PITCH, G: DELAY, Z: DAC, 1: UP, 2: DOWN,
  V: DUTY, Y: OFFSET, Q: SLIDE_UP, R: SLIDE_DOWN, A: VOLUME_SLIDE, S: CUT, X: RETRIGGER, M: DELAYED_VOLUME, J: 28, W: DPCM_RATE, L: NOTE_RELEASE, O: GROOVE, T: TRANSPOSE, '=': 42, K: HARMONIC, N: VOLUME_TARGET};
const CHIP_EFFECTS = {S5B: {H: ENV_SHAPE, I: ENV_HIGH, J: ENV_LOW, W: S5B_NOISE}, VRC7: {H: FM_PORT, I: FM_WRITE}, N163: {Z: 39}};
const MACRO_CHIPS = {MACRO: '2A03', MACROVRC6: 'VRC6', MACRON163: 'N163', MACROS5B: 'S5B'}, INSTRUMENT_CHIPS = {INST2A03: '2A03', INSTVRC6: 'VRC6', INSTVRC7: 'VRC7', INSTN163: 'N163', INSTS5B: 'S5B'};
const PASSED_OVER = new Set(['COMMENT', 'DETUNE', 'INSTFDS', 'FDSWAVE', 'FDSMOD', 'FDSMACRO', 'BOOKMARK', 'USEEXTERNALOPLL', 'OPLLPATCH']);
function readText(bytes) {
  let all; try {all = new TextDecoder('utf-8', {fatal: true}).decode(bytes);} catch {all = latin(bytes);}
  const m = {pal: false, rate: 0, newVibrato: false, n163: 1, split: 32, tuning: 0, title: '', artist: '', copyright: '', linear: false, levels: {}, songs: [], instruments: new Map(), samples: new Map(), grooves: new Map()};
  const sequences = new Map(), uses = new Map(), grooved = new Set(), json = []; let chips = 0, clock = 0, line = 0, words = [], at = 0, sample = null, filled = 0, rows = null, cells = 0;
  const wrong = what => {throw new Error('This FamiTracker text is damaged: line ' + line + ', ' + what + '.');};
  const next = () => at < words.length ? words[at++] : wrong('something is missing at its end'), more = () => at < words.length;
  const within = (n, word, min, max) => n >= min && n <= max ? n : wrong(word + ' is not between ' + min + ' and ' + max);
  const int = (min, max) => {const word = next(); return /^[+-]?\d+$/.test(word) ? within(Number(word), word, min, max) : wrong('"' + word + '" is not a number');};
  const hex = (max, word = next()) => /^[\da-f]+$/i.test(word) ? within(parseInt(word, 16), word, 0, max) : wrong('"' + word + '" is not a hexadecimal number');
  const colon = () => {const word = next(); if (word !== ':') wrong('there is "' + word + '" in the place of a colon');};
  const list = (min, max, most) => {colon(); const items = []; while (more()) {if (items.length >= most) wrong('the list is too long'); items.push(int(min, max));} return items;};
  const song = () => m.songs.at(-1) ?? wrong('there is no TRACK before it'), instrument = chip => {const found = m.instruments.get(int(0, 63)); return found?.chip === chip ? found : wrong('there is no such ' + chip + ' instrument');};
  function cell(text, kind, columns) {
    const parts = text.trim().split(/\s+/), [pitch = '', inst = '', vol = ''] = parts, c = {note: 0, octave: 0, inst: EMPTY, vol: 16, fx: []};
    if (parts.length !== 3 + columns) wrong('"' + text.trim() + '" should have ' + (3 + columns) + ' parts');
    if (pitch === '---') c.note = NOTE_OFF; else if (pitch === '===') c.note = RELEASE;
    else if (kind === 'NOISE' && /^[\da-f]..$/i.test(pitch)) {const n = parseInt(pitch[0], 16); c.note = n % 12 + 1; c.octave = Math.floor(n / 12);}
    else if (/^\^-[0-3]$/.test(pitch)) {c.note = ECHO; c.octave = Number(pitch[2]);}
    else if (/^[a-g][-.#+bf][0-7]$/i.test(pitch)) {c.note = mod(NOTES[pitch[0].toUpperCase()] + ('#+'.includes(pitch[1]) ? 1 : 'bf'.includes(pitch[1]) ? -1 : 0), 12) + 1; c.octave = Number(pitch[2]);}
    else if (pitch !== '...') wrong('"' + pitch + '" is not a note');
    if (inst === '&&') c.inst = HOLD; else if (inst !== '..') c.inst = hex(63, inst);
    if (vol !== '.') c.vol = hex(15, vol);
    for (const word of parts.slice(3)) if (word !== '...') {
      const letter = word[0].toUpperCase(), effect = CHIP_EFFECTS[kind]?.[letter] ?? EFFECTS[letter];
      if (!effect || !/^.[\da-f]{2}$/i.test(word)) wrong('"' + word + '" is not an effect'); c.fx.push([effect, parseInt(word.slice(1), 16)]);
    }
    return c.note || c.inst !== EMPTY || c.vol !== 16 || c.fx.length ? c : null;
  }
  const settle = () => {if (chips & 4) throw new Error(NO_FDS); m.channels = channelsOf(chips, m.n163);};
  for (const text of all.replace(/^\ufeff/, '').split(/\r\n|\r|\n/)) {
    line++; if (/^\s*(#|$)/.test(text)) continue;
    const row = /^\s*ROW\s+([\da-f]{1,2})\s*:\s(.*)$/i.exec(text);
    if (row) {
      const parts = row[2].split(/\s:\s/), index = parseInt(row[1], 16), {columns} = song();
      if (rows === null) wrong('there is no PATTERN before it'); if (parts.length !== m.channels.length) wrong('it has ' + parts.length + ' channels and not ' + m.channels.length);
      parts.forEach((part, channel) => {const c = cell(part, KINDS[m.channels[channel]], columns[channel]); if (!c) return; if (++cells > MAX_PATTERN_CELLS) tooMuch(); const key = channel + '/' + rows, {patterns} = song(); if (!patterns.has(key)) patterns.set(key, new Map()); patterns.get(key).set(index, c);});
      continue;
    }
    words = [...text.matchAll(/"((?:[^"]|"")*)"|\S+/g)].map(w => w[1] === undefined ? w[0] : w[1].replaceAll('""', '"')); at = 1;
    const keyword = words[0].toUpperCase(); if (PASSED_OVER.has(keyword)) continue;
    if (keyword === 'TITLE') m.title = next().trim(); else if (keyword === 'AUTHOR') m.artist = next().trim(); else if (keyword === 'COPYRIGHT') m.copyright = next().trim();
    else if (keyword === 'MACHINE') m.pal = int(0, 1) === 1; else if (keyword === 'FRAMERATE') m.rate = int(0, 1920); else if (keyword === 'EXPANSION') chips = int(0, 255);
    else if (keyword === 'VIBRATO') m.newVibrato = int(0, 1) === 1; else if (keyword === 'SPLIT') m.split = int(0, 255); else if (keyword === 'N163CHANNELS') m.n163 = int(1, 8);
    else if (keyword === 'PLAYBACKRATE') {const type = int(0, 2), us = int(0, 65535); clock = type === 1 && us ? Math.round(1e6 / us) : 0;}
    else if (keyword === 'TUNING') m.tuning = int(-12, 12) + int(-100, 100) / 100; else if (keyword === 'LINEARPITCH') m.linear = int(0, 1) === 1; else if (keyword === 'JSON') json.push(next());
    else if (Object.hasOwn(MACRO_CHIPS, keyword)) {
      const kind = int(0, 4), index = int(0, 127), s = {loop: int(-1, 255), release: int(-1, 255), setting: int(0, 255), items: null}; s.items = list(-128, 127, 255);
      if (s.loop >= s.items.length) s.loop = -1; if (s.release >= s.items.length) s.release = -1; sequences.set(MACRO_CHIPS[keyword] + index + '/' + kind, s);
    } else if (Object.hasOwn(INSTRUMENT_CHIPS, keyword)) {
      const chip = INSTRUMENT_CHIPS[keyword], index = int(0, 63), made = {chip, name: '', keys: chip === '2A03' ? Uint8Array.from({length: 288}, (_, k) => k % 3 === 2 ? 255 : 0) : null, patch: null, waves: null, sequences: Array(5).fill(null)};
      if (chip === 'VRC7') made.patch = {number: int(0, 15), own: Array.from({length: 8}, () => hex(255))}; else uses.set(made, Array.from({length: 5}, () => int(-1, 127)));
      if (chip === 'N163') {const size = int(4, 256); int(0, 255); made.waves = Array.from({length: int(1, 64)}, () => Array(size).fill(0));}
      made.name = more() ? next().trim() : ''; m.instruments.set(index, made);
    } else if (keyword === 'N163WAVE') {const {waves} = instrument('N163'), index = int(0, waves.length - 1), wave = list(0, 15, waves[index].length); if (wave.length < waves[index].length) wrong('the wave is too short'); waves[index] = wave;}
    else if (keyword === 'KEYDPCM') {
      const {keys} = instrument('2A03'), key = int(0, 7) * 12 + int(0, 11), number = int(0, 63) + 1, pitch = int(0, 15), loops = int(0, 1); int(0, 255);
      const first = more() ? int(-1, 127) : -1; keys.set([number, pitch | loops << 7, first < 0 ? 255 : first], key * 3);
    } else if (keyword === 'DPCMDEF') {const index = int(0, 63); sample = {bits: new Uint8Array(int(0, MAX_SAMPLE_BYTES)), name: more() ? next().trim() : ''}; filled = 0; m.samples.set(index, sample);}
    else if (keyword === 'DPCM') {colon(); if (!sample) wrong('there is no DPCMDEF before it'); while (more()) {if (filled >= sample.bits.length) wrong('the sample is longer than it says'); sample.bits[filled++] = hex(255);}}
    else if (keyword === 'GROOVE') {const index = int(0, 31), size = int(1, 255), steps = list(1, 255, size); if (steps.length < size) wrong('the groove is too short'); m.grooves.set(index, steps);}
    else if (keyword === 'USEGROOVE') for (const number of list(1, 256, 256)) grooved.add(number - 1);
    else if (keyword === 'TRACK') {
      if (!m.songs.length) settle(); if (m.songs.length >= 256) tooMuch();
      m.songs.push({rows: int(1, 256), speed: int(0, 255), tempo: int(0, 255), name: more() ? next().trim() : '', columns: m.channels.map(() => 1), frames: [], patterns: new Map()}); rows = null;
    } else if (keyword === 'COLUMNS') {const columns = list(1, 4, 64), s = song(); if (columns.length !== s.columns.length) wrong('it has ' + columns.length + ' channels and not ' + s.columns.length); s.columns = columns;}
    else if (keyword === 'ORDER') {const s = song(), index = hex(255), frame = []; colon(); while (more()) frame.push(hex(255)); if (frame.length !== m.channels.length) wrong('it has ' + frame.length + ' channels and not ' + m.channels.length); s.frames[index] = frame;}
    else if (keyword === 'PATTERN') {song(); rows = hex(255);}
    else wrong('"' + words[0] + '" is unknown');
  }
  if (!m.songs.length) throw new Error('This FamiTracker text has no TRACK, so there is no music in it.');
  if (m.channels.length > 5) m.pal = false;                            // these chips only exist on NTSC
  m.rate = clock || m.rate || (m.pal ? 50 : 60); if (m.rate < 12) throw new Error('This FamiTracker module has settings that make no sense.');
  if (json.length) readLevels(m, json.join('\n'));                     // Dn cuts it into lines
  m.songs.forEach((s, i) => {if (grooved.has(i)) s.groove = s.speed; s.frames = Array.from({length: Math.max(1, s.frames.length)}, (_, k) => s.frames[k] ?? m.channels.map(() => 0));});
  for (const [made, numbers] of uses) made.sequences = numbers.map((n, kind) => n < 0 ? null : sequences.get(made.chip + n + '/' + kind) ?? null);
  return m;
}
const cellAt = (song, frame, channel, row) => song.patterns.get(channel + '/' + song.frames[frame][channel])?.get(row);

// ---- The driver ----
// Behaves like the channel handlers of Dn-FamiTracker, checked against them tick by tick; the comments name what is easy to
// get wrong. Effects and sequences work on the same period, effects first, so a sequence may overrule a slide.
const DEPTH = [1, 1.5, 2.5, 4, 5, 7, 10, 12, 14, 17, 22, 30, 44, 64, 96, 128], OLD_DEPTH = [1, 1, 2, 3, 4, 7, 8, 15, 16, 31, 32, 63, 64, 127, 128, 255];
const TAU = Math.PI * 2;
// ---- The FM voice of the VRC7 ----
// Two sines, one bending the other, each with its own envelope. The envelopes run as in emu2413 (Copyright (c) 2001-2019
// Mitsutaka Okazaki, MIT License); the wave of a moment is worked out from both levels. Its slow vibrato is left out, its tremolo is its average.
const PATCHES = [[], [3, 33, 5, 6, 232, 129, 66, 39], [19, 65, 20, 13, 216, 246, 35, 18], [17, 17, 8, 8, 250, 178, 32, 18], [49, 97, 12, 7, 168, 100, 97, 39], [50, 33, 30, 6, 225, 118, 1, 40], [2, 1, 6, 0, 163, 226, 244, 244],
  [33, 97, 29, 7, 130, 129, 17, 7], [35, 33, 34, 23, 162, 114, 1, 23], [53, 17, 37, 0, 64, 115, 114, 1], [181, 1, 15, 15, 168, 165, 81, 2], [23, 193, 36, 7, 248, 248, 34, 18], [113, 35, 17, 6, 101, 116, 24, 22], [1, 2, 211, 5, 201, 149, 3, 2],
  [97, 99, 12, 0, 148, 192, 51, 246], [33, 114, 13, 0, 193, 213, 86, 6]];      // Nuke.YKT's reading of the chip
const KEY_LEVEL = [0, 9, 12, 13.875, 15, 16.125, 16.875, 17.625, 18, 18.75, 19.125, 19.5, 19.875, 20.25, 20.625, 21], MULTIPLE = [.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12, 12, 15, 15];
const EG_STEPS = [[0, 1, 0, 1, 0, 1, 0, 1], [0, 1, 0, 1, 1, 1, 0, 1], [0, 1, 1, 1, 0, 1, 1, 1], [0, 1, 1, 1, 1, 1, 1, 1]], ATTACK = 0, DECAY = 1, SUSTAIN = 2, FADE = 3, DAMP = 4;
class FM {
  own = [0, 0, 0, 0, 0, 0, 0, 0]; patch = 0; number = 0; block = 0; volume = 0; pressed = false; late = false; count = 0;
  slots = [{state: FADE, level: 127}, {state: FADE, level: 127}];      // the one that bends, the one that is heard; 3/8 dB down per level
  copy() {const c = Object.assign(new FM(), this); c.own = [...this.own]; c.slots = this.slots.map(s => ({...s})); return c;}
  key() {return [this.patch, this.patch ? '' : this.own, this.number, this.block, this.volume, +this.pressed, +this.late, this.slots.some(s => s.moves) ? this.count : '', ...this.slots.flatMap(s => [s.state, s.level])].join(' ');}
  set(patch, number, block, volume) {Object.assign(this, {patch, number, block, volume});}
  press(again) {
    this.late = again;
    if (this.pressed && !again) return;
    this.pressed = true; this.count = 0; for (const s of this.slots) s.state = DAMP;
  }
  release(slowly) {this.late = slowly; if (this.pressed) {this.pressed = false; this.slots[1].state = FADE;}}
  part(i) {
    const b = this.patch ? PATCHES[this.patch] : this.own;
    return {steady: b[i] >> 5 & 1, scaled: b[i] >> 4 & 1, multiple: MULTIPLE[b[i] & 15], attack: b[4 + i] >> 4, decay: b[4 + i] & 15, sustain: b[6 + i] >> 4, release: b[6 + i] & 15,
      total: i ? (15 - this.volume) * 8 : (b[2] & 63) * 2, slope: b[2 + i] >> 6, trembles: b[i] >> 7 ? 6 : 0, half: b[3] >> 3 + i & 1, feedback: b[3] & 7};
  }
  // How far the level of a part is down: its own, and more for high notes.
  down(part) {
    const by = part.slope ? Math.trunc(2 * KEY_LEVEL[this.number >> 5] - 6 * (7 - this.block)) : 0;
    return part.total + part.trembles + (by > 0 ? Math.trunc((by >> 3 - part.slope) / .375) : 0);
  }
  run(samples) {
    for (let i = 0; i < 2; i++) {
      const slot = this.slots[i], part = this.part(i), above = part.scaled ? this.block << 1 | this.number >> 8 : this.block >> 1; let n = 0;
      while (n < samples) {
        const {state} = slot, rate = !i && !this.pressed ? 0 : [part.attack, part.decay, part.steady ? 0 : part.release, this.late ? 5 : part.steady ? part.release : 7, 12][state];
        if (state === DECAY && slot.level >> 3 === part.sustain) {slot.state = SUSTAIN; continue;}
        slot.moves = rate > 0 && (state < SUSTAIN || state === DAMP || slot.level < 127); if (!slot.moves) break;
        const high = Math.min(15, rate + (above >> 2)), low = above & 3, shift = high < (state === ATTACK ? 12 : 13) ? 13 - high : 0, period = state === ATTACK ? shift > 2 ? 1 << shift : 4 : 1 << shift;
        const at = this.count + n, next = shift || state === ATTACK ? Math.ceil((at + 1) / period) * period : at + 1; n += next - at;
        if (n > samples) break;
        const turn = EG_STEPS[low];
        if (state === ATTACK) {
          for (let k = 0; k < 4 && slot.level; k++) {                  // four samples in a row share a step
            const by = high === 15 ? 0 : high >= 12 ? 16 - high - turn[(next & 12) >> 1] : turn[next >> shift & 7] ? 4 : 0;
            if (by) slot.level = Math.max(0, slot.level - (slot.level >> by) - 1);
          }
          if (!slot.level) slot.state = DECAY;
        } else {
          slot.level = Math.min(127, slot.level + (high === 15 ? 2 : high === 14 ? turn[(next & 12) >> 1] + 1 : high === 13 ? turn[(next & 12) >> 1 | next & 1] : turn[next >> shift & 7]));
          if (state === DAMP && slot.level >= 123) {if (Math.min(15, part.attack + (above >> 2)) === 15) {slot.state = DECAY; slot.level = 0;} else slot.state = ATTACK;}
        }
      }
    }
    this.count += samples;
  }
  // What sounds now: [the wave's name, its frequency, how loud, a function that draws it].
  sound() {
    const [bends, heard] = [this.part(0), this.part(1)], gone = this.slots[1].level > 123, down = this.slots[1].level + this.down(heard);
    const deep = this.slots[0].level > 123 ? 127 : Math.min(127, Math.round((this.slots[0].level + this.down(bends)) / 4) * 4), loud = gone || down > 126 ? 0 : 10 ** (-.375 * down / 20);
    const both = bends.multiple % 1 || heard.multiple % 1 ? 2 : 1, a = bends.multiple * both, b = heard.multiple * both, {feedback} = bends, forms = bends.half + heard.half * 2;
    // While the heard sine stands out, it is the pitch; bent more, the wave repeats at their common one. That is decided at the note's
    // strongest moment, or it would jump an octave while it fades.
    const swing = 8 * Math.PI * 10 ** (-.375 * this.down(bends) / 20), times = b > 1 && b % a === 0 && swing < 1 ? b : 1;
    return {times, id: [deep, a, b, feedback, forms].join('/'), hz: 3579545 / 72 * this.number * 2 ** this.block / 2 ** 19 / both, loud, draw: (deeper = deep) => {
      const deep = deeper, n = 512, wave = new Float32Array(n), depth = deep > 126 ? 0 : 10 ** (-.375 * deep / 20), sine = (x, half) => {const y = Math.sin(TAU * x); return half ? Math.max(0, y) : y;}; let old = 0, older = 0;
      // The bending wave swings by 4 turns at most, and by up to two turns of itself.
      for (let i = -n; i < n; i++) {
        const now = depth * sine(a * i / n + (feedback ? (old + older) * 2 ** (feedback - 9) * 4 : 0), bends.half); older = old; old = now;
        if (i >= 0) wave[i] = sine(b * i / n + now * 4, heard.half);
      }
      return wave;
    }};
  }
}

const A3 = 45, C0 = 440 * 2 ** (-A3 / 12), SQUARE = 64, NOISY = 128, ENVELOPE = 32;
// Chips that count frequencies up instead of periods down.
const RISING = {N163: true, VRC7: true}, HALTED = 0, STRUCK = 1, ON = 2, LET_GO = 3;
export class Channel {                                               // exported for its test
  constructor(m, kind) {
    this.table = kind === 'NOISE' ? null : Array.from({length: kind === 'VRC7' ? 13 : 96}, (_, note) => {
      const f = C0 * 2 ** ((note + (m.tuning ?? 0)) / 12);
      if (kind === 'N163') return Math.min(65535, Math.round(f * 15 * 262144 * (m.n163 ?? 1) / m.cpu));
      if (kind === 'VRC7') return Math.round(f * 2 ** 18 / (3579545 / 72));
      return Math.round(m.cpu / ((kind === 'SAW' ? 14 : 16) * f) - (kind === 'S5B' ? 0 : 1));
    });
    Object.assign(this, {m, kind, note: 0, period: 0, gate: false, released: false, volume: 127, defaultVolume: 120, inst: EMPTY, chip: '2A03', instVolume: 0, duty: 0, defaultDuty: 0, fine: 0x80,
      effect: 0, param: 0, speed: 0, target: 0, arpStep: 0, vibSpeed: 0, vibDepth: 0, vibPhase: m.newVibrato ? 0 : 48, tremSpeed: 0, tremDepth: 0, tremPhase: 0, harmonic: 1,
      slide: 0, slideTarget: -1, cut: 0, release: 0, transpose: 0, transposeBy: 0, delay: 0, delayed: null, volumeDelay: -1, newVolume: 0, wide: false, sequences: [null, null, null, null, null], at: [-1, -1, -1, -1, -1], fixed: false, dac: 0,
      sweeping: 0, sweep: 0, swept: 0, sweepWait: 0, half: null, negates: 0, psg: {noise: 0, usual: 0, high: 0, low: 0, shape: 0, at: 0}, follows: 0, waves: null, echo: [null, null, null, null]});
    if (kind === 'S5B') this.duty = this.defaultDuty = SQUARE;
    if (kind === 'VRC7') Object.assign(this, {fm: new FM(), octave: -1, before: -1, command: HALTED, newPatch: null, nextDuty: null, port: 0});
  }
  copy() {const c = Object.assign(Object.create(Channel.prototype), this); c.sequences = [...this.sequences]; c.at = [...this.at]; c.echo = [...this.echo]; c.psg = {...this.psg}; if (this.fm) c.fm = this.fm.copy(); return c;}
  key() {
    const waves = this.m.newVibrato;
    return [this.note, this.period, +this.gate, +this.released, this.volume, this.instVolume, this.duty, this.fine, this.effect, this.speed, this.target, this.effect === ARPEGGIO && this.param ? this.param + ':' + this.arpStep : 0,
      this.vibSpeed, this.vibDepth, this.vibDepth || !waves ? this.vibPhase : 0, this.tremSpeed, this.tremDepth, this.tremDepth || !waves ? this.tremPhase : 0,
      this.slide, this.slideTarget, this.cut, this.release, this.transpose, this.delay, Math.max(0, this.volumeDelay), this.harmonic, this.sweep, this.sweep && this.swept, this.sweep && this.sweepWait, this.at,
      this.kind === 'S5B' ? Object.values(this.duty & ENVELOPE ? this.psg : {...this.psg, at: 0}) + '/' + this.follows : this.fm ? [this.octave, this.before, this.command, this.fm.key()] : ''].join();
  }
  get instrument() {return this.m.instruments.get(this.inst);}
  get limit() {return {VRC6: 4095, SAW: 4095, S5B: 4095, N163: 65535}[this.kind] ?? 2047;}
  // Linear pitch (0CC and Dn) counts in 1/32 semitones, upwards on every chip, and looks the period up at the end.
  get linear() {return Boolean(this.m.linear) && this.kind !== 'NOISE';}
  of(note) {
    if (this.kind === 'NOISE') return note | 0x100;
    if (this.fm) return this.tone(note);
    note = clamp(note, 0, 95);
    return this.linear ? note * 32 : this.table[note];
  }
  inside(period) {return this.kind === 'NOISE' ? period : clamp(period, 0, this.linear ? 95 * 32 : this.limit);}
  set(period) {this.period = this.inside(period);}
  // What a pitch in 1/32 semitones is on the chip.
  lookUp(pitch) {
    const at = clamp(pitch, 0, 95 * 32), note = at >> 5, part = at & 31, {table} = this, to = note < 95 ? Math.abs(table[note + 1] - table[note]) : 0;
    const by = to * part >> 5 || +(part > 0);
    return table[note] + (RISING[this.kind] ? by : -by);
  }
  // 3xx, Qxy and Rxy aim at the note that sounds now. On a row without a note this pulls the pitch back to it.
  aim() {
    const {effect, param} = this, noise = this.kind === 'NOISE';
    if (effect === PORTA) {this.speed = param; if (noise) this.target = this.note; else if (this.gate) this.target = this.of(this.note);}
    else if (effect === SLIDE_UP || effect === SLIDE_DOWN) {
      this.note += effect === SLIDE_UP ? param & 15 : -(param & 15); this.speed = ((param & 0xF0) >> 3) + 1; this.target = noise ? this.note : this.of(this.note);
    }
    if (this.kind === 'N163' && !this.linear) this.speed *= 4;
    if (this.fm) this.sameOctave();
  }
  row(cell) {
    if (this.delay) {this.delay = 0; this.play(this.delayed);}         // a new row overtakes a waiting note
    const wait = cell.fx.find(([e, p]) => e === DELAY && p)?.[1];
    if (wait) {this.delay = wait + 1; this.delayed = {...cell, fx: cell.fx.filter(e => e[0] !== DELAY)};} else this.play(cell);
  }
  effectOf(e, p) {
    if (e === PORTA) {this.param = p; this.effect = PORTA; this.aim(); if (!p) this.target = 0;}
    else if (e === UP || e === DOWN) {this.speed = this.param = p; this.effect = e; if (this.kind === 'N163' && !this.linear) this.speed *= 4;}
    else if (e === ARPEGGIO) {this.param = p; this.effect = ARPEGGIO;}  // 000 leaves the pitch where the arpeggio was
    else if (e === SLIDE_UP || e === SLIDE_DOWN) {this.param = p; this.effect = e; this.aim();}
    else if (e === VIBRATO) {this.vibSpeed = p >> 4; this.vibDepth = p & 15; if (!p) this.vibPhase = this.m.newVibrato ? 0 : 48;}
    else if (e === TREMOLO) {this.tremSpeed = p >> 4; this.tremDepth = p & 15; if (!p) this.tremPhase = 0;}
    else if (e === PITCH) this.fine = p;
    else if (this.fm && e === DUTY) this.nextDuty = p;
    else if (this.fm && e === FM_PORT) this.port = p & 7;
    else if (this.fm && e === FM_WRITE) this.fm.own[this.port] = p;
    else if (e === DUTY) this.defaultDuty = this.duty = this.kind === 'S5B' ? (p & 1 ? SQUARE : 0) | (p & 2 ? NOISY : 0) | (p & 4 ? ENVELOPE : 0) : p;
    else if (this.kind === 'S5B' && e === S5B_NOISE) this.psg.usual = this.psg.noise = p & 31;
    else if (this.kind === 'S5B' && e === ENV_HIGH) this.psg.high = p;
    else if (this.kind === 'S5B' && e === ENV_LOW) this.psg.low = p;
    else if (this.kind === 'S5B' && e === ENV_SHAPE) {this.psg.shape = p & 15; this.psg.at = 0; this.follows = p >> 4;}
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
    else if (note && this.fm) this.strike(octave * 12 + note - 1);
    else if (note) {
      this.note = octave * 12 + note - 1; let period = this.of(this.note);
      const glide = this.effect === PORTA && this.speed;
      if (glide && this.gate) {this.period ||= period; this.target = period;} else this.period = period;      // after a cut there is nothing to slide from
      if (noise) {
        period = this.note = this.note & 15 | 0x100;
        if (glide) {this.period ||= period; this.target = period;} else this.period = period;
      }
      this.gate = true; this.released = false; this.duty = this.defaultDuty;
      if (this.kind === 'S5B') {this.psg.at = 0; if (this.defaultDuty & NOISY) this.psg.noise = this.psg.usual;}
    }
    if (this.fm && trigger === false && starts(note) && this.command === STRUCK) this.command = ON;
    if (trigger && (this.effect === SLIDE_UP || this.effect === SLIDE_DOWN)) this.aim();
    if (trigger || !note && this.sweeping) this.sweep = this.sweeping;  // it goes on until a note without one
    const instrument = this.instrument;
    if (!instrument || !trigger && this.inst === before) return;
    this.chip = instrument.chip;
    if (this.fm) {if (instrument.patch) this.newPatch = instrument.patch; return;}
    if (this.kind === 'N163') {
      if (instrument.waves) this.waves = instrument.waves;
      if (this.inst !== before && (note || !cell.fx.some(([e]) => e === DUTY))) this.defaultDuty = 0;
    }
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
  off() {
    this.gate = false;
    if (this.fm) {this.command = HALTED; return;}
    this.period = this.target = 0;
    if (this.kind === 'S5B') {this.duty = SQUARE; this.note = 0;} else if (this.kind === 'N163') this.note = 0;
  }
  letGo() {
    if (this.fm) {this.command = LET_GO; return;}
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
    } else if (e === UP || e === DOWN) {const rising = Boolean(this.m.linear || RISING[this.kind]); this.set(this.period + (e === UP === rising ? this.speed : -this.speed));}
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
      if (this.kind === 'S5B') {this.duty = ['2A03', 'VRC6', 'N163'].includes(chip) ? SQUARE : v & 0xE0; if (v & NOISY) this.psg.noise = v & 31;}
      else if (this.kind === 'N163') this.duty = ['2A03', 'VRC6', 'S5B'].includes(chip) ? 255 : v;
      else if (chip === 'S5B' && ['2A03', 'MMC5', 'VRC6'].includes(this.kind)) this.duty = this.kind === 'VRC6' ? 7 : 2;
      else this.duty = this.kind === 'VRC6' && chip === '2A03' ? [1, 3, 7, 3][v & 3] : (this.kind === '2A03' || this.kind === 'MMC5') && chip === 'VRC6' ? [0, 0, 1, 1, 1, 1, 2, 2][v & 7] : v;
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
  // [period, duty, level]: level 0-15, for the saw the step of its accumulator, 0-63. N163 gives the number of the wave as its duty.
  out() {
    const {kind} = this, volume = this.volume >> 3; let level = 0;
    if (this.fm) return this.sing(volume);
    if (this.gate) {
      if (kind === 'TRI') level = this.instVolume > 0 && this.volume > 0 ? 15 : 0;
      else if (kind === 'S5B') level = this.level(volume + this.instVolume - 15, 15);
      else if (kind !== 'SAW') level = this.level(this.instVolume * volume / 15, 15);
      else if (this.wide) level = this.level(((this.instVolume + 1) * (volume + 1) - 1) / 16, 63);
      else level = (this.level(this.instVolume * volume / 15, 63) << 1 | (this.duty & 1) << 5) & 63;
    }
    const bent = this.vibrato() + this.fine - 0x80;
    if (kind === 'NOISE') return [(this.harmonic ? Math.floor((this.period - bent >>> 0) / this.harmonic) | 0 : this.limit) & 15 ^ 15, this.duty & 1, level];
    let period = this.linear ? this.lookUp(this.period + bent) : kind === 'N163' ? this.period + bent * 16 : this.period - bent;
    if (kind === 'N163') return [clamp(period * this.harmonic, 0, 65535), this.duty & 255, level];
    period = this.harmonic ? Math.floor((period >>> 0) / this.harmonic) | 0 : this.limit;      // divided without a sign: past the top it falls to the bottom
    period = clamp(period, 0, this.limit);
    if (kind === 'S5B') {
      const {psg, follows} = this;
      if (this.gate && follows && this.duty & ENVELOPE) {              // the envelope follows the note
        const by = follows > 8 ? (period >> follows - 9) + 1 >> 1 : period << 8 - follows;
        psg.low = by & 255; psg.high = by >> 8 & 255;
      }
      if (psg.at < 1e6) psg.at++;
    }
    return [period, this.duty, level];
  }
  // ---- VRC7: an octave and a number within it, and a key that is pressed and let go ----
  tone(note) {
    if (this.command !== STRUCK && this.command !== HALTED) this.command = ON;
    this.octave = Math.trunc(note / 12);
    return this.linear ? note * 32 : this.table[(note % 12 + 12) % 12] << 2;
  }
  // A slide between octaves counts in the higher one.
  sameOctave() {
    if (this.linear) return;
    if (this.before === -1) {this.before = this.octave; return;}
    const by = this.octave - this.before;
    if (by > 0) {this.period >>= by; this.before = this.octave;} else if (by < 0) {this.target >>= -by; this.octave = this.before;}
  }
  strike(note) {
    const period = this.tone(note), glide = this.speed > 0 && this.effect === PORTA;
    if (glide && this.gate) {if (!this.period) {this.period = period; this.before = this.octave;} this.target = period;} else {this.period = period; this.target = 0; this.before = this.octave;}
    this.gate = true; this.note = note; this.sameOctave();
    this.duty = this.defaultDuty; this.released = false;
    if (glide && this.command !== HALTED && this.command !== LET_GO) this.sameOctave(); else this.command = STRUCK;
  }
  sing(volume) {
    const {fm} = this, bent = this.vibrato() + this.fine - 0x80;
    if (this.newPatch) {this.duty = this.newPatch.number; if (!this.duty) fm.own = [...this.newPatch.own]; this.newPatch = null;}
    if (this.nextDuty !== null) {this.duty = this.nextDuty; this.nextDuty = null;}
    let period = this.inside(this.period + (this.linear ? bent : bent << 2)), {octave} = this;
    if (this.linear) {
      const at = period, note = (at >> 5) % 12, part = at & 31, base = this.table[note] << 2, to = (note < 11 ? this.table[note + 1] << 2 : this.table[0] << 3) - base;
      let by = to * part >> 5; if (part && by < 4) by = 4;
      period = base + by; octave = Math.trunc((this.period + bent >> 5) / 12);
    }
    const number = clamp(period, 0, 2047) >> 2, level = clamp(volume - (this.wave(this.tremPhase >> 1, this.tremDepth) >> 1), 0, 15);
    if (!this.gate) this.command = HALTED;
    const {command} = this;
    if (command === HALTED) fm.set(fm.patch, number, octave & 7, fm.volume); else fm.set(this.duty & 15, number, octave & 7, level);
    if (command === STRUCK) {fm.press(true); this.command = ON;} else if (command === ON) fm.press(false); else fm.release(command === LET_GO);
    const samples = Math.round(3579545 / 72 / this.m.rate), {finer = 1} = this.m; let first; this.parts = null;
    if (finer === 1) {fm.run(samples); first = fm.sound();}
    else {                                                             // the envelopes several times in a tick
      const moves = [];
      for (let i = 0; i < finer; i++) {fm.run(Math.floor(samples * (i + 1) / finer) - Math.floor(samples * i / finer)); moves.push([0, 0, 0, fm.sound()]);}
      first = moves[0][3]; this.parts = moves;
    }
    return [number | (octave & 7) << 9, fm.patch, fm.volume, first];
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
// The pulse closest to any other wave, given as one period: [how many times as high, duty, height for a wave of height 1].
const wavePulses = new Map();
function wavePulse(name, draw, only = 0) {
  const id = name + '|' + only; if (wavePulses.has(id)) return wavePulses.get(id);
  const wave = draw(), n = wave.length, most = Math.min(32, n >> 1), sum = f => {let total = 0; for (let i = 1; i <= most; i++) total += f(i); return total;};
  const partials = new Float64Array(most + 1);
  for (let i = 1; i <= most; i++) {
    let re = 0, im = 0; for (let k = 0; k < n; k++) {const w = TAU * (i * k % n) / n; re += wave[k] * Math.cos(w); im += wave[k] * Math.sin(w);}
    partials[i] = Math.hypot(re, im) * 2 / n * (n < 256 ? Math.abs(Math.sin(Math.PI * i / n) / (Math.PI * i / n)) : 1);       // samples that stay until the next one
  }
  // The ear hears low partials less, and forgives missing high ones.
  const heard = i => Math.min(1, (i + 1) / 4), all = sum(i => (partials[i] * heard(i)) ** 2), found = [];
  for (let times = only || 1; times <= (only || 8); times++) for (let d = 16; d < 129; d += times === (only || 1) ? 2 : 6) {
    const pulse = i => i % times ? 0 : 2 / Math.PI / (i / times) * Math.abs(Math.sin(Math.PI * i / times * d / 255));
    const height = sum(i => partials[i] * pulse(i)) / sum(i => pulse(i) ** 2), error = sum(i => (partials[i] - pulse(i) * height) ** 2 * i ** .5);
    found.push([error * (times === 1 ? 1 : 1.6), times, d, Math.sqrt(all / sum(i => (pulse(i) * heard(i)) ** 2))]);
  }
  const best = all > 1e-12 ? found.reduce((a, b) => b[0] < a[0] ? b : a).slice(1) : [only || 1, 128, 0];
  wavePulses.set(id, best); return best;
}
// ---- A wave from several pulses (expert) ----
// Voices that share their pitch and keep their distance add up to one wave. A shape is the partials of a wave, and what it takes to
// come close with 2, 3 or 4 pulses: each has a duty, a place in the wave, and a height. Phases of partials are free, nobody hears them.
const PARTIALS = 24, GRID = 128, shapes = [], shapeIds = new Map();
const heardAs = Float64Array.from({length: PARTIALS + 1}, (_, h) => h ? Math.min(1, (h + 1) / 4) ** 2 : 0), matters = Float64Array.from({length: PARTIALS + 1}, (_, h) => Math.sqrt(h));
const COS512 = Float64Array.from({length: 512}, (_, i) => Math.cos(TAU * i / 512));
const COS = Float64Array.from({length: 256}, (_, i) => Math.cos(TAU * i / 256)), SIN = Float64Array.from({length: 256}, (_, i) => Math.sin(TAU * i / 256));
const pulsePartials = Array.from({length: GRID + 1}, (_, d) => {
  const list = new Float64Array(2 * PARTIALS + 2);
  for (let h = 1; h <= PARTIALS; h++) {const w = TAU * h; list[2 * h] = 2 * Math.sin(w * d / GRID) / w; list[2 * h + 1] = 2 * (Math.cos(w * d / GRID) - 1) / w;}
  return list;
});
// after: the shape that usually comes before this one, so that the pulses move as little as possible.
function shapeOf(name, draw, times = 1, after = null) {
  const id = name + '|' + times; if (shapeIds.has(id)) return shapeIds.get(id);
  const wave = draw(), n = wave.length, partials = new Float64Array(PARTIALS + 1);
  for (let h = 1; h <= PARTIALS; h++) {
    const i = h * times; if (n >= 64 && i > n / 2) break;
    let re = 0, im = 0; const by = 512 / n; for (let k = 0; k < n; k++) {const w = i * k % n; re += wave[k] * (by % 1 ? Math.cos(TAU * w / n) : COS512[w * by]); im += wave[k] * (by % 1 ? Math.sin(TAU * w / n) : COS512[w * by + 384 & 511]);}
    partials[h] = Math.hypot(re, im) * 2 / n * (n < 256 ? Math.abs(Math.sin(Math.PI * i / n) / (Math.PI * i / n)) : 1);
  }
  shapeIds.set(id, shapes.length); shapes.push({partials, after, made: []}); return shapes.length - 1;
}
const loudness = partials => {let sum = 0; for (let h = 1; h <= PARTIALS; h++) sum += partials[h] ** 2 * heardAs[h]; return Math.sqrt(sum);};
// How different two shapes sound, 0 to about 1.
const distances = new Map();
function apart(a, b) {
  if (a === b) return 0; if (a === undefined || b === undefined) return 1;
  const id = a < b ? a * 65536 + b : b * 65536 + a; if (distances.has(id)) return distances.get(id);
  const x = shapes[a].partials, y = shapes[b].partials, lx = loudness(x) || 1, ly = loudness(y) || 1; let sum = 0;
  for (let h = 1; h <= PARTIALS; h++) sum += (x[h] / lx - y[h] / ly) ** 2 * heardAs[h];
  distances.set(id, Math.sqrt(sum)); return distances.get(id);
}
// [duty, place, height] of each pulse; the height counts from that of a single pulse of this loudness.
function layersOf(shape, count, single = 128) {
  const s = shapes[shape]; if (s.made[count]) return s.made[count];
  const target = s.partials, sum = new Float64Array(2 * PARTIALS + 2), rest = new Float64Array(2 * PARTIALS + 2), A = new Float64Array(PARTIALS + 1), B = new Float64Array(PARTIALS + 1), phase = new Float64Array(PARTIALS + 1);
  const add = ([d, place, height], sign) => {
    const c = pulsePartials[d]; if (height) for (let h = 1; h <= PARTIALS; h++) {const i = h * place & 255, cos = COS[i], sin = -SIN[i]; sum[2 * h] += sign * height * (c[2 * h] * cos - c[2 * h + 1] * sin); sum[2 * h + 1] += sign * height * (c[2 * h] * sin + c[2 * h + 1] * cos);}
  };
  let best = null; const before = s.after === null ? null : layersOf(s.after, count);
  const starts = before ? [before.pulses] : [0, 1, 2, 3, 4, 5].map(() => null); let seed = 1; const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  starts.forEach((start, number) => {
    const pulses = start ? start.map(p => [...p]) : Array.from({length: count}, () => [0, 0, 0]); sum.fill(0); let error = 0;
    for (const p of pulses) add(p, 1);
    for (let h = 1; h <= PARTIALS; h++) phase[h] = start ? Math.atan2(sum[2 * h + 1], sum[2 * h]) : number ? random() * TAU : -Math.PI / 2;
    for (let round = 0; round < 12; round++) {
      for (const p of pulses) {
        add(p, -1);
        for (let h = 1; h <= PARTIALS; h++) {rest[2 * h] = target[h] * Math.cos(phase[h]) - sum[2 * h]; rest[2 * h + 1] = target[h] * Math.sin(phase[h]) - sum[2 * h + 1];}
        let found = [0, p[0] || GRID / 2, p[1], 0];
        const scan = (d0, d1, dStep, p0, p1, pStep) => {
          for (let d = Math.max(4, d0); d <= Math.min(GRID - 4, d1); d += dStep) {
            const c = pulsePartials[d]; let power = 0;
            for (let h = 1; h <= PARTIALS; h++) {const a = c[2 * h], b = c[2 * h + 1], x = rest[2 * h], y = rest[2 * h + 1], w = matters[h]; power += w * (a * a + b * b); A[h] = w * (x * a + y * b); B[h] = w * (x * b - y * a);}
            for (let q = p0; q <= p1; q += pStep) {let like = 0; for (let h = 1; h <= PARTIALS; h++) {const i = h * q & 255; like += A[h] * COS[i] + B[h] * SIN[i];} if (like > 0 && like * like / power > found[0]) found = [like * like / power, d, q & 255, like / power];}
          }
        };
        // From a known neighbor only a little further, else everywhere.
        if (start) scan(p[0] - 12, p[0] + 12, 3, p[1] - 16, p[1] + 16, 4); else scan(6, GRID - 6, 6, 0, 255, 8);
        scan(found[1] - 4, found[1] + 4, 2, found[2] - 6, found[2] + 6, 2); scan(found[1] - 1, found[1] + 1, 1, found[2] - 1, found[2] + 1, 1);
        p[0] = found[1]; p[1] = found[2]; p[2] = found[3]; add(p, 1);
      }
      error = 0; for (let h = 1; h <= PARTIALS; h++) {error += matters[h] * (target[h] - Math.hypot(sum[2 * h], sum[2 * h + 1])) ** 2; phase[h] = Math.atan2(sum[2 * h + 1], sum[2 * h]);}
    }
    if (!best || error < best.error) best = {error, pulses, partials: Float64Array.from({length: PARTIALS + 1}, (_, h) => Math.hypot(sum[2 * h], sum[2 * h + 1]))};
  });
  // As loud as the wave, and in units of the single pulse that would be.
  const c = pulsePartials[Math.round(single * GRID / 255)], alone = loudness(target) / loudness(Float64Array.from({length: PARTIALS + 1}, (_, h) => Math.hypot(c[2 * h], c[2 * h + 1]))), louder = loudness(target) / (loudness(best.partials) || 1);
  s.made[count] = {pulses: best.pulses, error: best.error, layers: best.pulses.map(([d, place, height]) => [clamp(even(d * 255 / GRID), 1, 254), place, Math.min(1.15, height * louder / alone)])};
  return s.made[count];
}
// The short mode of the noise repeats 93 steps, which is a tone with many partials.
const plainSaw = () => shapeOf('saw', () => [0, 1, 2, 3, 4, 5, 6]);
function sawShape(level) {                                             // past 42 the accumulator runs over
  if (level * 6 < 256) return plainSaw();
  return shapeOf('saw' + level, () => {const wave = []; for (let i = 0, sum = 0; i < 7; i++, sum = sum + level & 255) wave.push(sum >> 3); return wave;}, 1, plainSaw());
}
const metal = () => {let bits = 1; const step = () => {bits = bits >> 1 | ((bits ^ bits >> 6) & 1) << 14; return bits & 1;}; for (let i = 0; i < 93; i++) step(); return Float32Array.from({length: 93}, step);};

// How loud the other chips are next to the 2A03, from FamiTracker's mixer. The VRC7 is not turned down when there are more chips.
const DB = 20 / Math.LN10, PSG_LEVELS = [0, 1, 2, 3, 5, 7, 11, 15, 22, 31, 45, 63, 90, 127, 180, 255], PSG_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7, 9, 11, 13, 15, 18, 22, 26, 31, 37, 45, 53, 63, 76, 90, 106, 127, 151, 180, 214, 255, 255], PSG_UNIT = .001127;
const waveUnit = n => (n > 1 ? 1.5 + (n - 1) / 1.5 : 1.3) * .000863 / n;
const quieter = {VRC6: .8, SAW: 1, VRC7: .64, MMC5: .83, N163: .7, S5B: .5};
const FM_UNIT = m => 2047 / 32768 * 3.738 / Object.entries(quieter).reduce((all, [kind, by]) => m.channels.some(c => KINDS[c] === kind) ? all * by : all, 1);
const CHIP_LEVEL = {'2A03': 'apu1', TRI: 'apu2', NOISE: 'apu2', DPCM: 'apu2', VRC6: 'vrc6', SAW: 'vrc6', MMC5: 'mmc5', N163: 'n163', VRC7: 'vrc7', S5B: 's5b'};
const gain = (m, kind) => Math.exp((m.levels?.[CHIP_LEVEL[kind]] ?? 0) / DB);
const pitchHz = hz => clamp(even(48 * 256 * Math.log2(hz / 32.7032)), -128 * 256, 382 * 256);
const noiseAt = hz => [clamp(even(254 * Math.log(hz / 16) / Math.log(NOISE_TOP / 16)), 0, 254), Math.min(1, Math.sqrt(NOISE_TOP / hz) * 1.05)];
function pwm(m, kind, out, ch) {
  const sound = kind === 'S5B' ? psgSound(m, out, ch.psg) : kind === 'N163' ? waveSound(m, out, ch.waves) : kind === 'VRC7' ? fmSound(m, out) : chipSound(m, kind, out, ch.dac);
  sound[2] *= gain(m, kind); return sound;
}
// A tick as one step, or as several.
const tickOf = (m, kind, ch) => {const out = ch.tick(); return ch.parts ? ch.parts.map(([, , , sound]) => pwm(m, kind, [out[0], out[1], out[2], sound], ch)) : kind === 'S5B' && m.finer > 1 ? Array.from({length: m.finer}, (_, i) => pwm(m, kind, out, {...ch, psg: {...ch.psg, at: ch.psg.at - .5 + (i + .5) / m.finer}})) : [pwm(m, kind, out, ch)];};
const octaves = new Map();
// 2 for a wave that is the same one twice, and so on.
const repeats = wave => [8, 4, 2].find(n => wave.length % n === 0 && wave.every((x, i) => x === wave[i % (wave.length / n)])) ?? 1;
function waveSound(m, [period, number, level], waves) {
  const at = Math.min(number, waves ? waves.length - 1 : 0), wave = waves?.[at];
  if (!level || !wave || !period) return [0, 128, 0, null];
  // All waves of an instrument count from the same octave, so that changing them does not jump. One that truly repeats is higher.
  if (!octaves.has(waves)) {const all = waves.map(w => wavePulse('n' + w, () => w)[0]), often = n => all.filter(x => x === n).length; octaves.set(waves, all.reduce((a, b) => often(b) > often(a) ? b : a));}
  const [times, duty, height] = wavePulse('n' + wave, () => wave, repeats(wave) > 1 ? 0 : octaves.get(waves));
  return [pitchHz(m.cpu * period / (15 * 16384 * wave.length * m.n163) * times), duty, height * level * waveUnit(m.n163), null, ...(m.layered ? [shapeOf('n' + wave, () => wave, times, at > 0 ? shapeOf('n' + waves[at - 1], () => waves[at - 1], times) : null)] : [])];
}
// The waves of a patch from the plainest to the most bent one, each next to the one before.
const fmShapes = new Map();
function fmShape(sound, times) {
  const id = sound.id + '|' + times; if (!fmShapes.has(id)) fmShapes.set(id, fmShapesTo(sound, times)); return fmShapes.get(id);
}
function fmShapesTo(sound, times) {
  const deep = sound.id.split('/')[0], name = d => 'f' + d + sound.id.slice(deep.length);
  let last = null; for (let d = 127; ; d = d === 127 ? 124 : d - 4) {last = shapeOf(name(d), () => sound.draw(d), times, last); if (d <= deep || d <= 0) return last;}
}
function fmSound(m, [, , , sound]) {
  if (!sound.loud) return [0, 128, 0, null];
  const [times, duty, height] = wavePulse('f' + sound.id, sound.draw, sound.times);
  return [pitchHz(Math.max(8, sound.hz) * times), duty, height * sound.loud * (m.fmUnit ??= FM_UNIT(m)), null, ...(m.layered ? [fmShape(sound, times)] : [])];
}
// The 5B: a square, noise, or both at once, at a level of its own or that of the envelope, which may be so fast that it is the sound.
function psgSound(m, [period, duty, level], psg) {
  const square = duty & SQUARE, noisy = duty & NOISY, tick = m.cpu / 16; let height = PSG_LEVELS[level] * PSG_UNIT, pitch = pitchHz(tick / 2 / Math.max(1, period)), width = 128;
  if (duty & ENVELOPE && level >= 0) {
    const {shape} = psg, step = tick / Math.max(1, psg.high << 8 | psg.low), repeats = shape & 8 && !(shape & 1), up = Boolean(shape & 4), turns = repeats && shape & 2, cycle = turns ? 64 : 32;
    const at = k => {const i = k % 32, back = turns && k % 64 > 31; return PSG_STEPS[up !== back ? i : 31 - i];};
    if (repeats && step / cycle > 20) {
      const [times, d, h] = wavePulse('e' + shape, () => Array.from({length: cycle}, (_, k) => at(k)));
      if (!noisy) return [pitchHz(step / cycle * times), d, h * PSG_UNIT, null, ...(m.layered ? [shapeOf('e' + shape, () => Array.from({length: cycle}, (_, k) => at(k)), times)] : [])];
      height = PSG_STEPS[28] * PSG_UNIT;
    } else {
      const k = Math.floor((psg.at - .5) * step / m.rate);
      height = PSG_UNIT * (repeats || k < 32 ? at(k) : shape === 11 || shape === 13 ? 255 : 0);
    }
  }
  if (!square && !noisy) return [0, 128, 0, null];
  if (!noisy) return [pitch, width, height, null];
  const [value, less] = noiseAt(tick / 2 / Math.max(1, psg.noise ^ 31));
  return square ? [pitch, width, height * less, value] : [0, 255, height * less, value];
}
// [pitch * 256 + fine as one number, duty, height, noise value or null]
function chipSound(m, kind, [period, duty, level], dac = 0) {
  if (kind === 'NOISE') {
    const rate = m.cpu / (m.pal ? NOISE_PAL : NOISE_PERIOD)[period];
    if (m.layered && duty) {
      const [times, d, h] = wavePulse('metal', metal, 1);
      return [pitchHz(rate / 93 * times), d, h * noiseLevel[+(m.samples?.size > 0)][level] * under[dac], null, shapeOf('metal', metal)];
    }
    // The LFSR here runs at 32 kHz at most. Faster noise spreads above hearing, so it gets quieter.
    return [0, 255, noiseLevel[+(m.samples?.size > 0)][level] * under[dac] * Math.min(1, Math.sqrt(NOISE_TOP / rate) * 1.05), clamp(even(254 * Math.log(rate / 16) / Math.log(NOISE_TOP / 16)), 0, 254)];
  }
  const f = m.cpu / (({TRI: 32, SAW: 14})[kind] ?? 16) / (period + 1), pitch = clamp(even(48 * 256 * Math.log2(f / 32.7032)), -128 * 256, 382 * 256);
  if (kind === 'TRI') return [pitch, 128, level ? .115 * under[dac] : 0, null, ...(m.layered ? [shapeOf('tri', () => Array.from({length: 32}, (_, i) => i < 16 ? i : 31 - i))] : [])];
  if (kind === 'SAW') return level ? [pitch, ...sawPulse(level), null, ...(m.layered ? [sawShape(level)] : [])] : [pitch, 64, 0, null];
  return [pitch, even(255 * (kind === 'VRC6' ? ((duty & 7) + 1) / 16 : [1, 2, 4, 6][duty & 3] / 8)), kind === 'VRC6' ? level * VRC6_UNIT : pulseLevel[level] * (kind === 'MMC5' ? 1.13 : 1), null];
}

// ---- Samples ----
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
    const rms = Math.sqrt(power), tone = (pure + 2 * whole) / 3 > .42, volume = Math.min(255, even(255 * rms * (tone ? 2.2 : 2) / (m.full ?? FULL) * gain(m, 'DPCM')));
    if (rms < .004 || volume < 2) {steps.push([0, 0, 0, 0, null, false]); continue;}
    if (!tone) {steps.push([0, 255, volume, 0, noiseValue(clamp(rough * 2, 16, NOISE_TOP)), false]); continue;}
    const pitch = clamp(even(48 * 256 * Math.log2(f / 32.7032)), 0, 255 * 256), at = Math.floor((pitch + 128) / 256);
    steps.push([Math.min(255, at), 128, volume, pitch - at * 256, null, true]);
  }
  if (!(setting & 128)) steps.push([0, 0, 0, 0, null, false]);
  return steps;
}
// ---- Samples as they are (expert) ----
// 1920 times a second a voice may change its pitch, duty, place in the wave and volume: enough to draw the sample itself, piece by
// piece. Each piece is the part of a pulse wave that comes closest to half a millisecond of it.
const pitchAt = Array.from({length: 256}, (_, i) => 32.7032 * 2 ** (i / 48));
// The sample at `rate` values per second, without its slow drift, as the output of a console has it.
function sampleSound(m, bits, setting, first, rate, loops) {
  const hz = sampleRate(m, setting), wave = sampleWave(bits, first).map(level => rest(7.5, 0, level)), n = wave.length, sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + wave[i];
  const upTo = x => {const turns = loops ? Math.floor(x / n) : 0, at = Math.min(n, x - turns * n), i = Math.min(n - 1, Math.floor(at)); return turns * sum[n] + sum[i] + (at - i) * wave[i];};
  const by = hz / rate, count = Math.floor(n * (loops || 1) / by), out = new Float64Array(count), keep = Math.exp(-TAU * 35 / rate); let before = wave[0], y = 0;
  if (loops) before = sum[n] / n;
  for (let i = 0; i < count; i++) {const now = (upTo((i + 1) * by) - upTo(i * by)) / by; out[i] = y = keep * (y + now - before); before = now;}
  return out;
}
// The best piece for sound[from...to]: [pitch, duty, volume, place]. drift: what earlier pieces left over, so that low notes stay clean.
const COARSE = [[0, [0], [6]], [0, [128], [250]], ...Array.from({length: 12}, (_, i) => [150 + 9 * i, Array.from({length: 16}, (_, k) => k * 16), [24, 56, 88, 120, 152, 184, 216, 240]])];
const summed = new Float64Array(1024);
function piece(sound, from, to, rate, full, drift) {
  const n = to - from; let power = 0; summed[0] = 0;
  for (let i = 0; i < n; i++) {const x = sound[from + i]; summed[i + 1] = summed[i] + x; power += x * x;}
  const total = summed[n], unit = full / 255, wanted = (total + drift) / n; let least = power + (total + drift) ** 2 / n, pitch = 0, place = 0, duty = 0, volume = 0;
  const look = (p, q, w) => {
    const inc = pitchAt[p] / rate, long = 1 / inc, d = w / 255, on = d * long; let high = 0, time = 0;
    for (let a = -q / 256 * long; a < n; a += long) {
      const b = a + on; if (b <= 0) continue;
      const x = a < 0 ? 0 : a, y = b > n ? n : b, i = x | 0, j = y | 0;
      high += summed[j] - summed[i] + (j < n ? (y - j) * (summed[j + 1] - summed[j]) : 0) - (x - i) * (summed[i + 1] - summed[i]); time += y - x;
    }
    const like = high - d * total, lean = time - d * n, own = time * (1 - d) * (1 - d) + (n - time) * d * d + lean * lean / n; if (own < 1e-9) return;
    const v = Math.min(255, Math.round((like + wanted * lean) / own / unit)); if (!(v > 0)) return;
    const h = v * unit, error = power - 2 * h * like + h * h * (own - lean * lean / n) + (total + drift - h * lean) ** 2 / n;
    if (error < least) {least = error; pitch = p; place = q; duty = w; volume = v;}
  };
  for (const [p, places, widths] of COARSE) for (const q of places) for (const w of widths) look(p, q, w);
  for (let by = 8; by; by >>= 1) for (let again = 2; again; again--) {
    const [p, q, w, before] = [pitch, place, duty, least];
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) if (i || j || k) look(clamp(p + i * by, 0, 255), q + j * by & 255, clamp(w + k * by, 1, 254));
    if (least === before) break;
  }
  return volume ? [pitch, duty, volume, place] : [0, 0, 0, 0];
}
// Steps for `voices` voices that draw the sound together; every voice draws what the ones before it left over.
function drawSound(sound, rate, clock, full, voices) {
  const left = Float64Array.from(sound), ticks = left.length * clock / rate, count = Math.min(16384 - 1, Math.max(1, Math.round(ticks) - ticks > .02 || Math.round(ticks) - ticks < -.02 ? Math.ceil(ticks) : Math.round(ticks)));
  return Array.from({length: voices}, () => {
    const steps = []; let drift = 0;
    for (let k = 0; k < count; k++) {
      const from = Math.floor(k * rate / clock), to = Math.min(left.length, Math.floor((k + 1) * rate / clock)); if (to <= from) break;
      const [pitch, duty, volume, place] = piece(left, from, to, rate, full, drift), inc = pitchAt[pitch] / rate, d = duty / 255, high = volume * full / 255;
      if (volume) for (let i = from; i < to; i++) {
        // The share of this value for which the pulse is up.
        const a = place / 256 + inc * (i - from), b = a + inc, up = x => Math.floor(x) * d + Math.min(d, x - Math.floor(x)); left[i] -= high * ((up(b) - up(a)) / inc - d);
      }
      for (let i = from; i < to; i++) drift += left[i]; drift *= .9;
      steps.push(volume ? [pitch, duty, volume, 0, null, true, undefined, place, true] : [0, 0, 0, 0, null, false]);
    }
    return steps;
  });
}
const DRAWN = 48000;
const peakOf = sound => sound.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
// How often a looped sample has to go round until it ends together with a tick.
function roundTrips(m, bits, setting, clock) {
  const each = bits.length * 8 / sampleRate(m, setting) * clock; let best = [Infinity, 1];
  for (let n = 1; n === 1 || n * each <= 4000; n++) {
    const ticks = n * each, off = Math.abs(ticks - Math.round(ticks)) / ticks; if (off < best[0]) best = [off, n];
    if (best[0] < 3e-4 && ticks > 64) break;                           // half a cent
  }
  return best[1];
}
// From where a sample starts only matters when it runs into the ends of the scale.
function plainStart(bits, first) {
  let level = 0, low = 0, high = 0; for (let i = 0; i < bits.length * 8; i++) {level += bits[i >> 3] >> (i & 7) & 1 ? 2 : -2; low = Math.min(low, level); high = Math.max(high, level);}
  return first + low >= 0 && first + high < 128 ? 64 - (low + high >> 2) * 2 : first;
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
    return set?.[0] && this.m.samples.get(set[0] - 1)?.bits.length ? {sample: this.m.samples.get(set[0] - 1), id: set[0] - 1, setting: set[1], first: set[2]} : null;
  }
  event(cell, voice, bank) {
    if (cell.note > 12) {if (cell.note === NOTE_OFF) {this.playing = null; this.still = 0;} if (!voice.sounding) return null; voice.sounding = false; return {base: 0, macro: 0, note: true};}
    const found = cell.note > 0 && this.find(cell); if (!found) return null;
    const rate = cell.fx.findLast(([e]) => e === DPCM_RATE)?.[1], {sample} = found, setting = rate === undefined ? found.setting : found.setting & 240 | rate & 15, first = dacOf(cell) ?? (found.first < 128 ? found.first : this.level), id = [found.id, setting, first].join('/');
    if (this.m.drawn) return this.draw(cell, voice, bank, sample, setting, first, found.id);
    if (!this.made.has(id)) {if ((this.m.budget.samples += Math.min(256, Math.ceil(sample.bits.length * 8 * this.m.rate / sampleRate(this.m, setting)))) > MAX_SAMPLE_TICKS) tooMuch(); const steps = sampleSteps(this.m, sample, setting, first); this.made.set(id, bank.add(steps, setting & 128 ? 0 : steps.length - 1, (sample.name.replace(/\.dmc$/i, '') || 'Sample') + ' · sample'));}
    this.playing = {wave: sampleWave(sample.bits, first), tick: sampleRate(this.m, setting) / this.m.rate, loop: setting & 128}; this.ticks = 0;
    const result = {base: Math.min(255, (cell.octave * 12 + cell.note - 1) * 4), macro: this.made.get(id), note: true};
    if (voice.volume !== 15) voice.volume = result.volume = 15;
    voice.sounding = true; return result;
  }
  // The sample itself.
  draw(cell, voice, bank, sample, setting, first, sampleId) {
    const {m} = this, start = plainStart(sample.bits, first), id = [sampleId, setting, start].join('/'), loops = setting & 128 ? roundTrips(m, sample.bits, setting, m.clock) : 0;
    if (!this.made.has(id)) {
      const estimated = Math.min(16383, Math.ceil(sample.bits.length * 8 * m.clock * (loops || 1) / sampleRate(m, setting)));
      if ((m.budget.drawn += estimated * m.drawn) > MAX_DRAWN) tooMuch();
      const sound = sampleSound(m, sample.bits, setting, start, DRAWN, loops * 2).map(x => x * gain(m, 'DPCM')), half = loops ? sound.subarray(Math.round(sound.length / 2)) : sound;
      const all = drawSound(half, DRAWN, m.clock, m.full, m.drawn), name = (sample.name.replace(/\.dmc$/i, '') || 'Sample') + ' · sample';
      const made = all.map((steps, i) => {if (!loops) steps.push([0, 0, 0, 0, null, false]); return bank.add(steps, loops ? 0 : steps.length - 1, name + (i ? ' +' + i : ''), 1);});
      bank.macros[made[0]].wave = made.map(at => bank.macros[at]); this.made.set(id, made[0]);
    }
    this.playing = {wave: sampleWave(sample.bits, first), tick: sampleRate(m, setting) / m.rate, loop: setting & 128}; this.ticks = 0;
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
  constructor(slow) {this.macros = []; this.ids = new Map(); this.slow = slow; this.steps = 0;}
  add(steps, loop, name, slow = this.slow) {
    const tail = steps.slice(loop), text = tail.map(s => s.join());
    for (let n = 1; n <= tail.length; n++) {
      if (tail.length % n || !text.every((t, i) => t === text[i % n])) continue;
      while (loop && steps[loop - 1].join() === steps[loop - 1 + n].join()) loop--;
      steps = steps.slice(0, loop + n); break;
    }
    const key = slow + '|' + loop + '|' + steps.join('|');
    if (!this.ids.has(key)) {if (this.macros.length >= MAX_RAW_MACROS || (this.steps += steps.length) > MAX_RAW_STEPS) tooMuch(); this.ids.set(key, this.macros.length); this.macros.push({name, loop, steps, slow});}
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
function makeEvent(m, ch, cell, voice, bank, force = false, reach = 0) {
  const {kind} = ch, trigger = starts(cell.note), state = ch.copy(), seen = new Map(), steps = [];
  // A long note that fades by itself gets steps of two or four ticks, or more steps where there is room for them.
  let key, each = 1, slow = bank.slow; const long = kind === 'VRC7' && reach > 256 ? Math.min(1024, reach) : 256;
  while (!seen.has(key = state.key()) && steps.length < (m.finer ? long * each : long)) {
    if (++m.budget.work > MAX_CONVERSION_WORK) tooMuch();
    seen.set(key, steps.length); const parts = tickOf(m, kind, state);
    if (state.half && slow > 1) parts.push(pwm(m, kind, state.half, state));
    if (parts.length > each && (m.finer || steps.length < 128)) {      // from here on several steps per tick
      const by = parts.length; for (const [k, at] of seen) seen.set(k, at * by);
      steps.splice(0, steps.length, ...steps.flatMap(s => Array(by).fill(s))); each = by;
    }
    for (let i = 0; i < each; i++) {const [pitch, duty, height, noise, shape] = parts[i * parts.length / each | 0]; steps.push([pitch, duty, height, noise, state.fixed, shape]);}
  }
  let loop = seen.get(key) ?? steps.length - 1; const waiting = ch.delay ? ch.delayed : null;
  for (; steps.length > 256 && !m.roomy; slow *= 2) {steps.splice(0, steps.length, ...steps.filter((_, i) => i % 2 === 0)); loop = Math.min(steps.length - 1, loop >> 1);}
  let volume = kind === 'NOISE' || kind === 'TRI' ? 15 : ch.volume >> 3;
  if (waiting?.vol < 16) volume = waiting.vol;
  volume ||= 15;
  if (ch.volumeDelay > 0 && !(cell.vol < 16)) volume = Math.max(volume, ch.newVolume >> 3);
  const full = m.full ?? FULL, most = Math.max(...steps.map(s => s[2])) / full * 15;
  // The volumes of these chips are decibels, so the volume column gets how loud it is.
  if (kind === 'S5B' || kind === 'VRC7') volume = clamp(Math.ceil(most - .4), 1, 15);
  // The note as written; a slide or a waiting note is part of the macro.
  const note = waiting && waiting.note > 0 && waiting.note < 13 ? waiting.octave * 12 + waiting.note - 1 : ch.note;
  const lower = kind === 'TRI' || kind === 'S5B' || kind === 'VRC7' ? 48 : kind === 'N163' ? even(48 * Math.log2((state.waves?.[0].length ?? 16) / 16)) : 0;
  let base = kind === 'NOISE' ? 48 : Math.max(0, note * 4 - lower);
  while (base > 255) base -= 48;                                       // written an octave lower, the macro sounds higher
  // The volume column stays as written, unless the sound would need more than a full macro volume.
  volume = Math.min(15, Math.max(volume, Math.ceil(most - .4)));
  const out = steps.map(([pitch, duty, height, noise, fixed, shape]) => {
    const level = Math.min(255, even(255 * height / full * 15 / volume));
    if (!level) return [0, 0, 0, 0, null, false];                      // silent steps carry no pitch
    if (noise !== null && duty === 255) return [0, duty, level, 0, noise, false];
    // Notes that an arpeggio sequence fixes are absolute, so one drum serves every note it is written on.
    let whole = Math.floor((pitch + 128) / 256), fine = pitch - whole * 256;       // -128...+127 is left for fine
    if (fixed && whole < 0) whole = fine = 0;
    if (fixed && whole <= 255) return [whole, duty, level, fine, noise, true, shape];
    const offset = whole - base;
    return offset >= -128 && offset <= 127 ? [offset, duty, level, fine, noise, false, shape] : [clamp(whole, 0, 255), duty, level, fine, noise, true, shape];
  });
  if (!out.some(s => s[2])) {
    if (!voice.sounding && !trigger && !force) return null;
    voice.sounding = false; return {base: trigger ? base : 0, macro: 0, note: trigger || cell.note === NOTE_OFF || cell.note === RELEASE};
  }
  const name = m.instruments.get(waiting?.inst < EMPTY ? waiting.inst : ch.inst)?.name || 'Instrument';
  const result = {base, macro: bank.add(out, loop, label(name, kind, out, loop), slow / each), note: trigger || force, struck: kind !== 'TRI' && kind !== 'SAW' && kind !== 'NOISE'};
  if (voice.volume !== volume || cell.vol < 16) voice.volume = result.volume = volume;
  voice.sounding = true; return result;
}
// An event without a note whose sound is already playing, at most at another volume, needs no macro.
function follow(patterns, macros, count, stride = 1) {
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
      for (let k = 0; same && k < e.heard; k += stride) {
        const x = stepAt(a, k), y = stepAt(b, since + k), silent = !x[2] && !y[2];
        const cents = Math.abs(pitchOf(x) - pitchOf(y) + (x[5] ? 0 : (cell.base - before.cell.base) * 256)) * 25 / 256;
        same = silent || x[1] === y[1] && x[4] === y[4] && x[5] === y[5] && x[6] === y[6] && cents <= 1.5 && Math.abs(x[2] * e.volume - y[2] * e.volume) <= 18;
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
  return cents * cents + (Math.abs(x[2] - y[2]) > 1 ? part * part : 0) + (x[6] !== y[6] ? 900 * Math.min(1, 3 * apart(x[6], y[6])) : x[1] === y[1] ? 0 : 900);
}
// At most `most` macros. Pitches stay as they are; macros that sound alike for as long as they are heard become one, those
// that are missed least first. Each closed macro moves its events to the open one that comes closest.
// stride: ticks from one look to the next. sizes: how many macros a macro will become.
function share(patterns, macros, count, most, stride = 1, sizes = () => 1) {
  const events = follow(patterns, macros, count, stride).filter(e => e.cell.macro), used = [...new Set(events.map(e => e.cell.macro))], n = used.length;
  const weight = used.map(() => []), indices = new Map(used.map((id, i) => [id, i])); let work = 0;
  if (n > MAX_RAW_MACROS) tooMuch();
  for (const e of events) {const w = weight[indices.get(e.cell.macro)], part = (e.extra ? .1 : 1) * (e.volume + 5) / 20; for (let k = 0; k < Math.min(512, e.heard / stride); k++) {if (++work > MAX_SHARE_WORK) tooMuch(); w[k] = (w[k] ?? 0) + part;}}
  const total = weight.map(w => w.reduce((a, b) => a + b, 0));
  const cost = used.map((a, i) => {
    const w = weight[i], steps = w.map((_, k) => stepAt(macros[a], k * stride)), nearly = 1e4 * Math.max(1, total[i]);
    return used.map((b, j) => {if (i === j) return 0; if (macros[a].wave || macros[b].wave) return Infinity; let sum = 0; for (let k = 0; k < w.length && sum < nearly; k++) {if (++work > MAX_SHARE_WORK) tooMuch(); sum += w[k] * unlike(steps[k], stepAt(macros[b], k * stride));} return sum < nearly ? sum : Infinity;});
  });
  const open = new Set(used.keys()), home = used.map((_, i) => i), next = used.map((_, i) => i);
  const nearest = i => {let best = -1; for (const j of open) {if (++work > MAX_SHARE_WORK) tooMuch(); if (j !== home[i] && (best < 0 || cost[i][j] < cost[i][best])) best = j;} return best;};
  for (let i = 0; i < n; i++) next[i] = nearest(i);
  const slots = used.map(sizes); let moved = 0, taken = slots.reduce((a, b) => a + b, 0);
  while (open.size > 1) {
    const loss = Array(n).fill(0), size = Array(n).fill(0);
    for (let i = 0; i < n; i++) {loss[home[i]] += cost[i][next[i]] - cost[i][home[i]]; size[home[i]] += total[i];}
    let shut = -1; for (const j of open) if (shut < 0 || loss[j] < loss[shut]) shut = j;
    if (taken < most ? loss[shut] > 4 * size[shut] : loss[shut] === Infinity) break;       // 2 cents are free
    open.delete(shut); taken -= slots[shut]; moved += loss[shut];
    for (let i = 0; i < n; i++) {if (home[i] === shut) {home[i] = next[i]; next[i] = nearest(i);} else if (next[i] === shut) next[i] = nearest(i);}
  }
  // A macro that several share takes the middle of their pitches, step by step.
  const middle = i => {
    const macro = macros[used[i]], {steps} = macro, sum = steps.map(() => 0), all = steps.map(() => 0);
    if (home.filter(j => j === i).length < 2) return macro;
    used.forEach((a, j) => {if (home[j] === i) weight[j].forEach((w, k) => {
      const at = indexAt(macro, k * stride), x = stepAt(macros[a], k * stride), y = steps[at], by = pitchOf(x) - pitchOf(y);
      if (x[2] && y[2] && x[5] === y[5] && x[4] === null && Math.abs(by) < 512) {sum[at] += w * by; all[at] += w;}
    });});
    return {...macro, steps: steps.map((x, k) => {
      const pitch = all[k] && pitchOf(x) + even(sum[k] / all[k]), whole = Math.floor((pitch + 128) / 256);
      return !all[k] || (x[5] ? whole < 0 || whole > 255 : whole < -128 || whole > 127) ? x : [whole, x[1], x[2], pitch - whole * 256, x[4], x[5], x[6]];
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

// ---- Several voices for one channel (expert) ----
// voices[v] is how many each channel gets. Their macros have the same pitch, a pulse of their own, and where that lies in the wave: at
// the start of a sound that place is set, later it only moves, so that a slide or a new volume goes on without a click.
function spread(patterns, macros, voices, loop) {
  const made = new Map(), out = [{...macros[0]}], before = [];
  const pulsesOf = (step, count) => !step[2] ? null : step[6] === undefined ? [[step[1], 0, 1], ...Array(count - 1).fill([128, 0, 0])] : layersOf(step[6], count, step[1]).layers;
  const move = (from, to, k) => from ? [from[k][1] - to[k][1] & 255, false] : [-to[k][1] & 255, true];
  const placeOf = pulses => pulses.map(p => p[1]).join();
  const build = (macro, count, from) => {
    const {steps, loop} = macro, pulses = steps.map(s => pulsesOf(s, count)), last = steps.length - 1;
    const step = (i, before) => Array.from({length: count}, (_, k) => {
      const [pitch, , level, fine, noise, fixed] = steps[i], now = pulses[i]; if (!now) return [0, 0, 0, 0, null, false];
      const [duty, , part] = now[k], volume = Math.min(255, even(level * part)), [place, set] = move(before, now, k);
      return volume ? [pitch, duty, volume, fine, k ? null : noise, fixed, undefined, place, set] : [pitch, 0, 0, fine, null, fixed, undefined, place, set];
    });
    const list = steps.map((_, i) => step(i, i ? pulses[i - 1] : from)), again = step(loop, pulses[last]);
    // The way back to the loop may be another one than the way in.
    const other = again.join('|') !== list[loop].join('|'); if (other) list.push(again);
    return Array.from({length: count}, (_, k) => ({...macro, name: k ? macro.name.slice(0, 74) + ' +' + k : macro.name, wave: null, loop: loop + (other ? 1 : 0), steps: list.map(all => all[k])}));
  };
  const get = (id, count, from) => {
    const key = id + '/' + count + '/' + (macros[id].wave ? '' : from ? placeOf(from) : '');
    if (!made.has(key)) {
      const list = macros[id].wave ?? (count === 1 && macros[id].steps.every(s => s[6] === undefined || s[4] !== null) ? [macros[id]] : build(macros[id], count, from));
      made.set(key, list.map(macro => {const text = JSON.stringify([macro.loop, macro.slow, macro.steps]); if (!made.has(text)) {made.set(text, out.length); out.push(macro);} return made.get(text);}));
    }
    return made.get(key);
  };
  let tick = 0;
  patterns.forEach((pattern, number) => {
    const fresh = voices.map(() => number % 4 === 0 || number === loop || pattern.extra);         // now and then from a known place
    pattern.rows = pattern.rows.map((row, r) => {
      const cells = row.flatMap((cell, v) => {
        const count = voices[v]; if (!cell) return Array(count).fill(null);
        const copies = Array.from({length: count}, () => ({...cell})); if (cell.macro === null || cell.macro === undefined) return copies;
        if (!cell.macro) {before[v] = null; return copies;}
        // What the voice did until now, and whether this sound goes on from there.
        const old = before[v], was = old && stepAt(macros[old.macro], tick - 1 - old.tick), goes = was?.[2] && !macros[old.macro].wave && !(fresh[v] && cell.note) && !(cell.struck && cell.note);
        const ids = get(cell.macro, count, goes ? pulsesOf(was, count) : null); before[v] = {macro: cell.macro, tick}; if (!goes) fresh[v] = false;
        copies.forEach((copy, k) => {copy.macro = ids[k] ?? 0;}); return copies;
      });
      tick += pattern.frames[r]; return cells;
    });
    if (pattern.extra) before.fill(null);
  });
  return out;
}

// These chips can be much louder than a 2A03. The loudest moment of the song decides what a full macro volume stands for.
function loudest(m, song, order) {
  let most = 0;
  m.channels.forEach((id, c) => {
    const kind = KINDS[id]; if (kind === 'DPCM') return;
    const ch = new Channel(m, kind); let steady = 0, before = '';
    for (const {frame, start, end} of order) for (let r = start; r < end; r++) {
      const cell = cellAt(song, frame, c, r); if (cell) {ch.row(cell); steady = 0;}
      for (let i = 0; i < 6; i++) {if (steady > 2) break; if (++m.budget.work > MAX_CONVERSION_WORK) tooMuch(); const key = ch.key(); steady = key === before ? steady + 1 : 0; before = key; most = Math.max(most, pwm(m, kind, ch.tick(), ch)[2]);}
    }
  });
  return most;
}
// The loudest moment of the samples that a song plays.
function samplePeak(m, song, order, channels, samples) {
  const seen = new Set(); let most = 0;
  for (const c of channels) {
    let inst = 0;
    for (const {frame} of order) for (const [, x] of [...song.patterns.get(c + '/' + song.frames[frame][c])?.entries() ?? []].sort((a, b) => a[0] - b[0])) {
      if (x.inst < EMPTY) inst = x.inst; const found = x.note > 0 && x.note < 13 && samples.find(x, inst); if (!found || seen.has(found.id + '/' + found.setting + '/' + found.first)) continue;
      seen.add(found.id + '/' + found.setting + '/' + found.first); if (seen.size > 256) tooMuch(); most = Math.max(most, gain(m, 'DPCM') * peakOf(sampleSound(m, found.sample.bits, found.setting, plainStart(found.sample.bits, found.first < 128 ? found.first : 64), 24000, 0)));
    }
  }
  return most;
}
// Hands out the voices that are left, the second pulses first, to the channels that are heard most.
function shareVoices(patterns, macros, voices, layers, most) {
  const heard = voices.map(() => 0), open = []; let tick = 0;
  const close = v => {
    if (!open[v]) return; const {macro, start, volume} = open[v], {steps} = macros[macro]; let sum = 0;
    if (!macros[macro].wave) for (const s of steps) if (s[6] !== undefined) sum += (s[2] * volume / 15) ** 2;
    heard[v] += sum / steps.length * (tick - start); open[v] = null;
  };
  for (const {rows, frames, extra} of patterns) if (!extra) rows.forEach((row, r) => {
    row.forEach((cell, v) => {if (cell?.macro !== null && cell?.macro !== undefined) {const volume = cell.volume ?? open[v]?.volume ?? 15; close(v); if (cell.macro) open[v] = {macro: cell.macro, start: tick, volume};}});
    tick += frames[r];
  });
  voices.forEach((_, v) => close(v));
  if (voices.reduce((a, b) => a + b) > most) voices.fill(1);
  const by = voices.map((_, v) => v).filter(v => heard[v]).sort((a, b) => heard[b] - heard[a]); let left = most - voices.reduce((a, b) => a + b);
  for (let count = 2; count <= layers; count++) for (const v of by) if (left && voices[v] < count) {voices[v]++; left--;}
}
// options: samples 'wave' or 'wave2' (drawn as they are, by one voice or two), layers 2 to 4 (pulses for a wave), steps 'fine', macros 'many'.
function convert(m, song, options = {}) {
  const drawn = {wave: 1, wave2: 2}[options.samples] ?? 0, layers = clamp(Math.trunc(options.layers) || 1, 1, 4), fine = options.steps === 'fine', most = drawn || layers > 1 || fine || options.macros === 'many' ? 1024 : 256;
  const {order, loop} = playOrder(m, song), notes = new Set(), used = new Set(order.map(o => o.frame));
  const extra = song.frames.map((_, frame) => frame).filter(frame => !used.has(frame) && m.channels.some((_, c) => song.patterns.get(c + '/' + song.frames[frame][c])?.size));
  if (order.length + extra.length > 256) throw new Error('This song has more than 256 played and extra patterns.');
  const heard = c => song.frames.some((_, frame) => [...song.patterns.get(c + '/' + song.frames[frame][c])?.values() ?? []].some(x => x.note > 0 && x.note < 13));
  const given = m; m = {...m, cpu: m.pal ? 1662607 : 1789773, layered: layers > 1, budget: {work:0, samples:0, drawn:0}};
  const isSample = c => KINDS[m.channels[c]] === 'DPCM', samples = new Samples(m);
  // The sample channel is a voice when at least one of its notes has a sample.
  const playsSample = c => {
    let inst = 0;
    return order.some(({frame}) => [...song.patterns.get(c + '/' + song.frames[frame][c])?.entries() ?? []].sort((a, b) => a[0] - b[0]).some(([, x]) => {if (x.inst < EMPTY) inst = x.inst; return x.note > 0 && x.note < 13 && samples.find(x, inst);}));
  };
  const ids = m.channels.map((_, c) => c).filter(c => heard(c) && (!isSample(c) || (playsSample(c) ? notes.add('DPCM samples became pulses and noise') : !notes.add('DPCM notes without a sample were left out'))));
  if (ids.length > 16) {                                               // as many as a project can have
    const written = ids.map(c => order.reduce((n, {frame}) => n + [...song.patterns.get(c + '/' + song.frames[frame][c])?.values() ?? []].filter(x => x.note > 0 && x.note < 13).length, 0));
    const keep = new Set(ids.map((_, i) => i).sort((a, b) => written[b] - written[a]).slice(0, 16));
    notes.add('a project has 16 voices, so the ' + (ids.length - 16) + ' channels with the fewest notes were left out'); ids.splice(0, ids.length, ...ids.filter((_, i) => keep.has(i)));
  }
  if (!ids.length) throw new Error('This song has no notes that can be converted.');
  const channels = ids.map(c => isSample(c) ? samples : Object.assign(new Channel(m, KINDS[m.channels[c]]), {negates: +(m.channels[c] === 0)})), voices = ids.map(() => ({sounding: false}));
  // A song with sweeps runs on two ticks for each of FamiTracker's. Everything else holds its steps for both.
  const sweeps = ids.some(c => KINDS[m.channels[c]] === '2A03' && order.some(({frame}) => [...song.patterns.get(c + '/' + song.frames[frame][c])?.values() ?? []].some(x => x.fx.some(([e, p]) => (e === SWEEP_UP || e === SWEEP_DOWN) && p & 7))));
  if (m.channels.some(c => ['VRC7', 'N163', 'S5B'].includes(KINDS[c])) || Object.keys(m.levels ?? {}).length) m.full = Math.max(FULL, loudest(m, song, order));
  // The clock: once per tick, twice for sweeps, 8 times for fine steps, and as fast as the tracker goes (1920 Hz) for samples.
  const usual = sweeps && m.rate <= 960 ? 2 : 1, samplesPlay = ids.some(isSample), finer = fine && ids.some(c => ['VRC7', 'S5B'].includes(KINDS[m.channels[c]])) ? 8 : 0; let parts = usual;
  while (parts * 2 * m.rate <= 1920 && parts < (options.clock ?? 32) && (drawn && samplesPlay ? parts < 32 : parts < finer)) parts *= 2;
  if (finer) m.finer = Math.min(finer, parts);
  if (fine) notes.add(finer ? 'envelopes have ' + m.finer + ' steps per tick' : 'no channel has an envelope that finer steps would help');
  m.clock = m.rate * parts; m.roomy = parts > 2;
  if (drawn && samplesPlay) {
    if (m.clock < 960) notes.add('the samples need a clock of 960 Hz or more, which this engine speed does not reach, so they became pulses and noise');
    else {
      notes.delete('DPCM samples became pulses and noise'); notes.add('samples are played as they are, ' + m.clock + ' steps a second' + (drawn > 1 ? ' with two voices' : ''));
      m.drawn = drawn; m.full = Math.max(m.full ?? FULL, 1.02 * samplePeak(m, song, order, ids.filter(isSample), samples));
    }
  }
  if (layers > 1 && m.full) m.full *= 1.1;
  const bank = new Bank(parts);
  bank.add([[0, 0, 0, 0, null, false]], 0, 'Silence');
  // Tempo 0 (0CC and Dn) switches the tempo off: a row is as many ticks as the speed says, and Fxx is always a speed.
  const free = !song.tempo;
  let speed = song.speed, tempo = song.tempo || 2.5 * m.rate, debt = 0;
  // The level that Zxx left. A sample moves it all the time, so after one the usual loudness counts again.
  const dpcm = m.channels.findIndex(c => KINDS[c] === 'DPCM'), keys = new Samples(m); let dac = 0, ticks = 0, groove = song.groove === undefined ? null : m.grooves?.get(song.groove) ?? null, beat = 0;
  // Rows until something happens on a channel again.
  const untilNext = (frame, c, row, number) => {
    let rows = 1;
    for (let k = number; k < order.length && rows < 1024; k++) {
      const {frame, start, end} = order[k];
      for (let r = k === number ? row : start; r < end; r++, rows++) {const x = cellAt(song, frame, c, r); if (x && (x.note || x.vol < 16 || x.inst < EMPTY || x.fx.length)) return rows;}
    }
    return rows;
  };
  const patterns = [...order, ...extra.map(frame => ({frame, start: 0, end: song.rows, extra: true}))].map(({frame, start, end, extra}, number) => {
    const rows = [], frames = [], speeds = [], hex = frame.toString(16).toUpperCase().padStart(2, '0');
    for (const v of voices) v.volume = undefined;                      // every pattern states its volumes
    for (let r = start; r < end; r++) {
      const cells = m.channels.map((_, c) => cellAt(song, frame, c, r));
      for (const cell of cells) for (const [e, p] of cell?.fx ?? []) {
        if (e === SPEED && p) {if (free || p < m.split) {speed = p; groove = null;} else {tempo = p; debt = 0;}}
        else if (e === GROOVE && m.grooves.has(p & 31)) {groove = m.grooves.get(p & 31); beat = 0;}
        else if (LETTERS[e]) notes.add('the effect ' + LETTERS[e] + ' was ignored');
        else if (e > DELAYED_VOLUME && !KNOWN.has(e)) notes.add('an effect of a newer FamiTracker was ignored');
        else if (DPCM_ONLY.has(e)) notes.add('DPCM effects were ignored');
      }
      if (groove) speed = groove[beat++ % groove.length];
      // speed * 2.5 * rate / tempo ticks per row, with the remainder carried on
      const ideal = speed * 2.5 * m.rate, length = Math.max(1, Math.ceil((ideal - debt) / tempo)); debt += length * tempo - ideal;
      if (!Number.isInteger(length) || (ticks += length) > 1e6) throw new Error('This song is hours long, which is too much for a project.');
      if (parts === usual && length * parts > 9999) throw new Error('This song is hours long or has a row exceeding the tracker’s 9999-frame limit.');
      if ((m.budget.work += length * ids.length) > MAX_CONVERSION_WORK) tooMuch();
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
        return makeEvent(m, channels[v], filled ? cell : {note: 0, inst: EMPTY, vol: 16, fx: []}, voices[v], bank, known && !filled, kind === 'VRC7' ? length * untilNext(frame, c, r + 1, number) : 0);
      }));
      for (const ch of channels) for (let i = 0; i < length; i++) ch.tick();
    }
    return {name: 'Frame ' + hex + (extra ? ' (not in the song)' : ''), rows, frames, speeds, extra};
  });
  if (extra.length) notes.add(extra.length === 1 ? 'one frame that the song never reaches is kept as an extra pattern' : extra.length + ' frames that the song never reaches are kept as extra patterns');
  const amounts = ids.map(c => m.drawn && isSample(c) ? m.drawn : 1);
  if (layers > 1) shareVoices(patterns, bank.macros, amounts, layers, 16);
  else if (amounts.reduce((a, b) => a + b) > 16) amounts.fill(1);
  const several = layers > 1 || amounts.some(n => n > 1), widest = new Map();
  if (several) for (const {rows} of patterns) for (const row of rows) row.forEach((cell, v) => {if (cell?.macro) widest.set(cell.macro, Math.max(widest.get(cell.macro) ?? 1, amounts[v]));});
  let macros, needed, off, result = patterns;
  for (let room = most; ; room = Math.floor(room * .75)) {
    if (several) result = structuredClone(patterns);
    ({macros, needed, off} = share(result, bank.macros, ids.length, room, parts / usual, id => widest.get(id) ?? 1));
    if (!several) break;
    macros = spread(result, macros, amounts, loop); if (macros.length <= most || room < 32) break;
  }
  // A row lasts 9999 ticks at most, so very slow songs get a slower clock.
  if (parts > usual && patterns.some(p => p.frames.some(n => n > 9999))) return convert(given, song, {...options, clock: parts / 2});
  const extraVoices = amounts.reduce((a, b) => a + b) - ids.length;
  if (layers > 1) notes.add(extraVoices ? extraVoices + (extraVoices === 1 ? ' extra voice makes' : ' extra voices make') + ' waves richer' : 'no voice was left over to make waves richer');
  return {patterns: result, macros, needed, off, parts, most, names: ids.flatMap((c, v) => Array.from({length: amounts[v]}, (_, k) => VOICE_NAMES[m.channels[c]] + (k ? ' +' + k : ''))), loop, count: order.length, voices: ids.length + extraVoices, notes: [...notes], ticks: result.slice(0, order.length).reduce((n, p) => n + p.frames.reduce((a, b) => a + b), 0)};
}

// The project of one song, and what was left out in words.
export function famiTrackerProject(m, number = 0, options = {}) {
  if (!Number.isInteger(number) || !m?.songs?.[number]) throw new Error('This module has no such song.');
  if (options === null || typeof options !== 'object') throw new Error('Invalid conversion choices.');
  const song = m.songs[number], {patterns, macros, loop, count, notes, needed, off, parts, most, ...result} = convert(m, song, options);
  if (macros.some(m => m.steps.length > 16384) || macros.reduce((n, m) => n + Math.max(256, m.steps.length), 0) > MAX_RAW_STEPS) tooMuch();
  if (macros.length > most) throw new Error('This song needs ' + needed + ' different macros, and a project holds ' + most + '.');
  if (off > 3) notes.push(needed + ' different sounds share ' + most + ' macros, about ' + Math.round(off) + ' cents off');
  const playing = patterns.slice(0, count), steady = playing.every(p => new Set(p.speeds).size === 1), tempos = new Set(patterns.flatMap(p => p.speeds.map(s => Number(s.split('/')[1]))));
  const tempo = [...tempos][0], simple = parts === 1 && steady && tempos.size === 1 && m.rate === 60 && tempo >= 32 && tempo <= 255;
  const speeds = playing.map(p => Number(p.speeds[0].split('/')[0])), often = speeds.toSorted((a, b) => speeds.filter(s => s === b).length - speeds.filter(s => s === a).length || speeds.indexOf(a) - speeds.indexOf(b))[0];
  const groove = simple ? often : Math.max(1, Math.round(result.ticks / playing.reduce((n, p) => n + p.rows.length, 0)));
  const fill = (list, value) => [...list, ...Array(Math.max(0, 256 - list.length)).fill(value)];
  const clean = cell => !cell || cell.macro === null && cell.volume === undefined ? null : {base: cell.base, macro: cell.macro, ...(cell.volume === undefined ? {} : {volume: cell.volume})};
  const title = (m.title || 'FamiTracker song') + (m.songs.length > 1 ? ' · ' + (song.name || 'Song ' + (number + 1)) : '');
  const project = {
    schema: 1, noiseTop: NOISE_TOP, voiceCount: result.voices, timingHz: m.rate * parts, framesPerRow: groove, groove: [groove], tempo: simple ? tempo : 150, autoMacro: true,
    name: title.slice(0, 80), ...(m.artist ? {artist: m.artist} : {}), subtitle: ((m.artist ? 'By ' + m.artist + ' · ' : '') + 'from FamiTracker').slice(0, 120),
    macros: macros.map(({name, steps, loop, slow}) => ({name, loopstart: loop, loopend: steps.length, rate: 1 / slow, releaseMacro: null,
      pitches: fill(steps.map(s => s[0] & 255), 0), relative: fill(steps.map(s => !s[5]), true), duties: fill(steps.map(s => s[1]), 0), volumes: fill(steps.map(s => s[2]), 255),
      ...(steps.some(s => s[4] !== null) ? {noiseFreq: fill(steps.map(s => s[4] === null ? 0 : s[4] + 1), 0)} : {}), ...(steps.some(s => s[3]) ? {fine: fill(steps.map(s => s[3] & 255), 0)} : {}),
      ...(steps.some(s => s[7] || s[8]) ? {phase: fill(steps.map(s => s[7] ?? 0), 0), phaseRelative: fill(steps.map(s => !s[8]), true)} : {})})),
    patterns: patterns.map(p => ({name: p.name, loop: true, loopstart: 0, loopend: p.rows.length, ...(simple || p.frames.every(n => n === groove) ? {} : {frames: p.frames}), rows: p.rows.map(row => row.map(clean))})),
    mixer: result.names.map(name => ({name})), playMode: 'song', songLoop: loop !== null, songLoopStart: loop ?? 0, songOrder: playing.map((_, i) => i),
    ...(simple && speeds.some(s => s !== often) ? {songSlots: speeds.map(s => s === often ? null : {groove: [s]})} : {})
  };
  return {project, notes};
}

// tetris.0cc is called tetris.
export const fileTitle = name => String(name ?? '').replace(/^.*[\\/]/, '').replace(/(\.(ftm|0cc|dnm|txt))+$/i, '').replaceAll('_', ' ').trim();

// ---- The plugin ----
// Asked with {api, name, bytes, song, options}: bytes is the file, song the number of the wanted song if it was asked before,
// options what plugin.json offers, by its ids.
// Answers {project, notes}, or {songs: [name]} if there are several and none was chosen, or {error}. Plain data only.
export function answer({api, name, bytes, song, options}) {
  try {
    if (api !== API) throw new Error('This tracker and the FamiTracker importer do not know each other yet. Reload the page, or update the older one.');
    if (!(bytes instanceof ArrayBuffer) && !(bytes instanceof Uint8Array)) throw new Error('This is not a FamiTracker module.');
    if (bytes.byteLength > MAX_MODULE_BYTES) throw new Error('This FamiTracker module is larger than 16 MiB.');
    const module = readFamiTracker(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    module.title ||= fileTitle(name);                                  // many modules have no title of their own
    if (module.songs.length > 1 && song === undefined) return {songs: module.songs.map((s, i) => s.name || 'Song ' + (i + 1))};
    if (!module.songs[song ?? 0]) throw new Error('This module has no such song.');
    return famiTrackerProject(module, song ?? 0, options);
  } catch (error) {return {error: error.message};}
}
if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) globalThis.onmessage = event => globalThis.postMessage(answer(event.data));

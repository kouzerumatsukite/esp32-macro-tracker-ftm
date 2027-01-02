// Songs of ESP32 Macro Tracker as the text form of FamiTracker, which FamiTracker, 0CC and Dn open with File > Import text. See docs/export.md.
// One file without imports: a library for Node, and by itself a Web Worker, which is how the tracker runs it.
//
// The tracker sends the song as it is played: for each voice and tick the pitch, duty, volume and noise. Every start of a macro becomes a note
// with an instrument: its sequences are what the macro does, and notes that differ only in pitch, or end earlier, share one. Volumes go to the
// 16 levels of the chips by the same table as in importer.mjs, so a song that came from FamiTracker finds its old numbers again.
//
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026-2027 Kouzerumatsukite. The levels follow the mixer of Dn-FamiTracker, Copyright (C) 2020-2026 D.P.C.M. and others, see importer.mjs.
export const API = 1;
const CPU = 1789773, C0 = 440 * 2 ** (-45 / 12), FULL = .195, MOST_INSTRUMENTS = 64, MOST_ITEMS = 252, MOST_TICKS = 2000000, MOST_WORK = 400000000;
const pulses = n => n ? 95.88 / (8128 / n + 100) : 0, rest = (t, n) => {const s = t / 8227 + n / 12241; return s ? .928 * 159.79 / (1 / s + 100) : 0;};
const level = f => Array.from({length: 16}, (_, n) => f(n)), PULSE = level(n => (pulses(n) + pulses(n + 6) - pulses(6)) / 2), NOISE = level(n => (rest(3, n) - rest(3, 0) + rest(12, n) - rest(12, 0)) / 2);
const waveUnit = n => (n > 1 ? 1.5 + (n - 1) / 1.5 : 1.3) * .000863 / n, NOISE_PERIOD = [4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068];
const clamp = (n, low, high) => Math.max(low, Math.min(high, n)), nearest = (list, x) => {let best = 0; for (let i = 1; i < list.length; i++) if (Math.abs(list[i] - x) < Math.abs(list[best] - x)) best = i; return best;};
// The noise that sounds like a value of the tracker: [note 0 to 15, how much quieter it is heard]. Faster noise than 32 kHz is only quieter.
const noises = Array.from({length: 255}, (_, value) => {const hz = 16 * 2000 ** (value / 254), all = NOISE_PERIOD.map(p => Math.min(32000, CPU / p)); let i = nearest(all.map(Math.log), Math.log(hz)); if (i < 3) i = 3; return [15 - i, Math.min(1, Math.sqrt(32000 * NOISE_PERIOD[i] / CPU) * 1.05)];});

// ---- Chips ----
// period: of a pitch in semitones, 0 is C-0. table: of the plain notes. up: bigger is higher.
// With linear pitch they are all the same: 32 steps in a semitone.
function chipOf(kind, linear, count = 1, at = 0) {
  const up = kind === 'N163' || linear, most = {N163: 65535, VRC6: 4095}[kind] ?? 2047, period = s => {if (linear) return clamp(Math.round(s * 32), 0, 95 * 32); const f = C0 * 2 ** (s / 12); return clamp(Math.round(kind === 'N163' ? f * 15 * 262144 * count / CPU : CPU / (16 * f) - 1), 0, most);};
  const unit = waveUnit(count), height = clamp(Math.round(PULSE[15] / 15 / unit), 1, 15);
  return {kind, at, up, linear, height, period, table: Array.from({length: 96}, (_, n) => period(n)), name: kind === 'N163' ? 'N163' : kind === 'VRC6' ? 'VRC6' : '2A03', key: kind === 'N163' ? 'N163/' + at : kind === 'VRC6' ? 'VRC6' : kind === 'NOISE' || kind === 'TRI' ? kind : '2A03',
    levels: kind === 'NOISE' ? NOISE : kind === 'N163' ? level(n => n * height * unit) : kind === 'VRC6' ? level(n => n * .0099) : PULSE.map(x => kind === 'MMC5' ? x * 1.13 : x),
    duty: kind === 'N163' ? d => clamp(Math.round((d > .5 ? 1 - d : d) * 16), 1, 8) : kind === 'VRC6' ? d => clamp(Math.round((d > .5 ? 1 - d : d) * 16), 1, 8) - 1 : kind === 'TRI' ? () => 0 : d => d > .8125 ? 0 : d > .625 ? 3 : d > .375 ? 2 : d > .1875 ? 1 : 0};
}
const levelOf = (levels, x) => {if (x <= 0) return 0; const n = nearest(levels, x); return n || +(x > levels[1] * .35);};

// ---- Sequences ----
// The shortest list, with a place to loop to, that plays these values. What comes after them is the last value, or nobody hears it.
function sequence(x, running = false) {
  let end = x.length; while (end > 1 && x[end - 1] === x[end - 2]) end--;
  let items = Array.from(x.slice(0, end)), loop = running ? end - 1 : -1;
  if (end > 6) {
    let best = null;
    for (let p = 2; p <= Math.min(126, end >> 1); p++) {let i = x.length - 1; while (i >= p && x[i] === x[i - p]) i--; const start = Math.max(0, i + 1 - p); if (x.length - start >= 2 * p && (!best || start + p < best[0] + best[1])) best = [start, p];}
    if (best && best[0] + best[1] < (end > MOST_ITEMS ? Infinity : end * .7)) {items = Array.from(x.slice(0, best[0] + best[1])); loop = best[0];}
  }
  const cut = items.length > MOST_ITEMS; if (cut) {items.length = MOST_ITEMS; loop = Math.max(0, MOST_ITEMS - 1);}
  return {items, loop, cut};
}
const valueAt = (s, t, none = 0) => !s ? none : t < s.items.length ? s.items[t] : s.loop < 0 ? s.items.at(-1) : s.items[s.loop + (t - s.loop) % (s.items.length - s.loop)];
const write = s => s ? s.loop + ':' + s.items.join() : '';

// Notes bend by steps of the chip, which are of another size on every note, so the same vibrato on another note is another sequence. Linear
// pitch of Dn-FamiTracker has no such thing. It is only used for songs that do not fit otherwise.
function exportText(message) {
  const target = message.options?.target ?? 'usual'; if (target !== 'usual') return build(message, false); const fits = {}; 
  const first = build(message, false, fits); if (!(fits.loss > .01)) return first; const linear = {}, second = build(message, true, linear);
  return linear.loss < fits.loss * .8 ? second : first;
}
function build({project, performance: song, options = {}}, linear, about = {}) {
  const notes = [], {hz} = song, total = song.voices[0]?.level.length ?? 0; if (!total || !song.rows.length) throw new Error('This song has nothing to play.');
  if (total > MOST_TICKS) throw new Error('This song is too long for FamiTracker.');
  // ---- Time. Up to 102 ticks a second FamiTracker keeps the clock of the song, above that it gets 60, or more if that is asked for or if rows
  // are too short for it. Above 102 the tempo has to be off, which 0CC and Dn can do. ----
  const only = options.target === 'nes', plain = options.target === 'plain', slower = low => {for (let k = Math.floor(hz / low); k > 0; k--) if (Number.isInteger(hz / k) && hz / k <= 400) return hz / k; return 60;};
  const rowsPerSecond = song.rows.length / total * hz, rate = Number.isInteger(hz) && hz >= 25 && hz <= 102 ? hz : plain || hz <= 102 ? 60 : options.clock === 'fast' ? slower(Math.min(240, hz)) : rowsPerSecond > 30 ? slower(Math.min(hz, rowsPerSecond * 2)) : 60, free = rate > 102, by = hz / rate, rows = [], rowAt = new Int32Array(song.rows.length);
  const even = rate === 60 && by === 1 && song.steady && song.steady.speed < 32 && song.steady.tempo >= 32 && song.steady.tempo <= 255; let most = 1;
  song.rows.forEach((r, i) => {
    const start = Math.max(rows.length ? rows.at(-1).tick + 1 : 0, Math.round(r.tick / by)), end = Math.max(start + 1, Math.round((r.tick + r.ticks) / by)); rowAt[i] = rows.length;
    for (let t = start; t < end; t += 240) {const last = i + 1 === song.rows.length || song.rows[i + 1].order !== r.order; rows.push({tick: t, ticks: Math.min(240, end - t), order: r.order, last: last && t + 240 >= end}); most = Math.max(most, rows.at(-1).ticks);}
  });
  const end = rows.at(-1).tick + rows.at(-1).ticks, rowFor = new Map(rows.map((r, i) => [r.tick, i]));
  if (free) notes.push('it runs at ' + rate + ' ticks a second with the tempo off, which 0CC and Dn-FamiTracker can do');
  if (rate !== hz) notes.push('the song runs at ' + hz + ' ticks a second, this file at ' + rate + (by > 1 ? ': quick steps of macros were thinned out' : ''));

  // ---- What each voice does, tick by tick at that rate, cut into events ----
  const loudness = (v, s) => v.level[s] * v.volume[s], voices = song.voices.map((v, index) => {
    const at = new Int32Array(end), events = [], starts = [];
    song.rows.forEach((r, i) => {if (v.start[r.tick]) starts.push([rows[rowAt[i]].tick, r.tick, rowAt[i]]);});
    starts.forEach(([tick, source, row], k) => {const stop = starts[k + 1]?.[0] ?? end, sourceStop = starts[k + 1]?.[1] ?? total; if (stop > tick) events.push({voice: index, tick, stop, row, source, sourceStop, macro: v.macro[source]});});
    for (const e of events) for (let t = e.tick; t < e.stop; t++) {
      if (by === 1) {at[t] = Math.min(total - 1, e.source + t - e.tick); continue;}
      const from = e.source + Math.floor((t - e.tick) * by), to = Math.min(e.sourceStop, e.source + Math.max(Math.floor((t + 1 - e.tick) * by), Math.floor((t - e.tick) * by) + 1)); let s = Math.min(e.sourceStop - 1, from + (to - from >> 1));
      if (!loudness(v, s)) for (let k = from; k < to; k++) if (loudness(v, k) > loudness(v, s)) s = k; at[t] = clamp(s, 0, total - 1);
    }
    return {...v, index, at, events};
  });
  const sounds = (v, s) => v.level[s] > 0 && v.volume[s] > 0 && v.gain > 0, toned = (v, s) => sounds(v, s) && !v.noise[s] && v.duty[s] > 2 && v.duty[s] < 252;
  const heights = []; for (const v of voices) {
    Object.assign(v, {heard: 0, off: 0, offFine: 0, low: Infinity, plain: 0, square: 0, loud: 0, quiet: Infinity, noisy: 0}); const counts = new Map();
    for (const e of v.events) for (let t = e.tick; t < e.stop; t++) {
      const s = v.at[t]; if (sounds(v, s) && v.noise[s]) v.noisy++; if (!toned(v, s)) continue;
      const a = v.level[s] * v.volume[s] * v.gain / 3825, d = v.duty[s] / 255; v.heard++; v.loud += a; heights.push(a); v.low = Math.min(v.low, v.pitch[s]); counts.set(Math.round(a * 50), (counts.get(Math.round(a * 50)) ?? 0) + 1);
      v.square += +(Math.abs(d - .5) < .03); v.off += Math.min(...[.125, .25, .5, .75].map(x => Math.abs(x - d)));
    }
    v.steady = Math.max(0, ...counts.values()) / Math.max(1, v.heard);
  }
  // Macro volume 255 is a little more than a pulse can do. A song that is loud, or very soft, is fitted; the others keep their numbers.
  // A few louder hits do not make the rest quieter, they only end at the top.
  const peak = Float32Array.from(heights).sort()[Math.floor(heights.length * .98)] ?? 0;
  const top = PULSE[15] / FULL, scale = peak > top * 1.02 || peak < top / 2 && peak > 0 ? top / peak : 1;

  // ---- Who gets which channel ----
  const tones = voices.filter(v => v.heard), lanes = new Map();
  const squares = tones.filter(v => v.square > v.heard * .98 && v.steady > .9).sort((a, b) => a.low - b.low); let triangle = squares[0] ?? null;
  if (!triangle && only && tones.length > 2) triangle = tones.toSorted((a, b) => a.low - b.low)[0];
  let left = tones.filter(v => v !== triangle); const places = only ? 2 : plain ? 10 : 14;
  if (left.length > places) {const kept = new Set(left.toSorted((a, b) => b.loud - a.loud).slice(0, places)); notes.push(left.filter(v => !kept.has(v)).map(v => v.name).join(', ') + (left.length - places > 1 ? ' have' : ' has') + ' no channel and ' + (left.length - places > 1 ? 'were' : 'was') + ' left out'); left = left.filter(v => kept.has(v));}
  const extra = Math.max(0, left.length - 2), vrc6 = extra && extra <= 2 || extra > 8 && !plain ? 2 : 0, mmc5 = extra > 10 ? 2 : 0, n163 = extra - Math.min(extra, vrc6 + mmc5), chips = (vrc6 ? 1 : 0) | (mmc5 ? 8 : 0) | (n163 ? 16 : 0);
  const first = new Set(left.toSorted((a, b) => (a.off / a.heard + (a.low < 9 ? 1 : 0)) - (b.off / b.heard + (b.low < 9 ? 1 : 0)) || a.index - b.index).slice(0, 2));
  const channels = ['2A03', '2A03', 'TRI', 'NOISE', null, ...(vrc6 ? ['VRC6', 'VRC6', null] : []), ...(mmc5 ? ['MMC5', 'MMC5'] : []), ...Array(n163).fill('N163')].map((kind, i, list) => kind && chipOf(kind, linear, n163, i - list.length + n163));
  if (triangle) lanes.set(triangle, 2);
  const open = channels.flatMap((c, i) => c && i > 4 ? [i] : []); let pulse = 0; for (const v of left) lanes.set(v, first.has(v) ? pulse++ : open.shift());
  if (song.voices.some(v => v.panned)) notes.push('FamiTracker has no panning, so everything is in the middle');

  // ---- Notes ----
  const made = [], offsets = new Map(); let clipped = 0, long = 0;
  const macroOffset = (v, e) => {                                      // how far a macro usually is from the written note, the same for all notes that play it
    const list = offsets.get(e.macro) ?? offsets.set(e.macro, new Map()).get(e.macro); return list;
  };
  for (const v of tones) for (const e of v.events) for (let t = e.tick; t < Math.min(e.stop, e.tick + 64); t++) {const s = v.at[t]; if (toned(v, s) && v.relative[s]) {const list = macroOffset(v, e), d = Math.round(v.pitch[s] - v.base[s]); list.set(d, (list.get(d) ?? 0) + 1);}}
  const usual = new Map([...offsets].map(([macro, list]) => [macro, [...list].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null]));
  function tone(v, e, chip) {
    const T = e.stop - e.tick, x = {I: [], A: [], D: [], U: [], exact: [], vols: []}; let sounding = 0; const base = v.at[e.tick];
    for (let t = 0; t < T; t++) if (toned(v, v.at[e.tick + t])) {sounding = t + 1;} if (!sounding) return null;
    const firstOne = Array.from({length: sounding}, (_, t) => v.at[e.tick + t]).find(s => toned(v, s)), lift = chip.kind === 'TRI' ? 12 : 0;
    let note = usual.has(e.macro) && usual.get(e.macro) !== null && v.relative[firstOne] ? Math.round(v.base[base]) + usual.get(e.macro) : Math.round(v.pitch[firstOne]); note += lift;
    if (note < 0 || note > 95) {clipped++; note = clamp(note, note < 0 ? (note % 12 + 12) % 12 : 0, 95);}
    let arp = 0, dev = 0, duty = -1, fine = true;
    for (let t = 0; t < sounding; t++) {
      const s = v.at[e.tick + t], on = toned(v, s), full = v.gain * FULL * scale;
      if (on) {
        const pitch = v.pitch[s] + lift; if (Math.abs(pitch - note - arp) > .8) arp = Math.round(pitch) - note; else if (Math.abs(pitch - note - arp) > .5 && !t) arp = Math.round(pitch) - note;
        arp = clamp(arp, -note, 95 - note); dev = chip.period(clamp(pitch, 0, 95.5)) - chip.table[note + arp]; if (chip.up && !linear && Math.abs(1200 * Math.log2(1 + dev / chip.table[note + arp])) < 1) dev = 0;
        duty = chip.duty(v.duty[s] / 255);
      }
      const want = on ? chip.kind === 'TRI' ? 15 : levelOf(chip.levels, v.level[s] * v.volume[s] / 3825 * full) : 0, plain = on ? chip.kind === 'TRI' ? 15 : levelOf(chip.levels, v.level[s] / 255 * full) : 0, column = chip.kind === 'TRI' ? 15 : v.volume[s], got = plain && column ? Math.max(1, Math.floor(plain * column / 15)) : 0;
      if (Math.abs(got - want) > +(want > 5)) fine = false;
      x.I.push(plain); x.exact.push(want); x.vols.push(column); x.A.push(arp); x.D.push(dev); x.U.push(duty);
    }
    const start = x.U.find(u => u >= 0); x.U = x.U.map(u => u < 0 ? start : u);
    if (!fine) {x.I = x.exact; x.vols.fill(15);}
    const counts = new Map(); x.D.forEach((d, t) => {if (x.I[t]) counts.set(d, (counts.get(d) ?? 0) + 1);}); let shift = counts.has(0) && counts.get(0) >= sounding / 4 ? 0 : [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0; if (Math.abs(shift) > 126 || chip.up && !linear || counts.size > 1 && [...counts.keys()].every(d => Math.abs(d) < 128)) shift = 0;    // what moves anyway goes to the sequence
    return {event: e, chip, note, shift, silentAfter: sounding < T, T: sounding, I: x.I, A: x.A, D: x.D.map(d => d - shift), U: x.U, vols: x.vols, macro: e.macro};
  }
  function hit(v, e, chip) {
    const T = e.stop - e.tick, I = [], A = []; let sounding = 0, note = null, loud = 0;
    for (let t = 0; t < T; t++) {const s = v.at[e.tick + t]; if (sounds(v, s) && v.noise[s]) sounding = t + 1;} if (!sounding) return null;
    for (let t = 0; t < sounding; t++) {
      const s = v.at[e.tick + t], on = sounds(v, s) && v.noise[s], [n, less] = on ? noises[Math.min(254, v.noise[s] - 1)] : [note ?? 0, 1], a = on ? v.level[s] * v.volume[s] / 3825 * v.gain * FULL * scale / less : 0;
      if (on) {note ??= n; loud = Math.max(loud, a);} I.push(levelOf(NOISE, a)); A.push(on ? n : A.at(-1) ?? n);
    }
    return {event: e, chip, note, shift: 0, silentAfter: sounding < T, T: sounding, I, A: A.map(n => n - note), D: new Array(sounding).fill(0), U: new Array(sounding).fill(0), vols: new Array(sounding).fill(15), macro: e.macro, loud};
  }
  const played = channels.map(() => new Map()), wrote = (channel, row, what) => played[channel].set(row, what); let crowded = 0;
  for (const v of voices) if (lanes.has(v)) for (const e of v.events) wrote(lanes.get(v), e.row, {play: tone(v, e, channels[lanes.get(v)]), event: e});
  // All noise goes to the one noise channel. A voice that goes on without noise stops its own.
  const hits = voices.filter(v => v.noisy).flatMap(v => v.events.map(e => ({play: hit(v, e, channels[3]), event: e}))).sort((a, b) => a.event.row - b.event.row);
  for (let i = 0; i < hits.length;) {
    const same = []; for (const {row} = hits[i].event; i < hits.length && hits[i].event.row === row; i++) same.push(hits[i]);
    const loud = same.filter(h => h.play).sort((a, b) => b.play.loud - a.play.loud); crowded += Math.max(0, loud.length - 1);
    if (loud.length) wrote(3, loud[0].event.row, loud[0]); else {const before = [...played[3].values()].at(-1); if (before?.play && same.some(h => h.event.voice === before.event.voice)) wrote(3, same[0].event.row, same[0]);}
  }
  if (crowded) notes.push(crowded + (crowded > 1 ? ' noises were' : ' noise was') + ' left out, because a louder one starts at the same time');
  if (clipped) notes.push(clipped + ' notes are outside of the eight octaves of FamiTracker');

  // ---- Instruments: notes with the same sequences share one, also if one of them ends earlier ----
  const all = played.flatMap(rows => [...rows.values()].map(x => x.play).filter(Boolean)), unique = new Map(); let work = 0;
  // The N163 reads its waves from a small memory with room for 8. Waves that stay get a place each, so all its channels can share their
  // instruments; a channel whose wave changes needs a place of its own. If that is too much, every channel keeps to its own place.
  const waved = all.filter(p => p.chip.kind === 'N163'), changes = p => p.U.some(u => u !== p.U[0]), still = [...new Set(waved.filter(p => !changes(p)).map(p => p.U[0]))].sort((a, b) => a - b), moving = [...new Set(waved.filter(changes).map(p => p.chip.at))], common = still.length + moving.length <= 8;
  for (const p of all) [p.key, p.place] = p.chip.kind !== 'N163' ? [p.chip.key, 0] : common && !changes(p) ? ['N163', still.indexOf(p.U[0])] : ['N163/' + p.chip.at, common ? still.length + moving.indexOf(p.chip.at) : p.chip.at];
  for (const p of all) {const key = p.key + '|' + p.silentAfter + '|' + [p.I, p.A, p.D, p.U].map(x => x.join()).join('|'); if (!unique.has(key)) unique.set(key, {p, all: [], key: p.key}); unique.get(key).all.push(p);}
  const instruments = [];
  const plays = (ins, p) => {
    for (let t = 0; t < p.T; t++) {work++; const i = valueAt(ins.vol, t); if (i !== p.I[t] || i && (valueAt(ins.arp, t) !== p.A[t] || ins.dev(t) !== p.D[t] || ins.duty(t) !== p.U[t])) return false;}
    return !p.silentAfter || valueAt(ins.vol, p.T) === 0 && (ins.vol.loop < 0 || valueAt(ins.vol, p.T + 1) === 0);
  };
  for (const u of [...unique.values()].sort((a, b) => b.p.T - a.p.T || b.p.silentAfter - a.p.silentAfter)) {
    const found = instruments.find(ins => ins.key === u.key && plays(ins, u.p)); if (work > MOST_WORK) throw new Error('This song is too complex for the FamiTracker export.');
    if (found) {found.all.push(...u.all); continue;}
    const {p} = u, bent = p.D.some(Boolean), high = p.D.map(d => Math.abs(d) > 127 ? Math.round(d / 16) : 0), bends = high.some(Boolean), moves = bent || p.A.some(Boolean), waves = p.chip.kind === 'N163' ? [...new Set(p.U)] : null;
    const ins = {chip: p.chip, place: p.place, key: u.key, all: [...u.all], waves, vol: sequence(p.silentAfter ? [...p.I, 0] : p.I), arp: moves ? sequence(p.A, bent) : null, pit: bent ? sequence(p.D.map((d, t) => clamp(d - high[t] * 16, -128, 127)), true) : null, hip: bends ? sequence(high.map(h => clamp(h, -128, 127)), true) : null,
      dut: waves ? waves.length > 1 ? sequence(p.U.map(w => waves.indexOf(w))) : null : p.U.some(Boolean) ? sequence(p.U) : null};
    if ([ins.vol, ins.arp, ins.pit, ins.dut].some(s => s?.cut)) long++;
    ins.dev = t => valueAt(ins.pit, t) + 16 * valueAt(ins.hip, t); ins.duty = t => waves ? waves[valueAt(ins.dut, t)] : valueAt(ins.dut, t); instruments.push(ins);
  }
  // Too many for a module: the ones that are missed least play with the instrument that comes closest.
  const needed = about.needed = instruments.length; about.loss = 0;
  if (needed > MOST_INSTRUMENTS) {
    const open = new Set(instruments), weight = ins => ins.all.reduce((n, p) => n + Math.min(60, p.T), 0);
    // 1 is a wrong note at full volume. Pitches are compared in cents, at the note that a is played with most.
    const cents = (ins, t, note) => {const arp = valueAt(ins.arp, t), period = ins.chip.table[clamp(note + arp, 0, 95)]; if (linear) return arp * 100 + ins.dev(t) * 3.125; return arp * 100 + (ins.chip.up ? 1 : -1) * 1200 * Math.log2(Math.max(.1, 1 + ins.dev(t) / period));};
    const unlike = (a, b) => {if (a.key !== b.key) return Infinity; const note = a.all[a.all.length >> 1].note, T = Math.min(60, Math.max(...a.all.slice(0, 50).map(p => p.T))); let sum = 0;
      for (let t = 0; t < T; t++) {work++; const i = valueAt(a.vol, t), j = valueAt(b.vol, t); if (!i && !j) continue; sum += Math.abs(i - j) / 8 + (i && j ? Math.min(1, a.chip.kind === 'NOISE' ? Math.abs(valueAt(a.arp, t) - valueAt(b.arp, t)) * .2 : Math.abs(cents(a, t, note) - cents(b, t, note)) * .012) * Math.max(i, j) / 15 + (a.duty(t) === b.duty(t) ? 0 : a.key === 'N163' ? .3 : .15) : i ? i / 15 : j / 10);}
      return sum / T;};
    const closest = a => {let best = [Infinity, null]; for (const b of open) if (b !== a) {const d = unlike(a, b); if (d < best[0]) best = [d, b];} if (work > MOST_WORK) throw new Error('This song is too complex for the FamiTracker export.'); return best;};
    for (const ins of instruments) {ins.weight = weight(ins); ins.to = closest(ins);}
    while (open.size > MOST_INSTRUMENTS) {
      let out = null; for (const ins of open) if (!out || ins.to[0] * ins.weight < out.to[0] * out.weight) out = ins; if (out.to[0] === Infinity) break;
      const [lost, into] = out.to; about.loss += lost * out.weight; open.delete(out); into.all.push(...out.all); into.weight += out.weight; for (const ins of open) if (ins.to[1] === out) ins.to = closest(ins);
    }
    about.loss /= all.reduce((n, p) => n + Math.min(60, p.T), 0); instruments.splice(0, Infinity, ...open); notes.push(needed + ' different sounds share the ' + instruments.length + ' instruments that a module holds');
    if (instruments.length > MOST_INSTRUMENTS) throw new Error('This song needs more than ' + MOST_INSTRUMENTS + ' instruments.');
  }
  if (long) notes.push(long + (long > 1 ? ' sequences are longer than the 252 steps of FamiTracker and stay on their last one' : ' sequence is longer than the 252 steps of FamiTracker and stays on its last one'));
  instruments.sort((a, b) => a.all[0].event.tick - b.all[0].event.tick); instruments.forEach((ins, i) => {ins.number = i; for (const p of ins.all) p.instrument = ins;});

  // ---- Patterns ----
  const plainText = (text, most) => String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—−]/g, '-').replace(/…/g, '...').replace(/\s*·\s*/g, ' - ').replace(/[^\x20-\x7e]/g, '').trim().slice(0, most);
  const NOTES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'], hex = (n, size = 2) => n.toString(16).toUpperCase().padStart(size, '0'), quote = text => '"' + text.replaceAll('"', '""') + '"', pad = (n, size = 3) => String(n).padStart(size);
  const cells = channels.map(() => new Map()), cell = (channel, row) => {if (!cells[channel].has(row)) cells[channel].set(row, {note: '...', inst: '..', vol: '.', fx: []}); return cells[channel].get(row);};
  channels.forEach((chip, channel) => {
    if (!chip) return; const list = [...played[channel]].sort((a, b) => a[0] - b[0]), tuned = list.some(([, x]) => x.play?.shift); let alive = false;
    for (const [row, {play, event}] of list) {
      if (!play) {if (alive) cell(channel, row).note = '---'; alive = false; continue;}
      const c = cell(channel, row); c.note = chip.kind === 'NOISE' ? hex(play.note, 1) + '-#' : NOTES[play.note % 12] + Math.floor(play.note / 12); c.inst = hex(play.instrument.number); let column = play.vols[0]; c.vol = hex(column, 1);
      if (tuned) c.fx.push('P' + hex(clamp(128 + (chip.up ? play.shift : -play.shift), 0, 255)));
      for (let t = 1; t < play.T; t++) if (play.vols[t] !== column && rowFor.has(event.tick + t)) {column = play.vols[t]; cell(channel, rowFor.get(event.tick + t)).vol = hex(column, 1);}
      alive = !play.silentAfter;
    }
  });
  const frames = []; rows.forEach((r, i) => {if (!frames.length || frames.at(-1).order !== r.order || frames.at(-1).count === 256) frames.push({order: r.order, start: i, count: 0}); frames.at(-1).count++;});
  if (plain && frames.length > 128) throw new Error('This song has ' + frames.length + ' frames, and the first FamiTracker holds 128. Choose Dn-FamiTracker.');
  if (frames.length > 256) throw new Error('This song has ' + frames.length + ' frames, and FamiTracker holds 256.'); if (frames.length > 128) notes.push('with ' + frames.length + ' frames it opens in Dn-FamiTracker and 0CC, but not in the first FamiTracker');
  const length = Math.max(...frames.map(f => f.count)), loop = song.loop === null ? null : Math.max(0, frames.findIndex(f => f.order === song.loop)); let speed = null;
  frames.forEach((f, k) => {
    for (let i = 0; i < f.count; i++) {const row = f.start + i; if (!even && (rows[row].ticks !== speed || !i)) {speed = rows[row].ticks; cell(4, row).fx.push('F' + hex(speed));}}
    const last = f.start + f.count - 1; if (k + 1 === frames.length) cell(4, last).fx.push(loop === null ? 'C00' : 'B' + hex(loop)); else if (f.count < length) cell(4, last).fx.push('D00');
  });
  const columns = cells.map(list => Math.max(1, ...[...list.values()].map(c => c.fx.length))), empty = '... .. .', order = frames.map(() => []), patterns = new Map();
  channels.forEach((_, channel) => {
    const known = new Map(); frames.forEach((f, k) => {
      const text = Array.from({length: f.count}, (_, i) => {const c = cells[channel].get(f.start + i); return (c ? c.note + ' ' + c.inst + ' ' + c.vol : empty) + Array.from({length: columns[channel]}, (_, e) => ' ' + (c?.fx[e] ?? '...')).join('');}), key = text.join('\n').replace(/(\n\.\.\. \.\. \.( \.\.\.)+)+$/, '');
      if (!known.has(key)) {const number = known.size; known.set(key, number); text.forEach((line, i) => {const at = number * 256 + i; if (!patterns.has(at)) patterns.set(at, []); patterns.get(at)[channel] = line;});} order[k][channel] = known.get(key);
    });
  });

  // ---- The text ----
  const out = ['# FamiTracker text export 0.4.6', '# Written by ESP32 Macro Tracker', '', 'TITLE           ' + quote(plainText(project.name, 31)), 'AUTHOR          ' + quote(plainText(project.artist, 31)), 'COPYRIGHT       ""', ''];
  for (const line of project.notes ? String(project.notes).split(/\r?\n/).slice(0, 400) : []) out.push('COMMENT ' + quote(plainText(line, 400)));
  out.push('', 'MACHINE         0', 'FRAMERATE       ' + (rate === 60 ? 0 : rate), 'EXPANSION       ' + chips, 'VIBRATO         1', 'SPLIT           ' + Math.max(32, even ? 0 : most + 1)); if (linear) out.push('LINEARPITCH     1'); if (n163) out.push('N163CHANNELS    ' + n163); out.push('');
  const known = new Map(), count = new Map(), lines = [], number = (chip, kind, s) => {
    if (!s) return -1; const key = chip + kind + '|' + write(s); if (!known.has(key)) {const n = count.get(chip + kind) ?? 0; count.set(chip + kind, n + 1); known.set(key, n); lines.push({'2A03': 'MACRO    ', VRC6: 'MACROVRC6', N163: 'MACRON163'}[chip] + ' ' + [kind, n, s.loop, -1, 0].map(x => pad(x)).join(' ') + ' : ' + s.items.join(' '));} return known.get(key);};
  const names = new Map(), list = instruments.map(ins => {
    const numbers = [ins.vol, ins.arp, ins.pit, ins.hip, ins.dut].map((s, kind) => number(ins.chip.name, kind, s)), votes = new Map(); for (const p of ins.all) votes.set(p.macro, (votes.get(p.macro) ?? 0) + 1);
    let name = plainText(project.macros?.[[...votes].sort((a, b) => b[1] - a[1])[0][0]]?.name, 100).replace(/ - (pulse|triangle|noise|wave|square|saw|FM|sample)\b.*$/, '') || 'Macro'; const again = (names.get(name) ?? 0) + 1; names.set(name, again); if (again > 1) name += ' ' + again;
    return [('INST' + ins.chip.name).padEnd(8), pad(ins.number), ' ', ...numbers.map(n => pad(n)), ...(ins.waves ? [pad(16), pad(ins.place * 16), pad(ins.waves.length)] : []), quote(name)].join(' ') + (ins.waves ? ins.waves.map((w, i) => '\nN163WAVE ' + pad(ins.number) + ' ' + pad(i) + ' : ' + Array.from({length: 16}, (_, k) => k < w ? ins.chip.height : 0).join(' ')).join('') : '');
  });
  out.push(...lines, '', ...list, '', ['TRACK', pad(length), pad(even ? song.steady.speed : Math.min(31, rows[0].ticks)), pad(even ? song.steady.tempo : free ? 0 : rate === 60 ? 150 : Math.round(rate * 2.5)), quote(plainText(project.name, 60))].join(' '), 'COLUMNS : ' + columns.join(' '), '', ...order.map((f, i) => 'ORDER ' + hex(i) + ' : ' + f.map(n => hex(n)).join(' ')), '');
  const numbers = [...new Set([...patterns.keys()].map(at => at >> 8))]; if (numbers.length > 128 && frames.length <= 128) throw new Error('This song has too many patterns.');
  for (const n of numbers) {out.push('PATTERN ' + hex(n)); for (let i = 0; i < length; i++) out.push('ROW ' + hex(i) + channels.map((_, channel) => ' : ' + (patterns.get(n * 256 + i)?.[channel] ?? empty + ' ...'.repeat(columns[channel]))).join('')); out.push('');}
  out.push('# End of export', '');
  const used = ['the 2A03', ...(vrc6 ? ['the VRC6'] : []), ...(mmc5 ? ['the MMC5'] : []), ...(n163 ? ['the N163 with ' + n163 + (n163 > 1 ? ' channels' : ' channel')] : [])];
  if (linear) notes.unshift('it uses linear pitch, so it needs Dn-FamiTracker');
  notes.unshift((used.length > 1 ? 'it needs ' + used.slice(0, -1).join(', ') + ' and ' + used.at(-1) : 'it fits on the plain 2A03') + (used.length > 2 ? ', which only 0CC and Dn-FamiTracker play together' : '') + (triangle ? '; ' + triangle.name + ' became the triangle' : ''));
  return {file: {text: out.join('\r\n')}, notes};
}
export function answer(message) {
  try {
    if (message?.api !== API || message.export !== 'famitracker-text' || !message.performance?.voices || !message.project) throw new Error('This tracker and the FamiTracker exporter do not know each other yet. Reload the page, or update the older one.');
    return exportText(message);
  } catch (error) {return {error: error.message};}
}
if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) globalThis.onmessage = event => globalThis.postMessage(answer(event.data));

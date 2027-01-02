// The text export of FamiTracker. Modules are written as text the way Dn-FamiTracker's TextExporter.cpp does, and both forms must give the same.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {readFamiTracker, famiTrackerProject, isFamiTrackerText, fileTitle, answer, API, KINDS} from '../importer.mjs';
import {module, int} from './module.mjs';
const LETTERS = ' FBDCE3 HI047PGZ12VYQRASXMHIJWHIJWHILOTZEZ=KN', NOTES = ['...', 'C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-', '===', '---', '^-'];
const hex = (n, size = 2) => n.toString(16).toUpperCase().padStart(size, '0'), num = (n, size = 3) => String(n).padStart(size), quote = s => '"' + s.replaceAll('"', '""') + '"', bytes = s => new TextEncoder().encode(s);
const CHIPS = [[1, 5], [8, 8], [16, 11], [2, 20], [32, 26]];
export function write(m) {
  const out = ['# Dn-FamiTracker text export 0.5.0.1', '# Module version 0450', '', '# INFO block'], put = (...words) => out.push(words.join(' ')), sequences = new Map(), number = s => {const list = sequences.get(s.chip) ?? sequences.set(s.chip, []).get(s.chip), found = list.findIndex(x => x.s === s.s && x.kind === s.kind); return found < 0 ? list.push(s) - 1 : found;};
  const tuned = Math.trunc(m.tuning), instruments = [...m.instruments].map(([i, x]) => [i, x, x.sequences.map((s, kind) => s ? number({chip: x.chip, kind, s}) : -1)]);
  put('TITLE          ', quote(m.title)); put('AUTHOR         ', quote(m.artist)); put('COPYRIGHT      ', quote(m.copyright)); put('COMMENT ""'); put('COMMENT "ROW 00 : is ""not"" a row"');
  put('MACHINE        ', +m.pal); put('FRAMERATE      ', 0); put('EXPANSION      ', CHIPS.reduce((n, [bit, id]) => n + (m.channels.includes(id) ? bit : 0), 0)); put('VIBRATO        ', +m.newVibrato); put('SPLIT          ', m.split); put('PLAYBACKRATE   ', 1, Math.round(1e6 / m.rate));
  if (m.tuning) put('TUNING         ', tuned, Math.round((m.tuning - tuned) * 100)); if (m.linear) put('LINEARPITCH    ', 1); if (m.channels.includes(11)) put('N163CHANNELS   ', m.n163);
  for (const [chip, list] of sequences) list.forEach(({kind, s}, i) => put({'2A03': 'MACRO    ', VRC6: 'MACROVRC6', N163: 'MACRON163', S5B: 'MACROS5B '}[chip], num(kind), num(i), num(s.loop), num(s.release), num(s.setting), ':', ...s.items));
  for (const [i, {name, bits}] of m.samples) {put('DPCMDEF', num(i), num(bits.length, 5), quote(name)); for (let k = 0; k < bits.length; k += 32) put('DPCM :', ...Array.from(bits.subarray(k, k + 32), n => hex(n)));}
  put('DETUNE', num(0), num(1), num(2), num(-3, 5)); for (const [i, list] of m.grooves) put('GROOVE', num(i), num(list.length), ':', ...list); if (m.songs.some(s => s.groove !== undefined)) put('USEGROOVE :', ...m.songs.flatMap((s, i) => s.groove === undefined ? [] : [i + 1]));
  for (const [i, x, used] of instruments) {
    if (x.chip === 'FDS') {put('INSTFDS ', num(i), '  ', 1, 2, 3, 4, quote(x.name)); put('FDSWAVE ', num(i), ':', ...Array(64).fill(' 0')); put('FDSMOD  ', num(i), ':', ...Array(32).fill(' 0')); continue;}
    put(('INST' + x.chip).padEnd(8), num(i), '  ', ...(x.patch ? [num(x.patch.number), ...x.patch.own.map(n => hex(n))] : used.map(n => num(n))), ...(x.waves ? [x.waves[0].length, 0, x.waves.length] : []), quote(x.name));
    for (let k = 0; x.keys && k < 96; k++) {const [sample, setting, first] = x.keys.subarray(k * 3); if (sample) put('KEYDPCM', num(i), num(Math.floor(k / 12)), num(k % 12), '  ' + num(sample - 1), num(setting & 15), num(setting >> 7), num(0, 5), num(first === 255 ? -1 : first));}
    x.waves?.forEach((wave, w) => put('N163WAVE', num(i), num(w), ':', ...wave.map(n => num(n, 2))));
  }
  for (const s of m.songs) {
    put('TRACK', num(s.rows), num(s.speed), num(s.tempo), quote(s.name)); put('COLUMNS :', ...s.columns); out.push(''); s.frames.forEach((f, i) => put('ORDER', hex(i), ':', ...f.map(n => hex(n)))); out.push('');
    for (const index of new Set([...s.patterns.keys()].map(k => Number(k.split('/')[1])))) {
      put('PATTERN', hex(index));
      for (let row = 0; row < s.rows; row++) out.push('ROW ' + hex(row) + m.channels.map((id, channel) => {
        const c = s.patterns.get(channel + '/' + index)?.get(row) ?? {note: 0, octave: 0, inst: 64, vol: 16, fx: []}, pitched = c.note > 0 && c.note < 13 || c.note === 15;
        return ' : ' + [(pitched ? KINDS[id] === 'NOISE' ? hex(c.note - 1 + c.octave * 12 & 15, 1) + '-#' : NOTES[c.note] + c.octave : NOTES[c.note]), c.inst === 64 ? '..' : c.inst === 255 ? '&&' : hex(c.inst), c.vol === 16 ? '.' : hex(c.vol, 1),
          ...Array.from({length: s.columns[channel]}, (_, e) => c.fx[e] ? LETTERS[c.fx[e][0]] + hex(c.fx[e][1]) : '...')].join(' ');
      }).join('')); out.push('');
    }
  }
  if (Object.keys(m.levels).length) for (const line of JSON.stringify(Object.fromEntries(Object.entries(m.levels).map(([k, v]) => [k + '-offset', v * 10])), null, 4).split('\n')) put('JSON', quote(line));
  put('USEEXTERNALOPLL', 0); put('OPLLPATCH  0 : 00 00 00 00 00 00 00 00 ""'); out.push('# End of export');
  return out.join('\r\n') + '\r\n';
}
// What a text can not hold or does not say: rows behind the end of a pattern, effects in columns that are not shown, the octave of a noise above 15 and of cells without a note, empty cells.
export function plain(m) {
  const songs = m.songs.map(({patterns, ...s}) => ({...s, patterns: new Map([...patterns].map(([key, rows]) => {
    const channel = Number(key.split('/')[0]), noise = KINDS[m.channels[channel]] === 'NOISE', cells = [...rows].filter(([row]) => row < s.rows).map(([row, c]) => {
      const pitched = c.note > 0 && c.note < 13, n = c.note - 1 + c.octave * 12 & 15, [note, octave] = noise && pitched ? [n % 12 + 1, Math.floor(n / 12)] : [c.note, pitched || c.note === 15 ? c.octave : 0];
      return [row, {note, octave, inst: c.inst, vol: c.vol, fx: c.fx.slice(0, s.columns[channel])}];
    }).filter(([, c]) => c.note || c.inst !== 64 || c.vol !== 16 || c.fx.length).sort((a, b) => a[0] - b[0]);
    return [key, new Map(cells)];
  }).filter(([, rows]) => rows.size).sort())}));
  const instruments = new Map([...m.instruments].filter(([, x]) => x.chip !== 'FDS').map(([i, x]) => [i, {...x, keys: x.keys && Array.from({length: 96}, (_, k) => x.keys[k * 3] ? [x.keys[k * 3], x.keys[k * 3 + 1] & 143, x.keys[k * 3 + 2]] : null)}]));
  return {...m, songs, instruments, tuning: Math.round(m.tuning * 100), rate: m.rate, samples: new Map([...m.samples].map(([i, s]) => [i, {name: s.name, bits: [...s.bits]}]))};
}
export function same(m, what = '') {
  const text = bytes(write(m)); assert(isFamiTrackerText(text)); const again = readFamiTracker(text);
  assert.deepEqual(plain(again), plain(m), what); return again;
}

const fx = (...list) => list, A3 = [10, 3, 0, 15], song = (patterns, more = {}) => ({frames: [[0, 0, 0, 0, 0]], patterns, ...more});
const first = readFamiTracker(module({songs: [song({'0/0': {0: [...A3, [10, 0x47]], 2: [13], 4: [14], 6: [0, 0, 64, 3], 8: [1, 0, 64, 16, [25, 0x31]]}, '1/0': {0: [...A3, [8, 0x12]]}, '3/0': {0: [5, 0, 0, 12], 4: [4, 1, 0, 10]}, '4/0': {0: [1, 3, 0, 16, [29, 9]]}}, {name: 'One "two"'}), song({'2/0': {0: A3}}, {name: 'Second', speed: 3, tempo: 120, rows: 7})],
  sequences: [[0, [15, 10, 5, 0], {release: 1}], [1, [0, 4, -7], {loop: 0}], [4, [2], {}], [1, [57, 0], {setting: 1}]], instruments: [['Lead', {0: 0, 4: 2}], ['Arp', {1: 1}], ['Drum', {1: 3}]], extra: [1, 2, -15], json: {'apu1-offset': 15, 'n163-offset': -30}, grooves: [1, 2, 3, 7, 5, 6, 2, 1, 0]}));
same(first);
for (const [chips, channels] of [[1, [5, 6, 7]], [8, [8, 9]], [2, [20, 21, 22, 23, 24, 25]], [32, [26, 27, 28]]]) {
  const all = [0, 1, 2, 3, 4, ...channels], m = readFamiTracker(module({chips, channels: all, songs: [{frames: [all.map(() => 0)], patterns: {'5/0': {0: [...A3, [chips === 32 ? 30 : chips === 2 ? 34 : 8, 0x0A]]}}}]}));
  same(m); assert.deepEqual(famiTrackerProject(same(m)), famiTrackerProject(m));
}
// TEXT=folder: the same with every module that is there.
if (process.env.TEXT) for (const name of readdirSync(process.env.TEXT).filter(n => /\.(ftm|0cc|dnm)$/i.test(n))) {
  let m; try {m = readFamiTracker(new Uint8Array(readFileSync(process.env.TEXT + '/' + name)));} catch (error) {console.log(name + ': left out, ' + error.message); continue;}
  const again = same(m, name); m.songs.forEach((_, i) => {let a; try {a = famiTrackerProject(m, i);} catch (error) {assert.throws(() => famiTrackerProject(again, i), {message: error.message}); return;} assert.deepEqual(famiTrackerProject(again, i), a, name);}); console.log(name + ': the same');
}

// A text as FamiTracker 0.4.2 wrote it, with one effect column, and what the plugin answers.
const small = ['# FamiTracker text export 0.4.2', '', 'TITLE "Tiny"', 'AUTHOR "Me"', 'COPYRIGHT ""', '', 'MACHINE 0', 'FRAMERATE 0', 'EXPANSION 0', 'VIBRATO 1', 'SPLIT 32', '', 'MACRO 0 0 -1 -1 0 : 15 8 0', 'INST2A03 0 0 -1 -1 -1 -1 "Blip"', '', 'TRACK 4 6 150 "Song"', 'COLUMNS : 1 1 1 1 1', '', 'ORDER 00 : 00 00 00 00 00', '',
  'PATTERN 00', 'ROW 00 : A-3 00 F ... : ... .. . ... : ... .. . ... : D-# 00 C ... : ... .. . ...', 'ROW 02 : --- .. . ... : bb3 00 . p7f : ... .. . ... : ... .. . ... : ... .. . ...', ''];
const reply = answer({api: API, name: 'x.txt', bytes: bytes(small.join('\n'))}); assert.equal(reply.error, undefined); assert.equal(reply.project.name, 'Tiny'); assert.equal(reply.project.voiceCount, 3);
assert.deepEqual(readFamiTracker(bytes(small.join('\n'))), readFamiTracker(bytes('\ufeff' + small.join('\r\n'))));
const cells = readFamiTracker(bytes(small.join('\n'))).songs[0].patterns; assert.deepEqual(cells.get('3/0').get(0), {note: 2, octave: 1, inst: 0, vol: 12, fx: []}); assert.deepEqual(cells.get('1/0').get(2), {note: 11, octave: 3, inst: 0, vol: 16, fx: [[13, 127]]});
// Whatever is wrong is told with its line.
const breaks = (from, to, message) => {assert(small.join('\n').includes(from), from); const {error} = answer({api: API, name: 'x.txt', bytes: bytes(small.join('\n').replace(from, to))}); assert.match(error ?? 'nothing wrong', message);};
breaks('A-3', 'H-3', /line 22, "H-3" is not a note/); breaks('A-3', 'A-9', /is not a note/); breaks('00 F ...', '00 G ...', /hexadecimal/); breaks('F ...', 'F !01', /not an effect/); breaks('F ...', 'F', /4 parts/); breaks('A-3 00', 'A-3 7F', /not between/);
breaks('ROW 00 : A-3 00 F ... :', 'ROW 00 :', /4 channels and not 5/); breaks('PATTERN 00\n', '', /no PATTERN/); breaks('TRACK 4', 'TRACK 400', /not between 1 and 256/); breaks('VIBRATO', 'VIBRATE', /"VIBRATE" is unknown/); breaks('15 8 0', '15 x 0', /not a number/);
breaks('EXPANSION 0', 'EXPANSION 4', /FDS/); breaks('ORDER 00 : 00', 'ORDER 00 :', /4 channels/); breaks('INST2A03 0', 'INST2A03 64', /not between/); breaks('15 8 0', '1 '.repeat(300), /too long/); breaks('SPLIT 32', 'KEYDPCM 9 0 0 0 0 0 0 -1', /no such 2A03 instrument/); breaks('SPLIT 32', 'DPCMDEF 0 2 "x"\nDPCM : 01 02 03', /longer/);
assert.match(answer({api: API, name: 'x.txt', bytes: bytes(small.slice(0, 14).join('\n'))}).error, /no TRACK/); assert.match(answer({api: API, name: 'notes.txt', bytes: bytes('Milk, eggs, bread')}).error, /not a FamiTracker module/);
assert.equal(fileTitle('a/My_Song.txt'), 'My Song');
// Found in a real song: an N163 instrument with one wave whose sequence asks for a second one. And an effect of another chip, which FamiTracker keeps.
const wave = ['# FamiTracker text export 0.5', 'EXPANSION 16', 'N163CHANNELS 1', 'MACRON163 4 0 -1 -1 0 : 0 1 2', 'INSTN163 0 -1 -1 -1 -1 0 16 0 1 "Bell"', 'N163WAVE 0 0 : 0 3 7 11 15 11 7 3 0 9 2 14 1 15 4 8', 'TRACK 4 6 150 ""', 'COLUMNS : 1 1 1 1 1 1', 'ORDER 00 : 00 00 00 00 00 00', 'PATTERN 00', 'ROW 00 : ... .. . J00 : ... .. . ... : ... .. . ... : ... .. . ... : ... .. . ... : C-4 00 F ...'].join('\n');
for (const layers of ['1', '2', '4']) assert.ok(famiTrackerProject(readFamiTracker(bytes(wave)), 0, {layers}).project.voiceCount >= 1);
// The tracker learns from plugin.json what this plugin opens.
const {extensions, start} = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')); assert(extensions.includes('.txt')); for (const line of ['', '0CC-', 'Dn-']) assert(start.includes('# ' + line + 'FamiTracker text export') && isFamiTrackerText(bytes('# ' + line + 'FamiTracker text export 0.5')));
console.log('text export: ok');

// NSF files: a small program that is written here, played by the console of the importer, and turned into rows, notes and macros.
import assert from 'node:assert/strict';
import {readNSF, nsfModule, listen, answer, isNSF, API, famiTrackerProject} from '../importer.mjs';
import {tracker} from './tracker.mjs';
const {projectFromJSON, newClock, advanceSong} = await tracker('engine'), low = n => n & 255, high = n => n >> 8 & 255;
// A tiny assembler: bytes, or [opcode, label] for an address, or {to, op} for a branch, or a text for a label.
function assemble(origin, program) {
  const labels = new Map(); let at = origin; for (const x of program) if (typeof x === 'string') labels.set(x, at); else at += typeof x === 'number' ? 1 : x.op ? 2 : 3;
  const out = []; for (const x of program) if (typeof x === 'number') out.push(x); else if (x.op) {const by = labels.get(x.to) - (origin + out.length + 2); assert(by >= -128 && by < 128, x.to + ' is too far away'); out.push(x.op, by & 255);} else if (typeof x !== 'string') {const to = typeof x[1] === 'string' ? labels.get(x[1]) : x[1]; out.push(x[0], low(to), high(to));}
  return {bytes: Uint8Array.from(out), at: name => labels.get(name)};
}
function nsf(program, {load = 0x8000, songs = 1, chips = 0, title = 'Paws', artist = 'Fox', speed = 16666, banks = [0, 0, 0, 0, 0, 0, 0, 0]} = {}) {
  const {bytes, at} = assemble(load, program), head = new Uint8Array(128), put = (i, n) => {head[i] = low(n); head[i + 1] = high(n);}, write = (i, text) => head.set(Uint8Array.from(text, c => c.charCodeAt(0)), i);
  write(0, 'NESM\x1a\x01'); head[6] = songs; head[7] = 1; put(8, load); put(10, at('init')); put(12, at('play')); write(14, title); write(46, artist); put(0x6e, speed); head.set(banks, 0x70); head[0x7b] = chips; return Uint8Array.from([...head, ...bytes]);
}
const LDA = n => [0xa9, n], STA = at => [[0x8d, at]], set = (at, n) => [...LDA(n), ...STA(at)], RTS = 0x60, ROWS = 16;
const PERIODS = [427, 380, 338, 319, 284, 253, 225, 213, 225, 253, 284, 319, 338, 380, 427, 507];
// Sixteen rows of six ticks. A pulse that fades, a triangle that gets a new note every four rows and is cut after three ticks of each, a hat, and a sample at the start.
const song = [
  'init', ...set(0x4015, 15), ...set(0x10, 1), ...set(0x11, ROWS - 1), RTS,
  'play', [0xce, 0x10], {op: 0xf0, to: 'next'}, [0x4c, 'hold'], 'next', ...set(0x10, 6), [0xee, 0x11], [0xad, 0x11], 0x29, ROWS - 1, ...STA(0x11), 0xaa, [0xbd, 'lows'], ...STA(0x4002), [0xbd, 'highs'], ...STA(0x4003), ...set(0x400e, 3), ...set(0x400f, 8), 0x8a, 0x29, 3, {op: 0xd0, to: 'hold'}, [0xbd, 'lows'], ...STA(0x400a), [0xbd, 'highs'], ...STA(0x400b),
  0x8a, {op: 0xd0, to: 'hold'}, ...set(0x4010, 15), ...set(0x4012, 0x10), ...set(0x4013, 4), ...set(0x4015, 15), ...set(0x4015, 31),
  'hold', [0xad, 0x10], 0x0a, 0x09, 0xb0, ...STA(0x4000), [0xad, 0x10], 0xc9, 4, {op: 0x90, to: 'quiet'}, ...set(0x4008, 0xff), ...set(0x400c, 0x38), RTS, 'quiet', ...set(0x4008, 0x80), ...set(0x400c, 0x30), RTS,
  'lows', ...PERIODS.map(low), 'highs', ...PERIODS.map(p => high(p) | 8)];
const file = nsf([...song, ...Array(0x400 + 0x4000 - assemble(0x8000, song).bytes.length).fill(0), ...Array.from({length: 65}, (_, i) => i % 8 < 4 ? 255 : 0)]);

assert(isNSF(file)); const read = readNSF(file); assert.deepEqual([read.title, read.artist, read.rate, read.songs, read.pal], ['Paws', 'Fox', 60, 1, false]);
const heard = listen(read, 0); assert.equal(heard.loop !== null, true); assert.equal((heard.end - heard.loop) % (ROWS * 6), 0); assert.equal(heard.samples.length > 0, true); assert.equal(heard.samples[0].sample.bits.length, 65);
const {project, notes, error} = answer({api: API, name: 'paws.nsf', bytes: file}); assert.equal(error, undefined); const p = projectFromJSON(JSON.parse(JSON.stringify(project)));
assert.equal(p.name, 'Paws'); assert.equal(p.artist, 'Fox'); assert.equal(p.timingHz, 60); assert.equal(p.songLoop, true); assert.deepEqual(p.mixer.map(m => m.name), ['Pulse 1', 'Triangle', 'Noise', 'Samples']); assert(notes.includes('DPCM samples became pulses and noise'));
assert.equal(p.patterns.length, p.songOrder.length); assert.equal(p.patterns.reduce((n, x) => n + x.rows.length, 0) % ROWS, 0); assert.equal(p.framesPerRow, 6); assert(p.macros.length < 12, p.macros.length + ' macros');       // notes that are out of tune by more than 2 cents have their own
// Tick by tick, twice round: pitch, duty, the fade, and the triangle that stops after three ticks.
const clock = newClock(p.voiceCount); for (let t = 0; t < ROWS * 6 * 2; t++) {
  const {voices: [pulse, triangle, noise]} = advanceSong(clock, p), row = Math.floor(t / 6) % ROWS, k = t % 6, hz = period => 48 * Math.log2(1789773 / 16 / (period + 1) / 32.7032), pitch = v => v.pitch + (v.fine ?? 0) / 256;
  assert(Math.abs(pitch(pulse) - hz(PERIODS[row])) < .1, 'pitch in tick ' + t); assert.equal(pulse.duty, 128); if (k) assert(pulse.volume < before, 'fades'); var before = pulse.volume;
  assert.equal(triangle.volume > 0, k < 3, 'triangle in tick ' + t); if (triangle.volume) assert(Math.abs(pitch(triangle) - hz(PERIODS[row & 12]) + 48) < .1); assert.equal(noise.volume > 0, k < 3); if (noise.volume) assert(noise.noiseFreq > 0);
}

// The same song as NSFe, with names for two songs, one of which is asked for.
const chunk = (id, bytes) => [...new Uint8Array(Uint32Array.of(bytes.length).buffer), ...Array.from(id, c => c.charCodeAt(0)), ...bytes], ascii = text => Array.from(text, c => c.charCodeAt(0));
const nsfe = Uint8Array.from([...ascii('NSFE'), ...chunk('INFO', [0, 0x80, ...file.slice(10, 14), 0, 0, 2, 0]), ...chunk('auth', ascii('Box\0Fox\0\0\0')), ...chunk('tlbl', ascii('One\0Two\0')), ...chunk('DATA', file.slice(128)), ...chunk('NEND', [])]);
assert(isNSF(nsfe)); assert.deepEqual(answer({api: API, name: 'a.nsfe', bytes: nsfe}), {songs: ['One', 'Two']}); const second = answer({api: API, name: 'a.nsfe', bytes: nsfe, song: 1}); assert.equal(second.project.name, 'Box · Two'); assert.deepEqual(second.project.patterns, project.patterns);
// A title in Japanese, as most of these files have it.
const kana = file.slice(); kana.fill(0, 14, 46); kana.set([0x83, 0x4c, 0x83, 0x63, 0x83, 0x6c], 14); assert.equal(readNSF(kana).title, 'キツネ');

// The processor: what a program computes, among it instructions that no manual names. Each result goes to 0x0200 and on.
const sum = []; const check = (code, want) => {sum.push({code, want});};
check([0xa9, 0x50, 0x18, 0x69, 0x50, 0x08, 0x68, 0x29, 0xc1], 0xc0); check([0xa9, 0x50, 0x38, 0xe9, 0xb0, 0x08, 0x68, 0x29, 0xc1], 0xc0); check([0xa9, 0x40, 0xc9, 0x41, 0x08, 0x68, 0x29, 0x83], 0x80); check([0xa9, 0x81, 0x38, 0x2a], 3); check([0xa9, 1, 0x38, 0x6a], 0x80);
check([0xa9, 0x37, 0x85, 0x20, 0xa9, 0, 0xa7, 0x20, 0x8a], 0x37); check([0xa9, 0xf3, 0xa2, 0x3c, 0x87, 0x20, 0xa5, 0x20], 0x30); check([0xa9, 0x10, 0x85, 0x20, 0xa9, 0x0f, 0xc7, 0x20, 0x08, 0x68, 0x29, 3], 3); check([0xa9, 0x10, 0x85, 0x20, 0xa9, 0x20, 0x38, 0xe7, 0x20], 0x0f); check([0xa9, 0x81, 0x85, 0x20, 0xa9, 4, 0x07, 0x20], 6); check([0xa9, 0x81, 0x85, 0x20, 0xa9, 0xff, 0x38, 0x27, 0x20], 3);
check([0xa9, 3, 0x85, 0x20, 0xa9, 0xff, 0x47, 0x20], 0xfe); check([0xa9, 3, 0x85, 0x20, 0xa9, 1, 0x18, 0x67, 0x20], 3); check([0xa9, 0xf0, 0xa2, 0xff, 0xcb, 0x10, 0x8a], 0xe0); check([0xa9, 0xff, 0x4b, 0x0f], 7); check([0xa9, 0x12, 0x80, 0xff, 0x04, 0x10, 0x0c, 0, 2, 0xda], 0x12);
check([0xa9, 0x34, 0x85, 0x30, 0xa9, 2, 0x85, 0x31, 0xa9, 0x77, 0xa0, 4, 0x91, 0x30, 0xad, 0x38, 2], 0x77); check([0xa9, 0x40, 0x85, 0xff, 0xa9, 2, 0x85, 0, 0xa2, 1, 0xa9, 0x66, 0x81, 0xfe, 0xad, 0x40, 2], 0x66);
const cpu = nsf(['init', ...sum.flatMap(({code}, i) => [...code, ...STA(0x0300 + i)]), RTS, 'play', ...sum.flatMap((_, i) => [[0xad, 0x0300 + i], ...STA(0x4011)]), RTS]), seen = []; {
  const {Console} = await import('../importer.mjs'), c = new Console(readNSF(cpu)); c.call(readNSF(cpu).init); while (c.busy) c.run(1000); sum.forEach(({want}, i) => assert.equal(c.read(0x300 + i), want, 'instruction test ' + i)); seen.push(1);
}
// Programs that never come back, that stop, that are silent, and files that are cut.
const only = (init, play) => answer({api: API, name: 'x.nsf', bytes: nsf(['init', ...init, RTS, 'play', ...play, RTS])}).error;
assert.match(only([], []), /silent/); assert.match(only([0x02], []), /stopped working/); assert.match(only([[0x4c, 'init']], []), /silent/); assert.match(answer({api: API, name: 'x.nsf', bytes: file.slice(0, 128)}).error, /\w/); assert.match(answer({api: API, name: 'x.nsfe', bytes: nsfe.slice(0, 60)}).error, /damaged/);
// A sample that lasts for the whole song, chips that are only named, and a drone without an end.
const drone = answer({api: API, name: 'x.nsf', bytes: nsf(['init', ...set(0x4015, 1), ...set(0x4000, 0xbf), ...set(0x4002, 0x80), ...set(0x4003, 8), RTS, 'play', RTS], {chips: 63})}); assert.equal(drone.project.voiceCount, 1); assert.equal(drone.project.songLoop, true);
// VRC6, N163 and a speed of its own.
const wide = nsf(['init', ...set(0x9000, 0x7f), ...set(0x9001, 0x80), ...set(0x9002, 0x81), ...set(0xf800, 0x80), ...[0xf0, 0xff, 0xff, 0xff, 0, 0, 0, 0].flatMap(n => set(0x4800, n)), ...set(0xf800, 0xf8), ...[0, 0, 0x80, 0, 0xf0, 0, 0, 0x0f].flatMap(n => set(0x4800, n)), RTS, 'play', RTS], {chips: 17, speed: 8333}), w = famiTrackerProject(nsfModule(readNSF(wide))).project;
assert(Math.abs(w.timingHz - 120) < .01); assert.deepEqual(w.mixer.map(m => m.name), ['VRC6 pulse 1', 'N163 wave 1']);
console.log('PASS: NSF: the console, its processor and chips, rows, macros, loops, NSFe, names, and programs that go wrong');

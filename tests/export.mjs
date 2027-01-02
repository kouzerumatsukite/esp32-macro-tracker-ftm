// The text exporter: what it writes is read back by the importer, and has to sound like the song it came from.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {answer, API} from '../exporter.mjs';
import {readFamiTracker, famiTrackerProject, KINDS} from '../importer.mjs';
import {tracker, example} from './tracker.mjs';
const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')), {projectFromJSON} = await tracker('engine'), {songPerformance} = await tracker('performance').catch(() => ({}));
const source = readFileSync(new URL('../exporter.mjs', import.meta.url), 'utf8'); assert(!/^import |^\s*import\s*\(/m.test(source)); assert.equal(manifest.exports[0].worker, 'exporter.mjs');
if (!songPerformance) console.log('SKIPPED: this tracker does not know exports of plugins yet'); else {
  const write = (project, options = {}) => {const r = answer({api: API, export: manifest.exports[0].id, project, performance: songPerformance(project), options}); assert.equal(r.error, undefined); return {...r, module: readFamiTracker(new TextEncoder().encode(r.file.text))};};
  const read = module => projectFromJSON(JSON.parse(JSON.stringify(famiTrackerProject(module).project)));
  // What sounds in a tick: [pitch, loudness, duty] of the tones, and the loudest noise.
  const heard = (song, t) => {
    const all = song.voices.map(v => ({pitch: v.pitch[t], loud: v.level[t] * v.volume[t] * v.gain / 3825, duty: v.duty[t], noise: v.noise[t]})).filter(v => v.loud > .02);
    return {tones: all.filter(v => !v.noise && v.duty > 2 && v.duty < 252), noise: all.filter(v => v.noise).sort((a, b) => b.loud - a.loud)[0]};
  };
  function compare(a, b) {
    const by = a.hz / b.hz, ticks = b.voices[0].level.length, result = {tones: 0, missed: 0, added: 0, cents: [], loud: [], noises: 0, noiseOff: 0}; assert(Math.abs(a.voices[0].level.length / by - ticks) < 2, a.voices[0].level.length / by + ' ticks, back ' + ticks);
    for (let t = 0; t < ticks; t++) {
      const x = heard(a, Math.min(a.voices[0].level.length - 1, Math.round(t * by))), y = heard(b, t), left = [...y.tones];
      for (const tone of x.tones) {
        result.tones++; const near = left.map((other, i) => [Math.abs(other.pitch - tone.pitch), i]).sort((p, q) => p[0] - q[0])[0];
        if (!near || near[0] > .6) result.missed++; else {result.cents.push(near[0] * 100); result.loud.push(tone.loud / left[near[1]].loud); left.splice(near[1], 1);}
      }
      result.added += left.length; if (x.noise) {result.noises++; if (!y.noise || Math.abs(Math.log2(y.noise.loud / x.noise.loud)) > 1 || Math.abs(y.noise.noise - x.noise.noise) > 14) result.noiseOff++;}
    }
    for (const list of [result.cents, result.loud]) list.sort((p, q) => p - q); return result;
  }
  const at = (list, part) => list[Math.floor(list.length * part)] ?? 0;
  // Songs that came from FamiTracker.
  const began = projectFromJSON(example('adventures-began')), first = write(began), c = compare(songPerformance(began), songPerformance(read(first.module)));
  assert(c.missed + c.added < c.tones * .002 && at(c.cents, .99) < 1 && Math.abs(at(c.loud, .5) - 1) < .01 && c.noiseOff < c.noises * .03, JSON.stringify({...c, cents: at(c.cents, .99), loud: at(c.loud, .5)}));
  const banana = projectFromJSON(example('tsukite-the-bananafox')), full = write(banana), d = compare(songPerformance(banana), songPerformance(read(full.module)));
  assert(d.missed + d.added < d.tones * .08 && at(d.cents, .5) < 2, JSON.stringify({missed: d.missed, added: d.added, tones: d.tones, cents: at(d.cents, .5)}));
  assert(full.module.channels.includes(11)); assert(full.module.instruments.size <= 64); assert(full.notes.some(n => /share the 64 instruments/.test(n)));
  // Limits of the chips that were asked for.
  const nes = write(banana, {target: 'nes'}); assert.deepEqual(nes.module.channels, [0, 1, 2, 3, 4]); assert(nes.notes.some(n => /left out/.test(n))); assert(!/LINEARPITCH/.test(nes.file.text));
  assert(new Set(write(banana, {target: 'plain'}).module.channels.filter(c => c > 4).map(c => KINDS[c])).size === 1);

  // Small songs, made here. A macro is a list of [pitch, duty, volume, noise value or null], relative to the note unless said otherwise.
  const fill = (list, value) => [...list, ...Array(Math.max(0, 256 - list.length)).fill(value)];
  const macro = (steps, more = {}) => ({name: 'M', loopstart: steps.length - 1, loopend: steps.length, rate: 1, releaseMacro: null, pitches: fill(steps.map(s => s[0] & 255), 0), relative: Array(256).fill(true), duties: fill(steps.map(s => s[1]), 0), volumes: fill(steps.map(s => s[2]), 255), ...(steps.some(s => s[3]) ? {noiseFreq: fill(steps.map(s => s[3] ?? 0), 0)} : {}), ...more});
  const song = (macros, rows, more = {}) => projectFromJSON({schema: 1, noiseTop: 32000, voiceCount: rows[0].length, timingHz: 60, framesPerRow: 6, groove: [6], tempo: 150, name: 'Straße “1”', macros, patterns: [{name: 'A', loop: true, loopstart: 0, loopend: rows.length, rows: rows.map(row => row.map(x => x && {base: x[0], macro: x[1] ?? 0, ...(x[2] === undefined ? {} : {volume: x[2]})}))}], playMode: 'song', songLoop: true, songOrder: [0], ...more});
  const plain = [[0, 128, 180]], rows = text => text.split('\r\n').filter(l => l.startsWith('ROW')), cells = (text, i) => rows(text)[i].split(' : ').slice(1);
  // One square voice without a volume envelope is the triangle, everything simple stays simple, and the loop comes back.
  const one = write(song([macro(plain)], [[[96]], [null], [[108]], [null]])); assert.match(one.file.text, /TRACK   4   6 150 "Strae "1""|TRACK   4   6 150 "Strae ""1"""/); assert.match(one.file.text, /EXPANSION       0/); assert.equal(one.module.instruments.size, 1);
  assert.deepEqual(cells(one.file.text, 0).slice(2), ['C-3 00 F ...', '... .. . ...', '... .. . ...']); assert.equal(cells(one.file.text, 3)[4], '... .. . B00');
  // A kick, a hat and a bass in one voice become notes and noises.
  const drums = write(song([macro([[0, 128, 180]]), macro([[0, 255, 120, 220], [0, 255, 60, 220], [0, 255, 0, 220]])], [[[48, 0], [96, 0]], [[48, 1], null], [[60, 0], [96, 0]], [null, null]])), text = drums.file.text;
  assert.match(cells(text, 1)[3], /^[\dA-F]-# 0\d F/); assert.equal(rows(text).filter(l => /-# /.test(l)).length, 1);
  // A quiet cell is the same instrument with a lower volume, and a volume of its own works between notes.
  const soft = write(song([macro([[0, 64, 200], [0, 64, 150], [0, 64, 80]])], [[[96]], [[96, 0, 7]], [[103, 0, 15]], [null]])); assert.equal(soft.module.instruments.size, 1); assert.deepEqual([0, 1, 2].map(i => cells(soft.file.text, i)[0].slice(7, 8)), ['F', '7', 'F']);
  // The lengths of rows, patterns that are shorter than others, a song without a loop.
  const uneven = song([macro([[0, 64, 200]])], [[[96]], [[100]], [[103]]], {groove: [8, 4], songLoop: false}); uneven.songOrder = [0, 1]; uneven.patterns.push({name: 'B', loop: true, loopstart: 0, loopend: 2, rows: [[{base: 96, macro: 0}], [{base: 84, macro: 0}]]});
  const odd = write(projectFromJSON(JSON.parse(JSON.stringify(uneven)))); assert.match(odd.file.text, /F08/); assert.match(odd.file.text, /F04/); assert.match(odd.file.text, /C00/); assert.match(odd.file.text, /TRACK   3/); compare(songPerformance(uneven), songPerformance(read(odd.module)));
  // Rows that are shorter than a tick of the NES need a faster clock, others get one when asked.
  const quick = song([macro([[0, 64, 200], [12, 64, 200], [0, 64, 200], [7, 64, 100]])], [[[96]], [[100]], [[103]], [null]], {timingHz: 240, framesPerRow: 3, groove: [3]}), fast = write(quick); assert.match(fast.file.text, /FRAMERATE       240/); const e = compare(songPerformance(quick), songPerformance(read(fast.module))); assert.equal(e.missed + e.added, 0);
  const slow = song([macro([[0, 64, 200], [12, 64, 200]])], [[[96]], [[100]]], {timingHz: 240, framesPerRow: 24, groove: [24]}); assert.match(write(slow).file.text, /FRAMERATE       0/); assert.match(write(slow, {clock: 'fast'}).file.text, /FRAMERATE       240/);
  // Nothing to play, and a tracker that says something else.
  const silent = write(song([macro([[0, 64, 0]])], [[[96]], [null]])); assert.equal(silent.module.songs[0].frames.length, 1);
  for (const message of [null, {api: 2}, {api: 1, export: 'other', project: {}, performance: {voices: []}}, {api: 1, export: 'famitracker-text', project: {}, performance: {voices: [], rows: [], hz: 60}}]) assert.match(answer(message).error, /\w/);
  console.log('PASS: FamiTracker text export, read back: songs, chips, triangle, drums, volumes, rows, clocks, nothing to play');
}

// The songs that come with the plugin: listed, valid, and with notes whose moments are true.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {tracker, example} from './tracker.mjs';
const {projectFromJSON, transportTimeline, engineHz} = await tracker('engine'), {readNotes, rowForTime} = await tracker('notes-panel');
const {examples} = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')); let moments = 0;
assert.deepEqual(examples.map(e => e.file).sort(), readdirSync(new URL('../examples/', import.meta.url)).map(name => 'examples/' + name).sort());
for (const {id, title, creator, file, meta} of examples) {
  assert.equal(file, 'examples/' + id + '.json'); const p = projectFromJSON(example(id)); assert.equal(p.name, title); assert.equal(p.artist, creator);
  const counts = {voices: p.voiceCount, macros: p.macros.length, patterns: p.patterns.length}; for (const text of meta) {const [, n, what] = /^(\d+) (\w+)$/.exec(text) ?? []; if (n) assert.equal(counts[what], Number(n), text);}
  const {rows, ticks} = transportTimeline(p), hz = engineHz(p), list = readNotes(p.notes).flatMap(s => s.lines).filter(l => l.seconds != null); assert(list.length);
  for (const l of list) {const to = rows[rowForTime(rows, l.seconds, hz)]; assert(l.seconds * hz < ticks && to.row === 0 && to.tick < (l.seconds + 1) * hz, title + ' ' + l.time); moments++;}
}
console.log('PASS: ' + examples.length + ' songs, ' + moments + ' moments in their notes');

import assert from 'node:assert/strict';
import {module, ascii, block} from './module.mjs';
import {readFamiTracker, famiTrackerProject, answer, API, MAX_MODULE_BYTES} from '../importer.mjs';

// One isolated test tone, not a song from outside the repository.
const good = module({songs:[{frames:[[0,0,0,0,0]],patterns:{'0/0':{0:[1,3,0,15]}}}]});
const offset = name => {
  let p = ascii('FamiTracker Module').length + 4;
  const v = new DataView(good.buffer);
  while (p + 24 <= good.length) {
    if (String.fromCharCode(...good.slice(p,p+16)).split('\0')[0] === name) return p + 24;
    p += 24 + v.getInt32(p+20,true);
  }
  throw Error('Missing fixture block '+name);
};
const change = (name, delta, value) => {
  const copy = good.slice(); new DataView(copy.buffer).setInt32(offset(name)+delta, value, true); return copy;
};
assert.doesNotThrow(()=>readFamiTracker(good));
for (const n of [-1,0x7fffffff]) {
  assert.throws(()=>readFamiTracker(change('SEQUENCES',0,n)),/damaged in SEQUENCES/);
  assert.throws(()=>readFamiTracker(change('INSTRUMENTS',0,n)),/damaged in INSTRUMENTS/);
}
for (const offset of [0,4,8,12,16]) assert.throws(()=>readFamiTracker(change('PATTERNS',offset,0x7fffffff)),/damaged in PATTERNS/);
assert.throws(()=>readFamiTracker(good.slice(0,-3)),/damaged/);
assert.throws(()=>readFamiTracker(Uint8Array.from([...good.slice(0,-3),...block('INFO',1,[]),...ascii('END')])),/damaged/);
const over = new Uint8Array(MAX_MODULE_BYTES+1); over.set(good);
assert.throws(()=>readFamiTracker(over),/larger than 16 MiB/);
assert.match(answer({api:API,bytes:0x7fffffff}).error,/not a FamiTracker/);
assert.match(answer({api:API,bytes:over}).error,/larger than 16 MiB/);
assert.throws(()=>famiTrackerProject(readFamiTracker(good),0.25),/no such song/);
assert.throws(()=>famiTrackerProject(readFamiTracker(good),0,null),/Invalid conversion choices/);
console.log('PASS: bounded binary counts, pattern coordinates, module size, block termination, duplicate blocks and plugin input types');

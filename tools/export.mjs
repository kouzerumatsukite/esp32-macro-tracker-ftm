#!/usr/bin/env node
// A tracker project as the text form of FamiTracker, the same as Export in the tracker. It needs a clone of the tracker next to this one, or TRACKER=/path/to/it.
//   node tools/export.mjs PROJECT.esptm OUT.txt [target=plain] [clock=fast]   options: see plugin.json
import {readFileSync, writeFileSync} from 'node:fs';
import {answer, API} from '../exporter.mjs';
import {tracker} from '../tests/tracker.mjs';
const words = process.argv.slice(2), options = Object.fromEntries(words.filter(w => /^[a-z]+=\w+$/.test(w)).map(w => w.split('='))), [input, output] = words.filter(w => !/^[a-z]+=\w+$/.test(w));
if (!output) {console.error('node tools/export.mjs PROJECT.esptm OUT.txt [target=plain|nes] [clock=fast]'); process.exit(1);}
const {projectFromJSON} = await tracker('engine'), {songPerformance} = await tracker('performance'), project = projectFromJSON(JSON.parse(readFileSync(input, 'utf8')));
const {file, notes, error} = answer({api: API, export: 'famitracker-text', project, performance: songPerformance(project), options}); if (error) throw new Error(error);
writeFileSync(output, file.text); console.log([project.name, ...notes].join(' · '));

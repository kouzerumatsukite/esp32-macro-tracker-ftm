#!/usr/bin/env node
// A FamiTracker module or an NSF as a tracker project, the same as opening it in the tracker.
//   node tools/convert.mjs MODULE.ftm OUT.esptm [song number, from 1] [option=choice ...]   options: see plugin.json
import {readFileSync, writeFileSync, statSync} from 'node:fs';
import {readFamiTracker, famiTrackerProject, fileTitle, MAX_MODULE_BYTES, isNSF, readNSF, nsfModule} from '../importer.mjs';
const words = process.argv.slice(2), options = Object.fromEntries(words.filter(w => /^[a-z]+=\w+$/.test(w)).map(w => w.split('='))), [input, output, song = 1] = words.filter(w => !/^[a-z]+=\w+$/.test(w));
if (!output) {console.error('node tools/convert.mjs MODULE.ftm OUT.esptm [song number] [samples=wave layers=3 steps=fine macros=many]'); process.exit(1);}
if (statSync(input).size > MAX_MODULE_BYTES) throw new Error("This file is larger than 16 MiB.");
const bytes = new Uint8Array(readFileSync(input)), module = isNSF(bytes) ? nsfModule(readNSF(bytes)) : readFamiTracker(bytes); module.title ||= fileTitle(input);
const {project, notes} = famiTrackerProject(module, song - 1, options);
writeFileSync(output, JSON.stringify(project) + '\n');
console.log([project.name, project.voiceCount + ' voices', project.patterns.length + ' patterns', project.macros.length + ' macros', ...notes].join(' · '));

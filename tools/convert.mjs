#!/usr/bin/env node
// A FamiTracker module as a tracker project, the same as opening it in the tracker.
//   node tools/convert.mjs MODULE.ftm OUT.esptm [song number, from 1] [option=choice ...]   options: see plugin.json
import {readFileSync, writeFileSync} from 'node:fs';
import {readFamiTracker, famiTrackerProject, fileTitle} from '../importer.mjs';
const words = process.argv.slice(2), options = Object.fromEntries(words.filter(w => /^[a-z]+=\w+$/.test(w)).map(w => w.split('='))), [input, output, song = 1] = words.filter(w => !/^[a-z]+=\w+$/.test(w));
if (!output) {console.error('node tools/convert.mjs MODULE.ftm OUT.esptm [song number] [samples=wave layers=3 steps=fine macros=many]'); process.exit(1);}
const module = readFamiTracker(new Uint8Array(readFileSync(input))); module.title ||= fileTitle(input);
const {project, notes} = famiTrackerProject(module, song - 1, options);
writeFileSync(output, JSON.stringify(project) + '\n');
console.log([project.name, project.voiceCount + ' voices', project.patterns.length + ' patterns', project.macros.length + ' macros', ...notes].join(' · '));

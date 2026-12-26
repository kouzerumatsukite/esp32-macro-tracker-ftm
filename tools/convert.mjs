#!/usr/bin/env node
// A FamiTracker module as a tracker project, the same as opening it in the tracker.
//   node tools/convert.mjs MODULE.ftm OUT.esptm [song number, from 1]
import {readFileSync, writeFileSync} from 'node:fs';
import {readFamiTracker, famiTrackerProject, fileTitle} from '../importer.mjs';
const [input, output, song = 1] = process.argv.slice(2);
if (!output) {console.error('node tools/convert.mjs MODULE.ftm OUT.esptm [song number]'); process.exit(1);}
const module = readFamiTracker(new Uint8Array(readFileSync(input))); module.title ||= fileTitle(input);
const {project, notes} = famiTrackerProject(module, song - 1);
writeFileSync(output, JSON.stringify(project) + '\n');
console.log([project.name, project.voiceCount + ' voices', project.patterns.length + ' patterns', project.macros.length + ' macros', ...notes].join(' · '));

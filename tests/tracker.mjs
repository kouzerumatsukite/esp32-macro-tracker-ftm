// The tests open and play projects in the tracker itself: a clone next to this one, or TRACKER=/path/to/it.
import {readFileSync} from 'node:fs';
const folder = new URL(process.env.TRACKER ? `file://${process.env.TRACKER}/` : '../../esp32-macro-tracker/', import.meta.url);
export const tracker = name => import(new URL('dist/' + name + '.mjs', folder));
export const example = id => JSON.parse(readFileSync(new URL('../examples/' + id + '.json', import.meta.url), 'utf8'));

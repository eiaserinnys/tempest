import { readFileSync } from 'node:fs';
import { editDoc } from '../../packages/contracts/dist/index.js';
import { importAss, writeAss } from '../../packages/edit-doc/dist/index.js';

const ass = readFileSync(0, 'utf8');
const doc = editDoc.parse({ schema: 'edit/3', sequence: { w: 1080, h: 1920, fps: { num: 25, den: 1 }, out_fps: { num: 25, den: 1 }, length: 100 }, markers: { beat_grid: null, list: [] }, cuts: [], slates: [], text_slots: {}, texts: {}, audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1 } }, outputs: [] });
const imported = importAss(ass, doc.sequence.fps);
doc.text_slots = imported.slots;
doc.texts.KO = imported.cues;
doc.wrap_style = imported.wrapStyle;
process.stdout.write(writeAss(doc, 'KO'));

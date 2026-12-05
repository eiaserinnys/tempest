import { readFileSync } from 'node:fs';
import { editDoc } from '../../packages/contracts/dist/index.js';
import { titleCues, writeAss } from '../../packages/edit-doc/dist/index.js';

const { sequence, metrics, titles } = JSON.parse(readFileSync(0, 'utf8'));
const doc = editDoc.parse({ schema: 'edit/3', sequence, markers: { beat_grid: null, list: [] }, cuts: [], slates: [], text_slots: {}, texts: { ko: [] }, audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1 } }, outputs: [] });
for (const [index, { layer, seq_in, seq_out }] of titles.entries()) {
  const made = titleCues(layer, metrics, { w: sequence.w, h: sequence.h, seq_in, seq_out, layer: index, fade_in_ms: 0, fade_out_ms: 0 });
  doc.text_slots[made.slot_name] = made.slot;
  doc.texts.ko.push(...made.cues.map((cue, line) => ({ ...cue, id: `t${index}_${line}`, rev: 0 })));
}
process.stdout.write(writeAss(doc, 'ko'));

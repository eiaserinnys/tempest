import { readFileSync } from 'node:fs';
import { editDoc } from '../../packages/contracts/dist/index.js';
import { applyOps } from '../../packages/edit-doc/dist/index.js';

const { doc, ops, scenes } = JSON.parse(readFileSync(0, 'utf8'));
const context = { media: () => ({}), scene: (id) => scenes[id], music: () => undefined };
process.stdout.write(JSON.stringify(applyOps(editDoc.parse(doc), ops, context).doc));

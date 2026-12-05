import { readFileSync } from 'node:fs';
import { editDoc } from '../../packages/contracts/dist/index.js';
import { writeAss } from '../../packages/edit-doc/dist/index.js';

process.stdout.write(writeAss(editDoc.parse(JSON.parse(readFileSync(0, 'utf8'))), 'ko'));

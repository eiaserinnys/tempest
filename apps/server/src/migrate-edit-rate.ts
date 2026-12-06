import { editRateFor } from '@tempest/edit-doc';
import type { EditDoc } from '@tempest/contracts';
import type { Database } from './db.js';
import { transaction } from './services/context.js';
import { convertStored } from './services/edit-rate.js';

const MIGRATION_ACTOR = 'migration';

export function migrateEditRate(db: Database, now: () => number) {
  const rows = db.prepare('SELECT project_id, version, json FROM edit_docs').all() as { project_id: string; version: number; json: string }[];
  for (const row of rows) {
    const doc = { cells: [], ...JSON.parse(row.json) } as EditDoc;
    if (doc.sequence.out_fps) continue;
    doc.sequence.out_fps = { ...doc.sequence.fps };
    transaction(db, () => convertStored(db, row.project_id, row.version, doc, editRateFor(doc.sequence.out_fps), MIGRATION_ACTOR, new Date(now()).toISOString()));
  }
}

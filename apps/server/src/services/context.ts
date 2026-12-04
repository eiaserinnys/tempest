import type { Config } from '../config.js';
import type { Database } from '../db.js';
import type { ObjectStore } from '../store/types.js';
import type { Events } from './events.js';

export type Services = { db: Database; store: ObjectStore; config: Config; events: Events; now: () => number };
export const readers = { roles: ['director', 'agent', 'worker'] as ('director' | 'agent' | 'worker')[] };
export const writers = { roles: ['director', 'agent'] as ('director' | 'agent')[] };

export function transaction<T>(db: Database, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
}
export class HttpError extends Error {
  constructor(public status: number, public body: Record<string, unknown>) { super(String(body.error ?? status)); }
}

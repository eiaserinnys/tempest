import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/db.js';
import { Events } from '../src/services/events.js';
import { registerJobs } from '../src/services/jobs.js';
import { enqueue, findJob, STALE_MS } from '../src/services/jobs-queue.js';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('keeps running when the sweep meets a write lock and requeues the stale job once the lock is released', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const root = mkdtempSync(join(tmpdir(), 'tempest-sweep-')); const file = join(root, 'db.sqlite');
  const db = openDatabase(file, { busyTimeoutMs: 20 }); const now = Date.now();
  db.exec("INSERT INTO categories (id, name, created_by) VALUES ('c', 'C', 'test'); INSERT INTO projects (id, category_id, kind, title, status) VALUES ('p', 'c', 'longform', 'P', 'active')");
  const id = enqueue(db, now, 'render', null, null, { projectId: 'p' });
  db.prepare("UPDATE jobs SET status = 'running', worker_id = 'gone', heartbeat_at = ? WHERE id = ?").run(now - STALE_MS - 1, id);
  const app = Fastify(); registerJobs(app, { db, store: {} as never, config: {} as never, events: new Events(), now: () => now });

  const holder = new DatabaseSync(file); holder.exec('BEGIN IMMEDIATE');
  expect(() => vi.advanceTimersByTime(60_000)).not.toThrow();
  expect(logged).toHaveBeenCalled();
  expect(findJob(db, id)).toMatchObject({ status: 'running', worker_id: 'gone' });
  holder.exec('ROLLBACK'); holder.close();

  vi.advanceTimersByTime(60_000);
  expect(findJob(db, id)).toMatchObject({ status: 'queued', worker_id: null, heartbeat_at: null });
  await app.close(); db.close(); rmSync(root, { recursive: true, force: true });
});

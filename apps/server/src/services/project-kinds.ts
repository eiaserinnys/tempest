import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { projectKind } from '@tempest/contracts';
import { HttpError, readers, transaction, writers } from './context.js';
import { listKinds } from './kind-store.js';
import { ok, operation } from './operation.js';

const kinds = z.array(projectKind.partial({ id: true })).min(1)
  .refine((list) => new Set(list.map((kind) => kind.name)).size === list.length, 'Kind names must be unique');

export const projectKindOperations = [
  operation({
    tool: { name: 'project_kind_list', description: '프로젝트 종류 목록을 순서대로 돌려준다. 종류마다 id, 이름, 시퀀스 규격, 쓰는 프로젝트 수가 있다.' },
    route: { method: 'GET', url: '/api/project-kinds' }, roles: readers.roles, input: z.object({}),
    run: ({ db }) => ok(listKinds(db)),
  }),
  operation({
    route: { method: 'PUT', url: '/api/project-kinds' }, roles: writers.roles, input: z.object({ kinds }),
    run: ({ db }, _principal, input) => ok(transaction(db, () => {
      const stored = listKinds(db);
      const known = new Set(stored.map((kind) => kind.id));
      const kept = input.kinds.flatMap((kind) => kind.id ?? []);
      if (new Set(kept).size !== kept.length || kept.some((id) => !known.has(id))) throw new HttpError(400, { error: 'Unknown or repeated kind id' });
      const blocked = stored.filter((kind) => kind.projects > 0 && !kept.includes(kind.id)).map((kind) => kind.name);
      if (blocked.length) throw new HttpError(409, { error: `Kinds used by projects cannot be removed: ${blocked.join(', ')}`, kinds: blocked });
      db.prepare('DELETE FROM project_kinds').run();
      const insert = db.prepare('INSERT INTO project_kinds (id, name, position, w, h, fps, out_fps) VALUES (?, ?, ?, ?, ?, ?, ?)');
      input.kinds.forEach(({ id, name, sequence: { w, h, fps, out_fps } }, position) => {
        insert.run(id ?? randomUUID(), name, position, w, h, JSON.stringify(fps), JSON.stringify(out_fps));
      });
      return listKinds(db);
    })),
  }),
];

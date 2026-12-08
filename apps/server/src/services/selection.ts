import { selection, type Selection } from '@tempest/contracts';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import { HttpError, readers, writers, type Services } from './context.js';
import { findProject } from './doc-store.js';
import { ok, operation } from './operation.js';
import { canSeeProject } from './visibility.js';

const id = z.string().min(1);
type Held = { selection: Selection | null; updated_at: string | null };

function requireProject({ db }: Services, principal: Principal, projectId: string) {
  if (!findProject(db, projectId) || !canSeeProject(db, principal, projectId)) throw new HttpError(404, { error: 'Not found' });
}

export function selectionOperations() {
  const held = new Map<string, Held>();
  const read = (projectId: string) => held.get(projectId) ?? { selection: null, updated_at: null };
  return [
    operation({
      route: { method: 'PUT', url: '/api/projects/:project_id/selection' }, roles: writers.roles,
      input: z.object({ project_id: id, selection: selection.nullable() }),
      run: (services, principal, input) => {
        requireProject(services, principal, input.project_id);
        if (input.selection) held.set(input.project_id, { selection: input.selection, updated_at: new Date(services.now()).toISOString() });
        else held.delete(input.project_id);
        return ok(read(input.project_id));
      },
    }),
    operation({
      tool: { name: 'selection_get', description: '디렉터가 편집기에서 지금 고른 컷, 칸, 오디오 클립, 슬레이트, 자막과 재생 머리 프레임을 돌려준다. 고른 것이 보고된 적 없으면 selection이 null이다.' },
      roles: readers.roles, input: z.object({ project_id: id }),
      run: (services, principal, input) => {
        requireProject(services, principal, input.project_id);
        return ok(read(input.project_id));
      },
    }),
  ];
}

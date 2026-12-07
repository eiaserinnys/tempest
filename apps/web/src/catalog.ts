import { useCallback, useEffect, useState } from 'react';
import { api, type Category, type Media, type Project, type ProjectKind } from './api';
import { isSource } from './library/model';

export type Catalog =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; categories: Category[]; projects: Project[]; kinds: ProjectKind[]; mediaCount: Map<string, number> };

export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog>({ status: 'loading' });
  const load = useCallback(async () => {
    try {
      const [categories, projects, kinds, media] = await Promise.all([api.categories(), api.projects(), api.projectKinds(), api.media()]);
      setCatalog({ status: 'ready', categories, projects, kinds, mediaCount: countMedia(media) });
    } catch {
      setCatalog({ status: 'error' });
    }
  }, []);
  const retry = useCallback(() => { setCatalog({ status: 'loading' }); void load(); }, [load]);
  useEffect(() => { void load(); }, [load]);
  return { catalog, reload: load, retry };
}

export function countMedia(media: Media[]) {
  const counts = new Map<string, number>();
  for (const item of media) if (isSource(item)) counts.set(item.project_id, (counts.get(item.project_id) ?? 0) + 1);
  return counts;
}

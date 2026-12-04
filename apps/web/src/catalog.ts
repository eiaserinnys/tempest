import { useCallback, useEffect, useState } from 'react';
import { api, type Category, type Project } from './api';

export type Catalog =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; categories: Category[]; projects: Project[]; mediaCount: Map<string, number> };

export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog>({ status: 'loading' });
  const load = useCallback(async () => {
    try {
      const [categories, projects, media] = await Promise.all([api.categories(), api.projects(), api.media()]);
      const mediaCount = new Map<string, number>();
      for (const item of media) if (item.status === 'uploaded') mediaCount.set(item.project_id, (mediaCount.get(item.project_id) ?? 0) + 1);
      setCatalog({ status: 'ready', categories, projects, mediaCount });
    } catch {
      setCatalog({ status: 'error' });
    }
  }, []);
  const retry = useCallback(() => { setCatalog({ status: 'loading' }); void load(); }, [load]);
  useEffect(() => { void load(); }, [load]);
  return { catalog, reload: load, retry };
}

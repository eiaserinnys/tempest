import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Media } from '../api';
import type { EditDoc, MediaDetail, Scene } from '../doc/types';

export function useEditorData(categoryId: string | null, doc: EditDoc | null) {
  const [media, setMedia] = useState<Media[]>([]);
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [details, setDetails] = useState<Map<string, MediaDetail>>(new Map());
  const asked = useRef(new Set<string>());

  const loadLists = useCallback(async () => {
    const [all, found] = await Promise.all([api.media().catch(() => null), categoryId ? api.searchScenes({ category: categoryId }).catch(() => null) : Promise.resolve([])]);
    if (all) setMedia(all);
    setScenes(found ?? []);
  }, [categoryId]);
  useEffect(() => { void loadLists(); }, [loadLists]);

  const fetchDetail = useCallback((id: string, force = false) => {
    if (asked.current.has(id) && !force) return;
    asked.current.add(id);
    api.mediaDetail(id).then((detail) => setDetails((old) => new Map(old).set(id, detail)), () => asked.current.delete(id));
  }, []);

  useEffect(() => {
    const wanted = new Set<string>([...(scenes ?? []).map((s) => s.media), ...(doc?.cuts.map((c) => c.media) ?? []), ...(doc?.audio.clips.map((c) => c.media) ?? [])]);
    for (const id of wanted) fetchDetail(id);
  }, [scenes, doc, fetchDetail]);

  return { media, scenes, details, reloadLists: loadLists, refreshDetail: (id: string) => fetchDetail(id, true) };
}

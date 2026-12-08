import { useEffect, useMemo, useState } from 'react';
import { api, type LibraryItem } from '../api';
import { likes, useLikeNotice } from '../doc/likes';
import type { Cut, Notice } from '../doc/types';
import type { BinSort } from './drawer';
import { useSourceView } from './source-monitor';

export const REMOVE_FAILED: Notice = { kind: 'failed', text: '파일을 빼지 못했어요' };
export const SHORT_FILE: Notice = { kind: 'rejected', text: '칸보다 짧은 파일이에요' };
export const SHORT_CUT: Notice = { kind: 'rejected', text: '원본이 칸보다 짧아요' };

type Args = { projectId: string; files: LibraryItem[] | null; cuts: Cut[]; reloadLibrary: () => Promise<void> };

export function useBin({ projectId, files, cuts, reloadLibrary }: Args) {
  const [text, setText] = useState('');
  const [sort, setSort] = useState<BinSort>('recent');
  const [likedOnly, setLikedOnly] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const likeNotice = useLikeNotice();
  const source = useSourceView();
  const fileUsed = useMemo(() => {
    const counts = new Map<string, number>();
    for (const cut of cuts) counts.set(cut.media, (counts.get(cut.media) ?? 0) + 1);
    return counts;
  }, [cuts]);
  const picked = source.pick && files ? files.find((f) => f.id === source.pick!.file) ?? null : null;
  const { clear } = source;
  useEffect(() => { if (files && source.pick && !picked) clear(); }, [files, source.pick, picked, clear]);

  const remove = async () => {
    if (!picked) return;
    try {
      await api.libraryRemove(projectId, picked.id);
      source.clear();
      await reloadLibrary();
      document.querySelector<HTMLInputElement>('.drawer input[type=search]')?.focus();
    } catch {
      setNotice(REMOVE_FAILED);
    }
  };
  const dismiss = () => (notice ? setNotice(null) : likes.dismiss());
  return { text, setText, sort, setSort, likedOnly, setLikedOnly, current, setCurrent, notice: notice ?? likeNotice, tell: setNotice, dismiss, source, fileUsed, picked, remove };
}

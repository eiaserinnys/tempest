import { describe, expect, it } from 'vitest';
import type { LibraryItem } from '../api';
import type { Scene } from '../doc/types';
import { binFiles } from './drawer';

const file = (id: string, name: string) => ({ id, name, added_at: 0 }) as LibraryItem;
const scene = (id: string, media: string, seconds: number, liked: boolean): Scene =>
  ({ id, media, rev: 1, in_t: { num: 0, den: 1 }, out_t: { num: seconds, den: 1 }, label: null, tags: [], by: 'detector', clip_key: null, thumb_key: null, detected_by: null, liked });

const files = [file('long', 'boss long'), file('short', 'boss short'), file('other', 'village'), file('none', 'boss plain')];
const scenes = [scene('a', 'long', 6, true), scene('b', 'short', 1, true), scene('c', 'other', 6, true), scene('d', 'none', 6, false)];
const found = (filter: { text?: string; fit?: number | null; likedOnly: boolean }) =>
  binFiles(files, scenes, { text: '', fit: null, sort: 'name', ...filter }).map((f) => f.id).sort();

describe('서랍의 좋아요만', () => {
  it('좋아요 씬이 있는 파일만 남기고 글 검색, 칸 맞춤과 함께 걸면 모두 맞는 파일만 남긴다', () => {
    expect(found({ likedOnly: false })).toEqual(['long', 'none', 'other', 'short']);
    expect(found({ likedOnly: true })).toEqual(['long', 'other', 'short']);
    expect(found({ likedOnly: true, text: 'boss' })).toEqual(['long', 'short']);
    expect(found({ likedOnly: true, text: 'boss', fit: 5 })).toEqual(['long']);
  });
});

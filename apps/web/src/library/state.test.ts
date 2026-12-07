import { beforeEach, describe, expect, it } from 'vitest';
import type { CategoryLibrary } from '../api';
import { categoryLibraryCache, readViewState, resolveLibraryRouteState, saveViewState, viewStateByCategory } from './state';

const response = (name: string) => ({ media: [], scenes: [], uses: {}, detecting: [name], jobs: {} }) as CategoryLibrary;
const route = (query: string, category = 'a') => resolveLibraryRouteState(new URLSearchParams(query), viewStateByCategory.get(category));

beforeEach(() => { viewStateByCategory.clear(); categoryLibraryCache.clear(); });

describe('라이브러리 복귀 상태', () => {
  it('대분류마다 받은 응답과 화면 상태를 따로 보관한다', () => {
    categoryLibraryCache.set('a', response('가'));
    categoryLibraryCache.set('b', response('나'));
    saveViewState('a', { text: '보스', unchecked: new Set(['p1']), scrollTop: 120 });
    saveViewState('a', { selectedId: 's1', order: { sort: 'name', dir: 'desc' } });
    saveViewState('b', { text: '마을' });
    expect(readViewState('a')).toMatchObject({ text: '보스', unchecked: new Set(['p1']), scrollTop: 120, selectedId: 's1', order: { sort: 'name', dir: 'desc' } });
    expect(readViewState('b')).toMatchObject({ text: '마을', unchecked: new Set(), scrollTop: 0, selectedId: null });
    expect(categoryLibraryCache.get('a')?.detecting).toEqual(['가']);
  });

  it('저장한 적 없는 대분류는 기본값이다', () => {
    expect(readViewState('c')).toEqual({
      view: 'sources', to: null, unchecked: new Set(), hidden: new Set(), length: 'all', tags: [], text: '', processing: true,
      within: 'all', order: { sort: 'latest', dir: 'desc' }, unpickedOnly: false, selectedId: null, scrollTop: 0, sideScrollTop: 0, windowScrollY: 0,
    });
    expect(viewStateByCategory.has('c')).toBe(false);
  });

  it('보기와 담을 곳이 빠진 복귀 주소는 저장한 값을 되살린다', () => {
    saveViewState('a', { view: 'scenes', to: 'p1' });
    expect(route('')).toEqual({ view: 'scenes', to: 'p1' });
    expect(route('scope=a')).toEqual({ view: 'scenes', to: 'p1' });
    expect(route('scope=b', 'b')).toEqual({ view: 'sources', to: null });
  });

  it('주소에 적힌 보기와 담을 곳이 저장한 값보다 앞선다', () => {
    saveViewState('a', { view: 'scenes', to: 'p1' });
    expect(route('view=sources&to=p2')).toEqual({ view: 'sources', to: 'p2' });
    saveViewState('a', { view: 'sources', to: null });
    expect(route('view=scenes')).toEqual({ view: 'scenes', to: null });
    expect(route('')).toEqual({ view: 'sources', to: null });
  });
});

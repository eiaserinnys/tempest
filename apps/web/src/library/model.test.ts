import { describe, expect, it } from 'vitest';
import type { Media } from '../api';
import { rat } from '../doc/time';
import type { Scene } from '../doc/types';
import { DEFAULT_SORT_DIR, LIBRARY_SORTS, sortScenes, sortSources, type LibrarySort, type SortDir } from './model';

const source = (name: string, created_at: number | null, duration: number | null): Media => ({
  id: name, project_id: 'p1', name, kind: 'video', size: 1, status: 'ready', uploaded_by: 'dev', sha256: null,
  probe: duration === null ? null : JSON.stringify({ duration }), proxy: null, thumbs: null, music: null, created_at,
});
const SOURCES = [
  source('컷 10', 100, 5), source('날짜 없음', null, 9), source('컷 2', 300, 20), source('길이 없음', 200, null), source('가을', 50, 5),
];
const names = (sort: LibrarySort, dir: SortDir) => sortSources(SOURCES, sort, dir).map((m) => m.name);

const scene = (id: string, media: string, from: number, to: number, label: string | null = null): Scene => ({
  id, media, rev: 1, in_t: rat(from, 25), out_t: rat(to, 25), label, tags: [], by: 'dev', clip_key: null, thumb_key: null, detected_by: null, liked: false,
});
const MEDIA = new Map([source('나비', 200, 12), source('다리', 300, 12), source('가을', 100, 12), source('미상', null, 12)].map((m) => [m.id, m]));
const SCENES = [
  scene('나비-뒤', '나비', 95, 140), scene('나비-앞', '나비', 0, 50, '  하늘  '), scene('다리-앞', '다리', 0, 45), scene('다리-뒤', '다리', 50, 160),
  scene('가을-공백', '가을', 10, 90, '   '), scene('미상-앞', '미상', 0, 25, '라벨 3'), scene('가을-뒤', '가을', 100, 130, '라벨 20'),
];
const ids = (sort: LibrarySort, dir: SortDir) => sortScenes(SCENES, MEDIA, sort, dir).map((s) => s.id);

describe('라이브러리 정렬 기준', () => {
  it('최신순, 이름순, 길이순이고 기본 방향이 정해져 있다', () => {
    expect(LIBRARY_SORTS).toEqual({ latest: '최신순', name: '이름순', duration: '길이순' });
    expect(DEFAULT_SORT_DIR).toEqual({ latest: 'desc', name: 'asc', duration: 'desc' });
  });
});

describe('sortSources', () => {
  it('최신순은 올린 시각으로 뒤집히고 시각이 없는 소스는 늘 맨 뒤다', () => {
    expect(names('latest', 'desc')).toEqual(['컷 2', '길이 없음', '컷 10', '가을', '날짜 없음']);
    expect(names('latest', 'asc')).toEqual(['가을', '컷 10', '길이 없음', '컷 2', '날짜 없음']);
  });

  it('이름순은 한국어 자연수 순서로 뒤집힌다', () => {
    expect(names('name', 'asc')).toEqual(['가을', '길이 없음', '날짜 없음', '컷 2', '컷 10']);
    expect(names('name', 'desc')).toEqual(['컷 10', '컷 2', '날짜 없음', '길이 없음', '가을']);
  });

  it('길이순은 길이로 뒤집히고 동률은 이름순이며 길이가 없는 소스는 늘 맨 뒤다', () => {
    expect(names('duration', 'desc')).toEqual(['컷 2', '날짜 없음', '가을', '컷 10', '길이 없음']);
    expect(names('duration', 'asc')).toEqual(['가을', '컷 10', '날짜 없음', '컷 2', '길이 없음']);
  });
});

describe('sortScenes', () => {
  it('최신순은 소스의 올린 시각으로 뒤집히고 한 소스 안은 시작 순서이며 시각이 없으면 맨 뒤다', () => {
    expect(ids('latest', 'desc')).toEqual(['다리-앞', '다리-뒤', '나비-앞', '나비-뒤', '가을-공백', '가을-뒤', '미상-앞']);
    expect(ids('latest', 'asc')).toEqual(['가을-공백', '가을-뒤', '나비-앞', '나비-뒤', '다리-앞', '다리-뒤', '미상-앞']);
  });

  it('이름순은 라벨, 라벨이 비면 파일 이름으로 뒤집히고 동률은 파일 이름과 시작 순서다', () => {
    expect(ids('name', 'asc')).toEqual(['가을-공백', '나비-뒤', '다리-앞', '다리-뒤', '미상-앞', '가을-뒤', '나비-앞']);
    expect(ids('name', 'desc')).toEqual(['나비-앞', '가을-뒤', '미상-앞', '다리-앞', '다리-뒤', '나비-뒤', '가을-공백']);
  });

  it('길이순은 씬 길이로 뒤집히고 같은 길이는 시작이 이른 것부터다', () => {
    expect(ids('duration', 'desc')).toEqual(['다리-뒤', '가을-공백', '나비-앞', '다리-앞', '나비-뒤', '가을-뒤', '미상-앞']);
    expect(ids('duration', 'asc')).toEqual(['미상-앞', '가을-뒤', '다리-앞', '나비-뒤', '나비-앞', '가을-공백', '다리-뒤']);
  });

  it('프레임 수가 같은 씬은 시작 위치가 달라도 같은 길이로 본다', () => {
    const even = [scene('뒤', '나비', 50, 95), scene('앞', '다리', 0, 45)];
    expect(sortScenes(even, MEDIA, 'duration', 'desc').map((s) => s.id)).toEqual(['앞', '뒤']);
    expect(sortScenes(even, MEDIA, 'duration', 'asc').map((s) => s.id)).toEqual(['앞', '뒤']);
  });
});

import { describe, expect, it } from 'vitest';
import type { Media, MediaStatus } from './api';
import { countMedia } from './catalog';
import { librarySources } from './library/model';

const media = (id: string, status: MediaStatus, project_id = 'p1'): Media => ({
  id, project_id, name: `${id}.mp4`, kind: 'video', size: 1, status, uploaded_by: 'dev', sha256: null, probe: null, proxy: null, thumbs: null, music: null, created_at: null,
});
const all = [media('a', 'uploading'), media('b', 'uploaded'), media('c', 'transcoding'), media('d', 'ready'), media('e', 'failed'), media('f', 'trashed')];

describe('소스 수', () => {
  it('프로젝트 목록의 파일 수는 올리기 중과 휴지통이 아닌 소스를 모두 센다', () => {
    expect(countMedia(all).get('p1')).toBe(4);
  });

  it('라이브러리는 처리 중과 실패한 소스도 줄로 보인다', () => {
    expect(librarySources(all, { projects: new Set(['p1']), uploaders: null, processing: true }).map((m) => m.id)).toEqual(['b', 'c', 'd', 'e']);
  });
});

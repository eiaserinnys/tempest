import { describe, expect, it } from 'vitest';
import { expandEntries } from './folder';

const file = (name: string) => ({ name, isFile: true, isDirectory: false, file: (done: (value: File) => void) => done(new File(['x'], name)) }) as unknown as FileSystemEntry;
const folder = (name: string, children: FileSystemEntry[]) => ({
  name, isFile: false, isDirectory: true,
  createReader: () => {
    const batches = [children.slice(0, 1), children.slice(1)];
    return { readEntries: (done: (value: FileSystemEntry[]) => void) => done(batches.shift() ?? []) };
  },
}) as unknown as FileSystemEntry;

describe('폴더 펼치기', () => {
  it('하위 폴더까지 펼쳐 받는 종류만 올리고 건너뛴 이름을 알린다', async () => {
    const dropped = folder('촬영본', [
      folder('보스', [file('boss.mp4'), file('title.ttf'), file('notes.docx')]),
      folder('필드', [file('field.mov'), file('.DS_Store')]),
    ]);
    const result = await expandEntries([dropped, file('theme.wav')]);
    expect(result.files.map((f) => f.name).sort()).toEqual(['boss.mp4', 'field.mov', 'theme.wav', 'title.ttf']);
    expect(result.skipped.sort()).toEqual(['.DS_Store', 'notes.docx']);
  });
});

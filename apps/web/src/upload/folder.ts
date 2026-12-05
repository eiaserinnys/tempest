import { knownMediaKind } from '../../../../packages/contracts/src/media';

export type Sorted = { files: File[]; skipped: string[] };

const SYSTEM_FILES = new Set(['desktop.ini', 'thumbs.db']);
const accepts = (name: string) => !name.startsWith('.') && !SYSTEM_FILES.has(name.toLowerCase()) && knownMediaKind(name) !== null;

export function sortFiles(files: File[]): Sorted {
  return { files: files.filter((file) => accepts(file.name)), skipped: files.filter((file) => !accepts(file.name)).map((file) => file.name) };
}

async function children(folder: FileSystemDirectoryEntry) {
  const reader = folder.createReader();
  const found: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) return found;
    found.push(...batch);
  }
}

async function filesUnder(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) return [await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))];
  const inside = await Promise.all((await children(entry as FileSystemDirectoryEntry)).map(filesUnder));
  return inside.flat();
}

export async function expandEntries(entries: FileSystemEntry[]): Promise<Sorted> {
  return sortFiles((await Promise.all(entries.map(filesUnder))).flat());
}

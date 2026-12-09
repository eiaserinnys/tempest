import { useRef, useState } from 'react';
import type { EditOptions } from '../doc/editor-store';
import type { Cell, Cut, Edit, Outcome } from '../doc/types';
import { MergeIcon, PlusIcon, SearchIcon, SplitIcon, TextIcon, TrashIcon } from '../icons';
import { Modal } from '../ui/modal';
import { cellBounds, mergeLines, mergePlan, neighborCell, type MergePlan } from './cells';
import { focusKeepingTrack, itemElement, nearestElement, type Find } from './edit-focus';
import { elementOf } from './element-kinds';
import { elementEntries, type ElementActions } from './element-menu';
import { fpsValue, type Bar, type CellBox, type Geometry, type Item } from './layout';
import { TimelineMenu, type MenuEntry } from './menus';
import { addCell, addSlate, fillBeat, mergeCells, onCell, removeCell, resizeCell, splitCell } from './ops';
import type { TrackMenuRequest } from './tracks';

type Menu = { key: number } & (TrackMenuRequest | { bar: Bar; anchor: HTMLElement; at?: undefined; pressedTop?: undefined });

type Options = ElementActions & {
  geo: Geometry; langs: string[]; apply: (edit: Edit, select?: string | null, options?: EditOptions) => Promise<Outcome>;
  label: (cut: Cut) => string; room: (cut: Cut) => number | null; tellShort: () => void;
  focus: (to: Find, saved?: Promise<Outcome>, back?: Find) => void; find: (seconds: number) => void;
};

export function useCellActions({ geo, langs, apply, label, room, tellShort, focus, find, moveToTrack, removeElement }: Options) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [merging, setMerging] = useState<MergePlan | null>(null);
  const opened = useRef(0);

  const create = (track: number, frame: number) => {
    const bounds = cellBounds(geo.doc, track, frame);
    if (!bounds) return;
    const { id, ops } = addCell(track, bounds);
    const opener = document.activeElement as HTMLElement;
    focus(itemElement(id), apply(ops, id), () => opener);
  };
  const split = (box: CellBox, parts: 2 | 3 | 4) => { void apply(onCell(box.cell.id, (cell) => splitCell(cell, parts))); focus(itemElement(box.bound ?? box.id)); };
  const commitMerge = (plan: MergePlan) => {
    const survivor = plan.kept?.id ?? plan.cells[0].id;
    void apply([mergeCells(plan.cells, plan.dropped > 0)], survivor);
    focus(itemElement(survivor));
  };
  const merge = (box: CellBox) => {
    const other = neighborCell(geo, box);
    if (!other) return;
    const plan = mergePlan(geo, box, other);
    const available = plan.kept ? room(plan.kept) : null;
    if (available !== null && available < plan.length - 1e-6) tellShort();
    else if (plan.dropped) setMerging(plan);
    else commitMerge(plan);
  };
  const remove = (box: CellBox) => {
    const saved = apply(onCell(box.cell.id, removeCell), box.bound ? undefined : null);
    focus(box.bound ? itemElement(box.bound) : nearestElement(box), saved, itemElement(box.bound ?? box.id));
  };
  const resize = (cell: Cell, next: { seq_in?: number; seq_out?: number }, idle?: boolean) =>
    apply(onCell(cell.id, (now) => resizeCell(now, next)), undefined, { merge: `resize-${Object.keys(next).join('-')}:${cell.id}`, idle });
  const fill = () => void apply([fillBeat(geo.fillEnd())]);

  const openMenu = (request: TrackMenuRequest) => setMenu({ ...request, key: opened.current += 1 });
  const openBar = (bar: Bar, anchor: HTMLElement) => setMenu({ bar, anchor, key: opened.current += 1 });
  const close = () => { focusKeepingTrack(menu?.anchor); setMenu(null); };
  const run = (action: () => void) => () => { close(); action(); };
  const findEntry = (frames: number): MenuEntry => ({ label: '이 칸에 맞는 씬 찾기', icon: <SearchIcon />, onPick: () => { setMenu(null); find(frames / fpsValue(geo.fps)); } });

  const content = (): { label: string; entries: MenuEntry[] } | null => {
    if (!menu) return null;
    if ('bar' in menu) {
      return { label: '빈 칸', entries: [
        findEntry(menu.bar.end - menu.bar.start),
        { label: '슬레이트 넣기', icon: <TextIcon />, onPick: () => { const { id, ops } = addSlate(menu.bar.slot, langs); setMenu(null); void apply(ops, id); } },
      ] };
    }
    const cellEntries = (box: CellBox): MenuEntry[] => [
      ...(box.empty && !box.bound ? [findEntry(box.end - box.start)] : []),
      ...([2, 3, 4] as const).map((parts) => ({ label: `${parts}칸으로 나누기`, icon: <SplitIcon />, disabled: box.end - box.start < parts, onPick: run(() => split(box, parts)) })),
      ...(neighborCell(geo, box) ? [{ label: '옆 칸과 합치기', icon: <MergeIcon />, onPick: run(() => merge(box)) }] : []),
      { label: '칸 지우기', icon: <TrashIcon />, onPick: run(() => remove(box)) },
    ];
    const createEntry = ({ track, frame }: { track: number; frame: number }): MenuEntry => ({ label: '칸 만들기', icon: <PlusIcon />, disabled: !cellBounds(geo.doc, track, frame), onPick: run(() => create(track, frame)) });
    if ('elementId' in menu && menu.elementId !== undefined) {
      const element = elementOf(geo.doc, menu.elementId);
      if (!element) return null;
      const box = geo.cells.find((other) => other.id === menu.cellId);
      const own = elementEntries(geo.doc, element.id, { moveToTrack, removeElement }, close, box ? `${element.name} 지우기` : undefined);
      return box ? { label: '칸', entries: [...cellEntries(box), ...own] } : { label: element.name, entries: [...(menu.create ? [createEntry(menu.create)] : []), ...own] };
    }
    if ('cellId' in menu) {
      const box = geo.cells.find((other) => other.id === menu.cellId);
      return box ? { label: '칸', entries: cellEntries(box) } : null;
    }
    return { label: '빈 공간', entries: [createEntry(menu)] };
  };
  const shown = content();
  const itemName = (item: Item) => (item.kind === 'cut' ? label(item.cut) : '슬레이트');

  const row = menu && !('bar' in menu) && !menu.at ? menu.anchor.closest<HTMLElement>('.tl-lane') ?? undefined : undefined;
  const menuNode = menu && shown && <TimelineMenu key={menu.key} label={shown.label} anchor={menu.anchor} at={menu.at} pressedTop={menu.pressedTop} avoid={row} framed={'bar' in menu} entries={shown.entries} onClose={close} />;
  const modalNode = merging && (
    <Modal label="칸 합치기" onClose={() => setMerging(null)}>
      <h2 className="modal-head">칸 합치기</h2>
      <p className="merge-names">
        {mergeLines(merging.held.map(itemName)).map((line) => <span key={line.tail}>「<span className="ell">{line.name}</span>」{line.tail}</span>)}
      </p>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={() => setMerging(null)}>취소</button>
        <button type="button" className="btn primary" onClick={() => { setMerging(null); commitMerge(merging); }}>합치기</button>
      </div>
    </Modal>
  );
  return { menuNode, modalNode, openMenu, openBar, split, merge, remove, resize, fill };
}

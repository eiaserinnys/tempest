import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { defaultTextSlot } from '../../../../packages/edit-doc/src/text-slot';
import { api, srtPath } from '../api';
import { clock } from '../doc/time';
import type { EditDoc, Op } from '../doc/types';
import { PlusIcon, TrashIcon, UploadIcon } from '../icons';
import { useRadioGroup } from '../screens/radio';
import { fpsValue } from '../timeline/layout';
import { newId } from '../timeline/ops';
import { Stepper } from '../ui/controls';
import { CAPTION_SLOT, cuesOf, isTitle, slotsOf, TITLE_SLOT, type Cue } from './local-ops';

const FADE_SECONDS = 0.24;
const NEW_CUE_SECONDS = 2;
const fadeFrames = (doc: EditDoc) => Math.round(FADE_SECONDS * fpsValue(doc.sequence.fps));
const PLACES = [TITLE_SLOT, CAPTION_SLOT] as const;
type Place = (typeof PLACES)[number];
export type CuePick = { id: string; focus: boolean };
type Write = (send: (version: number) => Promise<unknown>) => Promise<void>;

function reveal(row: HTMLElement) {
  const frame = row.closest<HTMLElement>('.insp');
  const card = row.nextElementSibling;
  if (!frame || !card) return;
  const view = frame.getBoundingClientRect();
  const { top } = row.getBoundingClientRect();
  const { bottom } = card.getBoundingClientRect();
  if (top >= view.top && bottom <= view.bottom) return;
  const room = parseFloat(getComputedStyle(frame).paddingTop);
  frame.scrollTop += top < view.top ? top - view.top - room : Math.min(bottom - view.bottom + room, top - view.top - room);
}

function slotDefault(name: Place, doc: EditDoc): Op {
  return { op: 'slot.update', args: { name, style: defaultTextSlot(name, doc.sequence) } };
}

const withSlot = (doc: EditDoc, name: Place, ops: Op[]) => (slotsOf(doc)[name] ? ops : [slotDefault(name, doc), ...ops]);

function CueEdit({ cue, doc, edit, focus, canEdit, onRemove }: { cue: Cue; doc: EditDoc; edit: (ops: Op[], merge?: string) => void; focus: boolean; canEdit: boolean; onRemove: () => void }) {
  const [draft, setDraft] = useState(cue.text);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setDraft(cue.text), [cue.id, cue.text]);
  useEffect(() => { if (focus) box.current?.focus(); }, [cue.id, focus]);
  const fps = fpsValue(doc.sequence.fps);
  const save = () => { if (draft !== cue.text && canEdit) edit([{ op: 'text.update', target_id: cue.id, args: { text: draft } }]); };
  const shift = (edge: 'seq_in' | 'seq_out', step: number) => {
    const next = cue[edge] + step;
    if (edge === 'seq_in' ? next < 0 || next >= cue.seq_out : next <= cue.seq_in) return;
    edit([{ op: 'text.update', target_id: cue.id, args: { [edge]: next } }], `cue:${cue.id}:${edge}`);
  };
  const place: Place = isTitle(doc, cue) ? TITLE_SLOT : CAPTION_SLOT;
  const unplaced = !cue.slot || !slotsOf(doc)[cue.slot];
  const radio = useRadioGroup(PLACES, place, (next) => { if (next !== place || unplaced) edit(withSlot(doc, next, [{ op: 'text.update', target_id: cue.id, args: { slot: next } }])); });
  const slot = cue.slot ?? CAPTION_SLOT;
  const fading = slotsOf(doc)[slot]?.anim_in?.type === 'fade';
  const frames = fadeFrames(doc);
  const fade = () => {
    const anim = fading ? { type: 'none', dur: 0 } : { type: 'fade', dur: frames };
    const ops: Op[] = [{ op: 'slot.update', args: { name: slot, style: { anim_in: anim, anim_out: anim } } }];
    const bound: Op[] = cue.slot ? ops : [{ op: 'text.update', target_id: cue.id, args: { slot } }, ...ops];
    const standard = PLACES.find((name) => name === slot);
    edit(standard ? withSlot(doc, standard, bound) : bound);
  };
  return (
    <div className="cue-edit">
      <textarea ref={box} className="cue-text" rows={1} aria-label="자막 문구" value={draft} disabled={!canEdit} onChange={(e) => setDraft(e.target.value)} onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); }
          if (e.key === 'Escape') { e.preventDefault(); setDraft(cue.text); }
        }} />
      <div className="cue-times">
        <span className="meta">시작</span>
        <Stepper value={clock(cue.seq_in / fps, 2)} less="시작 1프레임 앞" more="시작 1프레임 뒤" onStep={(step) => shift('seq_in', step)} disabled={!canEdit} />
        <span className="meta">끝</span>
        <Stepper value={clock(cue.seq_out / fps, 2)} less="끝 1프레임 앞" more="끝 1프레임 뒤" onStep={(step) => shift('seq_out', step)} disabled={!canEdit} />
      </div>
      <div className="row cue-place">
        <span className="seg" role="radiogroup" aria-label="자막 자리">
          <button type="button" className={place === TITLE_SLOT ? 'on' : undefined} disabled={!canEdit} {...radio(TITLE_SLOT)}>상단 제목</button>
          <button type="button" className={place === CAPTION_SLOT ? 'on' : undefined} disabled={!canEdit} {...radio(CAPTION_SLOT)}>하단 자막</button>
        </span>
        <span className="row cue-tools">
          <button type="button" className={fading ? 'chip on' : 'chip'} aria-pressed={fading} disabled={!canEdit} onClick={fade}>페이드 {frames}f</button>
          {canEdit && <button type="button" className="ibtn" aria-label="자막 빼기" title="빼기" onClick={onRemove}><TrashIcon /></button>}
        </span>
      </div>
    </div>
  );
}

type Props = {
  doc: EditDoc; projectId: string; version: number; lang: string; langs: string[]; onLang: (lang: string) => void; pick: CuePick | null;
  onSelect: (cue: Cue) => void; edit: (ops: Op[], merge?: string) => void; reload: () => Promise<void>; write?: Write; canEdit: boolean; marks: (key: string) => string; frame: number;
};

export function CaptionPanel(p: Props) {
  const all = cuesOf(p.doc);
  const cues = [...(all[p.lang] ?? [])].sort((a, b) => a.seq_in - b.seq_in || a.seq_out - b.seq_out);
  const radio = useRadioGroup(p.langs, p.lang, p.onLang);
  const file = useRef<HTMLInputElement>(null);
  const [srt, setSrt] = useState<'idle' | 'busy' | 'failed'>('idle');
  const fps = fpsValue(p.doc.sequence.fps);
  const root = useRef<HTMLDivElement>(null);
  const [removed, setRemoved] = useState<{ id: string; next: string | null } | null>(null);
  useEffect(() => {
    if (!removed || cues.some((cue) => cue.id === removed.id)) return;
    root.current?.querySelector<HTMLElement>(removed.next ? `[data-row="${removed.next}"]` : '[data-add]')?.focus();
    setRemoved(null);
  }, [removed, cues]);
  useLayoutEffect(() => {
    if (!p.pick || p.pick.focus) return;
    const row = root.current?.querySelector<HTMLElement>(`[data-row="${p.pick.id}"]`);
    if (row) reveal(row);
  }, [p.pick]);
  const add = () => {
    const start = Math.round(p.frame);
    const cue: Cue = { id: newId('t'), rev: 0, seq_in: start, seq_out: start + Math.round(NEW_CUE_SECONDS * fps), text: '', slot: CAPTION_SLOT, pos: null, size: null, color: null };
    p.edit(withSlot(p.doc, CAPTION_SLOT, [{ op: 'text.add', args: { id: cue.id, lang: p.lang, seq_in: cue.seq_in, seq_out: cue.seq_out, text: cue.text, slot: CAPTION_SLOT } }]));
    p.onSelect(cue);
  };
  const remove = (cue: Cue) => {
    const at = cues.findIndex((other) => other.id === cue.id);
    setRemoved({ id: cue.id, next: (cues[at + 1] ?? cues[at - 1])?.id ?? null });
    p.edit([{ op: 'text.remove', target_id: cue.id, args: {} }]);
  };
  const importFile = async (picked: File | undefined) => {
    if (!picked) return;
    setSrt('busy');
    try {
      const text = await picked.text();
      const write: Write = p.write ?? (async (send) => { await send(p.version); await p.reload(); });
      await write((version) => api.importSrt(p.projectId, { lang: p.lang, srt: text, slot: CAPTION_SLOT, base_version: version }));
      setSrt('idle');
    } catch { setSrt('failed'); }
    if (file.current) file.current.value = '';
  };
  return (
    <div ref={root} className="stack g3">
      <div className="row cap-head">
        <span className="seg" role="radiogroup" aria-label="자막 언어">
          {p.langs.map((lang) => <button key={lang} type="button" className={lang === p.lang ? 'on' : undefined} {...radio(lang)}>{lang} <span className="n">{all[lang]?.length ?? 0}</span></button>)}
        </span>
        <span className="sp" />
        {cues.length > 0 && <a className="btn" href={srtPath(p.projectId, p.lang)} download={`${p.lang}.srt`}>SRT 내보내기</a>}
        {p.canEdit && <button type="button" className="btn" disabled={srt === 'busy'} onClick={() => file.current?.click()}><UploadIcon />SRT 가져오기</button>}
        {p.canEdit && <button type="button" className="btn" data-add onClick={add}><PlusIcon />자막 더하기</button>}
        <input ref={file} type="file" accept=".srt,application/x-subrip,text/plain" hidden onChange={(e) => void importFile(e.target.files?.[0])} />
      </div>
      {srt === 'failed' && <p className="meta err-text">SRT를 읽지 못했어요</p>}
      {cues.length === 0 && <div className="dock-empty"><span className="t">{p.lang} 자막이 없어요</span></div>}
      {cues.length > 0 && (
        <div className="cue-list">
          {cues.map((cue) => (
            <Fragment key={cue.id}>
              <button type="button" className={`cue-row${cue.id === p.pick?.id ? ' on' : ''}${p.marks(`text:${cue.id}`)}`} data-row={cue.id} aria-pressed={cue.id === p.pick?.id} onClick={() => p.onSelect(cue)}>
                <span className="tm">{clock(cue.seq_in / fps, 2)}</span>
                <span className="tag">{isTitle(p.doc, cue) ? '상단' : '하단'}</span>
                <span className="ell">{cue.text}</span>
              </button>
              {cue.id === p.pick?.id && <CueEdit cue={cue} doc={p.doc} edit={p.edit} focus={p.pick.focus} canEdit={p.canEdit} onRemove={() => remove(cue)} />}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

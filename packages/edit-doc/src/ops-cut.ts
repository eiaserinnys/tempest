import type { Cut, CutLayout, DocOpArgs, DocOpName, EditDoc } from '@tempest/contracts';
import { bindCutToCell, unbindIfOffCell } from './cells.js';
import { need, OpError, unique, type Handler, type OpContext } from './context.js';
import { place } from './grid.js';
import { checkRange } from './range.js';
import { add, compare, rat, sub, seconds } from './time.js';

const zero = rat(0, 1);
const findCut = (doc: EditDoc, id: string | undefined) => need(doc.cuts.find((cut) => cut.id === id), `cut not found: ${id}`);

function checkLayoutMedia(ctx: OpContext, layout: CutLayout | null) {
  if (!layout) return;
  for (const media of [layout.bg.media, ...layout.panels.map((panel) => panel.media)]) if (media) need(ctx.media(media), `media not found: ${media}`);
}

type NewCut = Omit<DocOpArgs<'cut.add'>, 'seq_in'> & { seq_in?: number };
function newCut(doc: EditDoc, args: NewCut, ctx: OpContext) {
  unique(doc.cuts, args.id);
  const end = doc.cuts.reduce((max, cut) => Math.max(max, cut.seq_out), 0);
  const cut: Cut = {
    id: args.id, rev: 0, media: args.media, scene: args.scene ?? null, src_in_t: args.src_in_t, src_out_t: args.src_out_t,
    seq_in: args.seq_in ?? end, seq_out: 0, speed: args.speed ?? 1, track: args.track ?? 1, origin: args.origin ?? 'new', slot: args.slot ?? null, cell_id: null, layout: args.layout ?? null,
    motion: args.motion ?? { scale: 1, pos: [0.5, 0.5] }, opacity: args.opacity ?? 1, dissolve_in: args.dissolve_in ?? 0, dissolve_out: args.dissolve_out ?? 0, audio: args.audio ?? null,
  };
  if (cut.seq_in < 0) throw new OpError('seq_in must not be negative');
  if (args.cell_id !== undefined) {
    if (args.seq_in !== undefined || args.slot !== undefined) throw new OpError('cell_id is exclusive with seq_in and slot');
    bindCutToCell(doc, cut, args.cell_id, ctx, args.track);
  } else { place(doc, cut); checkRange(ctx, cut.media, cut.src_in_t, cut.src_out_t); }
  checkLayoutMedia(ctx, cut.layout);
  return cut;
}

function reposition(doc: EditDoc, cut: Cut, ctx: OpContext) { place(doc, cut); checkRange(ctx, cut.media, cut.src_in_t, cut.src_out_t); unbindIfOffCell(doc, cut); }

export const cutHandlers: { [N in Extract<DocOpName, `cut.${string}`>]: Handler<DocOpArgs<N>> } = {
  'cut.add': (doc, args, _t, ctx) => { doc.cuts.push(newCut(doc, args, ctx)); return { id: args.id }; },
  'cut.add_from_scene': (doc, args, _t, ctx) => {
    const scene = need(ctx.scene(args.scene_id), `scene not found: ${args.scene_id}`);
    const handles = args.handles_t ?? zero; const duration = ctx.media(scene.media)?.duration;
    let inT = sub(scene.in_t, handles); let outT = add(scene.out_t, handles);
    if (compare(inT, zero) < 0) inT = zero;
    if (duration != null && seconds(outT) > duration) outT = rat(Math.round(duration * 1_000_000), 1_000_000);
    doc.cuts.push(newCut(doc, { id: args.id, media: scene.media, scene: args.scene_id, src_in_t: inT, src_out_t: outT, seq_in: args.seq_in, slot: args.slot, cell_id: args.cell_id, audio: args.audio }, ctx));
    return { id: args.id };
  },
  'cut.slip': (doc, args, target, ctx) => {
    const cut = findCut(doc, target); const inT = add(cut.src_in_t, args.delta_t); const outT = add(cut.src_out_t, args.delta_t);
    checkRange(ctx, cut.media, inT, outT); cut.src_in_t = inT; cut.src_out_t = outT;
  },
  'cut.insert_after': (doc, args, target, ctx) => {
    const anchor = findCut(doc, target); const cut = newCut(doc, { ...args, seq_in: anchor.seq_out }, ctx); const length = cut.seq_out - cut.seq_in;
    for (const other of doc.cuts) if (other.seq_in >= anchor.seq_out) { other.seq_in += length; other.seq_out += length; other.slot = null; unbindIfOffCell(doc, other); }
    doc.cuts.splice(doc.cuts.indexOf(anchor) + 1, 0, cut);
    return { id: args.id };
  },
  'cut.remove': (doc, _args, target) => { doc.cuts.splice(doc.cuts.indexOf(findCut(doc, target)), 1); },
  'cut.move': (doc, args, target, ctx) => {
    const cut = findCut(doc, target);
    if (args.cell_id !== undefined) {
      bindCutToCell(doc, cut, args.cell_id, ctx, args.track); return;
    }
    if (args.track !== undefined) cut.track = args.track;
    if (args.slot) { cut.slot = args.slot; reposition(doc, cut, ctx); }
    else if (args.seq_in !== undefined) {
      if (args.seq_in < 0) throw new OpError('seq_in must not be negative');
      cut.seq_out = args.seq_in + cut.seq_out - cut.seq_in; cut.seq_in = args.seq_in; cut.slot = null;
    }
    unbindIfOffCell(doc, cut);
  },
  'cut.trim': (doc, args, target, ctx) => {
    const cut = findCut(doc, target); cut.slot = args.slot ?? null;
    cut.src_in_t = args.src_in_t ?? cut.src_in_t; cut.src_out_t = args.src_out_t ?? cut.src_out_t; reposition(doc, cut, ctx);
  },
  'cut.replace_media': (doc, args, target, ctx) => {
    const cut = findCut(doc, target); cut.media = args.media; cut.scene = null;
    cut.src_in_t = args.src_in_t ?? cut.src_in_t; cut.src_out_t = args.src_out_t ?? cut.src_out_t; reposition(doc, cut, ctx);
  },
  'cut.set_layout': (doc, args, target, ctx) => { const cut = findCut(doc, target); checkLayoutMedia(ctx, args.layout); cut.layout = args.layout; },
  'cut.set_motion': (doc, args, target) => { const cut = findCut(doc, target); cut.motion = { scale: args.scale ?? cut.motion.scale, pos: args.pos ?? cut.motion.pos }; },
  'cut.set_opacity': (doc, args, target) => { findCut(doc, target).opacity = args.opacity; },
  'cut.set_speed': (doc, args, target, ctx) => { const cut = findCut(doc, target); cut.speed = args.speed; reposition(doc, cut, ctx); },
  'cut.set_audio': (doc, args, target) => { findCut(doc, target).audio = args.audio; },
  'cut.set_dissolve': (doc, args, target) => {
    const cut = findCut(doc, target); cut.dissolve_in = args.dissolve_in ?? cut.dissolve_in; cut.dissolve_out = args.dissolve_out ?? cut.dissolve_out;
  },
  'cut.ripple': (doc, args) => {
    const moved = doc.cuts.filter((cut) => cut.seq_in >= args.from_frame);
    if (moved.some((cut) => cut.seq_in + args.delta < 0)) throw new OpError('ripple would move a cut before frame 0');
    for (const cut of moved) { cut.seq_in += args.delta; cut.seq_out += args.delta; cut.slot = null; unbindIfOffCell(doc, cut); }
  },
};

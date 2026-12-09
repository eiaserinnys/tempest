export type Rational = { num: number; den: number };
export type Slot = { from_marker: number; to_marker: number };
export type Cut = {
  id: string; rev: number; media: string; scene: string | null; src_in_t: Rational; src_out_t: Rational; seq_in: number; seq_out: number; speed: number;
  track: number; origin: string; slot: Slot | null; cell_id?: string | null; layout: unknown; motion: { scale: number; pos: [number, number] }; opacity: number; dissolve_in: number; dissolve_out: number;
  audio?: CutAudio | null;
};
export type CutAudio = { level_db: number };
export type Cell = { id: string; rev: number; track: number; seq_in: number; seq_out: number; origin: 'manual' | 'beat' };
export type Slate = { id: string; rev: number; bg: string; slot: Slot; text: Record<string, string>; preset: string };
export type BeatGrid = { bpm: number; offset_frame: number; bars: number; source: string | null };
export type AudioClip = { id: string; rev: number; track: string; media: string; seq_in: number; seq_out: number; src_in_t: Rational; level_db: number | null; fade_in: number; fade_out: number; atempo: number; muted?: boolean; target_lufs?: number | null };
export type TextSlot = {
  font: string; size?: number; color: string; pos?: [number, number]; anchor: 'center' | 'top' | 'bottom'; max_width?: number; line_gap: number;
  anim_in: { type: 'none' | 'fade' | 'pop' | 'slide'; dur: number }; anim_out: { type: 'none' | 'fade'; dur: number };
  outline: { color: string; width: number } | null; shadow: boolean; pill: { bg: string; fg: string } | null;
  bold?: number; primary_alpha?: number; outline_alpha?: number; back_color?: string; back_alpha?: number; border_style?: 1 | 3; shadow_depth?: number;
  alignment?: number; margin_l?: number; margin_r?: number; margin_v?: number;
};
export type TextCue = {
  id: string; rev: number; seq_in: number; seq_out: number; text: string; slot: string | null;
  pos: [number, number] | null; size: number | null; color: string | null; layer?: number; alignment?: number; ass_overrides?: { tags: { name: string; value: unknown }[] }[];
};
export type EditDoc = {
  schema: 'edit/3'; sequence: { w: number; h: number; fps: Rational; out_fps: Rational; length: number };
  markers: { beat_grid: BeatGrid | null; list: { id: string; rev: number; frame: number; label: string | null }[] };
  cuts: Cut[]; cells: Cell[]; video_tracks?: number; slates: Slate[]; wrap_style?: number; kerning?: boolean; grain?: number; rgb_matrix?: 'bt601'; text_slots: Record<string, unknown>; texts: Record<string, unknown[]>;
  audio: { tracks: Record<string, { kind: string; level_db: number }>; clips: AudioClip[]; mutes: { track: string; from: number; to: number }[]; target: { lufs: number; tp: number }; order?: string[] };
  outputs: unknown[];
  project: { id: string; category: string; kind: string; title: string; version: number; hold: boolean };
};
export type DocView = { version: number; hold: boolean; doc: EditDoc };
export type Op = { op: string; target_id?: string; expected_rev?: number; args?: Record<string, unknown> };
export type Batch = { base_version: number; batch_id: string; ops: Op[] };
export type BatchResult = { version: number; batch_id: string; applied: unknown[]; duplicate?: boolean };
export type HistoryBatch = { batch_id: string; kind: 'apply' | 'undo' | 'redo' | 'checkpoint'; name: string | null; version: number; by: string; at: string; op_count: number; undoable: boolean; undo_of: string | null; undone_by: string | null };
export type Overwrite = { batch_id: string; kind: string; by: string; at: string; touched: string[] };
export type UndoResult = { version: number; batch_id: string } | { needs_confirm: true; batch_id: string; overwrites: Overwrite[] };
export type Scene = { id: string; media: string; rev: number; in_t: Rational; out_t: Rational; label: string | null; tags: string[]; by: string; clip_key: string | null; thumb_key: string | null; detected_by: string | null; liked: boolean };
export type SceneQuery = { category?: string; project?: string; library?: string; limit?: number; source?: string; tags?: string[]; text?: string; minLen?: number; maxLen?: number };
export type MediaViews = { proxy_url: string | null; audio_proxy_url?: string | null; pts_url: string | null; thumbs: { t: number; url: string }[]; scenes: { id: string; clip_url: string | null; thumb_url: string | null }[] };
export type Probe = { duration: number; width: number | null; height: number | null; fps_num: number | null; fps_den: number | null; has_audio?: boolean; has_alpha?: boolean };
export type ProxyInfo = { key: string; width: number; height: number; fps_num: number; fps_den: number; frames: number };
export type MediaDetail = import('../api').Media & { url: string | null; views: MediaViews };
export type Notice = { kind: 'conflict' | 'slip-limit' | 'held' | 'rejected' | 'failed' | 'agent' | 'info'; text: string; batchId?: string; version?: number };
export type Edit = import('./pending').Change<EditDoc>;
export type Outcome = 'ok' | 'conflict' | 'held' | 'rejected' | 'failed';

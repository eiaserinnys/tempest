import { OpError } from './context.js';
import type { Fps } from './time.js';

export type SrtCue = { seq_in: number; seq_out: number; text: string };
const stamp = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/;
const pad = (value: number, width = 2) => String(value).padStart(width, '0');

function millis(value: string, block: number) {
  const match = stamp.exec(value.trim());
  if (!match) throw new OpError(`srt block ${block}: invalid time ${value.trim()}`);
  return ((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number(match[4]);
}

export function parseSrt(text: string, fps: Fps, offsetFrames = 0): SrtCue[] {
  const toFrame = (ms: number) => Math.round((ms * fps.num) / (fps.den * 1000)) + offsetFrames;
  const blocks = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/).map((block) => block.trim()).filter(Boolean);
  return blocks.map((block, index) => {
    const lines = block.split('\n');
    if (/^\d+$/.test(lines[0].trim())) lines.shift();
    const [start, end] = (lines.shift() ?? '').split('-->');
    if (end === undefined) throw new OpError(`srt block ${index + 1}: missing time line`);
    return { seq_in: toFrame(millis(start, index + 1)), seq_out: toFrame(millis(end.trim().split(/\s+/)[0], index + 1)), text: lines.join('\n') };
  });
}

function timeOf(frame: number, fps: Fps) {
  const total = Math.round((frame * fps.den * 1000) / fps.num);
  const ms = total % 1000; const sec = Math.floor(total / 1000);
  return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}:${pad(sec % 60)},${pad(ms, 3)}`;
}

export function writeSrt(cues: SrtCue[], fps: Fps) {
  return [...cues].sort((a, b) => a.seq_in - b.seq_in || a.seq_out - b.seq_out)
    .map((cue, index) => `${index + 1}\n${timeOf(cue.seq_in, fps)} --> ${timeOf(cue.seq_out, fps)}\n${cue.text}\n`).join('\n');
}

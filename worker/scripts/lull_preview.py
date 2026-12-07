"""Preview of lull cuts next to the existing scene cuts: activity plot, contact sheets, marked video, cut tables."""
import argparse
import io
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import matplotlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tempest_worker import lull_cuts  # noqa: E402

matplotlib.use('Agg')
import matplotlib.pyplot as plt  # noqa: E402

FONT = Path(lull_cuts.__file__).parent / 'fonts' / 'Pretendard-Bold.ttf'
THUMB = (320, 180)
LABEL_WIDTH, ROW_GAP, ROWS_PER_COLUMN = 240, 6, 12
CUT_COLORS = {lull_cuts.VALLEY: '#1a9a1a', lull_cuts.DARK: 'black', lull_cuts.FORCED: 'darkorange'}
EDGE_OFFSET = 0.2
BAND_SECONDS = 0.5
MAX_VIDEO_BYTES = 100 * 1024 * 1024
OUTPUTS = ('activity.png', 'contact_lull.jpg', 'contact_existing.jpg', 'preview_lull.mp4', 'cuts.json', 'cuts.md')


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--video', required=True, type=Path, help='720p proxy with audio')
    parser.add_argument('--existing', required=True, type=Path, help='existing scene cuts JSON')
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--motion-weight', type=float, default=lull_cuts.MOTION_WEIGHT)
    parser.add_argument('--smooth', type=float, default=lull_cuts.SMOOTH)
    parser.add_argument('--sound-smooth', type=float, default=lull_cuts.SOUND_SMOOTH)
    parser.add_argument('--min-prominence', type=float, default=lull_cuts.MIN_PROMINENCE)
    parser.add_argument('--dark-share', type=float, default=lull_cuts.DARK_SHARE)
    parser.add_argument('--min-scene', type=float, default=lull_cuts.MIN_SCENE)
    parser.add_argument('--max-scene', type=float, default=lull_cuts.MAX_SCENE)
    parser.add_argument('--threads', type=int, default=4)
    return parser.parse_args()


def scenes_between(cuts, duration):
    edges = [0.0, *cuts, duration]
    return list(zip(edges, edges[1:]))


def mean_activity(result, start, end):
    first = int(start / lull_cuts.CELL)
    last = max(first + 1, int(np.ceil(end / lull_cuts.CELL)))
    return float(result.activity[first:last].mean())


def activity_at(result, seconds):
    return float(result.activity[min(len(result.activity) - 1, int(seconds / lull_cuts.CELL))])


def draw_activity(result, existing_cuts, path):
    fig, axes = plt.subplots(3, 1, sharex=True, figsize=(max(20, result.duration / 8), 8), dpi=80)
    times = result.cell_times
    axes[0].plot(times, result.motion, color='#1f77b4', lw=0.8)
    axes[0].set_ylabel('motion (shift removed)')
    axes[1].plot(times, result.sound, color='#9467bd', lw=0.8)
    axes[1].set_ylabel('sound (smoothed)')
    axes[2].plot(times, result.activity, color='black', lw=1.0)
    axes[2].set_ylabel('activity')
    for axis in axes:
        for start, end in result.dark_spans:
            axis.axvspan(start, end, color='gray', alpha=0.35)
        for cut in existing_cuts:
            axis.axvline(cut, color='red', ls='--', lw=0.8)
        for cut, kind in zip(result.cuts, result.kinds):
            axis.axvline(cut, color=CUT_COLORS[kind], lw=1.6)
        axis.set_ylim(0, 1.05)
        axis.set_xlim(0, result.duration)
        axis.grid(axis='x', alpha=0.2)
    axes[2].set_xticks(np.arange(0, result.duration + 1, 10))
    axes[2].set_xlabel('seconds (valley green, dark black, forced orange; red dashed = existing cuts; gray = blackout)')
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def grab_frame(video, seconds):
    width, height = THUMB
    data = subprocess.run(
        ['ffmpeg', '-v', 'error', '-nostdin', '-ss', f'{max(0.0, seconds):.3f}', '-i', str(video), '-frames:v', '1',
         '-vf', f'scale={width}:{height}', '-f', 'image2pipe', '-vcodec', 'png', '-'],
        check=True, capture_output=True).stdout
    return Image.open(io.BytesIO(data)).convert('RGB')


def contact_sheet(video, scenes, path):
    font = ImageFont.truetype(str(FONT), 18)
    width, height = THUMB
    row_height = height + ROW_GAP
    columns = -(-len(scenes) // ROWS_PER_COLUMN)
    block = LABEL_WIDTH + 3 * (width + 4)
    sheet = Image.new('RGB', (columns * block, min(len(scenes), ROWS_PER_COLUMN) * row_height), (24, 24, 24))
    draw = ImageDraw.Draw(sheet)
    for number, (start, end) in enumerate(scenes, 1):
        column, row = divmod(number - 1, ROWS_PER_COLUMN)
        left, top = column * block, row * row_height
        offset = min(EDGE_OFFSET, (end - start) / 4)
        label = f'#{number}  {start:.1f}-{end:.1f}s ({end - start:.1f}s)'
        draw.text((left + 8, top + height // 2 - 10), label, font=font, fill=(255, 255, 255))
        for slot, seconds in enumerate((start + offset, (start + end) / 2, end - offset)):
            sheet.paste(grab_frame(video, seconds), (left + LABEL_WIDTH + slot * (width + 4), top))
    sheet.save(path, quality=88)


def drawtext(text, x, enable):
    return (f"drawtext=fontfile={FONT}:text='{text}':fontsize=26:fontcolor=white:box=1:boxcolor=black@0.6:"
            f"boxborderw=6:x={x}:y=12:enable='between(t,{enable[0]:.3f},{enable[1]:.3f})'")


def write_preview(video, lull_scenes, existing_scenes, cuts, path, threads):
    filters = ['fps=30', 'scale=854:480']
    for number, (start, end) in enumerate(lull_scenes, 1):
        filters.append(drawtext(f'LULL {number}/{len(lull_scenes)}  {start:.1f}-{end:.1f}s', '12', (start, end)))
    for number, (start, end) in enumerate(existing_scenes, 1):
        filters.append(drawtext(f'OLD {number}/{len(existing_scenes)}', 'w-tw-12', (start, end)))
    for cut in cuts:
        filters.append(f"drawbox=x=0:y=ih-36:w=iw:h=36:color=0x1ec81e@0.85:t=fill:"
                       f"enable='between(t,{cut - BAND_SECONDS / 2:.3f},{cut + BAND_SECONDS / 2:.3f})'")
    with tempfile.NamedTemporaryFile('w', suffix='.txt', delete=False) as script:
        script.write(','.join(filters))
    try:
        subprocess.run(
            ['ffmpeg', '-v', 'error', '-nostdin', '-y', '-threads', str(threads), '-i', str(video),
             '-filter_script:v', script.name, '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '1500k',
             '-maxrate', '2500k', '-bufsize', '3000k', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k',
             '-movflags', '+faststart', str(path)], check=True)
    finally:
        Path(script.name).unlink()
    if path.stat().st_size >= MAX_VIDEO_BYTES:
        raise RuntimeError(f'{path.name} is {path.stat().st_size} bytes, over the 100MB limit')


def cut_table(result):
    return ['| # | time | frame | kind | prominence |', '|--:|--:|--:|:--|--:|',
            *(f'| {n} | {cut:.2f} | {round(cut * result.fps)} | {kind} | '
              f'{"-" if prominence is None else format(prominence, ".3f")} |'
              for n, (cut, kind, prominence) in enumerate(zip(result.cuts, result.kinds, result.prominences), 1))]


def table(rows):
    return ['| # | start | end | length | activity |', '|--:|--:|--:|--:|--:|',
            *(f'| {n} | {s:.2f} | {e:.2f} | {e - s:.2f} | {a:.3f} |' for n, s, e, a in rows)]


def length_stats(scenes):
    lengths = [end - start for start, end in scenes]
    return {'min': min(lengths), 'median': float(np.median(lengths)), 'max': max(lengths)}


def stats_line(name, scenes):
    stats = length_stats(scenes)
    return f'- {name}: {len(scenes)} scenes, length min {stats["min"]:.1f}s / median {stats["median"]:.1f}s / max {stats["max"]:.1f}s'


def main():
    args = parse_args()
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    for name in OUTPUTS:
        (out / name).unlink(missing_ok=True)
    params = {key: getattr(args, key) for key in
              ('motion_weight', 'smooth', 'sound_smooth', 'min_prominence', 'dark_share', 'min_scene', 'max_scene')}
    shown = set()

    def report(fraction):
        tenth = int(fraction * 10)
        if tenth not in shown:
            shown.add(tenth)
            print(f'analyzing {tenth * 10}%', file=sys.stderr)

    result = lull_cuts.analyze(args.video, threads=args.threads, progress=report, **params)
    existing_scenes = [(scene['start_sec'], scene['end_sec']) for scene in json.loads(args.existing.read_text())['scenes']]
    existing_cuts = [start for start, _ in existing_scenes[1:]]
    lull_scenes = scenes_between(result.cuts, result.duration)

    draw_activity(result, existing_cuts, out / 'activity.png')
    contact_sheet(args.video, lull_scenes, out / 'contact_lull.jpg')
    contact_sheet(args.video, existing_scenes, out / 'contact_existing.jpg')
    write_preview(args.video, lull_scenes, existing_scenes, result.cuts, out / 'preview_lull.mp4', args.threads)

    lull_rows = [(n, s, e, mean_activity(result, s, e)) for n, (s, e) in enumerate(lull_scenes, 1)]
    old_rows = [(n, s, e, mean_activity(result, s, e)) for n, (s, e) in enumerate(existing_scenes, 1)]
    median = float(np.median(result.activity))
    above = sum(activity_at(result, cut) > median for cut in existing_cuts)
    kinds = {kind: result.kinds.count(kind) for kind in (lull_cuts.DARK, lull_cuts.VALLEY, lull_cuts.FORCED)}
    summary = {'lull_cuts': len(result.cuts), 'cut_kinds': kinds, 'existing_cuts': len(existing_cuts),
               'lull_lengths': length_stats(lull_scenes), 'existing_lengths': length_stats(existing_scenes),
               'existing_cuts_above_median': above}
    (out / 'cuts.json').write_text(json.dumps({
        'video': str(args.video), 'duration': result.duration, 'fps': result.fps, 'params': params,
        'median_activity': median, 'dark_spans': result.dark_spans,
        'cuts': [{'index': n, 'time': cut, 'frame': round(cut * result.fps), 'kind': kind, 'prominence': prominence}
                 for n, (cut, kind, prominence) in enumerate(zip(result.cuts, result.kinds, result.prominences), 1)],
        'lull_scenes': [{'index': n, 'start': s, 'end': e, 'length': e - s, 'activity': a} for n, s, e, a in lull_rows],
        'existing_scenes': [{'index': n, 'start': s, 'end': e, 'length': e - s, 'activity': a} for n, s, e, a in old_rows],
        'summary': summary}, indent=1, ensure_ascii=False))
    (out / 'cuts.md').write_text('\n'.join([
        f'# {args.video.name}', '', f'duration {result.duration:.1f}s, {result.fps:g}fps', '',
        '## 파라미터', '', *(f'- {key}: {value}' for key, value in params.items()),
        f'- 활동량 중앙값: {median:.3f}', '',
        '## 요약', '', stats_line('소강 컷', lull_scenes), stats_line('기존 컷', existing_scenes),
        '- 컷 종류: ' + ', '.join(f'{kind} {count}' for kind, count in kinds.items()),
        f'- 기존 컷 {len(existing_cuts)}개 가운데 그 시각 활동량이 영상 중앙값 위인 것: {above}개', '',
        '## 소강 컷', '', *cut_table(result), '', '## 소강 컷 씬', '', *table(lull_rows), '', '## 기존 컷 씬', '', *table(old_rows), '']))

    missing = [name for name in OUTPUTS if not (out / name).is_file() or (out / name).stat().st_size == 0]
    if missing:
        sys.exit(f'missing outputs: {missing}')
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == '__main__':
    main()

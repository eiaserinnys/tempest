"""재생 끌림 측정(card2402-audio-smooth 1단계). 판마다 apps/web/dist를 바꿔 끼우고 같은 재생을 재서 JSON으로 남긴다.

사용: python3.11 apps/web/tests/measure_smooth.py --variant now --dist <빌드 폴더> --out <logs 폴더> [--batches A,B] [--conds none,cpu4,delay]
"""
import argparse
import gzip
import json
import shutil
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import probe_library as library  # noqa: E402
import probe_sound as sound  # noqa: E402
from probe_editor import doc, open_editor  # noqa: E402
from probe_media import Seed  # noqa: E402
from probe_sound_run import FRAME_JS, pump, seconds, settle_media  # noqa: E402
from probe_support import ServerProcess, check  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
WEB_DIST = ROOT / 'apps/web/dist'
BATCH_A = sound.SEQUENCE_CUTS
BATCH_B = [(0, 25, 100), (1, 150, 96), (2, 75, 104), (0, 200, 98)]
MUSIC_TRACK = 'A5'
THROTTLE = 4
LATE_START_MS = 300
DELAY = 1.2
STALL_MS = 120

INSTRUMENT_JS = '''(() => {
  window.audioGains = new Map(); window.audioCtxs = new Set(); window.seekLog = []; window.playLog = []; window.measuring = false;
  const create = AudioContext.prototype.createMediaElementSource;
  AudioContext.prototype.createMediaElementSource = function(el) { window.audioCtxs.add(this); const source = create.call(this, el); const connect = source.connect;
    source.connect = function(node) { window.audioGains.set(el, node); return connect.call(this, node); }; return source; };
  const media = () => [...document.querySelectorAll('.pv-stage video, .pv-stage audio')];
  const gainOf = (el) => window.audioGains.get(el)?.gain.value ?? 0;
  const ct = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { configurable: true, get() { return ct.get.call(this); }, set(value) {
    if (window.measuring) window.seekLog.push({ t: performance.now(), tag: this.tagName, id: media().indexOf(this), to: value, from: ct.get.call(this), on: this.classList.contains('on'),
      paused: this.paused, ready: this.readyState, gain: gainOf(this) });
    ct.set.call(this, value); } });
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function() {
    if (window.measuring) window.playLog.push({ t: performance.now(), tag: this.tagName, id: media().indexOf(this), time: ct.get.call(this), on: this.classList.contains('on'), gain: gainOf(this), paused: this.paused });
    if (window.lateStart) {
      if (this.pendingStart) return this.pendingStart;
      const el = this; const args = arguments;
      el.pendingStart = new Promise((resolve) => setTimeout(() => { el.pendingStart = null; resolve(play.apply(el, args)); }, window.lateStart));
      return el.pendingStart;
    }
    return play.apply(this, arguments); };
})()'''
RECORD_JS = '''() => { window.samples = []; const tick = () => { const stage = document.querySelector('.pv-stage');
  window.samples.push([performance.now(), +stage.dataset.frame, [...stage.querySelectorAll('video, audio')].map((a, index) => [index, a.tagName === 'VIDEO' ? 'V' : 'A', a.classList.contains('on') ? 1 : 0,
    a.paused ? 1 : 0, a.seeking ? 1 : 0, a.readyState, a.currentTime, window.audioGains.get(a)?.gain.value ?? 0, a.currentSrc])]);
  window.recorder = requestAnimationFrame(tick); }; window.recorder = requestAnimationFrame(tick); window.measuring = true; }'''
STOP_JS = '''() => { cancelAnimationFrame(window.recorder); window.measuring = false;
  const ctx = [...window.audioCtxs][0];
  return { samples: window.samples, seeks: window.seekLog, plays: window.playLog, latency: ctx ? { base: ctx.baseLatency, output: ctx.outputLatency, rate: ctx.sampleRate, state: ctx.state } : null }; }'''


def swap_dist(source):
    if WEB_DIST.exists():
        shutil.rmtree(WEB_DIST)
    shutil.copytree(source, WEB_DIST)


def start_env():
    server = ServerProcess()
    google = ServerProcess('google', server)
    servers = [google, server]
    return library.Env(server, google, Seed(server, google), servers), servers


def seed_project(env, batch, name):
    ctx = {'width': 1440}
    layout = BATCH_A if batch == 'A' else BATCH_B
    extra = ()
    if batch == 'B':
        home = env.dev.project('음악 원본 B', 'longform', '소리 시험')
        music = env.seed.media(home, 'theme_a5.wav', 'music', (env.seed.fixtures / 'theme.wav').read_bytes())
        total = sum(length for _, _, length in layout)
        extra = ({'op': 'audio.add_clip', 'args': {'id': 'a_a5', 'track': MUSIC_TRACK, 'media': music['id'], 'seq_in': 0, 'seq_out': total}},)
        media = sound.voices(env) + [music]
        ops = [{'op': 'cut.add', 'args': {'id': f'c_run{order}', 'media': media[which]['id'], 'src_in_t': {'num': start, 'den': 25},
                'src_out_t': {'num': start + length, 'den': 25}, 'audio': {'level_db': 0}}} for order, (which, start, length) in enumerate(layout)]
        return sound.sound_project(env, ctx, name, media, [*ops, *extra])
    return sound.voiced_run(env, ctx, name, layout, extra)


def analyze(env, target, run, cond):
    cuts = sorted(doc(env, target)['cuts'], key=lambda cut: cut['seq_in'])
    fps_raw = doc(env, target)['sequence']['fps']
    fps = fps_raw['num'] / fps_raw['den'] if isinstance(fps_raw, dict) else float(fps_raw)
    samples = run['samples']
    end_frame = cuts[-1]['seq_out']
    first = next((i for i, s in enumerate(samples) if s[1] > 0), None)
    last = next((i for i, s in enumerate(samples) if s[1] >= end_frame), len(samples) - 1)
    out = {'fps': fps, 'samples': len(samples), 'cuts': len(cuts)}
    if first is None or last <= first:
        return {**out, 'error': '시계가 나아가지 않았습니다'}
    wall = (samples[last][0] - samples[first][0]) / 1000
    out['wall_s'] = round(wall, 2)
    out['speed'] = round((samples[last][1] - samples[first][1]) / (wall * fps), 3)
    changes = [samples[first][0]]
    for prev, cur in zip(samples[first:last], samples[first + 1:last + 1]):
        if cur[1] != prev[1]:
            changes.append(cur[0])
    gaps = [b - a for a, b in zip(changes, changes[1:])]
    stalls = [g for g in gaps if g > STALL_MS]
    out['stall_ms'] = round(sum(g - 1000 / fps for g in stalls))
    out['stall_count'] = len(stalls)
    out['stall_max_ms'] = round(max(stalls)) if stalls else 0
    window = (samples[first][0], samples[last][0])
    seeks = [s for s in run['seeks'] if window[0] <= s['t'] <= window[1]]
    shown = [s for s in seeks if s['tag'] == 'VIDEO' and s['on']]
    out['video_seeks_shown'] = len(shown)
    out['video_seeks_shown_sounding'] = len([s for s in shown if s['gain'] > 0])
    out['video_seeks_other'] = len([s for s in seeks if s['tag'] == 'VIDEO' and not s['on']])
    audio = [s for s in seeks if s['tag'] == 'AUDIO']
    out['audio_seeks_total'] = len(audio)
    out['audio_seeks_playing'] = len([s for s in audio if not s['paused']])
    out['audio_seeks_playing_a5'] = out['audio_seeks_playing'] if cond['batch'] == 'B' else 0
    out['drift'] = drift(cuts, samples, fps)
    out['play_latency'] = play_latency(run, samples, window)
    out['audio_context'] = run['latency']
    return out


def drift(cuts, samples, fps):
    rows = []
    for cut in cuts:
        src_in = seconds(cut['src_in_t'])
        for pct in (0.3, 0.7):
            wanted = cut['seq_in'] + pct * (cut['seq_out'] - cut['seq_in'])
            sample = next((s for s in samples if s[1] >= wanted), None)
            if sample is None:
                rows.append({'cut': cut['id'], 'pct': pct, 'video': None, 'sound': None})
                continue
            clock = src_in + (sample[1] - cut['seq_in']) / fps
            mine = [e for e in sample[2] if cut['media'] in e[8]]
            video = next((e for e in mine if e[1] == 'V' and e[2]), None)
            heard = next((e for e in mine if e[7] > 0 and not e[3]), None)
            rows.append({'cut': cut['id'], 'pct': pct, 'frame': sample[1],
                         'video': round(video[6] - clock, 3) if video else None, 'sound': round(heard[6] - clock, 3) if heard else None,
                         'sound_tag': heard[1] if heard else None})
    return rows


def play_latency(run, samples, window):
    rows = []
    for call in run['plays']:
        if not window[0] <= call['t'] <= window[1] or not (call['tag'] == 'VIDEO' and call['on'] or call['tag'] == 'AUDIO' and call['gain'] > 0):
            continue
        moved = None
        for s in samples:
            if s[0] < call['t']:
                continue
            element = next((e for e in s[2] if e[0] == call['id']), None)
            if element and not element[3] and not element[4] and abs(element[6] - call['time']) > 0.005:
                moved = s[0] - call['t']
                break
            if s[0] - call['t'] > 5000:
                break
        rows.append({'tag': call['tag'], 'id': call['id'], 'ms': round(moved) if moved is not None else None})
    values = [r['ms'] for r in rows if r['ms'] is not None]
    return {'calls': len(rows), 'never_moved': len(rows) - len(values), 'median_ms': round(statistics.median(values)) if values else None,
            'max_ms': max(values) if values else None, 'over_200ms': len([v for v in values if v > 200]), 'rows': rows}


def media_late(held, log):
    def late(route):
        log.append({'at': time.monotonic(), 'url': route.request.url[-60:], 'range': route.request.headers.get('range')})
        held.append((time.monotonic() + DELAY, route))
    return late


def run_one(browser, env, variant, batch, cond, out):
    target = seed_project(env, batch, f'측정 {variant} {batch} {cond}')
    context = browser.new_context(viewport={'width': 1440, 'height': 1000}, locale='ko-KR', reduced_motion='reduce')
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    held, delayed = [], []
    page.add_init_script(sound.TAG_AUDIO_JS)
    page.add_init_script(INSTRUMENT_JS)
    if cond == 'delay':
        page.route(lambda url: '/blob' in url, media_late(held, delayed))
    try:
        open_editor(env, page, target)
        settle_media(page, held)
        cuts = sorted(doc(env, target)['cuts'], key=lambda cut: cut['seq_in'])
        page.locator(f'.clip.cut[data-cut="{cuts[0]["id"]}"] .clip-body').click()
        page.wait_for_function('() => document.querySelector(".pv-stage").dataset.frame === "0"')
        if cond == 'cpu4':
            cdp = context.new_cdp_session(page)
            cdp.send('Emulation.setCPUThrottlingRate', {'rate': THROTTLE})
        page.evaluate(RECORD_JS)
        page.get_by_role('button', name='재생').click()
        if cond == 'late':
            page.evaluate('ms => { window.lateStart = ms; }', LATE_START_MS)
        started = time.monotonic()
        pump(page, held, lambda _: page.evaluate(FRAME_JS) >= cuts[-1]['seq_out'], 90, '끝까지 재생')
        run = page.evaluate(STOP_JS)
    finally:
        context.close()
    name = f'{variant}-{batch}-{cond}'
    with gzip.open(out / f'raw-{name}.json.gz', 'wt', encoding='utf-8') as handle:
        json.dump(run, handle, ensure_ascii=False)
    result = {'variant': variant, 'batch': batch, 'cond': cond, **analyze(env, target, run, {'batch': batch}), 'page_errors': errors,
              'delayed_requests': len(delayed), 'delayed_during_play': len([d for d in delayed if d['at'] >= started])}
    (out / f'result-{name}.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return result


def brief(result):
    drift_rows = result.get('drift') or []
    sound_drifts = [abs(r['sound']) for r in drift_rows if r.get('sound') is not None]
    latency = result.get('play_latency') or {}
    return (f'{result["variant"]} {result["batch"]} {result["cond"]}: 속도 {result.get("speed")} 멈춤 {result.get("stall_ms")}ms/{result.get("stall_count")}회(최대 {result.get("stall_max_ms")}) '
            f'보이는video seek {result.get("video_seeks_shown")}(소리 슬롯 {result.get("video_seeks_shown_sounding")}) audio seek 재생중 {result.get("audio_seeks_playing")} '
            f'소리 어긋남 최대 {max(sound_drifts) if sound_drifts else None} play지연 중앙 {latency.get("median_ms")} 최대 {latency.get("max_ms")} 안움직임 {latency.get("never_moved")} {result.get("error", "")} 지연요청 {result.get("delayed_requests")}/재생중 {result.get("delayed_during_play")}')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--variant', required=True)
    parser.add_argument('--dist', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--batches', default='A,B')
    parser.add_argument('--conds', default='none,cpu4,delay')
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    swap_dist(Path(args.dist))
    env, servers = start_env()
    from playwright.sync_api import sync_playwright
    results = []
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            try:
                for batch in args.batches.split(','):
                    for cond in args.conds.split(','):
                        started = time.monotonic()
                        result = run_one(browser, env, args.variant, batch, cond, out)
                        results.append(result)
                        print(brief(result), f'[{time.monotonic() - started:.0f}s]', flush=True)
            finally:
                browser.close()
    finally:
        for server in servers:
            server.shutdown()
            server.server_close()
    check(results, '측정 결과가 없습니다')


if __name__ == '__main__':
    main()

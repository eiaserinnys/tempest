from probe_editor import doc, open_editor
from probe_sound import GAIN_SPY_JS, SEQUENCE_CUTS, TAG_AUDIO_JS, voiced_run
from probe_sound_run import play_through, report, seconds, settle_media
from probe_support import check

LATE_MS = 300
MIN_SPEED = 0.97
MAX_STALL_MS = 120
LATE_SPY_JS = '''(() => { window.seekLog = []; window.lateStart = 0;
  const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { configurable: true, get() { return time.get.call(this); }, set(value) {
    window.seekLog.push({ at: performance.now(), video: this.tagName === 'VIDEO', shown: this.classList.contains('on'), gain: window.audioGains.get(this)?.gain.value ?? 0 });
    time.set.call(this, value); } });
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function() {
    if (!window.lateStart) return play.apply(this, arguments);
    const element = this; const args = arguments;
    element.pendingStart ??= new Promise((resolve) => setTimeout(() => { element.pendingStart = null; resolve(play.apply(element, args)); }, window.lateStart));
    return element.pendingStart; }; })()'''


def playback_stats(samples, seeks, end_frame, fps):
    first = next(i for i, sample in enumerate(samples) if sample['frame'] > 0)
    last = next((i for i, sample in enumerate(samples) if sample['frame'] >= end_frame), len(samples) - 1)
    start, stop = samples[first]['at'], samples[last]['at']
    changes = [start] + [cur['at'] for prev, cur in zip(samples[first:last], samples[first + 1:last + 1]) if cur['frame'] != prev['frame']]
    return {
        'speed': (samples[last]['frame'] - samples[first]['frame']) / ((stop - start) / 1000 * fps),
        'stalls': [round(b - a) for a, b in zip(changes, changes[1:]) if b - a > MAX_STALL_MS],
        'seeks': len([seek for seek in seeks if seek['video'] and seek['shown'] and seek['gain'] > 0 and start <= seek['at'] <= stop]),
    }


def cut_sound_late(env, page, ctx):
    target = voiced_run(env, ctx, 'cut-sound-late', SEQUENCE_CUTS)
    page.add_init_script(GAIN_SPY_JS)
    page.add_init_script(TAG_AUDIO_JS)
    page.add_init_script(LATE_SPY_JS)
    open_editor(env, page, target)
    settle_media(page, [])
    records, samples = play_through(env, page, [], target, LATE_MS)
    report(ctx, 'cut-sound-late', records)
    document = doc(env, target)
    stats = playback_stats(samples, page.evaluate('() => window.seekLog'), max(cut['seq_out'] for cut in document['cuts']), seconds(document['sequence']['fps']))
    print(f'cut-sound-late 속도 {stats["speed"]:.3f} 시계 멈춤 {stats["stalls"]} 보이는 소리 video seek {stats["seeks"]}', flush=True)
    check(stats['seeks'] == 0, f'소리 <video>가 늦게 출발한 재생에서 재생 중 seek를 {stats["seeks"]}번 걸었습니다')
    check(stats['speed'] >= MIN_SPEED, f'실효 재생 속도가 {stats["speed"]:.3f}로 {MIN_SPEED}보다 느립니다')
    check(not stats['stalls'], f'{MAX_STALL_MS}ms를 넘는 시계 멈춤이 있습니다: {stats["stalls"]}ms')
    quiet = [record['cut'] for record in records if record['gain'] <= 0 or record['played'] < (record['length'] - LATE_MS / 1000) / 2]
    check(not quiet, f'{len(records)}컷 중 {len(quiet)}컷이 소리를 내지 못했습니다: {quiet}')


STATES = [('cut-sound-late', cut_sound_late, [1440], ())]

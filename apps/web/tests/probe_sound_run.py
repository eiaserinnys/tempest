import json
import time

from probe_editor import doc
from probe_support import check

SOUNDING_JS = 'a => !a.paused && (window.audioGains?.get(a)?.gain.value ?? 0) > 0'
RECORD_JS = '''() => { window.cutSamples = []; const tick = () => { const stage = document.querySelector('.pv-stage');
  window.cutSamples.push({ at: performance.now(), frame: +stage.dataset.frame, audios: [...stage.querySelectorAll('audio, video')].map((a, index) => ({ index, tag: a.tagName, shown: a.classList.contains('on'), src: a.currentSrc,
    paused: a.paused, seeking: a.seeking, ready: a.readyState, time: a.currentTime, gain: window.audioGains.get(a)?.gain.value ?? 0 })) });
  window.cutRecorder = requestAnimationFrame(tick); }; window.cutRecorder = requestAnimationFrame(tick); }'''
STOP_RECORD_JS = '() => { cancelAnimationFrame(window.cutRecorder); return window.cutSamples; }'
FRAME_JS = '() => +document.querySelector(".pv-stage").dataset.frame'


def seconds(value):
    return value['num'] / value['den']


def pump(page, held, until, timeout, what):
    deadline = time.monotonic() + timeout
    while True:
        now = time.monotonic()
        due = [route for at, route in held if at <= now]
        held[:] = [(at, route) for at, route in held if at > now]
        for route in due:
            route.continue_()
        if until(now):
            return
        check(now < deadline, f'{what}: {timeout}초 안에 끝나지 않았습니다')
        page.wait_for_timeout(20)


def settle_media(page, held, wait=3):
    ready = time.monotonic() + wait
    pump(page, held, lambda now: now >= ready, wait + 10, '미디어 미리 받기')


def play_through(env, page, held, target, late_ms=0):
    cuts = sorted(doc(env, target)['cuts'], key=lambda cut: cut['seq_in'])
    page.locator(f'.clip.cut[data-cut="{cuts[0]["id"]}"] .clip-body').click()
    page.wait_for_function('() => document.querySelector(".pv-stage").dataset.frame === "0"')
    page.evaluate(RECORD_JS)
    page.get_by_role('button', name='재생').click()
    if late_ms:
        page.evaluate('ms => { window.lateStart = ms; }', late_ms)
    pump(page, held, lambda _: page.evaluate(FRAME_JS) >= cuts[-1]['seq_out'], 40, '끝까지 재생')
    page.get_by_role('button', name='재생').wait_for()
    samples = page.evaluate(STOP_RECORD_JS)
    return cut_records(cuts, samples), samples


def cut_records(cuts, samples):
    records = []
    for cut in cuts:
        start, end = seconds(cut['src_in_t']), seconds(cut['src_out_t'])
        record = {'cut': cut['id'], 'seq': [cut['seq_in'], cut['seq_out']], 'media': cut['media'][-6:], 'src_in': start, 'length': round(end - start, 2), 'tags': [],
                  'played': 0.0, 'audible': 0, 'seeking': 0, 'paused': 0, 'waiting': 0, 'gain': 0.0}
        last = {}
        for sample in samples:
            if not cut['seq_in'] <= sample['frame'] < cut['seq_out']:
                continue
            for audio in sample['audios']:
                if cut['media'] not in audio['src'] or not start - 0.3 <= audio['time'] <= end + 0.3:
                    continue
                record['seeking'] += audio['seeking']
                record['paused'] += audio['paused']
                record['waiting'] += audio['ready'] < 3
                if audio['seeking'] or audio['paused'] or audio['gain'] <= 0:
                    last.pop(audio['index'], None)
                    continue
                step = audio['time'] - last.get(audio['index'], audio['time'])
                record['played'] += step if 0 < step <= 0.15 else 0
                record['audible'] += 1
                record['gain'] = max(record['gain'], round(audio['gain'], 3))
                record['tags'] = sorted({*record['tags'], audio['tag']})
                last[audio['index']] = audio['time']
        record['played'] = round(record['played'], 2)
        record['ok'] = record['played'] >= record['length'] / 2 and record['gain'] > 0
        records.append(record)
    return records


def report(ctx, name, records):
    for record in records:
        print(f'{name} {record["cut"]} 구간 {record["seq"]} 길이 {record["length"]}초 in {record["src_in"]}초 진행 {record["played"]}초 gain {record["gain"]} {record["tags"]} '
              f'표본 audible {record["audible"]} seeking {record["seeking"]} paused {record["paused"]} readyState<3 {record["waiting"]} {"통과" if record["ok"] else "무음"}', flush=True)
    (ctx['out'] / f'{name}.json').write_text(json.dumps(records, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def unseen_sound(samples):
    return [(sample['frame'], audio['index']) for sample in samples for audio in sample['audios'] if audio['tag'] == 'VIDEO' and not audio['shown'] and audio['gain'] > 0]

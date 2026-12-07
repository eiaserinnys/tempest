"""Scene cut detection: adaptive candidates, then drop the ones where the same picture comes back."""
import cv2
import numpy as np

WINDOW_WIDTH = 4
MIN_CONTENT_VAL = 15
BEFORE_SECONDS = (0.0, 0.1, 0.25, 0.5)
AFTER_SECONDS = (0.0, 0.1, 0.25, 0.5, 1.0)
COMPARE_SIZE = (160, 90)
LIT_LEVEL = 24
LIT_SHARE = 0.3
MIN_LIT_ROWS = 20
LIT_EDGE_ROWS = 2
TOP_CROP, BOTTOM_CROP = 0.10, 0.20
DETECT_SHARE = 0.6


def detect_cuts(path, adaptive_threshold=2.5, min_scene_len=15, same_picture=0.65, check=None, progress=None, threads=None):
    """Return the first frame of every scene after the first one."""
    check = check or (lambda: None)
    progress = progress or (lambda fraction: None)
    if threads:
        cv2.setNumThreads(threads)
    found, total, fps = candidates(path, adaptive_threshold, check, progress)
    near = {cut: ({max(0, cut - 1 - round(seconds * fps)) for seconds in BEFORE_SECONDS},
                  {min(total - 1, cut + round(seconds * fps)) for seconds in AFTER_SECONDS})
            for cut in found}
    frames = small_frames(path, {index for before, after in near.values() for index in before | after},
                          check, progress)
    kept, last = [], 0
    for cut in found:
        before, after = near[cut]
        if returns_to_same_picture(frames, before, after, same_picture):
            continue
        if 0 < cut < total and cut - last >= min_scene_len and total - cut >= min_scene_len:
            kept.append(cut)
            last = cut
    return kept


def candidates(path, adaptive_threshold, check, progress):
    from scenedetect import SceneManager, open_video
    from scenedetect.detectors import AdaptiveDetector

    video = open_video(str(path), backend='opencv')

    class CheckedDetector(AdaptiveDetector):
        def process_frame(self, number, frame):
            check()
            if video.duration and video.duration.frame_num:
                progress(DETECT_SHARE * min(1.0, getattr(number, 'frame_num', number) / video.duration.frame_num))
            return super().process_frame(number, frame)

    manager = SceneManager()
    manager.add_detector(CheckedDetector(adaptive_threshold=adaptive_threshold, window_width=WINDOW_WIDTH,
                                         min_content_val=MIN_CONTENT_VAL, min_scene_len=0))
    manager.detect_scenes(video=video, show_progress=False)
    check()
    scenes = manager.get_scene_list(start_in_scene=True)
    total = scenes[-1][1].frame_num if scenes else 0
    return [start.frame_num for start, _ in scenes[1:]], total, float(video.frame_rate)


def small_frames(path, wanted, check, progress):
    capture = cv2.VideoCapture(str(path))
    frames, last = {}, max(wanted, default=-1)
    try:
        for index in range(last + 1):
            check()
            if not capture.grab():
                break
            progress(DETECT_SHARE + (0.99 - DETECT_SHARE) * index / max(1, last))
            if index in wanted:
                gray = cv2.cvtColor(capture.retrieve()[1], cv2.COLOR_BGR2GRAY)
                frames[index] = cv2.resize(gray, COMPARE_SIZE, interpolation=cv2.INTER_AREA)
    finally:
        capture.release()
    return frames


def returns_to_same_picture(frames, before, after, threshold):
    scores = (correlation(*comparable(frames[left], frames[right])) for left in before for right in after)
    return any(score is not None and score >= threshold for score in scores)


def comparable(a, b):
    lit = np.flatnonzero(((a > LIT_LEVEL).mean(1) > LIT_SHARE) & ((b > LIT_LEVEL).mean(1) > LIT_SHARE))
    if len(lit) >= MIN_LIT_ROWS:
        low, high = lit[0], lit[-1] + 1
        low += LIT_EDGE_ROWS if low > 0 else 0
        high -= LIT_EDGE_ROWS if high < len(a) else 0
        a, b = a[low:high], b[low:high]
    top, bottom = int(len(a) * TOP_CROP), int(len(a) * (1 - BOTTOM_CROP))
    return a[top:bottom], b[top:bottom]


def correlation(a, b):
    a, b = a.astype(np.float32), b.astype(np.float32)
    a, b = a - a.mean(), b - b.mean()
    norm = np.linalg.norm(a) * np.linalg.norm(b)
    return float((a * b).sum() / norm) if norm > 1e-6 else None

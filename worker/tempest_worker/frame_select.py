"""Frame selection shared with the editor's time rules."""
from bisect import bisect_left
from math import floor


def select_frame(time, fps_num, fps_den, pts=None, time_base_num=1, time_base_den=1):
    fps = fps_num / fps_den
    if pts is None:
        return max(0, floor(time * fps + 1e-6))
    if not pts:
        raise ValueError('empty PTS table')
    seconds = [value * time_base_num / time_base_den for value in pts]
    shift = seconds[1] - 1 / fps if len(seconds) > 1 else 0
    target = time - shift
    index = bisect_left(seconds, target)
    if index == len(seconds):
        return index - 1
    if index and target - seconds[index - 1] <= seconds[index] - target:
        return index - 1
    return index

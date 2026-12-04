"""Print a per-sequence summary of a Premiere project without modifying it."""
import argparse
from collections import Counter

from tempest_worker.prproj import parse_file

parser = argparse.ArgumentParser(description=__doc__, epilog='run with worker/.venv/bin/python')
parser.add_argument('project', help='path to a .prproj file')
result = parse_file(parser.parse_args().project)
print(f'sequences: {len(result["sequences"])}, references: {len(result["refs"])}')
for sequence in result['sequences']:
    clips = [clip for track in sequence['tracks'] for clip in track['clips']]
    kinds = Counter(track['kind'] for track in sequence['tracks'])
    print(f'\n{sequence["name"]} [{sequence["id"]}] {sequence["w"]}x{sequence["h"]}')
    print(f'  tracks: video {kinds["video"]}, audio {kinds["audio"]}')
    print(f'  clips: {len(clips)}')
    print(f'  length: {sequence["length_ticks"] / result["ticks_per_second"]:.3f} s')
    print(f'  speed-changed clips: {sum(clip["speed"] != 1 for clip in clips)}')
    for (kind, name), count in Counter((clip['ref_kind'], clip['name']) for clip in clips).most_common():
        print(f'    {count:5d}  {kind:9s}  {name}')

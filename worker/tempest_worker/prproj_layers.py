"""Motion, opacity, dissolves and title layers of a video clip; volume and dissolves of a sound clip."""
import math
import struct

from .prproj_text import read_text

MOTION, OPACITY, TEXT = 'AE.ADBE Motion', 'AE.ADBE Opacity', 'AE.ADBE Text'
CENTER = [0.5, 0.5]
VOLUME = 'Internal Volume'
MUTE_INDEX, LEVEL_INDEX = '0', '1'
UNITY_GAIN_DB = 15


def first_value(param):
    keys = param.findtext('Keyframes') if param.findtext('IsTimeVarying') == 'true' else None
    entry = keys.split(';')[0] if keys else param.findtext('StartKeyframe') or ''
    parts = entry.split(',')
    return parts[1] if len(parts) > 1 else None


def point(value):
    return [float(part) for part in value.split(':')] if value else list(CENTER)


def chained(project, item):
    chain = project.follow(item, 'ClipTrackItem/ComponentOwner/Components')
    links = chain.findall('ComponentChain/Components/Component') if chain is not None else []
    return (project.objects.get(link.get('ObjectRef')) for link in links)


def components(project, item):
    for component in chained(project, item):
        if component is None or component.findtext('Component/Bypass') == 'true':
            continue
        found = (project.objects.get(ref.get('ObjectRef')) for ref in component.findall('Component/Params/Param'))
        yield component, {param.findtext('ParameterID'): param for param in found if param is not None}


def varying(params, *identifiers):
    return any(params[i].findtext('IsTimeVarying') == 'true' for i in identifiers if i in params)


def motion(params, name, warnings):
    def value(identifier, default):
        found = first_value(params[identifier]) if identifier in params else None
        return default if found is None else found

    scale = float(value('2', 100))
    if varying(params, '1', '2', '3'):
        warnings.append(f'{name}: motion keyframes were not retained')
    if value('4', 'true') == 'false' and float(value('3', 100)) != scale:
        warnings.append(f'{name}: separate width scale was not retained')
    if float(value('5', 0)) or varying(params, '5'):
        warnings.append(f'{name}: rotation was not retained')
    if point(value('6', None)) != CENTER:
        warnings.append(f'{name}: anchor point was not retained')
    return {'scale': scale / 100, 'pos': point(value('1', None))}


def dissolves(project, item, start, end):
    result = {}
    for side, key in (('HeadTransition', 'head_ticks'), ('TailTransition', 'tail_ticks')):
        transition = project.follow(item, f'ClipTrackItem/{side}')
        if transition is None:
            continue
        begin, finish = (int(transition.findtext(f'TransitionTrackItem/TrackItem/{tag}') or 0) for tag in ('Start', 'End'))
        length = min(end - start, finish - start if key == 'head_ticks' else end - begin)
        if length > 0:
            result[key] = length
    return result


def sound_value(param):
    if param is None:
        return None
    keys = (param.findtext('Keyframes') or '').strip()
    if keys and param.findtext('IsTimeVarying') != 'false':
        return keys.split(';')[0].split(',')[1]
    return param.findtext('CurrentValue') or first_value(param)


def volume(project, item):
    for component in chained(project, item):
        if component is None or not (component.findtext('FilterMatchName') or '').startswith(VOLUME):
            continue
        if component.findtext('AudioComponent/Component/Bypass') == 'true':
            continue
        params = {ref.get('Index'): project.objects.get(ref.get('ObjectRef'))
                  for ref in component.findall('AudioComponent/Component/Params/Param')}
        muted = sound_value(params.get(MUTE_INDEX)) in ('true', '1', '1.')
        gain = sound_value(params.get(LEVEL_INDEX))
        if gain is None:
            return {'level_db': None, 'muted': muted}
        if float(gain) <= 0:
            return {'level_db': None, 'muted': True}
        level = round(20 * math.log10(float(gain)) + UNITY_GAIN_DB, 2)
        return {'level_db': level or None, 'muted': muted}
    return {'level_db': None, 'muted': False}


def audio_layers(project, item, start, end):
    return {**volume(project, item), **dissolves(project, item, start, end)}


def title(project, component, params, warnings):
    source = params['1'].find('StartKeyframeValue') if '1' in params else None
    if source is None:
        return None
    encoded = (source.text or '').strip() or project.blobs().get(source.get('BinaryHash'))
    try:
        found = read_text(encoded or '')
    except (ValueError, TypeError, IndexError, KeyError, struct.error):
        warnings.append(f"title {component.findtext('Component/InstanceName') or ''}: text could not be read")
        return None
    if found is None:
        return None
    return {**found, 'pos': point(first_value(params['3']) if '3' in params else None)}


def clip_layers(project, item, name, kind, start, end):
    result, titles, warnings = dissolves(project, item, start, end), [], []
    for component, params in components(project, item):
        match = component.findtext('MatchName')
        if match == TEXT:
            found = title(project, component, params, warnings)
            if found:
                titles.append(found)
        elif match == MOTION and kind == 'file':
            result['motion'] = motion(params, name, warnings)
        elif match == OPACITY and kind == 'file' and '1' in params:
            result['opacity'] = float(first_value(params['1'])) / 100
            if varying(params, '1'):
                warnings.append(f'{name}: opacity keyframes were not retained')
    if titles:
        result['texts'] = titles
    if warnings:
        result['warnings'] = warnings
    return result

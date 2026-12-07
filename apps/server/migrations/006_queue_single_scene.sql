CREATE INDEX media_project ON media(project_id, trashed_at);
CREATE INDEX jobs_heartbeat ON jobs(status, heartbeat_at);

CREATE TEMP TABLE whole_scenes AS
SELECT 's_' || lower(hex(randomblob(16))) AS id, m.id AS media_id, d.id AS detect_id, json_extract(d.args, '$.detector') AS detector,
  json_extract(m.proxy, '$.fps_num') AS num, json_extract(m.proxy, '$.fps_den') AS den, json_extract(m.proxy, '$.frames') AS frames
FROM media m
JOIN jobs d ON d.id = (SELECT id FROM jobs WHERE media_id = m.id AND kind = 'scene_detect' ORDER BY rowid DESC LIMIT 1)
WHERE m.kind = 'video' AND m.status = 'ready' AND json_extract(m.proxy, '$.frames') > 0
  AND d.status = 'done' AND json_array_length(d.result, '$.scenes') = 0
  AND NOT EXISTS (SELECT 1 FROM scenes s WHERE s.media_id = m.id)
  AND NOT EXISTS (SELECT 1 FROM batches b, json_each(b.ops) o WHERE json_extract(o.value, '$.op') = 'scene.create' AND json_extract(o.value, '$.args.media') = m.id);

INSERT INTO scenes (id, media_id, in_num, in_den, out_num, out_den, in_sec, len_sec, label, tags, by, clip_key, thumb_key, detected_by, rev)
SELECT id, media_id, 0, num, frames * den, num, 0, frames * den * 1.0 / num, NULL, '[]', 'detector', NULL, NULL, detector, 1 FROM whole_scenes;

INSERT INTO jobs (id, kind, media_id, args, depends_on, priority, status, created_at, updated_at)
SELECT lower(hex(randomblob(16))), 'scene_clip', media_id, json_object('height', 360, 'bitrate', '1M', 'scene_id', id, 'in_frame', 0, 'out_frame', frames),
  detect_id, 4, 'queued', unixepoch() * 1000, unixepoch() * 1000 FROM whole_scenes;

DROP TABLE whole_scenes;

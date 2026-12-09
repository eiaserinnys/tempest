INSERT INTO jobs (id, kind, media_id, args, priority, status, created_at, updated_at)
SELECT lower(hex(randomblob(16))), 'audio_proxy', id, json_object('bitrate', '192k'), 2, 'queued', unixepoch() * 1000, unixepoch() * 1000
FROM media WHERE kind = 'video' AND status = 'ready' AND trashed_at IS NULL AND audio_proxy_key IS NULL AND json_extract(probe, '$.has_audio') = 1;

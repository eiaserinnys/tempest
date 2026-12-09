ALTER TABLE media ADD COLUMN audio_proxy_key TEXT;

INSERT INTO jobs (id, kind, media_id, args, priority, status, created_at, updated_at)
SELECT lower(hex(randomblob(16))), 'audio_proxy', id, json_object('bitrate', '192k'), 2, 'queued', unixepoch() * 1000, unixepoch() * 1000
FROM media WHERE kind = 'audio' AND status = 'ready' AND trashed_at IS NULL AND (lower(name) LIKE '%.wav' OR lower(name) LIKE '%.flac');

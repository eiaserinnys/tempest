CREATE TABLE project_media (project_id TEXT NOT NULL REFERENCES projects(id), media_id TEXT NOT NULL REFERENCES media(id), added_by TEXT NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY (project_id, media_id));
ALTER TABLE media ADD COLUMN created_at INTEGER;
UPDATE media SET created_at = (SELECT MIN(created_at) FROM jobs WHERE jobs.media_id = media.id);
INSERT OR IGNORE INTO project_media (project_id, media_id, added_by, added_at)
SELECT used.project_id, m.id, 'migration', unixepoch() * 1000 FROM (
  SELECT d.project_id, json_extract(c.value, '$.media') AS media_id FROM edit_docs d, json_each(d.json, '$.cuts') c
  UNION SELECT d.project_id, json_extract(panel.value, '$.media') FROM edit_docs d, json_each(d.json, '$.cuts') c, json_each(c.value, '$.layout.panels') panel
  UNION SELECT d.project_id, json_extract(c.value, '$.layout.bg.media') FROM edit_docs d, json_each(d.json, '$.cuts') c WHERE json_extract(c.value, '$.layout.bg.kind') = 'media'
  UNION SELECT d.project_id, json_extract(clip.value, '$.media') FROM edit_docs d, json_each(d.json, '$.audio.clips') clip
) used JOIN media m ON m.id = used.media_id;

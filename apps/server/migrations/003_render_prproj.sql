ALTER TABLE jobs ADD COLUMN project_id TEXT REFERENCES projects(id);
CREATE TABLE renders (job_id TEXT PRIMARY KEY REFERENCES jobs(id), project_id TEXT NOT NULL REFERENCES projects(id), output TEXT NOT NULL, version INTEGER NOT NULL, key TEXT NOT NULL, result TEXT, created_at INTEGER NOT NULL);
CREATE INDEX renders_project ON renders(project_id, output, created_at);
CREATE TABLE prproj_parses (media_id TEXT PRIMARY KEY REFERENCES media(id), result TEXT NOT NULL, parsed_at INTEGER NOT NULL);
CREATE TABLE prproj_maps (prproj_id TEXT NOT NULL REFERENCES media(id), ref_id TEXT NOT NULL, name TEXT NOT NULL, path TEXT, media_id TEXT REFERENCES media(id), how TEXT, candidates TEXT NOT NULL DEFAULT '[]', sequence TEXT, PRIMARY KEY (prproj_id, ref_id));

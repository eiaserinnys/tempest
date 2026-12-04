CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT NOT NULL);
CREATE TABLE projects (id TEXT PRIMARY KEY, category_id TEXT NOT NULL REFERENCES categories(id), kind TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL);
CREATE TABLE media (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), name TEXT NOT NULL, kind TEXT NOT NULL, origin TEXT NOT NULL, uploaded_by TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT, storage_key TEXT NOT NULL, probe TEXT, pts_table_key TEXT, proxy TEXT, thumbs_prefix TEXT, status TEXT NOT NULL, trashed_at TEXT);
CREATE TABLE uploads (upload_id TEXT PRIMARY KEY, media_id TEXT NOT NULL REFERENCES media(id), part_size INTEGER NOT NULL, store_upload_id TEXT NOT NULL, parts TEXT NOT NULL DEFAULT '[]');
CREATE TABLE invites (id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, name TEXT NOT NULL, project_ids TEXT NOT NULL, expires_at INTEGER NOT NULL);

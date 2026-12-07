CREATE TABLE media_peaks (media_id TEXT PRIMARY KEY REFERENCES media(id), job_id TEXT NOT NULL REFERENCES jobs(id), interval REAL NOT NULL, peaks TEXT NOT NULL, created_at INTEGER NOT NULL);

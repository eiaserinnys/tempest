CREATE TABLE project_kinds (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL,
  w INTEGER NOT NULL, h INTEGER NOT NULL, fps TEXT NOT NULL, out_fps TEXT NOT NULL
);
INSERT INTO project_kinds VALUES
  ('longform', '롱폼', 0, 1920, 1080, '{"num":60000,"den":1001}', '{"num":60000,"den":1001}'),
  ('shorts', '숏츠', 1, 1080, 1920, '{"num":60000,"den":1001}', '{"num":60000,"den":1001}');
UPDATE projects SET kind = 'longform' WHERE kind IN ('trailer', 'promo_fhd');
UPDATE projects SET kind = 'shorts' WHERE kind IN ('eb_shorts', 'ssy_shorts');

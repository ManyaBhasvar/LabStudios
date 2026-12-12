-- Dynamic AI Agent Studio — Checkpoint 04 Private Artifacts Storage Bucket
-- Ensures generated XLSX and Markdown artifacts are stored in a private bucket
-- accessible only through server-side ownership-checked storage utilities.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'artifacts',
  'artifacts',
  false,
  10485760,
  ARRAY[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/markdown',
    'text/plain'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

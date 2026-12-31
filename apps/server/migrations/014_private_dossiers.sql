ALTER TABLE dossiers
  ADD COLUMN is_private BOOLEAN NOT NULL DEFAULT FALSE AFTER secondary_worker_id,
  ADD INDEX dossiers_private_idx (is_private);

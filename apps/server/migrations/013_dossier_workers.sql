ALTER TABLE dossiers
  ADD COLUMN primary_worker_id CHAR(36) NULL AFTER client_id,
  ADD COLUMN secondary_worker_id CHAR(36) NULL AFTER primary_worker_id,
  ADD CONSTRAINT dossiers_primary_worker_fk FOREIGN KEY (primary_worker_id) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT dossiers_secondary_worker_fk FOREIGN KEY (secondary_worker_id) REFERENCES users(id) ON DELETE SET NULL,
  ADD INDEX dossiers_primary_worker_idx (primary_worker_id),
  ADD INDEX dossiers_secondary_worker_idx (secondary_worker_id);

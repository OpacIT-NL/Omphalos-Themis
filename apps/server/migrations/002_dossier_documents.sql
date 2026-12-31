CREATE TABLE IF NOT EXISTS dossier_documents (
  id CHAR(36) PRIMARY KEY,
  dossier_id CHAR(36) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(150) NOT NULL DEFAULT 'application/octet-stream',
  size_bytes BIGINT UNSIGNED NOT NULL,
  content MEDIUMBLOB NOT NULL,
  uploaded_by CHAR(36) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_documents_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_documents_user_fk FOREIGN KEY (uploaded_by) REFERENCES users(id),
  INDEX dossier_documents_dossier_idx (dossier_id, created_at)
) ENGINE=InnoDB;


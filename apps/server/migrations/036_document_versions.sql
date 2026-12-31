CREATE TABLE IF NOT EXISTS dossier_document_versions (
  document_id CHAR(36) NOT NULL,
  revision INT UNSIGNED NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(150) NOT NULL DEFAULT 'application/octet-stream',
  size_bytes BIGINT UNSIGNED NOT NULL,
  content MEDIUMBLOB NOT NULL,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (document_id,revision),
  CONSTRAINT document_versions_document_fk FOREIGN KEY (document_id) REFERENCES dossier_documents(id) ON DELETE CASCADE,
  CONSTRAINT document_versions_user_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX document_versions_created_idx (document_id,created_at)
) ENGINE=InnoDB;

INSERT IGNORE INTO dossier_document_versions (document_id,revision,original_name,content_type,size_bytes,content,created_by,created_at)
SELECT id,revision,original_name,content_type,size_bytes,content,COALESCE(modified_by,uploaded_by),modified_at
FROM dossier_documents;

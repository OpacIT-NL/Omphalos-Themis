CREATE TABLE IF NOT EXISTS itsm_attachments (
  id CHAR(36) PRIMARY KEY,
  record_id CHAR(36) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(150) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL,
  content LONGBLOB NOT NULL,
  uploaded_by CHAR(36) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  INDEX itsm_attachments_record_idx (record_id,created_at),
  CONSTRAINT itsm_attachments_record_fk FOREIGN KEY (record_id) REFERENCES itsm_records(id) ON DELETE CASCADE,
  CONSTRAINT itsm_attachments_uploader_fk FOREIGN KEY (uploaded_by) REFERENCES users(id)
) ENGINE=InnoDB;

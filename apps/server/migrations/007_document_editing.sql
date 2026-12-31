ALTER TABLE dossier_documents
  ADD COLUMN revision INT UNSIGNED NOT NULL DEFAULT 1 AFTER content,
  ADD COLUMN modified_by CHAR(36) NULL AFTER uploaded_by,
  ADD COLUMN modified_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) AFTER created_at,
  ADD CONSTRAINT dossier_documents_modified_by_fk FOREIGN KEY (modified_by) REFERENCES users(id);

UPDATE dossier_documents SET modified_by=uploaded_by,modified_at=created_at WHERE modified_by IS NULL;

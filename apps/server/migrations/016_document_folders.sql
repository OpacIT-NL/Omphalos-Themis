CREATE TABLE IF NOT EXISTS dossier_document_folders (
  id CHAR(36) PRIMARY KEY,
  dossier_id CHAR(36) NOT NULL,
  parent_id CHAR(36) NULL,
  name VARCHAR(200) NOT NULL,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_document_folders_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_document_folders_parent_fk FOREIGN KEY (parent_id) REFERENCES dossier_document_folders(id) ON DELETE CASCADE,
  CONSTRAINT dossier_document_folders_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX dossier_document_folders_parent_idx (dossier_id,parent_id,name)
) ENGINE=InnoDB;

ALTER TABLE dossier_documents
  ADD COLUMN folder_id CHAR(36) NULL AFTER dossier_id,
  ADD CONSTRAINT dossier_documents_folder_fk FOREIGN KEY (folder_id) REFERENCES dossier_document_folders(id) ON DELETE SET NULL,
  ADD INDEX dossier_documents_folder_idx (dossier_id,folder_id,modified_at);

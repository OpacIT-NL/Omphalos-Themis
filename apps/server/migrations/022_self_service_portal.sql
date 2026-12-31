ALTER TABLE client_contacts
  ADD COLUMN itsm_portal_manager BOOLEAN NOT NULL DEFAULT FALSE AFTER itsm_portal_enabled,
  ADD COLUMN itsm_portal_infra_shop BOOLEAN NOT NULL DEFAULT FALSE AFTER itsm_portal_manager;

ALTER TABLE dossiers
  ADD COLUMN portal_access BOOLEAN NOT NULL DEFAULT FALSE AFTER is_private,
  ADD INDEX dossiers_portal_idx (instance_id,client_id,portal_access);

ALTER TABLE dossier_documents
  ADD COLUMN portal_access BOOLEAN NOT NULL DEFAULT FALSE AFTER folder_id,
  ADD INDEX dossier_documents_portal_idx (dossier_id,portal_access);

CREATE TABLE IF NOT EXISTS itsm_portal_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  contact_id CHAR(36) NOT NULL,
  csrf_token VARCHAR(64) NOT NULL,
  expires_at TIMESTAMP(6) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT itsm_portal_sessions_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT itsm_portal_sessions_contact_fk FOREIGN KEY (contact_id) REFERENCES client_contacts(id) ON DELETE CASCADE,
  INDEX itsm_portal_sessions_expiry_idx (expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_portal_password_resets (
  id CHAR(36) PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  contact_id CHAR(36) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMP(6) NOT NULL,
  used_at TIMESTAMP(6) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE itsm_portal_password_resets_token_uq (token_hash),
  CONSTRAINT itsm_portal_password_resets_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT itsm_portal_password_resets_contact_fk FOREIGN KEY (contact_id) REFERENCES client_contacts(id) ON DELETE CASCADE,
  INDEX itsm_portal_password_resets_expiry_idx (expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dossier_portal_comments (
  id CHAR(36) PRIMARY KEY,
  dossier_id CHAR(36) NOT NULL,
  body LONGTEXT NOT NULL,
  created_by_contact_id CHAR(36) NULL,
  created_by_user_id CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_portal_comments_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_portal_comments_contact_fk FOREIGN KEY (created_by_contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL,
  CONSTRAINT dossier_portal_comments_user_fk FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX dossier_portal_comments_dossier_idx (dossier_id,created_at)
) ENGINE=InnoDB;

ALTER TABLE itsm_comments
  DROP FOREIGN KEY itsm_comments_creator_fk,
  MODIFY created_by CHAR(36) NULL,
  ADD COLUMN created_by_contact_id CHAR(36) NULL AFTER created_by;

ALTER TABLE itsm_comments
  ADD CONSTRAINT itsm_comments_nullable_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT itsm_comments_contact_fk FOREIGN KEY (created_by_contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL;

ALTER TABLE itsm_attachments
  DROP FOREIGN KEY itsm_attachments_uploader_fk,
  MODIFY uploaded_by CHAR(36) NULL,
  ADD COLUMN uploaded_by_contact_id CHAR(36) NULL AFTER uploaded_by;

ALTER TABLE itsm_attachments
  ADD CONSTRAINT itsm_attachments_nullable_uploader_fk FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT itsm_attachments_contact_fk FOREIGN KEY (uploaded_by_contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL;

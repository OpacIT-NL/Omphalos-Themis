CREATE TABLE IF NOT EXISTS mail_dossier_roots (
  account_id CHAR(36) NOT NULL,
  root_path VARCHAR(255) NOT NULL,
  created_by CHAR(36) NOT NULL,
  last_sync_at TIMESTAMP(6) NULL,
  last_error TEXT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (account_id, root_path),
  CONSTRAINT mail_dossier_roots_account_fk FOREIGN KEY (account_id) REFERENCES mail_accounts(id) ON DELETE CASCADE,
  CONSTRAINT mail_dossier_roots_creator_fk FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dossier_mail_folders (
  account_id CHAR(36) NOT NULL,
  root_path VARCHAR(255) NOT NULL,
  dossier_id CHAR(36) NOT NULL,
  folder_path VARCHAR(255) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (account_id, root_path, dossier_id),
  UNIQUE dossier_mail_folders_path_uq (account_id, folder_path),
  CONSTRAINT dossier_mail_folders_root_fk FOREIGN KEY (account_id, root_path) REFERENCES mail_dossier_roots(account_id, root_path) ON DELETE CASCADE,
  CONSTRAINT dossier_mail_folders_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

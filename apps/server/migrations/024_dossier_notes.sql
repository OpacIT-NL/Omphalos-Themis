CREATE TABLE IF NOT EXISTS dossier_notes (
  id CHAR(36) NOT NULL PRIMARY KEY,
  dossier_id CHAR(36) NOT NULL,
  title VARCHAR(240) NOT NULL,
  body MEDIUMTEXT NOT NULL,
  created_by CHAR(36) NULL,
  updated_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_notes_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_notes_created_by_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT dossier_notes_updated_by_fk FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX dossier_notes_dossier_updated_idx (dossier_id, updated_at)
) ENGINE=InnoDB;

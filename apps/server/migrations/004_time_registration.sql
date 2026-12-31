CREATE TABLE IF NOT EXISTS time_entries (
  id CHAR(36) PRIMARY KEY,
  dossier_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  description VARCHAR(500) NULL,
  started_at DATETIME(6) NOT NULL,
  ended_at DATETIME(6) NULL,
  duration_seconds INT UNSIGNED NOT NULL DEFAULT 0,
  active_marker TINYINT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT time_entries_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT time_entries_user_fk FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT time_entries_active_check CHECK (active_marker IS NULL OR active_marker = 1),
  UNIQUE time_entries_one_active_per_user_uq (user_id, active_marker),
  INDEX time_entries_dossier_date_idx (dossier_id, started_at),
  INDEX time_entries_user_date_idx (user_id, started_at)
) ENGINE=InnoDB;


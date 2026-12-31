CREATE TABLE IF NOT EXISTS calendar_entries (
  id CHAR(36) NOT NULL PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  owner_user_id CHAR(36) NOT NULL,
  dossier_id CHAR(36) NULL,
  entry_type ENUM('appointment','reminder') NOT NULL DEFAULT 'appointment',
  title VARCHAR(240) NOT NULL,
  description TEXT NULL,
  location VARCHAR(500) NULL,
  starts_at DATETIME(6) NOT NULL,
  ends_at DATETIME(6) NULL,
  all_day BOOLEAN NOT NULL DEFAULT FALSE,
  reminder_minutes INT UNSIGNED NULL,
  completed_at DATETIME(6) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT calendar_entries_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT calendar_entries_owner_fk FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT calendar_entries_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  INDEX calendar_entries_instance_owner_date_idx (instance_id, owner_user_id, starts_at),
  INDEX calendar_entries_dossier_date_idx (dossier_id, starts_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS calendar_shares (
  instance_id CHAR(36) NOT NULL,
  owner_user_id CHAR(36) NOT NULL,
  shared_with_user_id CHAR(36) NOT NULL,
  permission ENUM('view','edit') NOT NULL DEFAULT 'view',
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (instance_id, owner_user_id, shared_with_user_id),
  CONSTRAINT calendar_shares_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT calendar_shares_owner_fk FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT calendar_shares_recipient_fk FOREIGN KEY (shared_with_user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX calendar_shares_recipient_idx (instance_id, shared_with_user_id)
) ENGINE=InnoDB;

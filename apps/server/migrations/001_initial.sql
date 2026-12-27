CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) PRIMARY KEY,
  applied_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS users (
  id CHAR(36) PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  display_name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'user') NOT NULL DEFAULT 'user',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  csrf_token VARCHAR(64) NOT NULL,
  expires_at TIMESTAMP(6) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX sessions_expiry_idx (expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS clients (
  id CHAR(36) PRIMARY KEY,
  code VARCHAR(50) NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  email VARCHAR(320) NULL,
  phone VARCHAR(50) NULL,
  address_text TEXT NULL,
  notes TEXT NULL,
  created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT clients_creator_fk FOREIGN KEY (created_by) REFERENCES users(id),
  INDEX clients_name_idx (name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dossiers (
  id CHAR(36) PRIMARY KEY,
  reference VARCHAR(80) NOT NULL UNIQUE,
  title VARCHAR(240) NOT NULL,
  client_id CHAR(36) NULL,
  status ENUM('open', 'on_hold', 'closed', 'archived') NOT NULL DEFAULT 'open',
  description TEXT NULL,
  opened_at DATE NOT NULL,
  closed_at DATE NULL,
  created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT dossiers_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  CONSTRAINT dossiers_creator_fk FOREIGN KEY (created_by) REFERENCES users(id),
  INDEX dossiers_client_idx (client_id),
  INDEX dossiers_status_idx (status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS mail_accounts (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  label VARCHAR(120) NOT NULL,
  email_address VARCHAR(320) NOT NULL,
  username VARCHAR(320) NOT NULL,
  secret_encrypted TEXT NOT NULL,
  imap_host VARCHAR(255) NOT NULL,
  imap_port SMALLINT UNSIGNED NOT NULL DEFAULT 993,
  imap_secure BOOLEAN NOT NULL DEFAULT TRUE,
  smtp_host VARCHAR(255) NOT NULL,
  smtp_port SMALLINT UNSIGNED NOT NULL DEFAULT 465,
  smtp_secure BOOLEAN NOT NULL DEFAULT TRUE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_sync_at TIMESTAMP(6) NULL,
  last_error TEXT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT mail_accounts_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE mail_accounts_user_label_uq (user_id, label)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS mailbox_cursors (
  account_id CHAR(36) NOT NULL,
  mailbox VARCHAR(255) NOT NULL,
  uid_validity VARCHAR(32) NOT NULL,
  last_uid BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (account_id, mailbox),
  CONSTRAINT mailbox_cursors_account_fk FOREIGN KEY (account_id) REFERENCES mail_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS email_messages (
  id CHAR(36) PRIMARY KEY,
  account_id CHAR(36) NOT NULL,
  mailbox VARCHAR(255) NOT NULL,
  uid_validity VARCHAR(32) NOT NULL,
  message_uid BIGINT UNSIGNED NOT NULL,
  internet_message_id VARCHAR(998) NULL,
  subject TEXT NULL,
  from_json JSON NOT NULL,
  to_json JSON NOT NULL,
  cc_json JSON NOT NULL,
  sent_at DATETIME(6) NULL,
  received_at DATETIME(6) NULL,
  text_body MEDIUMTEXT NULL,
  html_body MEDIUMTEXT NULL,
  flags_json JSON NOT NULL,
  raw_message LONGBLOB NOT NULL,
  archived_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT email_messages_account_fk FOREIGN KEY (account_id) REFERENCES mail_accounts(id) ON DELETE CASCADE,
  UNIQUE email_messages_uid_uq (account_id, mailbox, uid_validity, message_uid),
  INDEX email_messages_date_idx (received_at),
  INDEX email_messages_message_id_idx (internet_message_id(191))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dossier_messages (
  dossier_id CHAR(36) NOT NULL,
  message_id CHAR(36) NOT NULL,
  linked_by CHAR(36) NOT NULL,
  linked_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (dossier_id, message_id),
  CONSTRAINT dossier_messages_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_messages_message_fk FOREIGN KEY (message_id) REFERENCES email_messages(id) ON DELETE CASCADE,
  CONSTRAINT dossier_messages_user_fk FOREIGN KEY (linked_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_user_id CHAR(36) NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(100) NOT NULL,
  entity_id VARCHAR(100) NULL,
  details_json JSON NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT audit_events_actor_fk FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX audit_events_entity_idx (entity_type, entity_id),
  INDEX audit_events_date_idx (created_at)
) ENGINE=InnoDB;


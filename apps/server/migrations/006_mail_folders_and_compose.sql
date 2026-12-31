CREATE TABLE IF NOT EXISTS mail_folders (
  account_id CHAR(36) NOT NULL,
  path VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  parent_path VARCHAR(255) NULL,
  delimiter VARCHAR(8) NULL,
  special_use VARCHAR(64) NULL,
  flags_json JSON NOT NULL,
  selectable BOOLEAN NOT NULL DEFAULT TRUE,
  subscribed BOOLEAN NOT NULL DEFAULT FALSE,
  message_count INT UNSIGNED NOT NULL DEFAULT 0,
  unseen_count INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (account_id, path),
  CONSTRAINT mail_folders_account_fk FOREIGN KEY (account_id) REFERENCES mail_accounts(id) ON DELETE CASCADE,
  INDEX mail_folders_parent_idx (account_id, parent_path)
) ENGINE=InnoDB;

INSERT IGNORE INTO mail_folders (account_id,path,name,flags_json,selectable,subscribed)
SELECT DISTINCT account_id,mailbox,mailbox,JSON_ARRAY(),TRUE,TRUE FROM mailbox_cursors;
